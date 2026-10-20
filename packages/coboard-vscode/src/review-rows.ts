import type { LapReviewStep } from "coboard/lap";
import type { ReviewFile } from "./review";

export interface ReviewRow {
    readonly diff: string | null;
    readonly steps: readonly LapReviewStep[];
}
type Span = { start: number; end: number };

/* Project an edit's region through later replacements. A removed region
 * becomes a boundary, so deletions can still accompany deletion-only hunks.
 * Overlapping replacements retain the earlier history for that region. */
function advance(span: Span, step: LapReviewStep): Span {
    const start = step.old_start! - 1, end = start + step.old_lines!;
    const delta = step.new_lines - step.old_lines!;
    if (span.end <= start && span.start < start) return span;
    if (span.start >= end && (end > start || span.start > start)) {
        return { start: span.start + delta, end: span.end + delta };
    }
    return {
        start: Math.min(span.start, start),
        end: Math.max(start + step.new_lines, span.end >= end ? span.end + delta : start),
    };
}

function touches(a: Span, b: Span): boolean {
    if (a.start === a.end || b.start === b.end) {
        return a.start === b.start || (a.start < b.end && b.start < a.end);
    }
    return a.start < b.end && b.start < a.end;
}

/* Pair regions, never chronological list indices: a single net hunk can have
 * many edits, and an edit can span multiple hunks. Connected hunks share one
 * row so both columns grow together without duplicating code or history. */
export function reviewRows(file: ReviewFile): ReviewRow[] {
    const fallback = [{ diff: file.net?.diff ?? null, steps: file.steps }];
    if (!file.net || !file.steps.length) return fallback;
    if (file.steps.some((s) => !Number.isInteger(s.old_start) || !Number.isInteger(s.old_lines))) return fallback;
    const hunks: { diff: string; span: Span }[] = [];
    for (const line of file.net.diff.split("\n")) {
        const match = /^\s*@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@$/.exec(line);
        if (match) {
            const start = Number(match[1]) - 1;
            hunks.push({ diff: line + "\n", span: { start, end: start + Number(match[2] ?? 1) } });
        } else if (hunks.length) hunks[hunks.length - 1].diff += line + "\n";
        else if (line.trim()) return fallback;
    }
    if (!hunks.length) return fallback;
    const matches = file.steps.map((step, index) => {
        let span = { start: step.new_start - 1, end: step.new_start - 1 + step.new_lines };
        for (const later of file.steps.slice(index + 1)) span = advance(span, later);
        return hunks.flatMap((hunk, i) => touches(span, hunk.span) ? [i] : []);
    });
    // Merge every intervening hunk too: preserve the file's reading order.
    const ends = hunks.map((_, i) => i);
    for (const hit of matches) {
        if (hit.length) ends[hit[0]] = Math.max(ends[hit[0]], hit[hit.length - 1]);
    }
    const rows: ReviewRow[] = [];
    for (let start = 0; start < hunks.length;) {
        let end = ends[start];
        for (let i = start; i <= end; i++) end = Math.max(end, ends[i]);
        rows.push({
            diff: hunks.slice(start, end + 1).map((h) => h.diff).join(""),
            steps: file.steps.filter((_, i) => matches[i].some((h) => h >= start && h <= end)),
        });
        start = end + 1;
    }
    const unmatched = file.steps.filter((_, i) => !matches[i].length);
    if (unmatched.length) rows.push({ diff: null, steps: unmatched });
    return rows;
}
