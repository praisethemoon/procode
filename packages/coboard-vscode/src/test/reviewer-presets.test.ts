import * as assert from "node:assert/strict";
import { test } from "node:test";
import { builtins, matchesPreset, presets } from "../reviewer-presets";

test("preset commands are exact, and edited arguments surface the advanced controls", () => {
    for (const preset of presets) {
        const profile = { ...preset, name: "test", enabled: true };
        assert.ok(matchesPreset(profile));
        assert.ok(!matchesPreset({ ...profile, args: [...profile.args, "--custom"] }));
        assert.ok(!matchesPreset({ ...profile, command: "/custom" }));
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
