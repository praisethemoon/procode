import { Board, BoardError } from "./store";
import { sessionReview, ticketSessions } from "./lap";
import { resolveReviewTarget, reviewRange } from "./review-lap";
import { reviewKey, reviewTarget, type ReviewTarget } from "./review";

export interface ReviewSubmission {
    readonly ticket: string;
    readonly session: string;
    readonly branch?: string;
    readonly target: ReviewTarget;
    readonly decision: "approved" | "changes_requested";
    readonly body?: string;
}

/** UI and agents share the same current-session validation. A historical
 * decision remains available through reviewDecide without changing status. */
export async function submitSessionReview(board: Board, input: ReviewSubmission, author: string) {
    const target = reviewTarget(input.target);
    if (target.kind !== "range" || target.path) throw new BoardError("invalid", "submit the whole review range");
    const sessions = await ticketSessions(board.root, input.ticket);
    if (!sessions.value.some((s) => s.id === input.session && s.branch === input.branch)) {
        throw new BoardError("invalid", "session is not linked to this ticket");
    }
    const original = await resolveReviewTarget(board.root, target);
    if (!original.ok) throw new BoardError("invalid", original.error);
    const current = await sessionReview(board.root, input.session, input.branch);
    const expected = current.value && reviewRange(current.value, input.branch);
    if (!expected || reviewKey(expected) !== reviewKey(target)) {
        throw new BoardError("invalid", "recorded changes arrived; refresh and review them before deciding");
    }
    return board.reviewSubmit(input.ticket, target, input.decision, author, input.body);
}
