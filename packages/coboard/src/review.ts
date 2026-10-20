import type { Comment } from "./model";

/** Inclusive full-hash boundaries. An edit has equal boundaries. Lines are
 * one-based in the historical before/after file, never in today's file. */
export interface ReviewTarget {
    readonly kind: "edit" | "range";
    readonly from: string;
    readonly to: string;
    readonly branch?: string;
    readonly path?: string;
    readonly side?: "before" | "after";
    readonly start?: number;
    readonly end?: number;
}

export interface ReviewThread {
    readonly id: string;
    readonly ticket: string;
    readonly target: ReviewTarget;
    readonly comments: readonly Comment[];
    readonly resolved: boolean;
    readonly updated: string;
}

export interface ReviewDecision {
    readonly ticket: string;
    readonly target: ReviewTarget;
    readonly author: string;
    readonly at: string;
    readonly decision: "reviewed" | "approved" | "changes_requested";
    readonly ticketStatus?: "done" | "changes_requested";
}

export interface ReviewState {
    threads: Map<string, ReviewThread>;
    decisions: ReviewDecision[];
    next: number;
}

export function emptyReviews(): ReviewState {
    return { threads: new Map(), decisions: [], next: 1 };
}

export class ReviewError extends Error {
    readonly code = "invalid";
}

export function reviewText(value: unknown, name: string, max = 20000): string {
    if (typeof value !== "string" || !value.trim() || value.length > max) {
        throw new ReviewError(`${name} must be nonempty text of at most ${max} characters`);
    }
    return value.trim();
}

export function reviewTarget(value: unknown): ReviewTarget {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReviewError("a review target is required");
    const t = value as Record<string, unknown>;
    const keys = ["kind", "from", "to", "branch", "path", "side", "start", "end"];
    if (Object.keys(t).some((k) => !keys.includes(k))) throw new ReviewError("unknown review target field");
    if (t.kind !== "edit" && t.kind !== "range") throw new ReviewError("target kind must be edit or range");
    for (const k of ["from", "to"]) {
        if (typeof t[k] !== "string" || !/^[a-f0-9]{64}$/.test(t[k] as string)) throw new ReviewError(`${k} must be a full Lap hash`);
    }
    if (t.kind === "edit" && t.from !== t.to) throw new ReviewError("an edit has equal from and to hashes");
    const out: ReviewTarget = { kind: t.kind, from: t.from as string, to: t.to as string };
    const extra: Record<string, unknown> = {};
    for (const k of ["branch", "path"]) {
        if (t[k] !== undefined) extra[k] = reviewText(t[k], k, 4096);
    }
    if (t.side !== undefined || t.start !== undefined || t.end !== undefined) {
        if (!extra.path || (t.side !== "before" && t.side !== "after") ||
            !Number.isSafeInteger(t.start) || !Number.isSafeInteger(t.end) ||
            (t.start as number) < 1 || (t.end as number) < (t.start as number)) {
            throw new ReviewError("a line anchor needs path, before/after side and an inclusive positive start/end range");
        }
        Object.assign(extra, { side: t.side, start: t.start, end: t.end });
    }
    return { ...out, ...extra };
}

/** Branch is a lookup hint, not identity; full hashes identify the history.
 * Comparing a review ignores its optional file/line anchor. */
export function reviewKey(target: ReviewTarget): string {
    return `${target.kind}:${target.from}:${target.to}`;
}

export function applyReviewEvent(state: ReviewState, rec: Record<string, unknown>): void {
    if (rec.op === "review_thread") {
        const thread = rec.thread as ReviewThread;
        if (!thread || !/^RT-[1-9][0-9]*$/.test(thread.id)) return;
        state.threads.set(thread.id, thread);
        state.next = Math.max(state.next, Number(thread.id.slice(3)) + 1);
    } else if (rec.op === "review_reply" || rec.op === "review_resolve") {
        const thread = state.threads.get(String(rec.id));
        if (!thread) return;
        state.threads.set(thread.id, rec.op === "review_reply"
            ? { ...thread, comments: [...thread.comments, rec.comment as Comment], updated: String(rec.at) }
            : { ...thread, resolved: rec.resolved === true, updated: String(rec.at) });
    } else if (rec.op === "review_decision" || rec.op === "review_submit") {
        state.decisions.push(rec.decision as ReviewDecision);
        if (rec.op === "review_submit" && rec.thread) applyReviewEvent(state, { op: "review_thread", thread: rec.thread });
    }
}
