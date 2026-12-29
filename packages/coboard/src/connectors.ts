import type { Reviewer } from "./reviewers";

// Like Signalium's AgentManifest, each connector owns its launch and sign-in
// instructions. Procode only uses locally installed distributions.
export interface AgentManifest {
    id: string;
    label: string;
    provider: string;
    command: string;
    args: string[];
    signIn: string;
}

export const connectors: readonly AgentManifest[] = [
    { id: "codex-acp", label: "Codex", provider: "OpenAI", command: "codex-acp", args: [],
        signIn: "Sign in with Codex using your ChatGPT account." },
    { id: "claude-acp", label: "Claude", provider: "Anthropic", command: "claude-agent-acp", args: [],
        signIn: "Sign in through Claude Code with your existing account." },
    { id: "gemini", label: "Gemini", provider: "Google", command: "gemini", args: ["--acp"],
        signIn: "Sign in to Gemini CLI with your Google account." },
    { id: "mistral-vibe", label: "Mistral Vibe", provider: "Mistral", command: "vibe-acp", args: [],
        signIn: "Use your Vibe login or a self-hosted model configured in Vibe." },
    { id: "opencode", label: "OpenCode", provider: "OpenCode", command: "opencode", args: ["acp"],
        signIn: "Use the providers configured in OpenCode, including self-hosted models." },
];

export function connectorFor(p: Reviewer) {
    return connectors.find(a => a.provider === p.provider && a.command === p.command &&
        JSON.stringify(a.args) === JSON.stringify(p.args));
}

export function installedProfile(p: Reviewer & { agent?: string }): Reviewer {
    // Migrate the original pinned Codex preset in memory, without invoking npm.
    const legacy = p?.provider === "OpenAI" && p.command === "npx" &&
        JSON.stringify(p.args) === JSON.stringify(["-y", "@agentclientprotocol/codex-acp@2.18.0"]);
    if (p?.agent === undefined && !legacy) return p;
    const id = legacy ? "codex-acp" : p.agent;
    const agent = connectors.find(a => a.id === id);
    if (!agent) throw new Error("Unknown ACP connector: " + id);
    const { agent: _id, ...fields } = p;
    return { ...fields, provider: agent.provider, command: agent.command, args: [...agent.args] };
}

export function storedProfile(p: Reviewer) {
    const { name, enabled, model, effort, prompt, provider, command, args } = p;
    const shared = { name, enabled, model, effort, prompt };
    const agent = connectorFor(p);
    return agent ? { ...shared, agent: agent.id } : { ...shared, provider, command, args };
}

export function commandFor(profile: Reviewer) {
    const p = installedProfile(profile);
    const exe = p.command.trim().split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
    if (["npx", "uvx", "bunx", "npm", "pnpm", "yarn"].includes(exe))
        throw new Error("Choose an installed ACP executable instead of a package runner for " + p.name + ".");
    return { label: connectorFor(p)?.label ?? p.name, command: p.command, args: p.args };
}
