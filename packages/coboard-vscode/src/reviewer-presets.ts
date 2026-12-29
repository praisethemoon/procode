import type { Reviewer } from "coboard";

export const presets = [
    { provider: "OpenAI", label: "OpenAI · Codex", command: "npx", args: ["-y", "@agentclientprotocol/codex-acp@2.18.0"] },
    { provider: "Anthropic", label: "Anthropic · Claude", command: "claude-agent-acp", args: [] },
    { provider: "Google", label: "Google · Gemini", command: "gemini", args: ["--acp"] },
    { provider: "Mistral", label: "Mistral · Vibe", command: "vibe-acp", args: [] },
];

export function matchesPreset(p: Reviewer) {
    return presets.some(a => a.provider === p.provider && a.command === p.command && JSON.stringify(a.args) === JSON.stringify(p.args));
}

// Snapshot from codex-acp 2.18.0. Prefer the connected account's advertised options.
const codex = [
    ["gpt-6.3-astra", 7], ["gpt-6.2-astra", 6], ["gpt-6.2-sol", 6],
    ["gpt-6.1-terra", 6], ["gpt-6.1-sol", 6], ["gpt-6-astra", 6],
    ["gpt-6-sol", 6], ["gpt-6-luna", 5], ["gpt-5.6-luna", 5],
] as const;
const effort = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];

export function builtins(p: Reviewer) {
    const models = p.provider === "OpenAI" ? codex : [];
    const count = models.find(([id]) => id === p.model)?.[1] ?? 0;
    return {
        models: models.map(([value]) => ({ value, name: value })),
        efforts: effort.slice(0, count).map(value => ({ value, name: value[0].toUpperCase() + value.slice(1) })),
    };
}
