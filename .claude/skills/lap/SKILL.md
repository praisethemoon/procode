---
name: lap
description: Record fine-grained edit history with the lap CLI while coding. Use whenever a lap repository (.lap directory) exists in the project, or the user asks to track edits with lap. Teaches the session -> edit -> commit cadence, one-edit-per-commit recovery, and history search.
compatibility: "Requires the lap CLI (cli/lap-cli): at ~/.procode/bin/lap when procode's VS Code extension is installed, else on PATH."
metadata:
  version: "6"
---

# lap — fine-grained edit recording

lap is a flight recorder for your work: every small edit gets committed with
its intent and what it does, grouped into purposeful sessions. It is
independent of git and never modifies files.

**Where lap is.** Run it as `~/.procode/bin/lap`: procode's VS Code
extension puts it there. Without the extension, use `lap` from PATH. This
skill writes `lap` for short; read it as whichever of the two you have.

## Identity

Commits record who made them. If you are an agent, set `LAP_USER` so your
commits are attributable (e.g. `LAP_USER="claude/bugfix-agent"`); otherwise
lap falls back to `git config user.name`, then the OS username.

## Cadence (follow this strictly)

**CORE RULE: RUN `lap commit` IMMEDIATELY AFTER EVERY FILE EDIT, BEFORE
MAKING THE NEXT EDIT. DO NOT BATCH EDITS AND RECORD THEM AFTERWARD.**

An edit is one deliberate file-edit operation, not a keystroke. If it touches
separate locations, record each hunk before continuing. Include intermediate
attempts and corrections: later edits can overwrite them, and recording the
final diff cannot recover that history. Git holds the completed result.

1. **Before starting a task**: `lap session start "<task purpose>"` — one
   session per coherent task (a bug fix, a feature slice). If a session is
   already active (`lap session current`), decide: continue it if the task
   is the same, otherwise `lap session end` first.
2. **After every file edit you make**: commit it immediately.
   ```
   lap commit <file> -i "<why this edit exists>" -b "<what it makes the code do>"
   ```
   It prints the new commit's id and short hash: `[L42 fa9cebd] ...`.
   If lap detects several hunks, commit them individually as described below;
   finish recording this operation before making another edit.
3. **When the task is done**: `lap session end`, with a summary when the
   session did more than its purpose says:
   ```
   lap session end --done "<what it achieved>" \
       --decided "<choices someone may question, and why>" \
       --left "<what is unfinished, broken or deliberately not done>"
   ```
   Every part is optional; give the ones that say something. **Done** is
   the outcome (the purpose was the plan). **Decided** is what no single
   commit shows: a choice between approaches, a scope cut, with the
   reason. **Left** is what the next person must know is not there. Keep
   each to a sentence or three of facts, not a narrative. Or `-F <file|->`
   with `Done:`, `Decided:` and `Left:` sections. `lap rr` shows it first.

## Commit messages: intent and behavior

Every commit has two fields, both required:

- **intent** (`-i`) — *why* the edit exists: the goal it serves, written as
  the goal, not the mechanics. Edits that serve one goal **share** an
  intent, word for word.
- **behavior** (`-b`) — *what this edit makes the code do*. Every commit
  has its own; a hunk that cannot say what it does is a hunk to rethink.

Write enough to judge the change, without a sentence quota. Intent names
the problem or desired outcome; behavior explains this edit's contribution.
For a non-obvious choice, include the failure it prevents, invariant it
preserves, or relevant tradeoff. Keep mechanical steps brief; avoid "same as
above" and repeated background. Put broader decisions in the session summary,
and distinguish expected effects from verified results.

Fictional examples (behavior under a shared intent):

- **Routine:** intent "Make account settings reachable from the profile menu."
  Weak: "Change URL." Better: "Point Settings at the existing account page
  instead of the missing route." That is enough; no extra rationale needed.
- **Non-obvious:** intent "Keep search results consistent with the latest query."
  Weak: "Add an ID check." Better: "Ignore responses from older requests, so
  a slow earlier search cannot overwrite results for the current query."

A goal that takes an import and its use is two commits with one intent:

```
lap commit src/App.tsx -i "Route the graph place to its view." \
  -b "Render Graph when the target place is graph; every other place still gets Collections."
  # -> [L42 fa9cebd] ...
lap commit src/App.tsx -i "Route the graph place to its view." \
  -b "Import Graph for the graph route in #fa9cebd."
```

- **Cite another commit by its hash**, as `#` plus the short hash that
  `lap commit` printed (`#fa9cebd`). Words around it are yours ("needs",
  "fixes", "reverts"); readers follow it with `lap show fa9cebd`, and the
  editor views turn it into a link.
