import * as assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { buildSync } from "esbuild";

interface Row { text: string; side?: string; line?: number; tokens: { kind: string; text: string }[] }
// Bundle the actual browser adapter and shared lexer, as the webview does.
const bundle = buildSync({ entryPoints: [path.resolve(__dirname, "../../webview/highlight.ts")], bundle: true, write: false, platform: "browser", format: "cjs" });
const mod = { exports: {} };
new Function("module", "exports", bundle.outputFiles[0].text)(mod, mod.exports);
const { highlightDiff, languageForPath } = mod.exports as {
    highlightDiff(text: string, path: string): Row[];
    languageForPath(path: string): string;
};

test("source filenames select supported families while unknown formats stay plain", () => {
    for (const [file, family] of [["src/a.cpp", "c-family"], ["view.TSX", "script"], ["script.py", "hash"], ["schema.sql", "sql"], ["config.json", "data"], ["CMakeLists.txt", "hash"], ["notes.txt", "none"]]) {
        assert.equal(languageForPath(file), family);
    }
    const rows = highlightDiff('    @@ -1,0 +1,1 @@\n    + const n = "42";', "unknown.xyz");
    assert.ok(rows.every((r) => r.tokens.every((t) => t.kind === "plain")));
});

test("multiline comments stay on their own historical diff side", () => {
    const rows = highlightDiff('    @@ -2,2 +2,2 @@\n    - /* old\n    - still old */\n    + const count = 2;\n    + return "safe";', "code.ts");
    assert.ok(rows.filter((r) => r.side === "before").every((r) => r.tokens.every((t) => t.kind === "comment")));
    const added = rows.filter((r) => r.side === "after");
    assert.equal(added[0].line, 2);
    assert.equal(added[0].tokens.find((t) => t.text === "const")?.kind, "keyword");
    assert.equal(added[0].tokens.find((t) => t.text === "2")?.kind, "number");
    assert.equal(added[1].tokens.find((t) => t.text === '"safe"')?.kind, "string");
});

test("unseen gaps reset lexical state but contiguous template strings keep it", () => {
    const gap = highlightDiff("    @@ -1,0 +1,1 @@\n    + /* open\n    @@ -10,0 +10,1 @@\n    + const ready = true;", "code.ts");
    assert.equal(gap.at(-1)!.tokens[0].kind, "keyword");
    const template = highlightDiff("    @@ -1,0 +1,2 @@\n    + const text = `first\n    + second`;", "code.ts");
    assert.equal(template.at(-1)!.tokens[0].text, "second`");
    assert.equal(template.at(-1)!.tokens[0].kind, "string");
});

test("highlighting preserves exact source text, whitespace and markup-like strings", () => {
    const rows = highlightDiff('    @@ -1,0 +1,4 @@\n    + \tconst html = "<script>alert(1)</script>";\n    + \n    + // <img src=x onerror=alert(1)>\n    + return html;', "code.js");
    for (const row of rows) assert.equal(row.tokens.map((t) => t.text).join(""), row.text);
    assert.equal(rows[1].text[0], "\t");
    assert.equal(rows[2].text, "");
});

test("very large snippets retain plain text without expensive tokenization", () => {
    const rows = highlightDiff("    @@ -1,0 +1,1 @@\n    + const value = " + "0".repeat(250000), "code.ts");
    assert.ok(rows.every((r) => r.tokens.every((t) => t.kind === "plain")));
});
