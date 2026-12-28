/* Builds the combined extension into dist/, and with --package turns dist/
 * into one .vsix for every platform: nothing in it is native. The lap and kb
 * CLIs are not packaged; users build them, and the parts find them through
 * their settings.
 *
 *   npm run build   --workspace combined     dist/ only
 *   npm run package --workspace combined     dist/ and procode-<version>.vsix
 *   npm run package --workspace combined -- --target darwin-arm64 --bin <dir>
 *       one platform's procode-<version>-<target>.vsix, carrying the lap
 *       and kb found in <dir> (relative to where npm was run)
 *   npm run package --workspace combined -- --with-ask
 *       also carries ask, the experimental question form (specs/ask.md),
 *       in out/parts/ask.js: its tab and its MCP server, which runs inside
 *       the extension over HTTP. Without the flag the package has nothing
 *       of it.
 *
 * dist/ holds:
 *   package.json   generated: the four extensions' contributions merged, plus
 *                  procode's own command and MCP provider
 *   out/extension.js   the entry, with Lap History, Knowledge, the Board and
 *                      techdocs bundled in
 *   out/media/         the webview assets of Lap History, Knowledge, the Board and techdocs
 *   out/pdfjs/         pdf.js, which Knowledge imports at runtime to read PDFs
 *   out/mcp/coboard.js, out/mcp/kb.js, out/mcp/techdocs.js
 *                      the MCP servers, one file each
 *   media/             the parts' view icons, and procode-views.svg for the
 *                      one activity-bar container that holds their views
 *   skills/            the repository's .claude/skills, every file, for
 *                      procode: Add Skills (Claude Code or Codex)
 *   icon.png           procode's own icon, from packages/combined/media
 */

import { execFileSync } from "node:child_process";
import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { prebuilt } from "./binaries.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(here, "..", "..");
const dist = path.join(here, "dist");
const VERSION = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")).version;
const WITH_ASK = process.argv.includes("--with-ask");
const PARTS = ["lap-vscode", "index-vscode", "coboard-vscode", "techdocs-vscode", ...(WITH_ASK ? ["ask-vscode"] : [])];

/* A platform package: --target and --bin go together, and the CLIs are
 * checked against the target before anything is built. */
const flag = (name) => {
    const i = process.argv.indexOf(name);
    return i < 0 ? undefined : process.argv[i + 1];
};
const TARGET = flag("--target");
const BIN = flag("--bin");
if ((TARGET === undefined) !== (BIN === undefined)) throw new Error("--target and --bin go together");
const CLIS = TARGET ? prebuilt(path.resolve(process.env.INIT_CWD ?? process.cwd(), BIN), TARGET) : [];

/* npm, tsc and vsce all run as JavaScript on this Node. Their commands on
 * PATH are .cmd wrappers on Windows, which execFileSync cannot start without
 * a shell. npm names its own entry in npm_execpath for every script it runs;
 * run directly, this script falls back to npm on PATH through a shell. */
const node = (script, args, cwd = repo) =>
    execFileSync(process.execPath, [script, ...args], { cwd, stdio: "inherit" });
const npm = (args) =>
    process.env.npm_execpath
        ? node(process.env.npm_execpath, args)
        : execFileSync("npm", args, { cwd: repo, stdio: "inherit", shell: process.platform === "win32" });
const bin = (...p) => path.join(repo, "node_modules", ...p);
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

/* ---------------------------------------------------------- build the parts */

for (const w of [...PARTS, "kb-mcp"]) {
    npm(["run", "compile", "--workspace", w]);
}
node(bin("typescript", "bin", "tsc"), ["-p", path.join(here, "tsconfig.json")]);

/* --------------------------------------------------------------- fresh dist
 * dist/ is rebuilt from nothing so no file from an earlier build can ride
 * along into the package. The one recursive delete in this script, and it
 * refuses any path but this package's own dist/. */

if (path.basename(dist) !== "dist" || path.dirname(dist) !== here || !here.endsWith(path.join("packages", "combined"))) {
    throw new Error(`refusing to clear ${dist}`);
}
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, "out", "media"), { recursive: true });

/* ------------------------------------------------------------- the manifest
 * Arrays concatenate; objects of arrays (views, menus) merge key by key;
 * `configuration` becomes a list of the parts' sections. A command, view or
 * container id that two parts both claim is an error, not a silent winner. */

const contributes = {};
const activation = new Set(["onStartupFinished"]);
for (const part of PARTS) {
    const m = readJson(path.join(repo, "packages", part, "package.json"));
    for (const e of m.activationEvents ?? []) activation.add(e);
    for (const [key, value] of Object.entries(m.contributes ?? {})) {
        if (key === "configuration") {
            contributes.configuration = [...(contributes.configuration ?? []), ...(Array.isArray(value) ? value : [value])];
        } else if (Array.isArray(value)) {
            contributes[key] = [...(contributes[key] ?? []), ...value];
        } else {
            contributes[key] ??= {};
            for (const [k, v] of Object.entries(value)) {
                contributes[key][k] = [...(contributes[key][k] ?? []), ...v];
            }
        }
    }
}
contributes.commands.push(
    { command: "procode.setUpMcp", title: "Set Up MCP for Claude Code or Codex (This Project)", category: "procode" },
    { command: "procode.addSkills", title: "Add Skills for Claude Code or Codex (This Project)", category: "procode" },
    { command: "procode.chooseMcpServers", title: "Choose MCP Servers…", category: "procode" },
);
contributes.mcpServerDefinitionProviders = [{ id: "procode.mcp", label: "procode" }];
/* A switch per MCP server (src/extension.ts, "on and off"), ask's only in a
 * build that carries it. */
