import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import { Board } from "../store";
import { reviewKey, reviewTarget, type ReviewTarget } from "../review";
import { resolveReviewTarget, reviewRange } from "../review-lap";
import { sessionReview } from "../lap";
import { handle } from "../mcp";
import { cliBin, noCli } from "./cli-bin";

const target: ReviewTarget = { kind: "range", from: "a".repeat(64), to: "b".repeat(64), path: "code.c" };
function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "coboard-review-"));
    const board = new Board(root);
    board.create({ kind: "epic", title: "Review work" });
    board.create({ kind: "ticket", epic: "E-1", title: "Review the code" });
    return { root, board };
}

test("targets require immutable hashes and complete historical anchors", () => {
    assert.throws(() => reviewTarget({ ...target, from: "L1" }));
    assert.throws(() => reviewTarget({ ...target, kind: "edit" }));
    assert.throws(() => reviewTarget({ ...target, side: "after", start: 0, end: 2 }));
    assert.throws(() => reviewTarget({ ...target, snapshot: "source code" }));
    assert.equal(reviewKey(target), reviewKey({ ...target, branch: "renamed", path: "other.c" }));
});

test("review discussion replays without snapshots; reads do not write", () => {
    const { root, board } = fixture();
    try {
        const before = fs.readFileSync(board.logPath, "utf8");
        assert.deepEqual(board.reviewThreads("T-1"), []);
        assert.equal(fs.readFileSync(board.logPath, "utf8"), before);
        const t = board.reviewCreate("T-1", target, "Explain this boundary.", "person");
        board.reviewReply(t.id, "Recorded a fix; please review.", "agent");
        board.reviewResolve(t.id, true, "person");
        const fresh = new Board(root).reviewThread(t.id);
        assert.equal(fresh.comments.length, 2);
        assert.equal(fresh.resolved, true);
        assert.deepEqual(fresh.target, target);
        assert.deepEqual(fs.readdirSync(board.dir).sort(), [".gitignore", "log.jsonl"]);
        board.reviewResolve(t.id, false, "person");
        assert.equal(board.reviewThread(t.id).resolved, false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("approval is scoped to exact history, blocked by open threads, and never closes the ticket", () => {
    const { root, board } = fixture();
    try {
        const scope = { ...target, path: undefined };
        const t = board.reviewCreate("T-1", target, "Needs a boundary test.", "person");
        assert.throws(() => board.reviewDecide("T-1", scope, "approved", "person"), /resolve/);
        board.reviewResolve(t.id, true, "person");
        board.reviewDecide("T-1", scope, "approved", "person");
        assert.equal(board.get("T-1").status, "todo");
        assert.notEqual(reviewKey(board.reviewDecisions("T-1")[0].target), reviewKey({ ...scope, to: "c".repeat(64) }));
        const before = fs.readFileSync(board.logPath, "utf8");
        board.reviewDecide("T-1", scope, "approved", "person");
        assert.equal(fs.readFileSync(board.logPath, "utf8"), before);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("independent processes preserve concurrent review writes and unique thread IDs", async () => {
    const { root, board } = fixture();
    try {
        const script = `const {Board}=require(process.argv[1]);const b=new Board(process.argv[2]);b.reviewCreate("T-1",JSON.parse(process.argv[3]),"Concurrent review message.",process.argv[4]);`;
        await Promise.all(Array.from({ length: 4 }, (_, i) => promisify(execFile)(process.execPath,
            ["-e", script, path.resolve(__dirname, "../store.js"), root, JSON.stringify(target), `agent-${i}`])));
        const threads = board.reviewThreads("T-1");
        assert.equal(threads.length, 4);
        assert.equal(new Set(threads.map((t) => t.id)).size, 4);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

const LAP = cliBin("lap");
test("full hashes survive branch adoption and removal without colliding with main IDs", { skip: LAP ? false : noCli("lap") }, async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-branch-")));
    const parent = path.join(root, "main"), branch = path.join(root, "feature");
    fs.mkdirSync(parent);
    const previous = process.env.LAP_BIN;
    process.env.LAP_BIN = LAP;
    const lap = (cwd: string, ...args: string[]) => JSON.parse(execFileSync(LAP, [...args, "--json"], { cwd, encoding: "utf8" }));
    try {
        lap(parent, "init");
        fs.writeFileSync(path.join(parent, "code.c"), "initial code\n");
        for (const f of ["code.c", ".lapignore"]) lap(parent, "commit", f, "--no-session", "-i", "Seed the branch review example", "-b", `Records the original ${f} file`);
        fs.cpSync(parent, branch, { recursive: true });
        lap(branch, "branch", "start", "feature", "--from", parent);
        lap(branch, "session", "start", "Review branch work", "--branch", "feature");
        fs.writeFileSync(path.join(branch, "code.c"), "branch change\n");
        const change = lap(branch, "commit", "code.c", "--branch", "feature", "-i", "Exercise historical review references", "-b", "Changes the branch text before adoption");
        lap(branch, "session", "end");
        const target: ReviewTarget = { kind: "range", from: change.hash, to: change.hash, branch: "feature", path: "code.c" };
        assert.equal((await resolveReviewTarget(parent, target)).ok, true);
        fs.copyFileSync(path.join(branch, "code.c"), path.join(parent, "code.c"));
        lap(parent, "merge", "feature");
        fs.rmSync(branch, { recursive: true, force: true });
        lap(parent, "session", "start", "After branch adoption", "--branch", "main");
        const original = await resolveReviewTarget(parent, target);
        assert.ok(original.ok, original.ok ? "" : original.error);
        assert.equal(original.review?.trajectory[0].hash, change.hash);
        assert.match(original.review?.files[0].diff ?? "", /branch change/);
        const edit = await resolveReviewTarget(parent, { ...target, kind: "edit" });
        assert.ok(edit.ok && edit.edit?.after === "branch change\n");
    } finally {
        if (previous === undefined) delete process.env.LAP_BIN; else process.env.LAP_BIN = previous;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("MCP feedback loop reopens the original diff after later edits, with explicit missing-history results", { skip: LAP ? false : noCli("lap") }, async () => {
    const { root, board } = fixture();
    const previous = process.env.LAP_BIN;
    process.env.LAP_BIN = LAP;
    const lap = (...args: string[]) => JSON.parse(execFileSync(LAP, [...args, "--json"], { cwd: root, encoding: "utf8" }));
    const call = async (name: string, args: Record<string, unknown>, author = "person") => {
        const result = await handle({ id: 1, method: "tools/call", params: { name, arguments: args } }, { cwd: root, author });
        const payload = result!.result as { isError?: boolean; content: { text: string }[] };
        assert.notEqual(payload.isError, true, payload.content[0].text);
        return JSON.parse(payload.content[0].text);
    };
    try {
        lap("init"); lap("session", "start", "Review original changes", "--meta", "ticket=T-1");
        fs.writeFileSync(path.join(root, "code.c"), "original first line\n");
        const first = lap("commit", "code.c", "-i", "Provide an original review example", "-b", "Creates the first historical line for review");
        const scope = await call("board_review_scope", { ticket: "T-1", session: "S1" });
        assert.equal(scope.target.from, first.hash);
        const edit: ReviewTarget = { kind: "edit", from: first.hash, to: first.hash, path: "code.c", side: "after", start: 1, end: 1 };
        const thread = await call("board_review_comment", { ticket: "T-1", target: edit, body: "Explain this line." });
        fs.writeFileSync(path.join(root, "code.c"), "changed after review\n");
        lap("commit", "code.c", "-i", "Respond to the review feedback", "-b", "Replaces the original line with the revised wording");
        await call("board_review_comment", { thread: thread.id, body: "Updated the wording in Lap." }, "agent");
        const old = await call("board_review_get", { thread: thread.id, include_diff: true });
        assert.equal(old.thread.comments[1].author, "agent");
        assert.equal(old.original.edit.after, "original first line\n");
        const range = await resolveReviewTarget(root, scope.target);
        assert.ok(range.ok && range.review?.files[0].diff.includes("original first line"));
        const current = await sessionReview(root, "S1");
        assert.notEqual(reviewKey(reviewRange(current.value!)!), reviewKey(scope.target));
        assert.equal((await resolveReviewTarget(root, { ...edit, from: "f".repeat(64), to: "f".repeat(64) })).ok, false);
        assert.equal((await resolveReviewTarget(root, { ...edit, end: 100 })).ok, false);
        await call("board_review_resolve", { thread: thread.id, resolved: true });
        assert.equal(board.reviewThread(thread.id).resolved, true);
    } finally {
        if (previous === undefined) delete process.env.LAP_BIN; else process.env.LAP_BIN = previous;
        fs.rmSync(root, { recursive: true, force: true });
    }
});
