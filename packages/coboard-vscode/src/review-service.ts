import { Board, BoardError, resolveReviewTarget, reviewRange, sessionReview, submitSessionReview } from "coboard";
import { reviewKey, reviewTarget, type ReviewTarget } from "coboard/review";
import type { ReviewAction } from "./protocol";

export interface ReviewContext {
    readonly session: string;
    readonly ticket: string | null;
    readonly branch?: string;
}

export async function readReview(board: Board, of: ReviewContext) {
    const r = await sessionReview(board.root, of.session, of.branch);
    return {
        review: r.value, error: r.error,
        target: r.value ? reviewRange(r.value, of.branch) : null,
        threads: of.ticket ? board.reviewThreads(of.ticket) : [],
        decisions: of.ticket ? board.reviewDecisions(of.ticket) : [],
        ticketStatus: of.ticket ? board.get(of.ticket).status : undefined,
    };
}

export function threadForReview(board: Board, of: ReviewContext, id: string) {
    const thread = board.reviewThread(id);
    if (!of.ticket || thread.ticket !== of.ticket) throw new BoardError("invalid", "thread does not belong to this review's ticket");
    return thread;
}

/* Every write uses the same board methods as MCP. Scope validation is on
 * the host: a stale tab cannot accidentally approve freshly arrived edits. */
export async function actOnReview(board: Board, of: ReviewContext, action: ReviewAction, author: string): Promise<void> {
    if (!of.ticket) throw new BoardError("invalid", "open this review from a ticket to leave feedback");
    if (action.kind === "submit") {
        await submitSessionReview(board, { ...action, ticket: of.ticket, session: of.session, branch: of.branch }, author);
        return;
    }
    if (action.kind === "reply" || action.kind === "resolve") {
        threadForReview(board, of, action.thread);
        if (action.kind === "reply") board.reviewReply(action.thread, action.body, author);
        else board.reviewResolve(action.thread, action.resolved, author);
        return;
    }
    if (action.kind !== "comment" && action.kind !== "decide") throw new BoardError("invalid", "unknown review action");
    const target = reviewTarget(action.target);
    const current = await readReview(board, of);
    if (!current.review || !current.target) throw new BoardError("invalid", current.error ?? "no recorded edits to review");
    const steps = current.review.trajectory;
    const start = steps.findIndex((s) => s.hash === target.from);
    const end = steps.findIndex((s) => s.hash === target.to);
    if (start < 0 || end < start) throw new BoardError("invalid", "target is outside this session; refresh the review");
    if (action.kind === "decide") {
        const expected = target.path ? fileScope(current.target, steps.filter((s) => s.file === target.path).map((s) => s.hash), target.path) : current.target;
        if (!expected || reviewKey(expected) !== reviewKey(target) || target.side !== undefined) {
            throw new BoardError("invalid", "recorded changes arrived; refresh and review them before deciding");
        }
    }
    const original = await resolveReviewTarget(board.root, target);
    if (!original.ok) throw new BoardError("invalid", original.error);
    if (action.kind === "comment") board.reviewCreate(of.ticket, target, action.body, author);
    else board.reviewDecide(of.ticket, target, action.decision, author);
}

function fileScope(scope: ReviewTarget, hashes: readonly string[], path: string): ReviewTarget | null {
    return hashes.length ? { ...scope, path, from: hashes[0], to: hashes[hashes.length - 1] } : null;
}
