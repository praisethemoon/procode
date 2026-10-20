/* Reuse Knowledge's pure lexer at bundle time; neither extension's host is
 * imported. Only displayed code is tokenized, never the diff prefixes. */
import { lines, tokenize, type Token } from "../../index-vscode/src/view/code";
import type { Language } from "../../index-vscode/src/view/mime";
import { diffLines, type DiffLine } from "../src/review";

const FAMILIES: Readonly<Record<string, Language>> = {
    c: "c-family", h: "c-family", cc: "c-family", cpp: "c-family", cxx: "c-family",
    hh: "c-family", hpp: "c-family", cs: "c-family", java: "c-family", go: "c-family",
    rs: "c-family", swift: "c-family", kt: "c-family", kts: "c-family", zig: "c-family",
    js: "script", jsx: "script", mjs: "script", cjs: "script", ts: "script",
    tsx: "script", mts: "script", cts: "script", tc: "script",
    py: "hash", pyw: "hash", rb: "hash", sh: "hash", bash: "hash", zsh: "hash",
    yaml: "hash", yml: "hash", toml: "hash", cmake: "hash",
    sql: "sql", json: "data", jsonc: "data", css: "data", scss: "data",
};

export function languageForPath(path: string): Language {
    const name = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
    if (name === "cmakelists.txt" || name === "dockerfile") return "hash";
    return FAMILIES[name.split(".").at(-1) ?? ""] ?? "none";
}

export interface HighlightedLine extends DiffLine {
    readonly tokens: readonly Token[];
}

export function highlightDiff(text: string, path: string): HighlightedLine[] {
    const rows = diffLines(text).map((row) => ({ ...row, tokens: [{ kind: "plain", text: row.text }] as readonly Token[] }));
    const language = languageForPath(path);
    // Unknown formats and unusually large diffs retain exact plain text.
    if (language === "none" || text.length > 250000) return rows;
    for (const side of ["before", "after"] as const) {
        let run: number[] = [];
        const flush = () => {
            if (!run.length) return;
            const colored = lines(tokenize(run.map((i) => rows[i].text).join("\n"), language));
            run.forEach((index, i) => { rows[index].tokens = colored[i] ?? []; });
            run = [];
        };
        rows.forEach((row, i) => {
            if (row.side !== side) return;
            const previous = run.length ? rows[run[run.length - 1]] : undefined;
            // Omitted context cannot establish lexical state. Keep contiguous
            // displayed lines together, but never bridge an unseen gap.
            if (previous && row.line !== previous.line! + 1) flush();
            run.push(i);
        });
        flush();
    }
    return rows;
}
