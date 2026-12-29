import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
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
