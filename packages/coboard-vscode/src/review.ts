import type { LapReview, LapReviewFile, LapReviewStep } from "coboard/lap";
import { reviewKey, type ReviewDecision, type ReviewTarget } from "coboard/review";

export interface ReviewFile {
    readonly path: string;
    readonly net: LapReviewFile | null;
    readonly steps: readonly LapReviewStep[];
}

/* Include files whose edits cancel out: their behaviors still belong to the
 * review even when rr has no remaining diff for them. */
export function reviewFiles(review: LapReview): ReviewFile[] {
    const paths = [...new Set([...review.files.map((f) => f.path), ...review.trajectory.map((s) => s.file)])];
    return paths.map((path) => ({
        path,
        net: review.files.find((f) => f.path === path) ?? null,
        steps: review.trajectory.filter((s) => s.file === path),
    }));
}

export function reviewIntents(review: LapReview): string[] {
    return [...new Set(review.trajectory.map((s) => s.intent))];
}

/* An intent selects files, not hunks. Keep every contributing behavior on
 * those files so their complete net diff is never attributed to one intent. */
export function filesForIntent(files: readonly ReviewFile[], intent: string): ReviewFile[] {
    return files.filter((f) => f.steps.some((s) => s.intent === intent));
}

export function fileTarget(file: ReviewFile, scope: ReviewTarget): ReviewTarget {
    return { ...scope, path: file.path, from: file.steps[0].hash, to: file.steps[file.steps.length - 1].hash };
}

export function sameTarget(a: ReviewTarget, b: ReviewTarget): boolean {
    return reviewKey(a) === reviewKey(b) && a.path === b.path && a.side === b.side && a.start === b.start && a.end === b.end;
}

/* Unchanged files retain their reviewed state when another file is edited.
 * A whole-session decision always requires the exact current range. */
export function decisionFor(target: ReviewTarget, decisions: readonly ReviewDecision[]) {
    const previous = decisions.filter((d) => d.target.path === target.path).at(-1);
    return previous ? { decision: previous, current: sameTarget(previous.target, target) } : null;
}

export interface DiffLine {
    readonly text: string;
    readonly kind: "add" | "del" | "hunk" | "context";
    readonly side?: "before" | "after";
    readonly line?: number;
}

/* Lap rr emits four spaces, a diff marker, then one separator space.
 * Preserve the source's own indentation after that prefix. */
export function diffLines(text: string): DiffLine[] {
    let before = 0, after = 0;
    return text.split("\n").map((raw) => {
        const text = raw.startsWith("    ") ? raw.slice(4) : raw;
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
        if (hunk) {
            before = Number(hunk[1]); after = Number(hunk[2]);
            return { text, kind: "hunk" };
        }
        if (text.startsWith("- ")) return { text: text.slice(2), kind: "del", side: "before", line: before++ };
        if (text.startsWith("+ ")) return { text: text.slice(2), kind: "add", side: "after", line: after++ };
        return { text, kind: "context" };
    });
}
