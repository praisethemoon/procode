import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { LapReviewStep } from "coboard/lap";
import { reviewRows } from "../review-rows";

const edit = (id: string, start: number, removed: number, added: number): LapReviewStep => ({
    id, hash: id, file: "file.ts", op: "edit", intent: "Intent", behavior: id,
    ts: "", user: "agent", old_start: start, old_lines: removed, new_start: start, new_lines: added,
});
const hunk = (before: number, removed: number, after: number, added: number) =>
    `    @@ -${before},${removed} +${after},${added} @@\n` +
    "    - old\n".repeat(removed) + "    + new\n".repeat(added);
const rows = (diff: string | null, steps: LapReviewStep[]) => reviewRows({
    path: "file.ts", steps, net: diff === null ? null : { path: "file.ts", diff, added: 0, removed: 0, deleted: false },
});
const ids = (result: ReturnType<typeof rows>) => result.map((r) => r.steps.map((s) => s.id));

test("pairs file order rather than chronological edit order, accounting for later insertions", () => {
    const diff = hunk(2, 0, 2, 3) + hunk(20, 1, 23, 1);
    const result = rows(diff, [edit("lower-first", 20, 1, 1), edit("insert-above", 2, 0, 3)]);
    assert.deepEqual(ids(result), [["insert-above"], ["lower-first"]]);
    assert.equal(result.map((r) => r.diff).join(""), diff + "\n");
});

test("groups repeated replacements in the same net region", () => {
    assert.deepEqual(ids(rows(hunk(5, 1, 5, 2), [edit("first", 5, 1, 1), edit("second", 5, 1, 2)])), [["first", "second"]]);
});

test("one edit spanning multiple hunks forms one row without duplicate history", () => {
    assert.deepEqual(ids(rows(hunk(5, 1, 5, 1) + hunk(9, 1, 9, 1), [edit("wide", 5, 5, 5)])), [["wide"]]);
});

test("deletions keep their boundary after edits above them", () => {
    assert.deepEqual(ids(rows(hunk(2, 0, 2, 2) + hunk(10, 3, 12, 0), [
        edit("delete", 10, 3, 0), edit("insert", 2, 0, 2),
    ])), [["insert"], ["delete"]]);
});

test("unmatched canceled history remains separate; neighboring edits are not paired by index", () => {
    const result = rows(hunk(20, 1, 20, 1), [edit("add", 2, 0, 1), edit("undo", 2, 1, 0), edit("survives", 20, 1, 1)]);
    assert.deepEqual(ids(result), [["survives"], ["add", "undo"]]);
    assert.equal(result[1].diff, null);
    assert.equal(rows(null, [edit("undo", 1, 1, 0)])[0].diff, null);
});

test("legacy or malformed input preserves all history and raw diff without inventing associations", () => {
    const legacy = { ...edit("legacy", 1, 1, 1), old_lines: undefined };
    assert.deepEqual(rows("unrecognized", [legacy]), [{ diff: "unrecognized", steps: [legacy] }]);
    assert.deepEqual(rows("unrecognized", [edit("new", 1, 1, 1)])[0].diff, "unrecognized");
});
