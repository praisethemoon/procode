import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { LapReview, LapReviewStep } from "coboard/lap";
import { decisionFor, diffLines, fileTarget, filesForIntent, reviewFiles, reviewIntents } from "../review";
import type { ReviewDecision, ReviewTarget } from "coboard/review";

const step = (id: string, file: string, intent: string): LapReviewStep => ({
    id, hash: id.padEnd(64, "a"), file, intent, behavior: `Behavior of ${id}`,
    ts: "", user: "agent", op: "edit", new_start: 1, new_lines: 1,
});
const review: LapReview = {
    range: "S1", purpose: "Example", summary: null, commits: 3, from: "", to: "",
    files: [{ path: "shared.c", added: 1, removed: 1, deleted: false, diff: "-old\n+new" }],
    trajectory: [step("L1", "shared.c", "First"), step("L2", "shared.c", "Second"), step("L3", "undone.c", "First")],
};

test("intent navigation preserves other intents on a shared net diff", () => {
    const files = filesForIntent(reviewFiles(review), "First");
    assert.deepEqual(reviewIntents(review), ["First", "Second"]);
    assert.equal(files[0].net, review.files[0]);
    assert.deepEqual(files[0].steps.map((s) => s.behavior), ["Behavior of L1", "Behavior of L2"]);
});

test("canceled edits stay reviewable without an invented diff", () => {
    const file = reviewFiles(review).find((f) => f.path === "undone.c")!;
    assert.equal(file.net, null);
    assert.equal(file.steps[0].id, "L3");
    assert.deepEqual(reviewFiles({ ...review, files: [], trajectory: [] }), []);
});

test("historical line selection preserves indentation and before/after numbering across hunks", () => {
    const rows = diffLines("    @@ -3,2 +3,1 @@\n    -   old\n    - \n    + new\n    @@ -9,0 +8,1 @@\n    + later");
    assert.deepEqual(rows.filter((r) => r.side).map((r) => [r.side, r.line, r.text]), [
        ["before", 3, "  old"], ["before", 4, ""], ["after", 3, "new"], ["after", 8, "later"],
    ]);
});

test("reviewed files stay current across unrelated edits; changed files and session decisions need review again", () => {
    const scope: ReviewTarget = { kind: "range", from: review.trajectory[0].hash, to: review.trajectory[2].hash };
    const file = reviewFiles(review)[0], target = fileTarget(file, scope);
    const d: ReviewDecision = { ticket: "T-1", target, author: "person", at: "", decision: "reviewed" };
    assert.equal(decisionFor(fileTarget(file, { ...scope, to: "f".repeat(64) }), [d])?.current, true);
    const changed = { ...file, steps: [...file.steps, step("L4", file.path, "Follow-up")] };
    assert.equal(decisionFor(fileTarget(changed, scope), [d])?.current, false);
    assert.equal(decisionFor({ ...scope, to: "f".repeat(64) }, [{ ...d, target: scope, decision: "approved" }])?.current, false);
    assert.equal(decisionFor(target, []), null);
});