- **Never number fragments** (`(1/3) … (3/3)`, `(n/m)`). A shared intent
  is what ties fragments together; each fragment's behavior says what that
  piece does.
- Multiline is welcome in either field; the first line is its summary.
- For long text, avoid shell quoting by writing both fields to a file (or
  stdin) with `-F`: a line `Intent:`, its text, a line `Behavior:`, its
  text (either order, each once):
  ```
  printf 'Intent:\nRoute the graph place to its view.\n\nBehavior:\nImport Graph for the graph route in #fa9cebd.\n' \
    | lap commit src/App.tsx -F -
  ```
  (`-F` and `-i`/`-b` are mutually exclusive.)

### When lap refuses the message

`lap commit` checks the message before writing anything:

| error | meaning | fix |
|---|---|---|
| `missing_intent` / `missing_behavior` | a field was not given | give both `-i` and `-b` |
| `message_too_short` | intent or behavior has fewer than 3 words | say it in a sentence |
| `behavior_repeats_intent` | the behavior is (nearly) the intent's words | say what *this edit* does, not why |
| `behavior_repeats_previous` | the behavior is (nearly) the session's previous one | say what this edit does that the last one did not |
| `behavior_restates_code` | the behavior is (nearly) the changed lines' words | say what the lines *do*, not what they say |
| `bad_message_file` | the `-F` file is not two `Intent:`/`Behavior:` sections | fix the file |

`--force-message` skips the three repetition checks (never the length
check) and marks the commit `forced`, which `lap show` and `lap rr` print.
Use it only when a near-duplicate is honestly the right description —
e.g. the same one-line fix applied to two copies of a function — never to
get past a message you could have written better.

Unknown flags are refused (`unknown_flag`), naming the flag.

`--dry-run` checks a commit without making it: it picks the edit, runs the
message checks and prints what would be recorded, failing exactly as the
commit would, and writes nothing. Use it to test a message, to see which
edit `--edit N` takes, or before a batch of baseline commits.

### A message written wrong: `lap amend`

When a commit's intent or behavior turns out wrong (it describes another
fragment, it claims what the edit does not do), **correct it with
`lap amend`** — never in a later commit's message (which describes only
its own edit) or in a board comment:

```
lap amend fa9cebd -i "<the intent, repeated if it was right>" -b "<what the edit really does>"
```

Where branches exist (this folder is a branch, or has branches of its
own), add `--branch <name>` as for `lap commit`: this folder's branch, or
`main` in the folder the branches started from; without it lap refuses
with `branch_required`.

Both fields are always given, and the commit message checks apply. It
appends a correction and changes nothing already written; the commit then
shows the new text everywhere, marked "amended", and `lap show` keeps the
earlier ones. The code is not touched: a wrong *edit* is fixed by a new
commit. Only this folder's own commits can be amended (in a branch folder,
not those from before its base: `not_own_commit`); `lap merge` carries a
branch's amendments to the parent.

## When a commit is rejected: "N separate edits detected"

You changed more than one place in the file, with at least one non-blank
unchanged line between the places (gaps of only blank lines never split an
edit — a rewrite around blank lines is one commit). lap lists the edits,
numbered, with line ranges. Commit them one at a time, oldest first, each
with its own behavior (and the shared intent, if they serve one goal):

```
lap commit src/foo.c -i "<goal>" -b "<what the first edit does>" --edit 1
lap commit src/foo.c -i "<goal>" -b "<what the second edit does>" --edit 1   # renumbered!
```

After each commit the remaining edits are re-detected and renumbered — run
`lap status` (or read the fresh error listing) rather than reusing old
numbers or old line ranges. `--lines A-B` also works: it names a listed
range whole, or any part of an added run of lines (an edit that only adds
lines). An edit that replaces lines is taken whole.

## Other situations

- `"no active session"` → start one, or use `--no-session` only for
  genuinely task-independent commits (e.g. committing `.lapignore` itself).
- **A new file is committed in parts.** `lap commit f.c --lines A-B`
  creates it with just those lines (any range); lap then lists the rest
  as ordinary pending edits, and `--lines` takes any part of them, in any
  order (or `--edit 1` for a whole one). Split along the file's natural
  seams — types, one function or a few — each part with its own behavior,
  sharing the intent. Up to 50 lines
  may go in whole without flags; a larger new file committed whole is
  refused (`large_create`) unless you pass `--whole-file`, which is only
  for a file that is one piece (generated output, a fixture, data — or
  put it in `.lapignore`). `--edit` is refused on a new file, and both
  `--edit` and `--lines` on a deleted one: there is nothing to pick.
