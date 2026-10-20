import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { LapReview, LapReviewStep } from "coboard/lap";
import { filesForIntent, reviewFiles, reviewIntents } from "../review";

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
