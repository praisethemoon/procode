import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export interface Reviewer {
    name: string;
    provider: string;
    command: string;
    args: string[];
    enabled: boolean;
    model?: string;
    effort?: string;
    prompt?: string;
}

export const reviewerFile = path.join(os.homedir(), ".procode", "reviewers.json");

export function reviewers(file = reviewerFile): Reviewer[] {
    if (!fs.existsSync(file)) return [];
    const list: Reviewer[] = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(list) || list.some(r => !r || typeof r.enabled !== "boolean" ||
        [r.name, r.provider, r.command].some(s => typeof s !== "string" || !s.trim()) ||
        !Array.isArray(r.args) || !r.args.every(a => typeof a === "string") ||
        [r.model, r.effort, r.prompt].some(s => s !== undefined && typeof s !== "string")) ||
        new Set(list.map(r => r.name)).size !== list.length)
        throw new Error("Invalid reviewer profiles in " + file);
    return list;
}

export function saveReviewers(list: Reviewer[]) {
    fs.mkdirSync(path.dirname(reviewerFile), { recursive: true });
    const temp = reviewerFile + "." + process.pid;
    fs.writeFileSync(temp, JSON.stringify(list, null, 2) + "\n", { mode: 0o600 });
    reviewers(temp);
    fs.renameSync(temp, reviewerFile);
}