- Deleting a file is also a commit:
  `rm` it, then `lap commit <file> -i "why it is gone"`. `-b` is optional
  for a delete (lap writes "Deletes <file>."), and a delete's behavior may
  repeat the last one, so deleting many files for one reason needs no
  `--force-message`.
- **Renaming is two commits**, because lap tracks paths, not file identity.
  Record the old path's disappearance and the new path's appearance, and
  make each behavior name the other path:
  ```
  mv src/old.c src/new.c
  lap commit src/old.c -i "Name the module after what it does." -b "Removes src/old.c; its content moved to src/new.c."
  lap commit src/new.c -i "Name the module after what it does." -b "Adds src/new.c, renamed from src/old.c with no content changes."
  ```
  Blame and `lap log --file` cannot follow a rename, but those messages
  make the trail findable with `lap search --msg "old.c"`. You know it is a
  rename; the history only knows if you say so. If the content changed in
  transit, say what changed instead of hiding it behind "renamed".
- **`unreadable` in `lap status`**: a file lap cannot read ("cannot be read:
  fix its permissions"), or a folder it cannot open (`unreadable  d/`,
  whose contents are unknown). It is never shown as deleted or clean, and
  `lap commit` refuses it (`unreadable`). Fix the permissions, or ask the
  user — never commit around it.
- Binary files are not tracked; add noisy build output to `.lapignore`.
  `.lapignore` keeps lap from recording files it has not recorded yet. A
  file recorded before it was ignored stays tracked: its edits still show
  in `lap status`, which lists it under `tracked but ignored`. To stop
  tracking it, `lap untrack <path> -i "<why>"` (a folder: every tracked
  file in it): one commit per file in the session, the file stays on disk
  and its history stays readable. It refuses a file with edits lap has
  not recorded; commit them first, or ask the user before `--force`.
- `lap status --json`, and `--json` on every command, when you want to
  parse output.
- Output is coloured only at a terminal, so piped output is plain. If you
  run lap through a pseudo-terminal, pass `--color=never` (or set
  `NO_COLOR=1`) to keep escape sequences out of what you read back.

## Branches: parallel work in other folders

Parallel work goes in a **branch folder** (a git worktree) with its own
line of history; two agents in one folder see each other's edits as theirs.

```
git worktree add ../proj-parser -b parser && cd ../proj-parser
lap branch start parser --from ../proj
lap commit f.c --branch parser -i "…" -b "…"        # work, naming the branch
cd ../proj && git merge parser && lap merge parser   # back, in this order
```

Where branches exist, `lap commit` and `lap session start` need `--branch
<name>` (`main` in the first folder) or `LAP_BRANCH`. Never `git merge` the
parent into a branch folder. **Before starting, merging or fixing a branch,
read [references/branches.md](references/branches.md).**

## Using the history (do this before changing unfamiliar code)

- Why does this line exist? →
  `lap search --file <f> --line <n>` (current line number; pending edits
  are reported as pending).
- When did this string appear/disappear? →
  `lap search --text "<str>" [--added|--removed]`.
- What happened in a task? → `lap session list`, then
  `lap log --session S<n>`: each commit with its intent and its behavior
  (`--intent-only` / `--behavior-only` for one); no need to read the chunk
  files.
- Read one commit in full (intent, behavior, diff): `lap show L<n>`, or
  by hash or hash prefix (`lap show fa9cebd`, `#fa9cebd` works too); add
  `--full-file` to see the whole file as of that commit.
- **Review a whole piece of work** — before handing it over, or to catch up
  on someone else's: `lap rr <session>` prints the trajectory (commits in
  order, grouped under their shared intent, each with its behavior) and
  the net change (each file diffed from before the
  work to after, so cancelled-out edits vanish and many commits to one
  function read as a single change). `lap rr <from> <to>` reviews a range
  (ids or hashes);
  `lap rr` alone reviews the latest session.

## Sanity

`lap verify` checks the log's hash chain; `lap verify --deep` also replays
history against the shadow store and snapshot cache. `lap rebuild`
reconstructs every cache from the log — run it after copying a repo by its
log alone, deleting a cache under `.lap/`, or when a cache looks wrong.
Truth lives in the log; the caches are regenerable. Three files are not
caches and are never rebuilt: `.lap/lineage` (what makes a folder a
branch — never delete it, or the folder takes itself for main),
`.lap/parent` and `.lap/branches.json` (this machine's record of where a
branch's parent and branches are).
