import * as vscode from "vscode";
import { reviewers, saveReviewers, type Reviewer } from "coboard";

export async function configureReviewers() {
    const list = reviewers();
    const picked = await vscode.window.showQuickPick([
        { label: "$(plus) Add reviewer", index: -1 },
        ...list.map((p, index) => ({ label: p.name, index, description:
            [p.enabled ? "Enabled" : "Disabled", p.provider, p.model, p.effort].filter(Boolean).join(" · ") })),
    ], { title: "Code reviewers", placeHolder: "Choose a profile to edit, disable or remove" });
    if (!picked) return;
    const profile = picked.index < 0 ? undefined : list[picked.index];
    if (profile) {
        const action = await vscode.window.showQuickPick(["Edit", profile.enabled ? "Disable" : "Enable", "Remove"], { title: profile.name });
        if (!action) return;
        if (action !== "Edit") {
            if (action === "Remove") {
                if (await vscode.window.showWarningMessage("Remove " + profile.name + "?", { modal: true }, "Remove") !== "Remove") return;
                list.splice(picked.index, 1);
            } else profile.enabled = !profile.enabled;
            return saveReviewers(list);
        }
    }
    const next: Reviewer = { name: "", command: "", provider: "", enabled: true, args: [], ...profile };
    const fields = [
        ["name", "Reviewer name"], ["provider", "Provider (e.g. OpenAI or Anthropic)"],
        ["command", "Trusted ACP executable path or command"], ["args", "Arguments as a JSON array, e.g. [\"acp\"]"],
        ["model", "ACP model ID (blank for default)"], ["effort", "ACP thought level ID (blank for default)"],
        ["prompt", "Additional reviewer instructions (optional)"],
    ] as const;
    for (const [key, prompt] of fields) {
        const value = await vscode.window.showInputBox({
            title: "Code reviewer · " + (next.name || "New"), prompt, ignoreFocusOut: true,
            value: key === "args" ? JSON.stringify(next.args) : next[key] ?? "",
            validateInput: input => {
                if (key === "args") {
                    try {
                        const args = JSON.parse(input);
                        if (Array.isArray(args) && args.every(a => typeof a === "string")) return;
                    } catch { /* show a validation error */ }
                    return "Enter a JSON array of strings";
                }
                if (["name", "provider", "command"].includes(key) && !input.trim()) return "Required";
                if (key === "name" && list.some(p => p !== profile && p.name === input.trim())) return "Name already used";
                return;
            },
        });
        if (value === undefined) return;
        if (key === "args") next.args = JSON.parse(value);
        else next[key] = value.trim();
    }
    if (profile) list[picked.index] = next;
    else list.push(next);
    saveReviewers(list);
}
