import * as assert from "node:assert/strict";
import { test } from "node:test";
import { connectorFor, connectors as presets } from "coboard/model";
import { builtins } from "../reviewer-presets";

test("only exact installed commands map to a built-in agent", () => {
    for (const preset of presets) {
        const profile = { ...preset, name: "test", enabled: true };
        assert.equal(connectorFor(profile)?.id, preset.id);
        assert.ok(!connectorFor({ ...profile, args: [...profile.args, "--custom"] }));
        assert.ok(!connectorFor({ ...profile, command: "/custom" }));
    }
});

test("offline effort choices follow the model and never leak to unknown agents", () => {
    const choices = (model: string, provider = "OpenAI") =>
        builtins({ ...presets[0], name: "test", enabled: true, model, provider }).efforts.map(e => e.value);
    assert.ok(choices("gpt-6.3-astra").includes("persistent"));
    assert.ok(!choices("gpt-6.2-sol").includes("persistent"));
    assert.ok(!choices("gpt-6-luna").includes("ultra"));
    assert.deepEqual(choices("custom"), []);
    assert.deepEqual(choices("gpt-6.3-astra", "Local"), []);
});
