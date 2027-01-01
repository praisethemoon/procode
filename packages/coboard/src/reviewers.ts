import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { DEFAULT_REVIEW_PROMPT } from "./model";
import { commandFor, installedProfile, storedProfile } from "./connectors";
import { BOARD_DIR, locateBoard, staleParentMessage } from "./store";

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

const home = path.join(os.homedir(), ".procode");
export const reviewerFile = path.join(home, "reviewers.json");

export function reviewers(file = reviewerFile): Reviewer[] {
    if (!fs.existsSync(file)) return [];
    const list: Reviewer[] = JSON.parse(fs.readFileSync(file, "utf8"));
    return validate(Array.isArray(list) ? list.map(installedProfile) : list);
}

function validate(list: Reviewer[]) {
    if (!Array.isArray(list) || list.some(r => !r || typeof r.enabled !== "boolean" ||
        [r.name, r.provider, r.command].some(s => typeof s !== "string" || !s.trim()) ||
        !Array.isArray(r.args) || !r.args.every(a => typeof a === "string") ||
        [r.model, r.effort, r.prompt].some(s => s !== undefined && typeof s !== "string")) ||
        new Set(list.map(r => r.name.trim().toLowerCase())).size !== list.length)
        throw new Error("Each reviewer needs a unique name, provider, executable and valid arguments.");
    return list;
}

function digest(value: string) {
    return createHash("sha256").update(value).digest("hex");
}

function approvalFor(revision: string, profiles: Reviewer[]) {
    return digest(JSON.stringify([revision, profiles.filter(p => p.enabled).map(p => [p.command, p.args])]));
}

function replace(file: string, data: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + "." + randomUUID();
    fs.writeFileSync(temp, data, { mode: 0o600, flag: "wx" });
    fs.renameSync(temp, file);
}

export interface ReviewSettings {
    file: string;
    source: "legacy" | "project" | "empty";
    profiles: Reviewer[];
    commonPrompt: string;
    revision: string;
    trusted: boolean;
}

// The board can be shared through Git. Trust belongs to this user and exact board path.
export class ReviewAgents {
    readonly file: string;
    private readonly approval: string;

    constructor(root: string, private readonly userDir = home) {
        this.file = path.resolve(root, BOARD_DIR, "review-agents.jsonl");
        this.approval = path.join(userDir, "review-approvals", digest(this.file));
    }

    read(): ReviewSettings {
        const file = this.file;
        if (!fs.existsSync(file)) {
            const legacy = path.join(this.userDir, "reviewers.json");
            const profiles = reviewers(legacy);
            return { file, profiles, commonPrompt: DEFAULT_REVIEW_PROMPT, source: profiles.length ? "legacy" : "empty",
                revision: "legacy-" + digest(JSON.stringify(profiles)), trusted: true };
        }
        if (!fs.lstatSync(file).isFile()) throw new Error("Expected a regular file at " + file);
        const data = fs.readFileSync(file, "utf8");
        let commonPrompt: string | undefined;
        const profiles = validate(data.split(/\r?\n/).flatMap((line, i) => {
            if (!line.trim()) return [];
            try {
                const record = JSON.parse(line);
                if (record?.type !== "commonPrompt") return [installedProfile(record)];
                if (commonPrompt !== undefined || typeof record.text !== "string" || !record.text.trim())
                    throw new Error("Invalid common prompt");
                commonPrompt = record.text;
                return [];
            } catch (error) {
                throw new Error("Invalid reviewer settings in " + file + " on line " + (i + 1) + ": " + (error as Error).message);
            }
        }));
        const revision = digest(data);
        const trusted = fs.existsSync(this.approval) && fs.readFileSync(this.approval, "utf8") === approvalFor(revision, profiles);
        return { file, source: "project", profiles, revision, trusted, commonPrompt: commonPrompt ?? DEFAULT_REVIEW_PROMPT };
    }

    save(profiles: Reviewer[], revision: string, commonPrompt = this.read().commonPrompt) {
        const normalized = validate(profiles.map(installedProfile));
        for (const profile of normalized) if (profile.enabled) commandFor(profile);
        const text = commonPrompt.trim();
        if (!text) throw new Error("Enter a common prompt or reset to default.");
        const header = text === DEFAULT_REVIEW_PROMPT ? "" : JSON.stringify({ type: "commonPrompt", text }) + "\n";
        const data = header + normalized.map(p => JSON.stringify(storedProfile(p)) + "\n").join("");
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const lock = path.join(path.dirname(this.file), "lock");
        try { fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); }
        catch { throw new Error("Cannot lock the board. Check permissions or retry after other writes finish."); }
        try {
            if (this.read().revision !== revision) throw new Error("Review agents changed on disk. Reload before saving.");
            if (digest(data) !== revision) replace(this.file, data);
            replace(this.approval, approvalFor(digest(data), normalized));
            return this.read();
        } finally {
            fs.unlinkSync(lock);
        }
    }
}

export function projectReviewSettings(cwd: string): ReviewSettings {
    const at = locateBoard(cwd);
    if (at.via === "stale-parent") throw new Error(staleParentMessage(at.stale!));
    const settings = new ReviewAgents(at.root ?? at.home ?? cwd).read();
    if (!settings.trusted && settings.profiles.some(p => p.enabled))
        throw new Error("Review the project commands in procode: Configure Code Reviewers before running them.");
    return settings;
}

export function projectReviewers(cwd: string): Reviewer[] {
    return projectReviewSettings(cwd).profiles;
}
