import * as vscode from "vscode";
import { commandFor, inspectAgent, ReviewAgents, type Reviewer, type ReviewSettings } from "coboard";

export type EditorRequest =
    | { type: "load" | "browse" }
    | { type: "test"; profile: Reviewer }
    | { type: "save"; profiles: Reviewer[]; revision: string };

export type EditorResponse =
    | { type: "settings"; settings: ReviewSettings }
    | { type: "tested"; result: Awaited<ReturnType<typeof inspectAgent>> }
    | { type: "executable"; path: string }
    | { type: "cancelled" }
    | { type: "error"; message: string };

const editors = new Map<string, vscode.WebviewPanel>();

function launchLine(p: Reviewer) {
    const launch = commandFor(p);
    return p.name + "  " + [launch.command, ...launch.args].map(s => JSON.stringify(s)).join(" ");
}

export function configureReviewers(ctx: vscode.ExtensionContext, root: string, cwd: string,
    html: (view: vscode.Webview, media: vscode.Uri, script: string, id: string) => string) {
    const store = new ReviewAgents(root);
    const existing = editors.get(store.file);
    if (existing) return existing.reveal();
    const media = vscode.Uri.joinPath(ctx.extensionUri, "out", "media");
    const panel = vscode.window.createWebviewPanel("procode.reviewers", "Code Reviewers", vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    panel.iconPath = new vscode.ThemeIcon("organization");
    editors.set(store.file, panel);
    const controller = new AbortController();
    const confirmed = new Set<string>();
    const post = (message: EditorResponse) => panel.webview.postMessage(message);
    const listener = panel.webview.onDidReceiveMessage(async (message: EditorRequest) => {
        try {
            if (message.type === "load") return post({ type: "settings", settings: store.read() });
            if (message.type === "browse") {
                const files = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Select executable" });
                return post(files?.length ? { type: "executable", path: files[0].fsPath } : { type: "cancelled" });
            }
            if (!vscode.workspace.isTrusted) throw new Error("Trust the workspace before enabling or testing review agents.");
            if (message.type === "test") {
                const launch = launchLine(message.profile);
                const key = JSON.stringify([message.profile.command, message.profile.args]);
                if (!confirmed.has(key)) {
                    const ok = await vscode.window.showWarningMessage("Allow this adapter to load model and reasoning choices while this tab is open?",
                        { modal: true, detail: launch + "\n\nWorking directory: " + cwd }, "Connect");
                    if (!ok) return post({ type: "cancelled" });
                    confirmed.add(key);
                }
                const result = await inspectAgent(message.profile, cwd, controller.signal);
                return post({ type: "tested", result });
            }
            if (message.type === "save") {
                const enabled = message.profiles.filter(p => p.enabled);
                if (enabled.length) {
                    const ok = await vscode.window.showWarningMessage("Allow CodeReview to run these agents for this board?",
                        { modal: true, detail: enabled.map(launchLine).join("\n") +
                            "\n\nProfiles are shared in " + store.file + ". Keep credentials out of this file." }, "Save and allow");
                    if (!ok) return post({ type: "cancelled" });
                }
                controller.signal.throwIfAborted();
                return post({ type: "settings", settings: store.save(message.profiles, message.revision) });
            }
            return;
        } catch (error) {
            return post({ type: "error", message: (error as Error).message });
        }
    });
    panel.onDidDispose(() => {
        controller.abort();
        listener.dispose();
        editors.delete(store.file);
    });
    ctx.subscriptions.push(panel);
    panel.webview.html = html(panel.webview, media, "reviewers.js", "");
}
