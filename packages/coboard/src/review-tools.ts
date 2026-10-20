import { Board, BoardError } from "./store";
import { sessionReview, ticketSessions } from "./lap";
import { resolveReviewTarget, reviewRange } from "./review-lap";
import { reviewTarget, type ReviewDecision } from "./review";
import { submitSessionReview, type ReviewSubmission } from "./review-submit";

type Json = Record<string, unknown>;
interface Context { readonly cwd: string; readonly author: string }
const str = { type: "string" };
const schema = (properties: Json, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const targetSchema = schema({
    kind: { type: "string", enum: ["edit", "range"] },
    from: { type: "string", pattern: "^[a-f0-9]{64}$", description: "Full Lap hash; range starts before this edit (inclusive)." },
    to: { type: "string", pattern: "^[a-f0-9]{64}$", description: "Full Lap hash; range ends after this edit (inclusive). Equal to from for an edit." },
    branch: { type: "string", description: "Optional branch lookup hint; hashes remain authoritative." },
    path: str, side: { type: "string", enum: ["before", "after"] },
    start: { type: "integer", minimum: 1 }, end: { type: "integer", minimum: 1 },
}, ["kind", "from", "to"]);

export function reviewTools(board: (ctx: Context) => Board) {
    return [
        {
            name: "board_review_comment",
            description: "Create a thread on an exact Lap target, or reply to an existing thread. For a reply supply only thread and body. Records discussion only; changes still go through Lap. Does not resolve a thread implicitly.",
            inputSchema: schema({ ticket: str, target: targetSchema, thread: str, body: str }, ["body"]),
            call: async (args: Json, ctx: Context) => {
                const b = board(ctx);
                if (args.thread !== undefined) {
                    if (args.ticket !== undefined || args.target !== undefined) throw new BoardError("invalid", "a reply takes thread and body only");
                    return b.reviewReply(String(args.thread), args.body as string, ctx.author);
                }
                const target = reviewTarget(args.target);
                const original = await resolveReviewTarget(b.root, target);
                if (!original.ok) throw new BoardError("invalid", original.error);
                return b.reviewCreate(String(args.ticket ?? ""), target, args.body as string, ctx.author);
            },
        },
        {
            name: "board_review_resolve",
            description: "Explicitly resolve or reopen a review thread. A reply or a new code edit does not automatically resolve it.",
            inputSchema: schema({ thread: str, resolved: { type: "boolean" } }, ["thread", "resolved"]),
            call: (args: Json, ctx: Context) => board(ctx).reviewResolve(String(args.thread), args.resolved as boolean, ctx.author),
        },
        {
            name: "board_review_decide",
            description: "Record an explicit reviewed/approved/changes_requested decision on exact Lap history. Approval requires all ticket review threads resolved. Never changes ticket status or performs a Git merge.",
            inputSchema: schema({ ticket: str, target: targetSchema, decision: { type: "string", enum: ["reviewed", "approved", "changes_requested"] } }, ["ticket", "target", "decision"]),
            call: async (args: Json, ctx: Context) => {
                const b = board(ctx), target = reviewTarget(args.target);
                const original = await resolveReviewTarget(b.root, target);
                if (!original.ok) throw new BoardError("invalid", original.error);
                return b.reviewDecide(String(args.ticket), target, args.decision as ReviewDecision["decision"], ctx.author);
            },
        },
        {
            name: "board_review_submit",
            description: "Explicitly approve and close a ticket, or request changes and set changes_requested, on its current session range. Requires a linked session and current full-range target. Approval requires resolved threads; requesting changes needs body feedback or an open thread. Saves decision, feedback and status together. No merge or agent launch. Use only when asked to submit this outcome; board_review_decide remains decision-only.",
            inputSchema: schema({ ticket: str, session: str, branch: str, target: targetSchema,
                decision: { type: "string", enum: ["approved", "changes_requested"] }, body: str }, ["ticket", "session", "target", "decision"]),
            call: (args: Json, ctx: Context) => submitSessionReview(board(ctx), args as unknown as ReviewSubmission, ctx.author),
        },
        {
            name: "board_review_list",
            description: "Read durable review threads and decisions for a ticket. Read these when the user asks you to address a review; reply after recording your changes in Lap. Does not trigger an agent or write a snapshot.",
            inputSchema: schema({ ticket: str, open_only: { type: "boolean" } }, ["ticket"]),
            call: (args: Json, ctx: Context) => {
                const b = board(ctx), ticket = String(args.ticket);
                if (args.open_only !== undefined && typeof args.open_only !== "boolean") throw new BoardError("invalid", "open_only must be boolean");
                return { threads: b.reviewThreads(ticket).filter((t) => !args.open_only || !t.resolved), decisions: b.reviewDecisions(ticket) };
            },
        },
        {
            name: "board_review_get",
            description: "Read a thread and optionally reconstruct its original Lap diff. Missing history is returned explicitly; the discussion remains readable.",
            inputSchema: schema({ thread: str, include_diff: { type: "boolean" } }, ["thread"]),
            call: async (args: Json, ctx: Context) => {
                if (args.include_diff !== undefined && typeof args.include_diff !== "boolean") throw new BoardError("invalid", "include_diff must be boolean");
                const b = board(ctx), thread = b.reviewThread(String(args.thread));
                return { thread, ...(args.include_diff ? { original: await resolveReviewTarget(b.root, thread.target) } : {}) };
            },
        },
        {
            name: "board_review_scope",
            description: "Read a ticket's Lap session and its exact full-hash review target, without storing anything. Use the target for a combined-diff comment or an individual trajectory hash for an edit comment.",
            inputSchema: schema({ ticket: str, session: str, branch: str }, ["ticket", "session"]),
            call: async (args: Json, ctx: Context) => {
                const b = board(ctx), ticket = String(args.ticket), session = String(args.session);
                const branch = args.branch === undefined ? undefined : String(args.branch);
                const sessions = await ticketSessions(b.root, ticket);
                if (!sessions.value.some((s) => s.id === session && s.branch === branch)) throw new BoardError("invalid", "session is not linked to this ticket");
                const review = await sessionReview(b.root, session, branch);
                return { ...review, target: review.value ? reviewRange(review.value, branch) : null };
            },
        },
    ];
}
