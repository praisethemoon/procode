import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { review } from "./acp";
import { main as serve, reminder, schema, type Server } from "./mcp";
import { DEFAULT_REVIEW_PROMPT, type CodeSession, type Ticket } from "./model";
import { projectReviewSettings, type Reviewer, type ReviewSettings } from "./reviewers";
import { scratchSession, type ReviewWorkspace } from "./review-workspace";
import { scope, snapshot } from "./review-scope";
import { Board, locateBoard } from "./store";

const questions = [
    "What evidence shows that each acceptance criterion is met? What remains incomplete?",
    "How does this follow the project's Engineering Discipline? Identify deviations.",
    "Would refactoring existing complexity remove glue code or simplify this solution? Explain the trade-off.",
    "What did you test, and what remains unverified?",
];

function boardFor(cwd: string) {
    const { root } = locateBoard(cwd);
    if (!root) throw new Error("Cannot locate the ticket board. Check COBOARD_DIR.");
    return new Board(root);
}

function getTicket(board: Board, id: string) {
    const item = board.get(id);
    if (item.kind !== "ticket" || item.archived) throw new Error("Expected an active ticket");
    return item;
}

interface Request {
    target: ReturnType<typeof scope>;
    board?: Board;
    ticket?: Ticket;
    description: string;
    questions: string[];
}

const str = { type: "string" };
const strings = { type: "array", items: str };

type Team = Pick<ReviewSettings, "profiles" | "commonPrompt">;