const MCP_SWITCHES = [
    ["coboard", "the board: epics, milestones, tickets and their lap sessions"],
    ["kb", "the knowledge base: search and file documentation"],
    ["techdocs", "pages agents publish for you to read"],
    ["codereview", "request independent reviews from configured ACP agents"],
    ...(WITH_ASK ? [["ask", "questions as a form in an editor tab (its server runs inside VS Code)"]] : []),
];
(contributes.configuration ??= []).push({
    title: "procode",
    properties: Object.fromEntries(
        MCP_SWITCHES.map(([name, what], i) => [
            `procode.mcp.${name}`,
            {
                type: "boolean",
                default: true,
                order: i,
                markdownDescription: `Run the **${name}** MCP server: ${what}. Off, it is left out of VS Code's agent, and **procode: Set Up MCP** takes the entry it wrote out of \`.mcp.json\` or \`.codex/config.toml\`.`,
            },
        ]),
    ),
});

/* One activity-bar icon for the whole extension. Each part brings its own
 * container for when it runs alone; here their views move into procode's,
 * stacked in STACK's order, and each keeps its part's icon for when someone
 * drags it out into a container of its own. A part's container missing from
 * STACK is an error, so a new part is placed on purpose. */
const STACK = ["coboard", "lap-explorer", "techdocs", "knowledge"];
const partContainers = contributes.viewsContainers.activitybar;
for (const c of partContainers) {
    if (!STACK.includes(c.id)) throw new Error(`container ${c.id} has no place in procode's STACK`);
}
partContainers.sort((a, b) => STACK.indexOf(a.id) - STACK.indexOf(b.id));
// A part's view named for when its container, titled after the part, is
// around it; in procode's container the part's name moves into the view's.
const NAMES = { lapHistory: "Lap History" };
contributes.viewsContainers.activitybar = [{ id: "procode", title: "procode", icon: "media/procode-views.svg" }];
contributes.views = {
    ...Object.fromEntries(Object.entries(contributes.views).filter(([k]) => !partContainers.some((c) => c.id === k))),
    procode: partContainers.flatMap((c) => (contributes.views[c.id] ?? []).map((v) => ({ ...v, name: NAMES[v.id] ?? v.name, icon: v.icon ?? c.icon }))),
};

const ids = [
    ...contributes.commands.map((c) => `command ${c.command}`),
    ...Object.values(contributes.views ?? {}).flat().map((v) => `view ${v.id}`),
    ...(contributes.viewsContainers?.activitybar ?? []).map((c) => `container ${c.id}`),
];
const dup = ids.find((id, i) => ids.indexOf(id) !== i);
if (dup) {
    throw new Error(`two parts both contribute ${dup}`);
}

const manifest = {
    name: "procode-tools",
    displayName: "Progressive Coding",
    description: "A set of tools, for progressive coding with AI Agents. Installs and runs its own lap and kb command-line tools (in ~/.procode/bin), provides MCP servers. This extension collects no data.",
    version: VERSION,
    publisher: "praisethemoon",
    author: { name: "Soulaymen Chouri", email: "doit@praisethemoon.org" },
    license: "MIT",
    engines: { vscode: "^1.101.0" },
    categories: ["AI", "Other"],
    keywords: ["coding agent", "agents", "mcp", "kanban", "tickets", "edit history", "knowledge base", "reports"],
    // Early: shown with a Preview badge until procode is called stable.
    preview: true,
    // Questions go to GitHub issues, not the Marketplace's own Q&A tab.
    qna: "https://github.com/praisethemoon/procode/issues",
    repository: { type: "git", url: "https://github.com/praisethemoon/procode.git" },
    // The site explains every part for users; the repository link stays beside it.
    homepage: "https://praisethemoon.github.io/procode/",
    bugs: { url: "https://github.com/praisethemoon/procode/issues" },
    icon: "icon.png",
    main: "./out/extension.js",
    activationEvents: [...activation],
    contributes,
};
fs.writeFileSync(path.join(dist, "package.json"), JSON.stringify(manifest, null, 2) + "\n");

/* ------------------------------------------------------------------ assets */

