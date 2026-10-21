import * as assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { frameDocument } from "../frame";
import { viewerHtml } from "../viewer";

// Execute the shipped inline scripts, not a second implementation of the
// handlers. These tests cover routing; they do not simulate Electron's clipboard.
type Event = Record<string, any>;
function events() {
    const handlers = new Map<string, ((e: Event) => void)[]>();
    return {
        addEventListener(name: string, handler: (e: Event) => void) {
            handlers.set(name, [...(handlers.get(name) ?? []), handler]);
        },
        fire(name: string, data: Event = {}) {
            const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...data };
            for (const fn of handlers.get(name) ?? []) fn(e);
            return e;
        },
    };
}
function runScript(html: string, globals: Record<string, unknown>) {
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    assert.ok(script);
    runInNewContext(script, globals);
}
function page(platform = "MacIntel") {
    const messages: Event[] = [], commands: string[] = [];
    let text = "Document selection", result = true, throws = false;
    const document = { ...events(), activeElement: {} as Event,
        execCommand(command: string) { commands.push(command); if (throws) throw new Error("Denied"); return result; },
    };
    runScript(frameDocument("<p>fixture</p>", { tokens: "", defaults: "" }), {
        document, navigator: { platform }, window: { getSelection: () => text },
        parent: { postMessage: (m: Event) => messages.push(m) }, addEventListener() {},
    });
    return { document, messages, commands,
        text(value: string) { text = value; }, result(value: boolean) { result = value; },
        fail() { throws = true; },
        key(extra: Event = {}) { return document.fire("keydown", { isTrusted: true, key: "c", metaKey: true, ...extra }); },
    };
}

test("copy executes in the selected document for macOS, Windows and Linux", () => {
    for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
        const p = page(platform);
        const e = p.key({ metaKey: platform === "MacIntel", ctrlKey: platform !== "MacIntel", key: "C" });
        assert.deepEqual(p.commands, ["copy"]);
        assert.equal(e.defaultPrevented, true);
        assert.equal(p.messages.length, 0, "keyboard copying never requests a host clipboard write");
    }
});

test("body, code, editable text and input ranges use their current selection", () => {
    const p = page();
    for (const text of ["Document selection", "const answer = 42;\n", "Editable selection"]) {
        p.text(text);
        p.document.fire("selectionchange");
        assert.equal(p.messages.at(-1)?.text, text);
        assert.equal(p.key().defaultPrevented, true);
    }
    for (const tagName of ["INPUT", "TEXTAREA"]) {
        p.document.activeElement = { tagName, value: "prefix selected suffix", selectionStart: 7, selectionEnd: 15 };
        p.document.fire("select");
        assert.equal(p.messages.at(-1)?.text, "selected");
        assert.equal(p.key().defaultPrevented, true);
        p.document.activeElement.selectionEnd = 7;
        assert.equal(p.key().defaultPrevented, false, "an empty input range must not copy stale body text");
    }
});

test("synthetic, modified and unrelated keys do not trigger copy", () => {
    for (const extra of [
        { isTrusted: false }, { defaultPrevented: true }, { altKey: true },
        { shiftKey: true }, { ctrlKey: true }, { metaKey: false }, { key: "v" }, { key: "x" },
    ]) {
        const p = page();
        p.key(extra);
        assert.equal(p.commands.length, 0);
    }
    const p = page();
    p.text("");
    p.key();
    assert.equal(p.commands.length, 0);
});

test("failed or denied copy leaves the native keyboard default available", () => {
    const p = page();
    p.result(false);
    assert.equal(p.key().defaultPrevented, false);
    p.fail();
    assert.equal(p.key().defaultPrevented, false);
});

function viewer() {
    const host: Event[] = [];
    const frame = { contentWindow: { postMessage() {} }, srcdoc: "" };
    const elements: Record<string, any> = { page: frame };
    for (const id of ["out", "in", "zoom", "feedback", "pdf"]) elements[id] = {};
    const window = events();
    const document = { ...events(), activeElement: frame as object,
        getElementById: (id: string) => elements[id], documentElement: { style: [] },
        body: { getAttribute: () => "vscode-dark" },
    };
    runScript(viewerHtml("Copy fixture"), {
        document, window, MutationObserver: class { observe() {} },
        acquireVsCodeApi: () => ({ postMessage: (m: Event) => host.push(m) }),
    });
    host.length = 0;
    return { document, window, frame, host,
        selection(text: unknown) { window.fire("message", { source: frame.contentWindow, data: { type: "bk-selection", text } }); },
        copy(extra: Event = {}) {
            const writes: [string, string][] = [];
            const e = document.fire("copy", { isTrusted: true,
                clipboardData: { setData: (type: string, text: string) => writes.push([type, text]) }, ...extra });
            return { writes, e };
        },
    };
}

test("outer Copy supplies cached text only for a trusted event with iframe focus", () => {
    const v = viewer();
    v.selection("Selected code\nnext line");
    const { writes, e } = v.copy();
    assert.deepEqual(writes, [["text/plain", "Selected code\nnext line"]]);
    assert.equal(e.defaultPrevented, true);
    assert.equal(v.host.length, 0, "native Copy needs no extension clipboard message");
    for (const extra of [{ isTrusted: false }, { defaultPrevented: true }, { clipboardData: null }]) {
        assert.deepEqual(v.copy(extra).writes, []);
    }
    v.document.activeElement = {};
    assert.deepEqual(v.copy().writes, [], "copying outside the document must not use its stale selection");
});

test("empty selections and document reloads clear the native copy fallback", () => {
    const v = viewer();
    v.selection("Old selection");
    v.selection("");
    assert.deepEqual(v.copy().writes, []);
    v.selection("Old selection");
    v.window.fire("message", { data: { type: "load", doc: "<p>New page</p>" } });
    assert.equal(v.frame.srcdoc, "<p>New page</p>");
    assert.deepEqual(v.copy().writes, []);
});

test("untrusted page messages cannot trigger host clipboard writes", () => {
    const v = viewer();
    v.selection("Cached text");
    v.window.fire("message", { source: v.frame.contentWindow, data: { type: "copySelection", text: "Injected" } });
    assert.deepEqual(v.host, []);
    v.window.fire("message", { source: {}, data: { type: "bk-selection", text: "Wrong frame" } });
    v.selection(42);
    v.selection("x".repeat(1000001));
    assert.deepEqual(v.copy().writes, [["text/plain", "Cached text"]]);
});
