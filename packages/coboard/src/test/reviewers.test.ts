import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { commandFor, connectors } from "../connectors";
import { DEFAULT_REVIEW_PROMPT } from "../model";
import { inspectAgent } from "../acp";
import { ReviewAgents, type Reviewer } from "../reviewers";

const agent: Reviewer = { name: "One", provider: "Any provider", command: "agent", args: ["--name", "a b"], enabled: true };

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-config-"));
    const root = path.join(dir, "project");
    const user = path.join(dir, "user");
    fs.mkdirSync(user);
    return { root, user, store: new ReviewAgents(root, user) };
}

test("global profiles are read until this project saves its own list, including an empty one", () => {
    const { user, store, root } = fixture();
    assert.equal(store.read().source, "empty");
    const legacy = path.join(user, "reviewers.json");
    fs.writeFileSync(legacy, JSON.stringify([agent]));
    const original = store.read();
    assert.equal(original.source, "legacy");
    const second = { ...agent, enabled: false, name: "Two", prompt: "line one\nline two" };
    const saved = store.save([agent, second], original.revision);
    assert.deepEqual(new ReviewAgents(root, user).read().profiles, [agent, second]);
    assert.equal(saved.source, "project");
    assert.ok(saved.trusted);
    assert.equal(fs.readFileSync(saved.file, "utf8").trim().split("\n").length, 2);
    assert.throws(() => store.save([], original.revision), /changed on disk/);
    assert.deepEqual(store.save([], saved.revision).profiles, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(legacy, "utf8")), [agent]);
});

test("the common prompt is shared, versioned and reset independently of reviewer instructions", () => {
    const { store, user, root } = fixture();
    const profile = { ...agent, prompt: "Check callers" };
    const original = store.save([profile], store.read().revision);
    assert.equal(original.commonPrompt, DEFAULT_REVIEW_PROMPT);
    const custom = store.save([profile], original.revision, "Check types\nThen test.");
    assert.equal(custom.commonPrompt, "Check types\nThen test.");
    assert.equal(custom.profiles[0].prompt, profile.prompt);
    assert.equal(new ReviewAgents(root, user + "-other").read().trusted, false);
    assert.throws(() => store.save([], original.revision, DEFAULT_REVIEW_PROMPT), /changed on disk/);
    assert.throws(() => store.save([], custom.revision, "  "), /common prompt/);
    const reset = store.save([profile], custom.revision, DEFAULT_REVIEW_PROMPT);
    assert.equal(reset.revision, original.revision);
    assert.equal(reset.profiles[0].prompt, profile.prompt);
    assert.equal(store.save([], reset.revision, "Test new code").commonPrompt, "Test new code");
});

test("all built-ins round-trip by ID with no executable, authentication fields or package runner", () => {
    const { store } = fixture();
    const profiles = connectors.map(a => ({ ...a, enabled: true, name: a.label, model: "custom-model", apiKey: "ignored" }));
    const result = store.save(profiles, store.read().revision);
    const lines = fs.readFileSync(result.file, "utf8").trim().split("\n");
    assert.equal(lines.length, connectors.length);
    connectors.forEach((a, i) => {
        assert.deepEqual(JSON.parse(lines[i]), { name: a.label, enabled: true, agent: a.id, model: "custom-model" });
        assert.deepEqual(commandFor(result.profiles[i]), { label: a.label, command: a.command, args: a.args });
    });
    assert.equal(result.trusted, true);
    assert.deepEqual(commandFor(result.profiles.find(p => p.provider === "OpenCode")!).args, ["acp"]);
});