for (const part of PARTS) {
    const media = path.join(repo, "packages", part, "out", "media");
    for (const f of fs.readdirSync(media)) {
        if (!f.endsWith(".map")) fs.copyFileSync(path.join(media, f), path.join(dist, "out", "media", f));
    }
}
// Each part's activity-bar icon, from its own media/. The manifest keeps the
// parts' "media/<name>.svg" paths, so every file lands in one media/ and a
// name two parts both ship is an error rather than a silent overwrite.
fs.mkdirSync(path.join(dist, "media"));
for (const part of PARTS) {
    const media = path.join(repo, "packages", part, "media");
    if (!fs.existsSync(media)) continue;
    for (const f of fs.readdirSync(media)) {
        const to = path.join(dist, "media", f);
        if (fs.existsSync(to)) throw new Error(`two parts both ship media/${f}`);
        fs.copyFileSync(path.join(media, f), to);
    }
}
// procode's own container icon, beside the parts' view icons.
if (fs.existsSync(path.join(dist, "media", "procode-views.svg"))) throw new Error("a part ships media/procode-views.svg");
fs.copyFileSync(path.join(here, "media", "procode-views.svg"), path.join(dist, "media", "procode-views.svg"));
// A platform package's CLIs, executable, in bin/.
if (TARGET) {
    fs.mkdirSync(path.join(dist, "bin"));
    for (const { file } of CLIS) {
        const to = path.join(dist, "bin", path.basename(file));
        fs.copyFileSync(file, to);
        fs.chmodSync(to, 0o755);
    }
}
// pdf.js, beside the bundle where Knowledge imports it from (index-vscode/src/pdf.ts).
fs.cpSync(path.join(repo, "packages", "index-vscode", "out", "pdfjs"), path.join(dist, "out", "pdfjs"), { recursive: true });
fs.copyFileSync(path.join(repo, "LICENSE"), path.join(dist, "LICENSE"));
// The skills, whole folders, so what is added to a project matches this
// build's tools.
fs.cpSync(path.join(repo, ".claude", "skills"), path.join(dist, "skills"), { recursive: true });
// The Extensions view's icon: a PNG rendered from media/procode.svg, since
// VS Code does not take an SVG there.
fs.copyFileSync(path.join(here, "media", "procode.png"), path.join(dist, "icon.png"));
// dist/ holds exactly what ships; this only tells vsce so.
fs.writeFileSync(path.join(dist, ".vscodeignore"), "**/*.map\n");
// The Marketplace page: the extension's own README, not the repository's.
fs.copyFileSync(path.join(here, "README.md"), path.join(dist, "README.md"));
// Ship the release notes so the installed extension exposes its changelog.
fs.copyFileSync(path.join(repo, "CHANGELOG.md"), path.join(dist, "CHANGELOG.md"));

/* ----------------------------------------------------------------- bundles */

await esbuild.build({
    entryPoints: [path.join(here, "src", "extension.ts")],
    outfile: path.join(dist, "out", "extension.js"),
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node18",
    logLevel: "warning",
    external: ["vscode"],
});
// An optional part's host bundle, already self-contained (its own build
// inlined its store), loaded by src/extension.ts when present.
if (WITH_ASK) {
    fs.mkdirSync(path.join(dist, "out", "parts"));
    fs.copyFileSync(path.join(repo, "packages", "ask-vscode", "out", "extension.js"), path.join(dist, "out", "parts", "ask.js"));
}
for (const [name, entry] of [
    ["coboard", `require(${JSON.stringify(path.join(repo, "packages/coboard/out/mcp.js"))}).main();`],
    ["codereview", `require(${JSON.stringify(path.join(repo, "packages/coboard/out/codereview.js"))}).main();`],
    ["techdocs", `require(${JSON.stringify(path.join(repo, "packages/techdocs/out/mcp.js"))}).main();`],
    [
        "kb",
        `require(${JSON.stringify(path.join(repo, "packages/kb-mcp/out/main.js"))}).main().then(` +
            `(code) => { process.exitCode = code; },` +
            `(e) => { process.stderr.write("kb-mcp: " + (e && e.message ? e.message : String(e)) + "\\n"); process.exitCode = 2; });`,
    ],
]) {
    await esbuild.build({
        stdin: { contents: entry, resolveDir: repo, loader: "js" },
        outfile: path.join(dist, "out", "mcp", `${name}.js`),
        bundle: true,
        format: "cjs",
        platform: "node",
        target: "node18",
        logLevel: "warning",
    });
}
console.log(`combined: built ${dist}`);

/* ---------------------------------------------------------------- package */

if (process.argv.includes("--package")) {
    // A .vsix that would fail to start is not worth producing.
    const checked = TARGET ? ["--target", TARGET] : [];
    execFileSync(process.execPath, [path.join(here, "scripts", "check.mjs"), ...checked], { cwd: here, stdio: "inherit" });
    // A build with ask is named for it, so it is never mistaken for the one to publish.
    const name = ["procode", VERSION, ...(TARGET ? [TARGET] : []), ...(WITH_ASK ? ["ask"] : [])].join("-");
    const out = path.join(here, `${name}.vsix`);
    const target = TARGET ? ["--target", TARGET] : [];
    node(bin("@vscode", "vsce", "vsce"), ["package", "--no-dependencies", ...target, "--out", out], dist);
    console.log(`combined: packaged ${out}`);
}
