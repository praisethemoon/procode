import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { createServer } from "../codereview";
import { handle, reminder } from "../mcp";
import { Board } from "../store";
import type { Ticket } from "../model";

const adapter = `
const send = msg => console.log(JSON.stringify({jsonrpc:"2.0", ...msg}));
let directory, promptId;
const configOptions = [{id:"m", category:"model", currentValue:"default"}];
require("readline").createInterface({input:process.stdin}).on("line", line => {
    const {id,method,params} = JSON.parse(line);
    if (method === "initialize") send({id,result:{protocolVersion:1}});
    if (method === "session/new") {
        directory = params.cwd;
        send({id,result:{sessionId:"s",configOptions}});
    }
    if (method === "session/set_config_option") {
        configOptions[0].currentValue = params.value;
        send({id,result:{configOptions}});
    }
    if (id === "permission" && !method) {
        const result = JSON.parse(line).result;
        if (result.outcome.outcome !== "cancelled") process.exit(1);
        const text = JSON.stringify({verdict:"approved", report:"Static only. Execution blocked.",
            findings:[{severity:"suggestion",verification:"suspected",description:"Check the boundary"}]});
        send({method:"session/update",params:{sessionId:"s",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
        send({id:promptId,result:{stopReason:"end_turn"}});
    }
    if (method === "session/prompt") {
        if (process.argv[1] === "restricted") {
            if (!params.prompt[0].text.includes("still return the report")) process.exit(1);
            promptId = id;
            return send({method:"session/request_permission",id:"permission",params:{sessionId:"s"}});
        }
        if (configOptions[0].currentValue !== "test" || !params.prompt[0].text.includes("new behavior")) process.exit(1);
        let text = JSON.stringify({verdict:process.argv[1], report:"Report", findings:[]});
        if (process.argv[1] === "probe" || process.argv[1] === "broken") {
            const fs = require("node:fs");
            const prompt = params.prompt[0].text;
            const context = JSON.parse(prompt.split("\\n").at(-1));
            const initial = fs.readdirSync(".");
            fs.writeFileSync("result.txt", "scratch only", {flag:"wx"});
            let blocked = false;
            if (process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec")) {
                try { fs.writeFileSync(context.worktree + "/forbidden", "denied"); }
                catch (e) { blocked = e.code === "EPERM" || e.code === "EACCES"; }
            }
            const data = {directory, cwd:process.cwd(), initial, blocked,
                temp:[process.env.TMPDIR,process.env.TEMP,process.env.TMP], context, prompt};
            text = process.argv[1] === "broken" ? directory : JSON.stringify({verdict:"approved",report:JSON.stringify(data),
                findings:[{severity:"minor",verification:"reproduced",description:"A measured issue"}]});
        }
        if (params.prompt[0].text.includes("Checking the cache.")) process.exit(1);
        const chunks = process.argv[1].startsWith("[") ? JSON.parse(process.argv[1]) : [[text.slice(0,10)], [text.slice(10)]];
        for (const [part,messageId,sessionUpdate="agent_message_chunk"] of chunks)
            send({method:"session/update",params:{sessionId:"s",update:{sessionUpdate,messageId,content:{type:"text",text:part}}}});
        send({id,result:{stopReason:"end_turn"}});
    }
});
`;

function fixture(...votes: string[]) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "review-test-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    git("init", "-q");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "base", "--allow-empty");
    fs.writeFileSync(path.join(cwd, "feature"), "new behavior");
    git("add", "feature");
    const board = new Board(cwd);
    const server = createServer(() => ({
        commonPrompt: "Shared instructions",
        profiles: votes.map((vote, i) => ({ name: "Agent " + i, provider: "test", enabled: true,
            command: process.execPath, args: ["-e", adapter, vote], model: "test", prompt: "Personal " + i })),
    }));
    const call = async (name: string, args: object) => {
        const response = await handle({ id: 1, method: "tools/call", params: { name, arguments: args } },
            { cwd, author: "test" }, name.startsWith("review_") ? server : undefined);
        const result = response!.result as { content: { text: string }[]; isError?: boolean };
        const text = result.content.map(part => part.text).join("\n");
        if (result.isError) throw new Error(text);
        return text;
    };
    const start = async (args: object) => {
        const { id, questions } = JSON.parse(await call("review_request", args));
        await assert.rejects(call("review_submit", { id, answers: [], ready: true }), /every question/);
        await call("review_submit", { id, answers: questions.map(() => "checked"), ready: true });
        return id;
    };
    function ticket() {
        board.create({ kind: "epic", title: "Test" });
        board.create({ kind: "ticket", title: "Test", epic: "E-1", category: "BUG", reviewRequired: true, acceptanceCriteria: ["Works"] });
        return { ticket: "T-1" };
    }
    return { board, call, start, ticket, cwd };
}

