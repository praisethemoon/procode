# Changelog

## 0.4.0 — 2027-01-01

### Code review

- Use the `codereview` MCP server to review a Git diff in a repository or worktree, with or without a board ticket. The author checks acceptance criteria, project conventions and possible simplifications before submitting the same diff to reviewers in parallel. No lap setup is required.
- Run **procode: Configure Code Reviewers** to choose installed ACP agents, models and reasoning levels. Choose Codex, Claude, Gemini, Mistral Vibe, OpenCode or a custom ACP command. Procode uses each agent’s existing sign-in and saves the team in `.coboard/review-agents.jsonl`. It downloads no agents.
- Edit the **Common prompt** for the whole team or reset it to the built-in guidance. Each reviewer can have additional instructions. Save and Connect work in one click. Unapproved commands appear inline.
- Reviewers receive both checkout paths and separate temporary directories for optional experiments. Findings can be marked **Reproduced**, **Verified** or **Suspected**.
- The diff, included files and project guidance can total up to 50 million characters. Individual models may have lower limits.
- Open a ticket to browse numbered sessions and each reviewer’s report. Standalone reviews stay in memory. The MCP response reminds the author to verify findings before acting on them.
- Procode separates progress messages from the final JSON report. Expand **Extra logs** on a reviewer’s tab to see progress or inspect a failed response.

### Ask

- Agents can open question forms in VS Code with previews for individual choices. Ask is included and enabled by default. Turn it off with **procode: Choose MCP Servers…** or set `"procode.mcp.ask": false`.

### Board

- Tickets now support categories, structured acceptance criteria and an optional **Review required** switch. Existing tickets still open without these fields.
- Requested changes update the ticket status. Unanimous approval leaves the ticket in review for you to close. When review is required, agents cannot mark the ticket done without a current approval. You can override that check in VS Code.

### Documentation

