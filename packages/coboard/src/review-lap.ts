import { commitDiff, lapRun, type LapDiff, type LapReview } from "./lap";
import { reviewTarget, type ReviewTarget } from "./review";

export type ResolvedReview =
    | { readonly ok: true; readonly target: ReviewTarget; readonly review?: LapReview; readonly edit?: LapDiff }
    | { readonly ok: false; readonly error: string };

export function reviewRange(review: LapReview, branch?: string): ReviewTarget | null {
    const first = review.trajectory[0];
    const last = review.trajectory[review.trajectory.length - 1];
    return first && last ? { kind: "range", from: first.hash, to: last.hash, ...(branch ? { branch } : {}) } : null;
}

/* Hashes must resolve exactly. A branch hint may move or disappear; probe
 * known histories but never replace a hash with a current line or session. */
export async function resolveReviewTarget(root: string, value: ReviewTarget): Promise<ResolvedReview> {
    const target = reviewTarget(value);
    const run = lapRun(root);
    const candidates: (string | undefined)[] = [undefined, ...(target.branch ? [target.branch] : [])];
    try {
        const list = await run(["branch", "list"]);
        for (const b of (list.branches ?? []) as { id?: string; name?: string }[]) {
            const ref = b.id ?? b.name;
            if (ref && !candidates.includes(ref)) candidates.push(ref);
        }
    } catch { /* main history may still answer without branch support */ }
    let error = "the referenced Lap history is unavailable";
    for (const branch of candidates) {
        try {
            const flags = branch ? ["--branch", branch] : [];
            if (target.kind === "edit") {
                const edit = await commitDiff(root, target.from, branch);
                if (edit.hash !== target.from) throw new Error("Lap returned a different edit");
                if (target.path && target.path !== edit.file) throw new Error("the target file does not belong to this edit");
                checkLines(target, edit.before, edit.after);
                return { ok: true, target, edit };
            }
            const p = await run(["rr", target.from, target.to, ...flags]);
            const review = p as unknown as LapReview;
            if (review.trajectory?.[0]?.hash !== target.from || review.trajectory.at(-1)?.hash !== target.to) {
                throw new Error("Lap returned different range boundaries");
            }
            const steps = target.path ? review.trajectory.filter((s) => s.file === target.path) : [];
            if (target.path && !steps.length) throw new Error("the target file does not belong to this range");
            if (target.start !== undefined) {
                const first = await commitDiff(root, steps[0].hash, branch);
                const last = await commitDiff(root, steps[steps.length - 1].hash, branch);
                checkLines(target, first.before, last.after);
            }
            return { ok: true, target, review };
        } catch (e) { error = (e as Error).message; }
    }
    return { ok: false, error: `Original review target unavailable: ${error}` };
}

function checkLines(target: ReviewTarget, before: string, after: string): void {
    if (target.end === undefined) return;
    const text = target.side === "before" ? before : after;
    const lines = text ? text.replace(/\n$/, "").split("\n").length : 0;
    if (target.end > lines) throw new Error("line anchor is outside the historical file");
}