test("a reviewer can deliver a static finding after a denied permission request", async () => {
    const { board, call, ticket, start } = fixture("restricted");
    await call("review_get", { id: await start(ticket()) });
    const report = (board.get("T-1") as Ticket).codeReviews![0].reports[0];
    assert.equal(report.report, "Static only. Execution blocked.");
    assert.equal(report.findings[0].verification, "suspected");
});

test("parallel reviewers get separate empty scratch directories and scoped instructions", async () => {
    const { board, call, ticket, start, cwd } = fixture("probe", "probe", "broken");
    const worktree = path.join(cwd, "branch");
    execFileSync("git", ["worktree", "add", "--detach", worktree], { cwd });
    fs.writeFileSync(path.join(worktree, "change"), "new behavior");
    const id = await start({ ...ticket(), worktree, include: ["change"] });
    await call("review_get", { id });
    const session = (board.get("T-1") as Ticket).codeReviews![0];
    const directories = new Set<string>();
    for (const [i, report] of session.reports.slice(0, 2).entries()) {
        assert.equal(report.verdict, "approved", report.report);
        assert.equal(report.findings[0].verification, "reproduced");
        const data = JSON.parse(report.report);
        assert.deepEqual(data.initial, []);
        assert.deepEqual(data.temp, Array(3).fill(data.directory));
        assert.equal(path.basename(data.cwd), path.basename(data.directory));
        assert.equal(data.context.repository, fs.realpathSync(cwd));
        assert.equal(data.context.worktree, fs.realpathSync(worktree));
        assert.equal(data.context.base, session.base);
        assert.ok(data.prompt.startsWith("Shared instructions\n\nPersonal " + i));
        assert.ok(!data.prompt.includes("Personal " + (1 - i)));
        assert.ok(data.prompt.includes(JSON.stringify(data.directory)));
        if (process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec")) assert.ok(data.blocked);
        directories.add(data.directory);
    }
    const failure = session.reports[2];
    assert.equal(failure.verdict, "failed");
    assert.ok(failure.extraLogs);
    directories.add(failure.extraLogs);
    assert.equal(directories.size, 3);
    for (const dir of directories) {
        if (process.platform !== "win32") assert.ok(dir.startsWith("/tmp/procode-audit-"));
        assert.ok(!fs.existsSync(path.dirname(dir)));
    }
    assert.ok(!fs.existsSync(path.join(worktree, "forbidden")));
    assert.equal(session.outcome, "incomplete");
});

test("review requests accept large tracked diffs, new files and guidelines but reject oversized files", async () => {
    const { cwd, call } = fixture("approved");
    fs.writeFileSync(path.join(cwd, "feature"), "a".repeat(2_100_000));
    fs.writeFileSync(path.join(cwd, "ENGINEERING.md"), "b".repeat(510_000));
    const file = path.join(cwd, "new.txt");
    fs.writeFileSync(file, "c".repeat(510_000));
    const args = { description: "large review", include: ["new.txt"] };
    const request = JSON.parse(await call("review_request", args));
    assert.equal(request.hasChanges, true);
    await call("review_cancel", { id: request.id });
    fs.truncateSync(file, 50_000_001);
    await assert.rejects(call("review_request", args), /exceeds 50 MB/);
});

test("all completion paths check review before side effects, editor force is explicit", async () => {
    const { board, ticket, call } = fixture();
    ticket();
    const before = fs.readFileSync(board.logPath, "utf8");
    assert.throws(() => board.update("T-1", { status: " DONE " }), /requires an approved/);
    await assert.rejects(call("ticket_finish", { ticket: "T-1", done: "Done", subject: "Test" }), /review_required/);
    await assert.rejects(call("board_update", { id: "T-1", reviewRequired: false }), /only the user/);
    await assert.rejects(call("board_update", { id: "T-1", status: "done", force: true }), /force/);
    assert.equal(fs.readFileSync(board.logPath, "utf8"), before);
    assert.equal(board.update("T-1", { status: "done" }, true).status, "done");
});

test("one session groups multiple streamed reports, with verification advice only on the wire", async () => {
    const { board, ticket, call, start } = fixture("approved", "changes_requested");
    const id = await start(ticket());
    const response = await call("review_get", { id });
    assert.ok(response.endsWith(reminder));
    assert.ok((await call("board_get", { id: "T-1" })).endsWith(reminder));
    assert.equal(board.get("T-1").status, "changes_requested");
    board.update("T-1", { priority: "urgent" });
    const saved = new Board(board.root).get("T-1") as Ticket;
    assert.equal(saved.codeReviews?.length, 1);
    assert.equal(saved.codeReviews?.[0].reports.length, 2);
    assert.equal(saved.codeReviews?.[0].reflection.length, 5);
    assert.ok(!fs.readFileSync(board.logPath, "utf8").includes(reminder));
    assert.throws(() => board.update("T-1", { status: "done" }), /requires an approved/);
});

test("visible progress stays in the reviewer tab, outside the verdict and later prompts", async () => {
    const raw = JSON.stringify({ verdict: "approved", report: 'Found "}" and { plus a trailing slash \\', findings: [] });
    const chunks = JSON.stringify([
        ["Checking the cache.", "a"], ["hidden thought", "a", "agent_thought_chunk"],
        ["tool payload", "a", "tool_call"], ["Checking regressions.", "b"],
        ["```json\n" + raw.slice(0, 12), "c"], [raw.slice(12) + "\n```", "c"],
    ]);
    const { board, call, start, ticket } = fixture(chunks, "approved");
    const args = ticket();
    for (let i = 0; i < 2; i++) {
        const response = await call("review_get", { id: await start(args) });
        assert.match(response, /Checking the cache/);
        const session = (new Board(board.root).get("T-1") as Ticket).codeReviews!.at(-1)!;
        assert.equal(session.outcome, "approved");
        assert.equal(session.reports[0].report, JSON.parse(raw).report);
        assert.equal(session.reports[0].extraLogs, "Checking the cache.\n\nChecking regressions.");
        assert.ok(!("extraLogs" in session.reports[1]));
    }
    assert.doesNotMatch(fs.readFileSync(board.logPath, "utf8"), /hidden thought|tool payload/);
});

test("without message IDs only the terminal report counts, including blocking findings", async () => {
    const earlier = JSON.stringify({ verdict: "approved", report: "Draft", findings: [] });
    const final = JSON.stringify({ verdict: "approved", report: "Final", findings: [{ severity: "major", description: "Broken" }] });
    const { board, call, start, ticket } = fixture(JSON.stringify([[earlier], ["Still checking."], [final]]));
    await call("review_get", { id: await start(ticket()) });
    const session = (board.get("T-1") as Ticket).codeReviews![0];
    assert.equal(session.outcome, "changes_requested");
    assert.equal(session.reports[0].report, "Final");
    assert.equal(session.reports[0].extraLogs, earlier + "Still checking.");
});

test("a broken final message keeps the raw reply and never promotes an earlier approval", async () => {
    const earlier = JSON.stringify({ verdict: "approved", report: "Draft", findings: [] });
    const { board, call, start, ticket } = fixture(JSON.stringify([[earlier, "a"], ["{invalid}", "b"]]));
    await call("review_get", { id: await start(ticket()) });
    const session = (board.get("T-1") as Ticket).codeReviews![0];
    assert.equal(session.outcome, "incomplete");
    assert.equal(session.reports[0].verdict, "failed");
    assert.equal(session.reports[0].extraLogs, earlier + "\n\n{invalid}");
    assert.throws(() => board.update("T-1", { status: "done" }), /requires an approved/);
});

test("approval permits closing, but a new review on changed code must finish first", async () => {
    const { board, ticket, call, start, cwd } = fixture("approved");
    const args = ticket();
    await call("review_get", { id: await start(args) });
    assert.throws(() => board.update("T-1", { status: "done", description: "different" }), /requires an approved/);
    assert.equal(board.update("T-1", { status: "done" }).status, "done");
    board.update("T-1", { status: "doing" });
    assert.throws(() => board.update("T-1", { status: "done" }), /requires an approved/);
    const id = await start(args);
    assert.throws(() => board.update("T-1", { status: "done" }), /requires an approved/);
    fs.appendFileSync(path.join(cwd, "feature"), "changed");
    assert.match(await call("review_get", { id }), /outdated/);
});

test("review a new file from a linked worktree against the main ticket without Lap", async () => {
    const { board, cwd, ticket, start, call } = fixture("approved");
    const worktree = path.join(cwd, "branch");
    execFileSync("git", ["worktree", "add", "--detach", worktree], { cwd });
    fs.writeFileSync(path.join(worktree, "change"), "new behavior");
    const id = await start({ ...ticket(), worktree, include: ["change"] });
    await call("review_get", { id });
    assert.equal((board.get("T-1") as Ticket).codeReviews?.[0].outcome, "approved");
    assert.equal(new Board(worktree).exists(), false);
});

test("cancelled review never permits completion", async () => {
    const { board, ticket, start, call } = fixture("approved");
    const id = await start(ticket());
    await call("review_cancel", { id });
    assert.match(await call("review_get", { id }), /incomplete/);
    assert.throws(() => board.update("T-1", { status: "done" }), /requires an approved/);
});

test("standalone review with malformed verdict remains incomplete and creates no board", async () => {
    const { board, call, start } = fixture("unknown");
    const id = await start({ description: "standalone" });
    assert.match(await call("review_get", { id }), /incomplete/);
    assert.equal(board.exists(), false);
});