- The README now covers quick setup. The full guide and updated screenshots are in [docs.md](https://github.com/praisethemoon/procode/blob/master/docs.md).

## 0.3.2 — 2026-10-31

### lap

- Commits and other writes no longer slow down when a branch's folder is gone. Each write used to read every branch's history once a registered folder went missing; on a large project that took a commit from 0.3 s to over 11 s. A merged branch whose folder is gone now leaves the list at the next `lap branch start`, `move`, `forget` or `lap merge`, or at a write that would otherwise need `--branch` because of it.
- `lap branch list` reads only what each branch recorded itself, not the history it started from: 15 s became a fraction of a second on the same project.
- `lap session list --all-branches --json` answers each branch's own sessions in one call.
- `lap branch forget` keeps a branch off `lap branch list`, including one known only by its log files. Its history stays readable, and `lap branch list --all` shows it. `forget` of such a branch used to answer `unknown_branch`; it now succeeds. What was forgotten is kept in `.lap/forgotten`, on this machine only, and `lap branch list --json` always includes those branches, with `forgotten: true`.
- A branch whose folder is gone and whose merge stopped a file now shows as `partly merged`, not `active`.

### Board

- Opening a ticket on a project with many branches is much faster: 29.5 s became 0.6 s on the same project.
- Review decisions apply to exact Lap history. New edits require review again for affected files, while unrelated files retain their reviewed state. **Approve & close** records approval of the current session range and closes the ticket, requiring all ticket threads resolved. **Request changes** saves feedback and sets the new **changes requested** ticket state, available in filters, status selectors and Kanban. Neither action merges Git changes.
- Toggle a review between individual edit diffs and the combined changes.
- Review layout is tidier: the toolbar, diffs and explanations line up, rows collapse, navigation stays in view, and switching files keeps its place.
- Seven MCP tools now let agents read review scopes and threads, comment, reply, resolve or reopen concerns, and record decisions. The explicit submission tool validates the current linked session before changing ticket status; the existing decision tool remains status-neutral. **Copy agent handoff** prepares an instruction to paste into an agent; leaving a comment never starts an agent automatically.
- Ticket details now show the current review status, latest whole-session decision and outstanding feedback, with resolved discussion and earlier decisions available on expansion.
- Edit comment boxes now open beneath the selected edit's controls, expanding the aligned diff/explanation row. File and line comments open beside their own context, and drafts remain separate when switching comment targets within a file.
- Saved edit discussions stay beside their descriptions, with unresolved comments and replies expanded. Resolved threads collapse into an expandable summary; reopening restores the full discussion.

### Techdocs

- Pages can be zoomed and exported to PDF.
- Handle Cmd+C/Ctrl+C inside the document iframe and provide its selection to the viewer's native Copy event. Remove the Copy selection toolbar button and panel-wide shortcut override while retaining document isolation.

## 0.3.1 — 2026-10-21

### Board

- Session reviews now show each file's net diff beside the recorded intents and behaviors that explain it. Browse by file or intent with a compact file list; expand the timeline for individual edits, including changes that cancel out.
- Diffs use Pierre Diffs and Shiki for syntax highlighting and word-level changes, with Baukasten colors that follow the editor theme. The viewer and language grammars load on demand.
- Comment on a file, a recorded edit, or historical diff lines. Shift-click selects a range on the same before/after side; keyboard line controls remain available. Threads support replies, explicit resolution, reopening, and viewing the original change.
- Review decisions apply to exact Lap history. New edits require review again for affected files, while unrelated files retain their reviewed state. Session approval requires no open ticket threads and does not merge Git changes or close the ticket.
- Comments and decisions store small references in the existing `.coboard/log.jsonl`, without copied source, diffs, snapshots, or new folders. Original changes are reconstructed from Lap; unavailable history is reported explicitly.
- Six new MCP tools let agents read review scopes and threads, comment, reply, resolve or reopen concerns, and record decisions. **Copy agent handoff** prepares an instruction to paste into an agent; leaving a comment never starts an agent automatically.
- Open reviews refresh as the board and Lap change, including reviews using a shared board outside the workspace.

## 0.3.0 — 2026-10-15

### Extension

- Codex is set up like Claude Code. **procode: Set Up MCP** and **procode: Add Skills** first ask which agent: Claude Code (`.mcp.json`, `.claude/skills/`) or Codex (`.codex/config.toml`, `.agents/skills/`). In `.codex/config.toml` only procode's own `[mcp_servers.…]` tables change; every other line stays as it was. Codex reads that file only in a project it trusts.
- The commands are renamed to match: `procode.setUpClaudeMcp` is now `procode.setUpMcp`, and `procode.addClaudeSkills` is now `procode.addSkills`. A keybinding on an old id needs updating.
- Skills update notices name the agent and folder they are about.

### lap

- Deleting a file no longer trips the message checks: a delete's behavior may repeat the previous one, so deleting many files for one reason needs no `--force-message`. `-b` is optional for a delete (lap writes "Deletes <file>."). The intent is still required.

## 0.2.0 — 2026-10-03

### Extension

- procode's icon is now lap's spiral: in the activity bar, the Extensions view, the README and the website.
- Each MCP server can be turned on or off, under the procode › MCP settings or with **procode: Choose MCP Servers…**. A server that is off is left out of VS Code's agent, and **procode: Set Up MCP for Claude Code** takes out the `.mcp.json` entry it wrote for it. Entries you added by hand are never touched.

### Lap History

- A badge on procode's icon counts the files with edits lap has not recorded yet, as git's does. After VS Code starts, it appears once the procode sidebar has been opened.
- An untrack (below) shows with its own icon, and the Change filter can pick it.

### lap

- `lap untrack <path>…` stops tracking files lap recorded, such as ones `.lapignore` names now, without starting a new history. A folder means every tracked file in it. The files stay on disk and their history stays readable. A file with edits lap has not recorded is refused unless `--force`.
- `lap status` lists tracked files that `.lapignore` now names, with the command that stops tracking them.
- A history with untracks needs this lap: an older one keeps those files tracked.

### Board

- `ticket_finish` (MCP) closes a ticket in one step: it ends the ticket's lap session with a summary, comments on the ticket, sets its status, and hands back the git command that commits exactly the files the session touched. It never runs git.

### Knowledge

- **Index This Workspace** files the open folders, each into its own collection, from the Command Palette or the view's toolbar.
- A document tab has a toolbar: the file name, find with highlighting, zoom from 20% to 400%, and Save As.
- `kb_add` (MCP) files web pages by URL, fetched and filed as they are served.
- kb's models are one download, `kb-models.zip`, unzipped into `~/.kb/models`.

### Skills

- The lap skill explains `lap untrack`, and the tickets skill closes tickets with `ticket_finish`. Projects that added them with **procode: Add Skills for Claude Code** are offered the update.

## 0.1.1 — 2026-09-30

### Extension

- The extension is called Progressive Coding in the VS Code Marketplace and Open VSX. Its id stays `praisethemoon.procode-tools`, so 0.1.0 updates in place.

### Board

- Links inside a board tab now open in that tab, like a browser, instead of a new tab each time. ⌘-click (Ctrl-click on Windows and Linux), middle-click, or ⌘/Ctrl+Enter on a Kanban card opens a new tab. An item that already has a tab is focused instead.
- Each board tab has its own back and forward history, on VS Code's Go Back and Go Forward keys (⌃- and ⌃⇧- on macOS, Alt+← and Alt+→ on Windows, Ctrl+Alt+- and Ctrl+Shift+- on Linux) and on the mouse's back and forward buttons.

## 0.1.0 — 2026-09-29

First release.
