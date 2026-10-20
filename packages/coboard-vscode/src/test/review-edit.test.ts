import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { LapReview, LapReviewStep } from "coboard/lap";
import { readReviewEdit } from "../review-edit";
const steps = ["a", "b"].map((hash) => ({ hash: hash.repeat(64), file: "file.ts" } as LapReviewStep));
const review: LapReview = { range: "S1", purpose: "Test", summary: null, commits: 2, from: "", to: "", files: [], trajectory: steps };
const record = (index: number) => ({
    hash: steps[index].hash, file: "file.ts", old_start: 12, old_lines: 1, new_start: 12, new_lines: 1,
    old_text: [index ? "intermediate" : "original"], new_text: [index ? "final" : "intermediate"],
});

test("overlapping edits retain intermediate states and read only the recorded replacement", async () => {
    const calls: string[][] = [];
    const run = async (args: string[]) => { calls.push(args); return record(args[1] === steps[0].hash ? 0 : 1); };
    const first = await readReviewEdit("/repo", review, steps[0].hash, "feature", run);
    const second = await readReviewEdit("/repo", review, steps[1].hash, "feature", run);
    assert.equal(first, "    @@ -12,1 +12,1 @@\n    - original\n    + intermediate\n");
    assert.equal(second, "    @@ -12,1 +12,1 @@\n    - intermediate\n    + final\n");
    assert.deepEqual(calls, steps.map((step) => ["show", step.hash, "--branch", "feature"]));
});

test("out-of-session requests are rejected before invoking Lap", async () => {
    await assert.rejects(readReviewEdit("/repo", review, "c".repeat(64), undefined, async () => {
        assert.fail("must not load an unlisted edit");
    }), /outside the displayed session/);
});

test("wrong hashes, files and inconsistent line counts are rejected", async () => {
    for (const invalid of [{ hash: "wrong" }, { file: "other.ts" }, { old_lines: 5 }, { new_start: 0 }, { new_text: ["embedded\nnewline"] }]) {
        await assert.rejects(readReviewEdit("/repo", review, steps[0].hash, undefined, async () => ({ ...record(0), ...invalid })));
    }
});

test("insertions, deletions and empty edits preserve zero-length sides", async () => {
    const read = (extra: object) => readReviewEdit("/repo", review, steps[0].hash, undefined, async () => ({ ...record(0), ...extra }));
    assert.equal(await read({ old_lines: 0, old_text: [] }), "    @@ -12,0 +12,1 @@\n    + intermediate\n");
    assert.equal(await read({ new_lines: 0, new_text: [] }), "    @@ -12,1 +12,0 @@\n    - original\n");
    assert.equal(await read({ old_lines: 0, old_text: [], new_lines: 0, new_text: [] }), "");
});

test("missing historical data is reported rather than replaced with the net diff", async () => {
    await assert.rejects(readReviewEdit("/repo", review, steps[0].hash, undefined, async () => {
        throw new Error("history chunk missing");
    }), /history chunk missing/);
});
