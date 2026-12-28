---
name: tickets
description: The workflow for working a ticket in this repository — coboard board, lap session, git — from picking it up to closing it. Use whenever you start, continue or finish work on a board ticket (T-<n>), or the user asks you to work on tickets.
compatibility: Requires the coboard MCP server, the lap CLI (cli/lap-cli) and git.
metadata:
  version: "6"
---

# tickets — one ticket, start to finish

Three records follow every piece of work, and they point at each other:

- the **board** (coboard MCP: `board_*`) says what and why, and holds the
  summary comment;
- **lap** records every edit with its intent and behavior, in a session
  tagged with the ticket (`board_sessions` lists them on the ticket);
- **git** holds the result, one commit per ticket, its message ending in
  `(T-<n>)`.

The lap skill covers lap itself, including where it is (`~/.procode/bin/lap`
with procode installed, else `lap` on PATH); this is the loop around it.

## Independent code review

When a ticket has `reviewRequired`, use the codereview MCP server before
closing. Call `review_request` with the ticket, worktree if needed, and
target branch as base for committed changes. Include new untracked source
files explicitly. Check the scope, acceptance criteria and engineering
guidelines, then answer each question. Fix gaps before `review_submit`.
Poll `review_get` by ID until the review finishes. An audit can be wrong.
Verify every finding independently against the code, requirements and tests.
After revisions request a fresh review. Never disable a required review
or force completion. Leave the ticket for review if approval is missing.

## Review feedback

When asked to address feedback, use `board_review_list`, then
`board_review_get` with `include_diff: true` to read the original changes.
Follow the loop below; reply through `board_review_comment` with fix hashes
and verification. Resolve threads only when explicitly asked; edits do not
resolve them. Finish revisions with `ticket_finish status=review` unless the
user asked to close the ticket.

`reviewed` marks progress, not approval. `board_review_decide` records a
decision without changing ticket status. Use `board_review_submit` only for
an explicitly requested outcome on the current session: approve and close
(`done`), or request changes (`changes_requested`). Neither merges code.

## The loop

1. **Pick it up.** `board_get T-<n>` — read the description and its
   *Done when*. Then `board_update T-<n> status=doing assignee=claude`.
2. **Start the session.**
   `LAP_USER=claude lap session start "T-<n>: <what>" --meta ticket=T-<n>`.
   A branch folder may be a worktree inside the project (e.g.
   `.claude/worktrees/<name>`); the lap skill's branching reference says
   how to start one and what its refusals mean.
   In a branch folder, or a folder with branches, add `--branch <name>`
   (or set `LAP_BRANCH`) here and on every `lap commit`. The board stays
   one: in a lap branch folder coboard works the parent's board by itself;
   an agent in any other folder sets `COBOARD_DIR` to the project's (in
   VS Code, the **Board › Board Folder** setting does the same). If coboard
   answers `stale_parent`, the branch's parent folder moved: point
   `COBOARD_DIR` at it rather than working the branch's copy.
   One session per ticket. Check `lap session current` first; end a stale
   one only after its edits are committed.
3. **Work, committing edits as you go.** After each change,
   `lap status` — then `lap commit <file> -i "<why>" -b "<what it does>"`.
   When a file has several edits, commit `--edit 1` repeatedly, oldest
   first, and **look at `lap status` (or `git diff -U0`) before writing
   each behavior**, so it lands on the edit it describes. A new file is
   committed in parts: `--lines A-B` creates it with one part, and takes
   any part of the rest, in any order (`--whole-file` only for a file that is one piece; over
   50 lines lap requires one or the other). `lap commit` prints the new commit's short hash; cite it as
   `#<hash>` when a later commit depends on it. A behavior (or intent) that
   landed on the wrong edit, or says something the edit does not do, is
   corrected with `lap amend <commit> [--branch <name>] -i … -b …` (the
   `--branch` where branches exist, as for commit) — not in a later commit's
   message and not in the board comment.
4. **A change that splits into many fragments** (a function moved, a file
   reworked): give every fragment the **same intent**, saying what the
   whole change is for, and its **own behavior**, saying what that
   fragment does. Never number fragments `(1/n) … (n/n)`. lap cannot follow
   a move; the shared intent is what ties the fragments together.
5. **Test.** Run the suites the change touches, and the combined build's
   check when a manifest, command or MCP server changed
   (`npm run build --workspace combined && node packages/combined/scripts/check.mjs`).
   UI: render it (headless Chrome over the real bundle) in a light and a
   dark theme.
6. **Finish it: `ticket_finish`.** Once every edit of the session is
   committed in lap, one call completes the session:
   `ticket_finish {ticket, done, decided?, left?, subject, tests?,
   not_verified?, status?}`. It refuses, changing nothing, when the ticket
   has no active session or a file the session touched has edits lap has
   not recorded: commit them, then call it again. Otherwise it ends the
   session with the summary (`done`, `decided`, `left`, each when it says
   something; the lap skill says what goes in each), comments on the
   ticket (the session, the summary, `tests` with counts, `not_verified`),
   and sets the status (`done`, or `review` when the user should look
   first). Close a milestone or epic when its last ticket closes.
7. **git: run the command it hands back.** `ticket_finish` never runs
   git. Its answer holds `git.command`, which stages exactly the files
   the session touched plus `.lap/log` (and `.coboard/log.jsonl` when the
   board is in this folder) and commits with `"<subject> (T-<n>)"`. Read
   it, then run it in `git.cwd`. Never widen it to `git add -A` or `.`,
   and add **no `Co-Authored-By` or any AI attribution line**. Pending
   files it lists as `otherPending` are not this ticket's: leave them.

Without the coboard server (or with a lap from before summaries), do it by
hand: `lap status` clean for your files, `lap session end --done …`, stage
by path with `.lap/log/` and `.coboard/log.jsonl`, one commit, then
`board_comment` (the session, git hash, what changed, decided, tests, not
verified) and `board_update status=done`.

## Rules

- **No ticket ids in code comments.** Comments explain the code; the ticket
  link lives in lap (`--meta ticket=`) and the commit message.
- **New work gets a ticket first** — under the epic it belongs to, with a
  *Done when* — then the loop. A small fix still gets one.
- **Agents do not delete board items.** If the user drops a ticket, say
  which ids they should delete in the editor.
- **Never delete computed paths in shell** (`rm -rf "$X"`). Use the
  scratchpad for experiments and leave it.
- **Bringing a branch folder's work back:** in the parent folder, commit
  its own work, `git merge` the branch, then `lap merge <branch>` — in that
  order. On `git_merge_first`, run the `git merge` you skipped and merge
  again; never use `--copy-from-folder` unless the user asks for it.
- **Merging the parent into a branch is not supported.** Never `git merge`
  the parent (main) into a branch folder to stay current: its changes would
  show as the branch's own pending edits and, if committed, come back to the
  parent as branch work. To take in the parent's newer work, merge the
  branch back, then start a fresh branch.
- **The CLIs are the user's to build.** Do not add tickets for CLI
  packaging or releases unless asked.
- Report failures as failures: a skipped test, an unverified claim, a
  render only done headless — say so in the board comment.
