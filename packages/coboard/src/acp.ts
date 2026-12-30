import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { commandFor, connectorFor } from "./connectors";
import type { Reviewer } from "./reviewers";
import type { AgentReport } from "./model";

// Some adapters stream narration and the final response under one message ID.
// Walk backwards from the end so braces in prose cannot hide the final object.
// Never fall back to an earlier verdict when the last response is incomplete.
function finalObject(text: string): number {
    if (!text.endsWith("}")) throw new Error("Missing final JSON review");
    let depth = 0, quoted = false;
    for (let i = text.length - 1; i >= 0; i--) {
        if (text[i] === '"') {
            let j = i;
            while (text[j - 1] === "\\") j--;
            if ((i - j) % 2 === 0) quoted = !quoted;
        } else if (!quoted) {
            if (text[i] === "}") depth++;
            if (text[i] === "{" && --depth === 0) return i;
        }
    }
    throw new Error("Incomplete JSON review");
}

function decode(output: string, lastMessage = 0): Pick<AgentReport, "verdict" | "report" | "findings" | "extraLogs"> {
    const end = output.trimEnd();
    const fenced = end.endsWith("\x60\x60\x60");
    const text = fenced ? end.slice(0, -3).trimEnd() : end;
    const start = lastMessage + finalObject(text.slice(lastMessage));
    let prefix = text.slice(0, start).trimEnd();
    if (fenced) {
        const opening = /\x60{3}(?:json)?$/i.exec(prefix);
        if (!opening) throw new Error("Invalid JSON review fence");
        prefix = prefix.slice(0, opening.index).trimEnd();
    }
    const { verdict, report, findings } = JSON.parse(text.slice(start));
    if (!["approved", "changes_requested"].includes(verdict) || typeof report !== "string" || !report.trim() ||
        !Array.isArray(findings)) throw new Error("Invalid review report");
    const checked = findings.map(({ severity, description, file, line }) => {
        if (!["blocker", "major", "minor", "suggestion"].includes(severity) ||
            typeof description !== "string" || !description.trim() || (file !== undefined && typeof file !== "string") ||
            (line !== undefined && (!Number.isSafeInteger(line) || line < 1))) throw new Error("Invalid finding");
        return { severity, description, file, line };
    });
    const blocking = checked.some(f => f.severity === "major" || f.severity === "blocker");
    return { verdict: blocking ? "changes_requested" : verdict, report, findings: checked, ...(prefix ? { extraLogs: prefix } : {}) };
}

export async function review(profile: Reviewer, cwd: string, prompt: string, signal: AbortSignal): Promise<AgentReport> {
    const { name, provider, model, effort } = profile;
    const identity = { name, provider, model, effort, started: new Date().toISOString() };
    let output = "", lastMessage = 0, messageId: string | undefined;
    try {
        await turn(profile, cwd, signal, prompt, (text, id) => {
            if (!text) return;
            if (id && id !== messageId) {
                const separator = output ? "\n\n" : "";
                lastMessage = output.length + separator.length;
                messageId = id;
                text = separator + text;
            }
            const remaining = 200_000 - output.length;
            output += text.slice(0, remaining);
            if (text.length > remaining) throw new Error("Review report too large");
        });
        return { ...identity, ...decode(output, lastMessage), finished: new Date().toISOString() };
    } catch (error) {
        return { ...identity, finished: new Date().toISOString(), verdict: "failed", findings: [],
            report: error instanceof SyntaxError ? "Invalid JSON review" : (error as Error).message.slice(0, 500),
            ...(output ? { extraLogs: output } : {}) };
    }
}

interface Choice { value: string; name: string }
interface Option {
    id: string;
    category?: string;
    currentValue: string;
    options?: (Choice | { options: Choice[] })[];
}
interface Result {
    protocolVersion?: number;
    agentCapabilities?: { sessionCapabilities?: { options?: object } };
    sessionId?: string;
    configOptions?: Option[];
    models?: { currentModelId: string; availableModels: { modelId: string; name: string }[] };
    stopReason?: string;
}

function optionFor(state: Result, category: string) {
    return state.configOptions?.find(o => o.category === category || o.id === category);
}

