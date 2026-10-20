import { PRINT_SNAPSHOT } from "./print-snapshot";
import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

/* Chromium's private debugging pipe avoids a public port and a WebSocket
 * dependency. Wait for the sandboxed document to report its layout before
 * printing: the CLI print switch can run before srcdoc has finished sizing. */
export async function printBrowser(browser: string, profile: string, url: string): Promise<Buffer> {
    const child = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
        "--disable-background-networking", `--user-data-dir=${profile}`, "--remote-debugging-pipe", "about:blank"],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    const input = child.stdio[3] as Writable, output = child.stdio[4] as Readable;
    let id = 0, text = "", failure: Error | undefined;
    const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
    const fail = (error: Error) => { failure = error; for (const p of pending.values()) p.reject(error); pending.clear(); };
    child.on("error", fail);
    input.on("error", fail);
    output.on("error", fail);
    child.on("exit", () => fail(new Error("The PDF browser exited before export finished.")));
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
        text += chunk;
        let end: number;
        while ((end = text.indexOf("\0")) >= 0) {
            const line = text.slice(0, end); text = text.slice(end + 1);
            try {
                const message = JSON.parse(line), p = pending.get(message.id);
                if (p) { pending.delete(message.id); message.error ? p.reject(new Error(message.error.message)) : p.resolve(message.result); }
            } catch { fail(new Error("The PDF browser returned an invalid response.")); }
        }
    });
    const call = (method: string, params: object = {}, sessionId?: string): Promise<any> => new Promise((resolve, reject) => {
        if (failure) { reject(failure); return; }
        pending.set(++id, { resolve, reject });
        input.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0", (error) => { if (error) fail(error); });
    });
    const timer = setTimeout(() => { fail(new Error("PDF export timed out while rendering the document.")); child.kill("SIGKILL"); }, 30000);
    try {
        const { targetId } = await call("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
        await call("Page.enable", {}, sessionId);
        await call("Page.navigate", { url }, sessionId);
        for (;;) {
            const r = await call("Runtime.evaluate", { expression: "window.__techdocsPrintReady === true", returnByValue: true }, sessionId);
            if (r.result.value === true) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        // Let layout and local page scripts settle after the frame's load.
        await new Promise((resolve) => setTimeout(resolve, 500));
        const targets = await call("Target.getTargets");
        const iframe = targets.targetInfos.find((t: { type: string; url: string }) => t.type === "iframe" && t.url === "about:srcdoc");
        let snapshot;
        if (iframe) {
            const childSession = await call("Target.attachToTarget", { targetId: iframe.targetId, flatten: true });
            snapshot = await call("Runtime.evaluate", { expression: PRINT_SNAPSHOT, returnByValue: true }, childSession.sessionId);
        } else {
            const tree = await call("Page.getFrameTree", {}, sessionId);
            const frameId = tree.frameTree.childFrames?.[0]?.frame.id;
            if (!frameId) throw new Error("The document frame is unavailable for PDF export.");
            const world = await call("Page.createIsolatedWorld", { frameId }, sessionId);
            snapshot = await call("Runtime.evaluate", { expression: PRINT_SNAPSHOT, returnByValue: true, contextId: world.executionContextId }, sessionId);
        }
        if (snapshot.exceptionDetails || typeof snapshot.result.value !== "string") throw new Error("Could not prepare the rendered document for PDF export.");
        const tree = await call("Page.getFrameTree", {}, sessionId);
        await call("Page.setDocumentContent", { frameId: tree.frameTree.frame.id, html: snapshot.result.value }, sessionId);
        await call("Runtime.evaluate", { expression: "document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))", awaitPromise: true }, sessionId);
        const result = await call("Page.printToPDF", { printBackground: true, preferCSSPageSize: true }, sessionId);
        const pdf = Buffer.from(result.data, "base64");
        if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("The browser did not produce a PDF.");
        return pdf;
    } finally { clearTimeout(timer); child.kill("SIGKILL"); }
}
