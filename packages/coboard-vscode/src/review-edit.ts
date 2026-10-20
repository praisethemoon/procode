import { lapRun, type LapReview } from "coboard/lap";

/* Read just the recorded replacement, not reconstructed whole-file copies.
 * Membership comes from the host's current review, never the webview. */
export async function readReviewEdit(root: string, review: LapReview, hash: string, branch?: string,
    run = lapRun(root)): Promise<string> {
    const step = review.trajectory.find((s) => s.hash === hash);
    if (!step) throw new Error("This edit is outside the displayed session. Refresh the review.");
    const p = await run(["show", hash, ...(branch ? ["--branch", branch] : [])]);
    if (p.hash !== hash || p.file !== step.file) throw new Error("Lap returned a different edit.");
    const lines = (value: unknown): string[] => {
        if (!Array.isArray(value) || value.some((line) => typeof line !== "string" || line.includes("\n"))) {
            throw new Error("Lap returned invalid edit lines.");
        }
        return value as string[];
    };
    const before = lines(p.old_text), after = lines(p.new_text);
    const oldStart = Number(p.old_start), newStart = Number(p.new_start);
    if (!Number.isInteger(oldStart) || oldStart < 1 || !Number.isInteger(newStart) || newStart < 1 ||
        p.old_lines !== before.length || p.new_lines !== after.length) {
        throw new Error("Lap returned inconsistent edit coordinates.");
    }
    if (!before.length && !after.length) return "";
    return [`    @@ -${oldStart},${before.length} +${newStart},${after.length} @@`,
        ...before.map((line) => `    - ${line}`), ...after.map((line) => `    + ${line}`), ""].join("\n");
}
