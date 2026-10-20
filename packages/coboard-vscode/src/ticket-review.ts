import type { TicketReviewData } from "./protocol";

/** File-level marks must not replace the overall review decision. The log
 * order is authoritative, including decisions sharing the same timestamp. */
export function ticketReviewSummary(data?: TicketReviewData) {
    const decisions = data?.decisions.filter((d) => d.target.kind === "range" && !d.target.path) ?? [];
    const threads = data?.threads ?? [];
    return {
        latest: decisions[decisions.length - 1],
        previous: decisions.slice(0, -1).reverse(),
        open: threads.filter((t) => !t.resolved),
        resolved: threads.filter((t) => t.resolved),
    };
}
