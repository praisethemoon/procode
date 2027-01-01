/* The board's three kinds of item and the words each field may take.
 *
 * Epics contain milestones; milestones contain tickets. A ticket always
 * belongs to an epic and may sit in one of that epic's milestones, or in none
 * — a "dangling" ticket, shown under its epic directly.
 *
 * Identifiers are E-<n>, M-<n>, T-<n>: public, per-kind, monotonic, never
 * reused. They are what a person types, what an agent passes, and what a lap
 * session carries in its metadata (`--meta ticket=T-12`).
 */

export * from "./connectors";

export type Kind = "epic" | "milestone" | "ticket";

export const PREFIX: Readonly<Record<Kind, string>> = { epic: "E", milestone: "M", ticket: "T" };

export const EPIC_STATUSES = ["open", "done"] as const;
export const MILESTONE_STATUSES = ["open", "done"] as const;
export const TICKET_STATUSES = ["todo", "doing", "blocked", "review", "changes_requested", "done"] as const;
export const SIZES = ["xs", "s", "m", "l", "xl"] as const;
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export function statusesOf(kind: Kind): readonly string[] {
    return kind === "ticket" ? TICKET_STATUSES : kind === "milestone" ? MILESTONE_STATUSES : EPIC_STATUSES;
}

export interface Comment {
    readonly author: string;
    readonly body: string; // markdown
    readonly at: string; // ISO-8601 UTC
}

/* Whether an item is archived, as the board reads it: never stored on the
 * item (archive records are their own lines in the log), and present only
 * when the item is archived. `via` is the milestone or epic it is archived
 * with, or null when it was archived itself; `by` and `reason` are the
 * archive's, wherever it was made. */
export interface Archived {
    readonly at: string;
    readonly via: string | null;
    /* Who archived it and why, when they said. */
    readonly by?: string;
    readonly reason?: string;
}

/* Which items a read returns: the default leaves archived ones out. */
export type ArchivedMode = "exclude" | "include" | "only";

export const ARCHIVED_MODES: readonly ArchivedMode[] = ["exclude", "include", "only"];

interface Base {
    readonly id: string;
    readonly title: string;
    readonly description: string; // markdown
    readonly status: string;
    readonly created: string;
    readonly updated: string;
    readonly archived?: Archived;
}

export interface Epic extends Base {
    readonly kind: "epic";
}

export interface Milestone extends Base {
    readonly kind: "milestone";
    readonly epic: string;
}

export const CATEGORIES = ["BUG", "FEATURE", "IMPROVEMENT", "REFACTOR", "PERFORMANCE", "TEST", "DOCS", "CHORE", "RESEARCH"] as const;
export type Category = typeof CATEGORIES[number];

export const DEFAULT_REVIEW_PROMPT = [
    "Review independently. Check each acceptance criterion, the project's engineering guidelines, correctness, tests and unnecessary complexity. Cite concrete evidence.",
    "Read the surrounding code in the original repository and implementation worktree. Trace callers, dependencies and existing patterns. Compare against the base commit when relevant.",
    "When practical, run focused tests or build a small reproduction in your scratch directory. Copy files only if useful. Explain what you inspected, what you ran, the results and any limits on verification.",
].join("\n\n");

export interface AgentReport {
    name: string;
    provider: string;
    model?: string;
    effort?: string;
    started: string;
    finished: string;
    verdict: "approved" | "changes_requested" | "failed";
    report: string;
    /** Visible progress text, or the raw visible response when review failed. */
    extraLogs?: string;
    findings: {
        severity: "blocker" | "major" | "minor" | "suggestion";
        verification?: "reproduced" | "verified" | "suspected";
        description: string;
        file?: string;
        line?: number;
    }[];
}

export interface CodeSession {
    id: string;
    started: string;
    base: string;
    fingerprint: string;
    reflection: { question: string, answer: string }[];
    reports: AgentReport[];
    outcome: "running" | "approved" | "changes_requested" | "incomplete" | "outdated";
    finished?: string;
}

export interface Ticket extends Base {
    readonly category?: Category | null;
    readonly acceptanceCriteria?: readonly string[];
    readonly reviewRequired?: boolean;
    readonly codeReviews?: readonly CodeSession[];
    readonly kind: "ticket";
    readonly epic: string;
    readonly milestone: string | null;
    readonly size: string | null;
    readonly priority: string;
    readonly assignee: string | null;
    readonly labels: readonly string[];
    readonly comments: readonly Comment[];
}

export type Item = Epic | Milestone | Ticket;

export function kindOf(id: string): Kind | null {
    const m = /^([EMT])-[1-9][0-9]*$/.exec(id);
    if (!m) {
        return null;
    }
    return m[1] === "E" ? "epic" : m[1] === "M" ? "milestone" : "ticket";
}

export function idNumber(id: string): number {
    return kindOf(id) ? Number(id.slice(2)) : 0;
}

export function keepArchived(item: { readonly archived?: unknown }, mode: ArchivedMode = "exclude"): boolean {
    return mode === "include" || (mode === "only") === (item.archived !== undefined);
}

/* Tickets per status, for an epic's or a milestone's progress. */
export type Counts = Record<string, number>;

export function countByStatus(tickets: readonly Ticket[]): Counts {
    const c: Counts = {};
    for (const s of TICKET_STATUSES) {
        c[s] = 0;
    }
    for (const t of tickets) {
        c[t.status] = (c[t.status] ?? 0) + 1;
    }
    return c;
}
