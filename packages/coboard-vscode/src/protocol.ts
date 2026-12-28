/* The messages between a board tab and the extension host. Types only, so
 * both sides compile against the same shapes. */

import type { LapCommit, LapReview, LapSession, ResolvedReview, ReviewDecision, ReviewTarget, ReviewThread, Summary, View } from "coboard";

import type { ViewMode } from "./kanban";

export interface Choices {
    /* Every epic and milestone, for the "move to" pickers. */
    readonly epics: readonly Summary[];
    readonly milestones: readonly Summary[];
}

export interface Sessions {
    readonly ok: boolean;
    readonly sessions: readonly LapSession[];
    readonly error?: string;
}

export interface TicketReviewData {
    readonly threads: readonly ReviewThread[];
    readonly decisions: readonly ReviewDecision[];
}

export type ReviewAction =
    | { readonly kind: "comment"; readonly target: ReviewTarget; readonly body: string }
    | { readonly kind: "reply"; readonly thread: string; readonly body: string }
    | { readonly kind: "resolve"; readonly thread: string; readonly resolved: boolean }
    | { readonly kind: "decide"; readonly target: ReviewTarget; readonly decision: ReviewDecision["decision"] }
    | { readonly kind: "submit"; readonly target: ReviewTarget; readonly decision: "approved" | "changes_requested"; readonly body?: string };

export type ToView =
    | { readonly type: "data"; readonly view: View | null; readonly id: string; readonly choices: Choices; readonly mode: ViewMode; readonly review?: TicketReviewData }
    | { readonly type: "sessions"; readonly ticket: string; readonly sessions: Sessions }
    /* session: the session's key, sessionKey below */
    | { readonly type: "commits"; readonly session: string; readonly commits: readonly LapCommit[]; readonly error?: string }
    /* A session's review tab: `lap rr` for it, or why lap could not answer.
     * An adopted session carries what its branch's merge stopped. */
    | {
          readonly type: "review";
          readonly session: string;
          readonly ticket: string | null;
          readonly ticketStatus?: string;
          readonly review: LapReview | null;
          readonly target: ReviewTarget | null;
          readonly threads: readonly ReviewThread[];
          readonly decisions: readonly ReviewDecision[];
          readonly error?: string;
          readonly branch?: string;
          readonly adoptedFrom?: string;
          readonly stops?: readonly { readonly file: string; readonly at: string }[];
      }
    | { readonly type: "reviewResult"; readonly request: string; readonly error?: string }
    | { readonly type: "reviewEdit"; readonly request: string; readonly diff?: string; readonly error?: string }
    | { readonly type: "reviewOriginal"; readonly thread: string; readonly original: ResolvedReview }
    | { readonly type: "error"; readonly message: string };

export type Fields = {
    category?: string | null;
    reviewRequired?: boolean;
    acceptanceCriteria?: string[];
    title?: string;
    description?: string;
    status?: string;
    size?: string | null;
    priority?: string;
    assignee?: string | null;
    labels?: string[];
};

export type ToHost =
    | { readonly type: "ready" }
    | { readonly type: "reviewRefresh" }
    | { readonly type: "reviewEdit"; readonly request: string; readonly hash: string }
    | { readonly type: "reviewAction"; readonly request: string; readonly action: ReviewAction }
    | { readonly type: "reviewOriginal"; readonly thread: string }
    | { readonly type: "reviewHandoff" }
    /* A link in a tab: newTab false shows the item in that tab, true (⌘- or
     * Ctrl-click, the middle button) in a tab of its own. */
    | { readonly type: "open"; readonly id: string; readonly newTab: boolean }
    /* The mouse's back and forward buttons, pressed in a tab. */
    | { readonly type: "history"; readonly go: "back" | "forward" }
    | { readonly type: "update"; readonly id: string; readonly fields: Fields }
    | { readonly type: "create"; readonly kind: "milestone" | "ticket"; readonly title: string; readonly epic?: string; readonly milestone?: string }
    | { readonly type: "move"; readonly id: string; readonly epic?: string; readonly milestone?: string | null }
    | { readonly type: "comment"; readonly ticket: string; readonly body: string }
    | { readonly type: "delete"; readonly id: string }
    | { readonly type: "archive"; readonly id: string }
    | { readonly type: "unarchive"; readonly id: string }
    | { readonly type: "startSession"; readonly ticket: string }
    | { readonly type: "commits"; readonly session: string; readonly branch?: string }
    | { readonly type: "showEdit"; readonly commit: string; readonly sessionMsg?: string }
    /* An epic's or milestone's tickets as a list or a Kanban board; one
     * choice for the workspace, so every open tab follows it. */
    | { readonly type: "mode"; readonly mode: ViewMode }
    /* Open a session's review in its own tab. */
    | {
          readonly type: "review";
          readonly session: string;
          readonly ticket?: string;
          readonly branch?: string;
          readonly adoptedFrom?: string;
          readonly stops?: readonly { readonly file: string; readonly at: string }[];
      };

/* A session's key in the view: its id, prefixed by its branch when it is
 * still only in a branch folder (ids repeat across folders). */
export function sessionKey(s: { readonly id: string; readonly branch?: string }): string {
    return s.branch ? `${s.branch}/${s.id}` : s.id;
}

/* The sidebar: the whole board as summaries, and what a row can ask for. */
export type SidebarToView =
    | { readonly type: "items"; readonly items: readonly Summary[]; readonly hasFolder: boolean }
    | { readonly type: "collapseAll" };

export type SidebarToHost =
    | { readonly type: "ready" }
    | { readonly type: "open"; readonly id: string }
    | { readonly type: "command"; readonly command: "coboard.newEpic" | "coboard.newMilestone" | "coboard.newTicket" | "coboard.archive"; readonly id?: string };