export function createServer(load: (cwd: string) => Team | Reviewer[] = projectReviewSettings): Server {
    const pending = new Map<string, Request>();
    const jobs = new Map<string, { controller: AbortController; result: Promise<CodeSession> }>();
    return {
        name: "codereview",
        instructions: "Request review, reflect on every question and fix issues before submitting. Poll review_get until finished. Never force completion.",
        footer: name => name === "review_get" ? reminder : "",
        close: () => { for (const job of jobs.values()) job.controller.abort(); },
        tools: [
            {
                name: "review_request",
                description: "Start self-review. Give a ticket or standalone description. Base defaults to HEAD for uncommitted changes. Pass a branch for committed work. Include new untracked files explicitly by repo-relative path.",
                inputSchema: schema({ ticket: str, description: str, worktree: str, base: str, include: strings }),
                call(args, ctx) {
                    const board = args.ticket ? boardFor(ctx.cwd) : undefined;
                    const ticket = board && getTicket(board, String(args.ticket));
                    const description = String(args.description ?? "").trim();
                    if (!ticket && !description) throw new Error("Supply a ticket or describe the intended behavior");
                    const target = scope(ctx.cwd, args.worktree as string, args.base as string, args.include as string[]);
                    const { omitted, patch } = snapshot(target);
                    const id = randomUUID();
                    const checklist = [...questions];
                    if (ticket?.category === "BUG") checklist.push("How did you reproduce the bug and verify a regression test?");
                    if (ticket?.category === "PERFORMANCE") checklist.push("What measurements support the improvement?");
                    if (ticket?.category === "REFACTOR") checklist.push("How did you verify behavior was preserved?");
                    pending.set(id, { board, ticket, description, target, questions: checklist });
                    setTimeout(() => pending.delete(id), 3600_000).unref();
                    return { id, questions: checklist, criteria: ticket?.acceptanceCriteria, description: ticket?.description ?? description,
                        base: target.from, worktree: target.tree, omittedUntracked: omitted, hasChanges: !!patch,
                        next: "Reconsider your solution. Fix gaps first. Request again to change scope. Submit one answer per question in order only when ready." };
                },
            },
            {
                name: "review_submit",
                description: "Confirm readiness after self-review. Sends the diff and project guidance to all enabled ACP profiles. Poll review_get with the returned id.",
                inputSchema: schema({ id: str, answers: strings, ready: { type: "boolean" } }, ["id", "answers", "ready"]),
                call(args, ctx) {
                    const id = String(args.id);
                    const request = pending.get(id);
                    if (!request) throw new Error("Request missing, expired or already submitted");
                    const { board, ticket, target, description, questions } = request;
                    const answers = args.answers;
                    if (args.ready !== true || !Array.isArray(answers) || answers.length !== questions.length ||
                        answers.some(a => typeof a !== "string" || !a.trim())) throw new Error("Confirm readiness and answer every question");
                    const team = load(ctx.cwd);
                    const { profiles, commonPrompt } = Array.isArray(team) ? { profiles: team, commonPrompt: DEFAULT_REVIEW_PROMPT } : team;
                    const enabled = profiles.filter(p => p.enabled);
                    if (!enabled.length) throw new Error("Use procode: Configure Code Reviewers to enable at least one reviewer");
                    const { patch, guidelines, fingerprint, omitted } = snapshot(target);
                    if (!patch.trim()) throw new Error("Empty review. Check base and include new files.");
                    const session: CodeSession = {
                        id, base: target.from, fingerprint, started: new Date().toISOString(), outcome: "running",
                        reflection: questions.map((question, i) => ({ question, answer: answers[i] })), reports: [],
                    };
                    const context = JSON.stringify({
                        ticket: ticket?.id, title: ticket?.title, category: ticket?.category, requirements: ticket?.description,
                        criteria: ticket?.acceptanceCriteria, description, previous: ticket?.codeReviews?.at(-1)?.reports.map(r => r.findings),
                        repository: target.repository, worktree: target.tree, base: target.from, guidelines, patch,
                    });
                    const scratch = scratchSession();
                    const cleanup = () => scratch.dispose().catch(e => console.error("Review cleanup failed", e));
                    let spaces: ReviewWorkspace[];
                    try {
                        spaces = enabled.map(() => ({ ...target, scratch: scratch.allocate() }));
                        if (board && ticket) board.recordCodeReview(ticket.id, session, ticket);
                    } catch (error) {
                        void cleanup();
                        throw error;
                    }
                    pending.delete(id);
                    const controller = new AbortController();
                    const result = Promise.all(enabled.map((p, i) =>
                        review(p, spaces[i], commonPrompt, context, controller.signal)
                    )).finally(cleanup).then(reports => {
                        let outcome: CodeSession["outcome"] = reports.some(r => r.verdict === "changes_requested") ? "changes_requested"
                            : reports.every(r => r.verdict === "approved") ? "approved" : "incomplete";
                        if (controller.signal.aborted) outcome = "incomplete";
                        try {
                            if (snapshot(target).fingerprint !== fingerprint) outcome = "outdated";
                        } catch { outcome = "outdated"; }
                        const completed = { ...session, reports, outcome, finished: new Date().toISOString() };
                        return board && ticket ? board.recordCodeReview(ticket.id, completed, ticket) : completed;
                    });
                    jobs.set(id, { controller, result });
                    const expire = () => setTimeout(() => jobs.delete(id), 3600_000).unref();
                    void result.then(expire, expire);
                    return { id, outcome: "running", reviewers: enabled.map(p => p.name), omittedUntracked: omitted };
                },
            },
            {
                name: "review_get",
                description: "Read a submitted review by id, waiting up to 10 seconds. Supply ticket alone for persisted history.",
                inputSchema: schema({ id: str, ticket: str }),
                async call(args, ctx) {
                    if (args.ticket) {
                        const sessions = getTicket(boardFor(ctx.cwd), String(args.ticket)).codeReviews ?? [];
                        if (!args.id) return sessions;
                        const session = sessions.find(s => s.id === args.id);
                        if (!session) throw new Error("No such review on this ticket");
                        return session;
                    }
                    const job = jobs.get(String(args.id));
                    if (!job) throw new Error("Unknown or expired review. For saved reviews supply the ticket.");
                    return Promise.race([job.result, delay(10_000, { outcome: "running" }, { ref: false })]);
                },
            },
            {
                name: "review_cancel", description: "Stop pending or running reviewers.",
                inputSchema: schema({ id: str }, ["id"]),
                call(args) {
                    const id = String(args.id);
                    const job = jobs.get(id);
                    if (!pending.delete(id) && !job) throw new Error("No such request");
                    job?.controller.abort();
                    return { id, cancellationRequested: true };
                },
            },
        ],
    };
}

export function main() {
    serve(createServer());
}