function choices(state: Result, category: string) {
    return optionFor(state, category)?.options?.flatMap(o => "options" in o ? o.options : [o]) ?? [];
}

export async function inspectAgent(profile: Reviewer, cwd: string, signal: AbortSignal) {
    const { state } = await turn(profile, cwd, signal);
    const models = choices(state, "model");
    return {
        models: models.length ? models : state.models?.availableModels.map(m => ({ name: m.name, value: m.modelId })) ?? [],
        efforts: choices(state, "thought_level"),
    };
}

// Probes stop after opening a session. Only one outbound call is pending at a time.
async function turn(profile: Reviewer, cwd: string, signal: AbortSignal, prompt?: string, onText?: (text: string, id?: string) => void) {
    signal.throwIfAborted();
    const launch = commandFor(profile);
    const child = spawn(launch.command, launch.args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let sequence = 0, sessionId: string | undefined;
    let resolve: (value: Result) => void, reject: (error: Error) => void;
    const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    function call(method: string, params: object) {
        return new Promise<Result>((ok, fail) => {
            resolve = ok;
            reject = fail;
            send({ id: ++sequence, method, params });
        });
    }
    const abort = () => reject(new Error("Review cancelled"));
    signal.addEventListener("abort", abort);
    const timer = setTimeout(() => reject(new Error("Reviewer timed out")), prompt === undefined ? 30_000 : 15 * 60_000);
    child.once("error", (e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") return reject(e);
        const help = connectorFor(profile)?.signIn ?? "";
        reject(new Error(`Cannot find ${launch.command}. Install the ${launch.label} ACP adapter on PATH. ${help}`.trim()));
    });
    child.stdin.on("error", e => reject(e));
    child.once("close", () => reject(new Error("ACP adapter closed before completing the review")));
    lines.on("line", line => {
        try {
            const msg = JSON.parse(line);
            if (msg.method && msg.id !== undefined) {
                if (msg.method === "session/request_permission") send({ id: msg.id, result: { outcome: { outcome: "cancelled" } } });
                else send({ id: msg.id, error: { code: -32601, message: "Client tools disabled" } });
            } else if (msg.method === "session/update" && msg.params.sessionId === sessionId) {
                const u = msg.params.update;
                if (u.sessionUpdate === "agent_message_chunk" && u.content.type === "text" && typeof u.content.text === "string")
                    onText?.(u.content.text, u.messageId);
            } else if (!msg.method && msg.id === sequence) {
                if (msg.error) reject(new Error(msg.error.message));
                else resolve(msg.result);
            }
        } catch (error) { reject(error instanceof SyntaxError ? new Error("Invalid ACP response") : error as Error); }
    });
    try {
        const init = await call("initialize", { protocolVersion: 1, clientCapabilities: {} });
        if (init.protocolVersion !== 1) throw new Error("ACP v1 required");
        if (prompt === undefined && !profile.model && !profile.effort && init.agentCapabilities?.sessionCapabilities?.options) {
            const state = await call("session/options", { cwd });
            return { state };
        }
        let state = await call("session/new", { cwd, mcpServers: [] });
        sessionId = state.sessionId;
        if (!sessionId) throw new Error("Missing ACP session");
        for (const [category, value] of [["model", profile.model], ["thought_level", profile.effort]] as const) {
            if (!value) continue;
            const option = optionFor(state, category);
            if (!option && category === "model" && state.models) {
                if (state.models.currentModelId !== value) await call("session/set_model", { sessionId, modelId: value });
                continue;
            }
            if (!option) throw new Error("Adapter does not advertise " + category);
            if (option.currentValue !== value) {
                state = await call("session/set_config_option", { sessionId, configId: option.id, value });
                if (!state.configOptions?.some(o => o.id === option.id && o.currentValue === value))
                    throw new Error("Adapter did not apply " + category);
            }
        }
        if (prompt === undefined) return { state };
        const result = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt + "\n" + (profile.prompt ?? "") }] });
        if (result.stopReason !== "end_turn") throw new Error("Incomplete review: " + result.stopReason);
        return { state };
    } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        lines.close();
        child.stdin.end();
        child.kill();
        const force = setTimeout(() => child.kill("SIGKILL"), 2000);
        force.unref();
        child.once("close", () => clearTimeout(force));
    }
}