test("old Codex profiles use installed codex-acp even before saving the migration", () => {
    const { store, user } = fixture();
    const old = { ...agent, provider: "OpenAI", command: "npx", args: ["-y", "@agentclientprotocol/codex-acp@2.18.0"] };
    fs.writeFileSync(path.join(user, "reviewers.json"), JSON.stringify([old]));
    const legacy = store.read();
    assert.equal(legacy.profiles[0].command, "codex-acp");
    assert.deepEqual(commandFor(old), { command: "codex-acp", args: [], label: "Codex" });
    const project = store.save(legacy.profiles, legacy.revision);
    assert.equal(JSON.parse(fs.readFileSync(project.file, "utf8")).agent, "codex-acp");
    fs.writeFileSync(project.file, JSON.stringify(old));
    assert.deepEqual(store.read().profiles, legacy.profiles);
    assert.equal(store.read().trusted, false);
});

test("package runners are refused and missing adapters produce installation guidance", async () => {
    for (const command of ["npx", "/usr/bin/uvx", "npx.cmd", "bunx"])
        assert.throws(() => commandFor({ ...agent, command }), /installed ACP executable/);
    const missing = { ...agent, command: path.join(fixture().root, "absent") };
    await assert.rejects(inspectAgent(missing, process.cwd(), new AbortController().signal), /Cannot find .*Install the One ACP adapter/);
});

test("sharing a board does not share launch approval, and external edits need fresh approval", () => {
    const { store, user, root } = fixture();
    const saved = store.save([agent], store.read().revision);
    const other = new ReviewAgents(root, user + "-other");
    assert.equal(other.read().trusted, false);
    assert.equal(other.save([agent], saved.revision).trusted, true);
    fs.writeFileSync(saved.file, JSON.stringify({ ...agent, args: ["different"] }));
    assert.equal(store.read().trusted, false);
    assert.equal(other.read().trusted, false);
    assert.throws(() => store.save([agent], saved.revision), /changed on disk/);
    assert.throws(() => store.save([agent, { ...agent, name: " one " }], store.read().revision), /unique/);
    fs.writeFileSync(saved.file, "{}\ninvalid");
    assert.throws(() => store.read(), /line 2/);
});

test("default discovery uses session/options without opening an advertised preview session", async () => {
    const adapter = `
        require("node:readline").createInterface({input:process.stdin}).on("line", line => {
            const { id, method, params } = JSON.parse(line);
            const send = result => console.log(JSON.stringify({ jsonrpc:"2.0", id, result }));
            if (method === "initialize") send({protocolVersion:1,agentCapabilities:{sessionCapabilities:{options:{}}}});
            else if (method === "session/options" && params.cwd && !params.mcpServers)
                send({configOptions:[{id:"model",options:[{name:"Preview",value:"p"}]}]});
            else process.exit(1);
        });
    `;
    const profile = { ...agent, command: process.execPath, args: ["-e", adapter] };
    const result = await inspectAgent(profile, process.cwd(), new AbortController().signal);
    assert.deepEqual(result, { models: [{name:"Preview",value:"p"}], efforts: [] });
});

test("connection test discovers grouped models and model-specific effort without sending a prompt", async () => {
    const adapter = `
        require("node:readline").createInterface({input:process.stdin}).on("line", line => {
            const { id, method, params } = JSON.parse(line);
            const send = result => console.log(JSON.stringify({ jsonrpc:"2.0", id, result }));
            const models = { id:"agent-model", category:"model", currentValue:"a",
                options:[{group:"group",options:[{name:"Beta",value:"b"}]}] };
            if (method === "initialize") send({protocolVersion:1});
            else if (method === "session/new") send({sessionId:"s",configOptions:[models]});
            else if (method === "session/set_config_option" && params.configId === "agent-model")
                send({configOptions:[{...models,currentValue:params.value},
                    {id:"effort",category:"thought_level",currentValue:"high",options:[{value:"high",name:"High"}]}]});
            else process.exit(1);
        });
    `;
    const profile = { ...agent, command: process.execPath, args: ["-e", adapter], model: "b" };
    const result = await inspectAgent(profile, process.cwd(), new AbortController().signal);
    assert.deepEqual(result, { models: [{ name: "Beta", value: "b" }], efforts: [{ name: "High", value: "high" }] });
});
