import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

export interface ReviewWorkspace {
    repository: string;
    tree: string;
    gitDir: string;
    scratch: string;
}

// Never derive a path from a user-configured name or follow a pre-existing
// session directory. The private parent also keeps other users out of builds.
export function scratchSession() {
    const base = process.platform === "win32" ? os.tmpdir() : "/tmp";
    const dir = path.join(base, "procode-audit-" + randomUUID());
    fs.mkdirSync(dir, { mode: 0o700 });
    return {
        allocate() {
            const scratch = path.join(dir, randomUUID());
            fs.mkdirSync(scratch, { mode: 0o700 });
            return scratch;
        },
        async dispose() {
            await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 });
        },
    };
}

export function reviewLaunch(command: string, args: string[], workspace: ReviewWorkspace, nativeSandbox: boolean) {
    const { scratch, repository, tree, gitDir } = workspace;
    const env = { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch, GIT_OPTIONAL_LOCKS: "0", NODE_DISABLE_COMPILE_CACHE: "1" };
    // Relative adapter executables were resolved from the implementation tree.
    if (!path.isAbsolute(command) && command.includes(path.sep)) command = path.resolve(tree, command);
    // Codex applies its own sandbox per command and cannot nest sandbox-exec.
    if (nativeSandbox || process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec")) return { command, args, env };

    // Apply the write exclusion to the adapter and its children. Pass paths as
    // parameters, never interpolate repository names into the sandbox profile.
    const policy = '(version 1)(allow default)(deny file-write* (subpath (param "MAIN")) (subpath (param "TREE")) (subpath (param "GIT")) )';
    return {
        command: "/usr/bin/sandbox-exec",
        args: ["-D", "MAIN=" + repository, "-D", "TREE=" + tree, "-D", "GIT=" + gitDir, "-p", policy, command, ...args],
        env,
    };
}
