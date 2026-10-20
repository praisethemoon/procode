import type { LapReview, LapReviewFile, LapReviewStep } from "coboard/lap";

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
