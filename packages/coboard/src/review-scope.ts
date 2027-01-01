import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const MAX_SCOPE_CHARS = 50_000_000;
const MAX_FILE_BYTES = 50_000_000;
// Git buffers bytes before UTF-8 decoding. Leave room for multibyte text.
const MAX_GIT_BYTES = 4 * MAX_SCOPE_CHARS;

function git(cwd: string, ...args: string[]) {
    return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: MAX_GIT_BYTES, stdio: ["ignore", "pipe", "pipe"] });
}

export function scope(cwd: string, worktree = ".", base = "HEAD", include: string[] = []) {
    const root = fs.realpathSync(git(cwd, "rev-parse", "--show-toplevel").trim());
    const dir = fs.realpathSync(path.resolve(cwd, worktree));
    const tree = fs.realpathSync(git(dir, "rev-parse", "--show-toplevel").trim());
    const common = (at: string) => fs.realpathSync(path.resolve(at, git(at, "rev-parse", "--git-common-dir").trim()));
    const gitDir = common(root);
    if (gitDir !== common(tree)) throw new Error("Choose a worktree of the current repository");
    const revision = git(tree, "rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
    const from = git(tree, "merge-base", "HEAD", revision).trim();
    if (!Array.isArray(include) || include.some(p => typeof p !== "string")) throw new Error("Expected untracked file paths");
    // Git lists the main checkout first. A bare repository has no primary checkout.
    const [first, kind] = git(root, "worktree", "list", "--porcelain", "-z").split("\0");
    const repository = kind === "bare" ? root : fs.realpathSync(first.slice("worktree ".length));
    return { repository, tree, gitDir, from, include };
}

export function snapshot({ tree, from, include }: ReturnType<typeof scope>) {
    const excluded = [".lap", ".coboard", ".codex", ".ask", ".mcp.json", ".techdocs", ".kb", ".env", ".env.*"];
    const paths = [".", ...excluded.map(p => ":(exclude)" + p)];
    let patch = git(tree, "diff", "--no-ext-diff", "--no-textconv", "--full-index", from, "--", ...paths);
    let remaining = MAX_SCOPE_CHARS;
    const count = (text: string) => {
        remaining -= text.length;
        if (remaining < 0) throw new Error("Review scope too large. Narrow the changes.");
        return text;
    };
    count(patch);
    const untracked = git(tree, "ls-files", "-z", "--others", "--exclude-standard", "--", ...paths).split("\0").filter(Boolean);
    const read = (file: string) => {
        const name = path.join(tree, file);
        const stat = fs.lstatSync(name);
        if (!stat.isFile() || fs.realpathSync(name) !== name) throw new Error("Expected a regular file: " + file);
        if (stat.size > MAX_FILE_BYTES) throw new Error("Review file exceeds 50 MB: " + file);
        const text = fs.readFileSync(name, "utf8");
        if (text.includes("\0")) throw new Error("Cannot review binary file " + file);
        return text;
    };
    for (const file of new Set(include)) {
        if (!untracked.includes(file)) throw new Error("Not an eligible untracked file: " + file);
        patch += count("\nNew file " + JSON.stringify(file) + "\n" + read(file));
    }
    const guidelines = ["AGENTS.md", "CLAUDE.md", "ENGINEERING.md", "CONTRIBUTING.md"]
        .filter(file => fs.existsSync(path.join(tree, file))).map((file, i) => count((i ? "\n" : "") + file + "\n" + read(file))).join("");
    const fingerprint = createHash("sha256").update(JSON.stringify([from, patch, guidelines])).digest("hex");
    return { patch, guidelines, fingerprint, omitted: untracked.filter(p => !include.includes(p)) };
}
