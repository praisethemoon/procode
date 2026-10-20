import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { Board } from "../store";
import { countByStatus, type Ticket } from "../model";
import { handle } from "../mcp";
import { cliBin, noCli } from "./cli-bin";

const target = { kind: "range" as const, from: "a".repeat(64), to: "b".repeat(64) };
const LAP = cliBin("lap");

test("agent submissions reject stale or foreign sessions and read the new ticket state", { skip: LAP ? false : noCli("lap") }, async () => {
    const { root, board } = fixture(), previous = process.env.LAP_BIN;
    process.env.LAP_BIN = LAP;
    const lap = (...args: string[]) => JSON.parse(execFileSync(LAP, [...args, "--json"], { cwd: root, encoding: "utf8" }));
    const call = async (name: string, args: object, error = false) => {
        const response = await handle({ id: 1, method: "tools/call", params: { name, arguments: args } }, { cwd: root, author: "person" });
        const result = response!.result as { isError?: boolean; content: { text: string }[] };
        assert.equal(result.isError === true, error, result.content[0].text);
        return error ? result.content[0].text : JSON.parse(result.content[0].text);
    };
    try {
        lap("init"); lap("session", "start", "Check review submission", "--meta", "ticket=T-1");
        fs.writeFileSync(path.join(root, "code.txt"), "first revision\n");
        lap("commit", "code.txt", "-i", "Exercise review status transitions", "-b", "Creates the initial content to review");
        const first = await call("board_review_scope", { ticket: "T-1", session: "S1" });
        const input = { ticket: "T-1", session: "S1", target: first.target, decision: "changes_requested", body: "Reword the first line." };
        await call("board_review_submit", { ...input, session: "S99" }, true);
        await call("board_review_submit", input);
        assert.equal(board.get("T-1").status, "changes_requested");
        const found = await call("board_list", { kind: "ticket", status: "changes_requested" });
        assert.ok(JSON.stringify(found).includes("T-1"));
        await call("board_update", { id: "T-1", status: "doing" });
        fs.writeFileSync(path.join(root, "code.txt"), "revised wording\n");
        lap("commit", "code.txt", "-i", "Address requested review changes", "-b", "Replaces the original line after feedback");
        board.reviewResolve(board.reviewThreads("T-1")[0].id, true, "person");
        const before = fs.readFileSync(board.logPath, "utf8");
        await call("board_review_submit", { ...input, decision: "approved", body: undefined }, true);
        assert.equal(fs.readFileSync(board.logPath, "utf8"), before);
        const fresh = await call("board_review_scope", { ticket: "T-1", session: "S1" });
        await call("board_review_submit", { ...input, target: fresh.target, decision: "approved", body: undefined });
        assert.equal(new Board(root).get("T-1").status, "done");
    } finally {
        if (previous === undefined) delete process.env.LAP_BIN; else process.env.LAP_BIN = previous;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "review-submit-"));
    const board = new Board(root);
    board.create({ kind: "epic", title: "Review outcomes" });
    board.create({ kind: "ticket", epic: "E-1", title: "Requested revision", status: "review" });
    return { root, board };
}

test("change requests persist feedback, exact decision and status in one event", () => {
    const { root, board } = fixture();
    try {
        const before = fs.readFileSync(board.logPath, "utf8");
        board.reviewSubmit("T-1", target, "changes_requested", "person", "Check the boundary condition.");
        const added = fs.readFileSync(board.logPath, "utf8").slice(before.length);
        assert.equal(added.trim().split("\n").length, 1);
        const fresh = new Board(root);
        assert.equal(fresh.get("T-1").status, "changes_requested");
        assert.deepEqual(fresh.reviewDecisions("T-1")[0].target, target);
        assert.equal(fresh.reviewThreads("T-1")[0].comments[0].body, "Check the boundary condition.");
        assert.equal(fresh.reviewThreads("T-1")[0].resolved, false);
        assert.equal(countByStatus([fresh.get("T-1") as Ticket]).changes_requested, 1);
        fs.writeFileSync(board.logPath, before + added.slice(0, added.length / 2));
        assert.equal(new Board(root).get("T-1").status, "review");
        assert.deepEqual(new Board(root).reviewDecisions("T-1"), []);
        assert.deepEqual(new Board(root).reviewThreads("T-1"), []);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("approval closes only with resolved concerns; invalid submissions write nothing", () => {
    const { root, board } = fixture();
    try {
        const before = fs.readFileSync(board.logPath, "utf8");
        assert.throws(() => board.reviewSubmit("T-1", target, "changes_requested", "person"), /describe/);
        assert.throws(() => board.reviewSubmit("T-1", { ...target, path: "one.ts" }, "approved", "person"), /whole/);
        assert.equal(fs.readFileSync(board.logPath, "utf8"), before);
        const thread = board.reviewCreate("T-1", target, "Explain this edit.", "person");
        board.reviewSubmit("T-1", target, "changes_requested", "person");
        assert.throws(() => board.reviewSubmit("T-1", target, "approved", "person"), /resolve/);
        assert.equal(board.get("T-1").status, "changes_requested");
        board.reviewResolve(thread.id, true, "person");
        board.reviewSubmit("T-1", target, "approved", "person");
        assert.equal(new Board(root).get("T-1").status, "done");
        const approved = fs.readFileSync(board.logPath, "utf8");
        board.reviewSubmit("T-1", target, "approved", "person");
        assert.equal(fs.readFileSync(board.logPath, "utf8"), approved);
        board.update("T-1", { status: "review" });
        board.reviewSubmit("T-1", target, "approved", "person");
        assert.equal(board.get("T-1").status, "done");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
