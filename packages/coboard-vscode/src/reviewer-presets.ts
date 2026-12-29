import type { Reviewer } from "coboard";
import { connectorFor } from "coboard/model";

// Snapshot from codex-acp 2.18.0. Prefer the connected account's advertised options.
const codex = [
    ["gpt-6.3-astra", 7], ["gpt-6.2-astra", 6], ["gpt-6.2-sol", 6],
    ["gpt-6.1-terra", 6], ["gpt-6.1-sol", 6], ["gpt-6-astra", 6],
    ["gpt-6-sol", 6], ["gpt-6-luna", 5], ["gpt-5.6-luna", 5],
] as const;
const effort = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];

export function builtins(p: Reviewer) {
    const models = connectorFor(p)?.id === "codex-acp" ? codex : [];
    const count = models.find(([id]) => id === p.model)?.[1] ?? 0;
    return {
        models: models.map(([value]) => ({ value, name: value })),
        efforts: effort.slice(0, count).map(value => ({ value, name: value[0].toUpperCase() + value.slice(1) })),
    };
}
