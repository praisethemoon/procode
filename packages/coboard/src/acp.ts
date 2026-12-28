import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Reviewer } from "./reviewers";
import type { AgentReport } from "./model";

function decode(text: string): Pick<AgentReport, "verdict" | "report" | "findings"> {
    const { verdict, report, findings } = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ""));
    if (!["approved", "changes_requested"].includes(verdict) || typeof report !== "string" || !report.trim() ||
        !Array.isArray(findings)) throw new Error("Invalid review report");
    const checked = findings.map(({ severity, description, file, line }) => {
        if (!["blocker", "major", "minor", "suggestion"].includes(severity) ||
            typeof description !== "string" || !description.trim() || (file !== undefined && typeof file !== "string") ||
            (line !== undefined && (!Number.isSafeInteger(line) || line < 1))) throw new Error("Invalid finding");
        return { severity, description, file, line };
    });
    const blocking = checked.some(f => f.severity === "major" || f.severity === "blocker");
    return { verdict: blocking ? "changes_requested" : verdict, report, findings: checked };
}

export async function review(profile: Reviewer, cwd: string, prompt: string, signal: AbortSignal): Promise<AgentReport> {
    const { name, provider, model, effort } = profile;
    const identity = { name, provider, model, effort, started: new Date().toISOString() };
    try {
        const output = await turn(profile, cwd, prompt, signal);
        return { ...identity, ...decode(output), finished: new Date().toISOString() };
    } catch (error) {
        return { ...identity, finished: new Date().toISOString(), verdict: "failed", findings: [],
            report: (error as Error).message.slice(0, 500) };
    }
}

interface Option { id: string; category?: string; currentValue: string }
interface Result { protocolVersion?: number; sessionId?: string; configOptions?: Option[]; stopReason?: string }

// One process, one session, one prompt. Only one outbound call is pending at a time.
async function turn(profile: Reviewer, cwd: string, prompt: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const child = spawn(profile.command, profile.args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let sequence = 0, output = "", sessionId: string | undefined;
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
    const timer = setTimeout(() => reject(new Error("Reviewer timed out")), 15 * 60_000);
    child.once("error", e => reject(e));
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
                if (u.sessionUpdate === "agent_message_chunk" && u.content.type === "text") output += u.content.text;
                if (output.length > 200_000) reject(new Error("Review report too large"));
            } else if (!msg.method && msg.id === sequence) {
                if (msg.error) reject(new Error(msg.error.message));
                else resolve(msg.result);
            }
        } catch { reject(new Error("Invalid ACP response")); }
    });
    try {
        const init = await call("initialize", { protocolVersion: 1, clientCapabilities: {} });
        if (init.protocolVersion !== 1) throw new Error("ACP v1 required");
        let state = await call("session/new", { cwd, mcpServers: [] });
        sessionId = state.sessionId;
        if (!sessionId) throw new Error("Missing ACP session");
        for (const [category, value] of [["model", profile.model], ["thought_level", profile.effort]]) {
            if (!value) continue;
            const option = state.configOptions?.find(o => o.category === category || o.id === category);
            if (!option) throw new Error("Adapter does not advertise " + category);
            if (option.currentValue !== value) {
                state = await call("session/set_config_option", { sessionId, configId: option.id, value });
                if (!state.configOptions?.some(o => o.id === option.id && o.currentValue === value))
                    throw new Error("Adapter did not apply " + category);
            }
        }
        const result = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt + "\n" + (profile.prompt ?? "") }] });
        if (result.stopReason !== "end_turn") throw new Error("Incomplete review: " + result.stopReason);
        return output;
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
