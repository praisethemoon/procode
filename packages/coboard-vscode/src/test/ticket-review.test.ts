import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { Board } from "coboard";
import { ticketReviewSummary } from "../ticket-review";

test("ticket review context survives reload and does not confuse file marks with whole reviews", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ticket-review-"));
    try {
        const board = new Board(root);
        board.create({ kind: "epic", title: "Review work" });
        board.create({ kind: "ticket", epic: "E-1", title: "Explain requested changes" });
        const target = { kind: "range" as const, from: "a".repeat(64), to: "b".repeat(64) };
        board.reviewSubmit("T-1", target, "changes_requested", "person", "Add a boundary test.");
        board.reviewDecide("T-1", { ...target, path: "code.ts" }, "reviewed", "agent");
        const fresh = new Board(root);
        const before = fs.readFileSync(fresh.logPath, "utf8");
        const read = () => ticketReviewSummary({ threads: fresh.reviewThreads("T-1"), decisions: fresh.reviewDecisions("T-1") });
        assert.equal(read().latest?.decision, "changes_requested");
        assert.equal(read().open[0].comments[0].body, "Add a boundary test.");
        assert.equal(fs.readFileSync(fresh.logPath, "utf8"), before, "opening ticket context does not write or copy comments");
        const ticket = fresh.get("T-1");
        assert.ok(ticket.kind === "ticket");
        assert.equal(ticket.comments.length, 0);
        fresh.reviewResolve(read().open[0].id, true, "person");
        fresh.reviewSubmit("T-1", target, "approved", "person");
        assert.equal(read().latest?.ticketStatus, "done");
        assert.equal(read().previous[0].decision, "changes_requested");
        assert.equal(read().open.length, 0);
        assert.equal(read().resolved.length, 1);
        fresh.update("T-1", { status: "doing" });
        assert.equal(fresh.get("T-1").status, "doing");
        assert.equal(read().latest?.ticketStatus, "done", "a later status update does not rewrite the decision history");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
