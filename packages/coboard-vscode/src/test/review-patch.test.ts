import * as assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { buildSync } from "esbuild";

const bundle = buildSync({ entryPoints: [path.resolve(__dirname, "../../webview/review-patch.ts")], bundle: true, write: false, platform: "browser", format: "cjs" });
const mod = { exports: {} };
new Function("module", "exports", bundle.outputFiles[0].text)(mod, mod.exports);
const { lapPatch } = mod.exports as { lapPatch(text: string): string };

// Exercise the actual package parser too. Native import keeps this ESM-only
// dependency out of the CommonJS extension-host build.
const parser = new Function("return import('@pierre/diffs')")() as Promise<{
    parsePatchFiles(text: string, cacheKey?: string, strict?: boolean): Array<{ files: Array<{
        isPartial: boolean; additionLines: string[]; deletionLines: string[];
        hunks: Array<{ additionStart: number; deletionStart: number; additionCount: number; deletionCount: number }>;
    }> }>;
}>;

async function parse(text: string) {
    return (await parser).parsePatchFiles(lapPatch(text), undefined, true)[0].files[0];
}

test("Pierre receives exact historical offsets across separated hunks", async () => {
    const file = await parse("    @@ -12,1 +12,2 @@\n    - old\n    + new\n    + extra\n    @@ -80,1 +81,0 @@\n    - removed");
    assert.equal(file.isPartial, true);
    assert.deepEqual(file.hunks.map(h => [h.deletionStart, h.additionStart, h.deletionCount, h.additionCount]), [[12, 12, 1, 2], [80, 81, 1, 0]]);
    assert.deepEqual(file.deletionLines, ["old\n", "removed\n"]);
    assert.deepEqual(file.additionLines, ["new\n", "extra\n"]);
});

test("source whitespace, blank lines and patch-looking strings remain source", async () => {
    const lines = ['\tconst html = "<script>alert(1)</script>";', "", "--- file", "@@ -3,1 +3,1 @@", "  trailing  "];
    const file = await parse("    @@ -1,0 +1,5 @@\n" + lines.map(l => "    + " + l).join("\n"));
    assert.deepEqual(file.additionLines, lines.map(l => l + "\n"));
});

test("creation and deletion retain zero-length sides", async () => {
    for (const [header, body, additions, deletions] of [["-1,0 +1,1", "+ first", 1, 0], ["-1,1 +1,0", "- last", 0, 1]] as const) {
        const file = await parse(`    @@ ${header} @@\n    ${body}\n`);
        assert.equal(file.additionLines.length, additions);
        assert.equal(file.deletionLines.length, deletions);
    }
});

test("malformed or truncated hunks never produce misleading comment anchors", () => {
    for (const text of ["", "binary file", "@@ -1,1 +1,1 @@\n- old", "@@ -1,0 +1,1 @@\n+ new\n+ surplus", "@@ -1,2 +1,0 @@\n- old\n@@ -9,0 +9,1 @@\n+ next"])
        assert.throws(() => lapPatch(text));
});

test("normalizing Lap framing never interpolates a source path into the patch", () => {
    assert.equal(lapPatch("@@ -1 +1 @@\n- before\n+ after"), "--- source\n+++ source\n@@ -1 +1 @@\n-before\n+after\n");
});
