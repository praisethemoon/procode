#!/bin/sh
# End-to-end tests: drive the real lap binary through full workflows in a
# throwaway directory. Requires LAP=<absolute path to the lap binary>.
set -u
LAP="${LAP:?set LAP to the lap binary path}"

TESTS=0
FAILED=0
CUR=""

t() { CUR="$1"; TESTS=$((TESTS + 1)); }
fail() { FAILED=$((FAILED + 1)); echo "FAIL [$CUR] $1"; }

expect_ok() {
    if ! "$@" >/dev/null 2>&1; then fail "expected success: $*"; fi
}
expect_fail() {
    if "$@" >/dev/null 2>&1; then fail "expected failure: $*"; fi
}
# expect_grep <pattern> <cmd...>: command output (stdout+stderr) must match
expect_grep() {
    pat="$1"; shift
    out=$("$@" 2>&1)
    if ! printf '%s\n' "$out" | grep -q "$pat"; then
        fail "expected /$pat/ in: $*
--- output ---
$out
--------------"
    fi
}
expect_not_grep() {
    pat="$1"; shift
    out=$("$@" 2>&1)
    if printf '%s\n' "$out" | grep -q "$pat"; then
        fail "expected NO /$pat/ in: $*
--- output ---
$out
--------------"
    fi
}

# The history is chunk files under .lap/log/. Appends go to the open chunk
# (the highest-numbered main chunk); history prints every chunk, in order.
open_chunk() { ls .lap/log/main.*.jsonl | LC_ALL=C sort | tail -1; }
history() { cat $(ls .lap/log/main.*.jsonl | LC_ALL=C sort); }

SRC=$(cd "$(dirname "$0")/../../src" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/lap-e2e.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
cd "$WORK" || exit 1

# ---------------------------------------------------------------- help
t "lap --help lists every command and flag SPEC.md documents"
HELP=$("$LAP" --help)
for w in init status commit amend untrack log show search session rr verify rebuild \
    "branch start" "branch list" "branch forget" "move <branch> <path>" merge \
    -F --edit --lines --force-message --no-session --dry-run "--branch <name>" \
    --full-file --file --line --text --added --removed --msg --session --since \
    --until --limit --meta --deep --verify --no-diff --from --copy-from-folder \
    --json --color= --no-color "<branch>/S<n>" "--branch=feat"; do
    printf '%s\n' "$HELP" | grep -qF -e "$w" || fail "the help does not mention $w"
done
# every command's line names --branch where SPEC gives it one
for c in "log " "show <commit>" "rr "; do
    printf '%s\n' "$HELP" | grep -F -e "$c" -A1 | grep -qF -e "--branch" ||
        fail "the help's $c line lacks --branch"
done
printf '%s\n' "$HELP" | grep -F -e "session list" | grep -qF -e "--branch" ||
    fail "the help does not give session list --branch"

t "--help, -h and lap help <command> answer for every command and subcommand, outside a repository"
for c in init status commit amend untrack log show search session "session start" \
    "session end" "session list" "session current" verify rebuild rr review \
    branch "branch start" "branch list" "branch forget" "branch move" merge; do
    # shellcheck disable=SC2086
    for how in "$c --help" "$c -h" "help $c"; do
        out=$("$LAP" $how 2>/dev/null); rc=$?
        [ "$rc" = 0 ] || fail "lap $how exited $rc"
        err=$("$LAP" $how 2>&1 >/dev/null)
        [ -n "$err" ] && fail "lap $how wrote to stderr: $err"
        name=$c; [ "$c" = review ] && name=rr
        printf '%s\n' "$out" | head -1 | grep -q "^usage: lap $name" ||
            fail "lap $how does not start with its usage: $(printf '%s' "$out" | head -1)"
        printf '%s\n' "$out" | grep -q '^flags:' || fail "lap $how lists no flags"
    done
done
[ -e .lap ] && fail "asking for help made a repository"
expect_grep "^usage: lap commit" "$LAP" commit notes.txt -i "x" --help
expect_grep "^usage: lap session start" "$LAP" session start "purpose" --meta ticket=T-1 -h
expect_grep "subcommands" "$LAP" session --help
expect_fail "$LAP" help nope
expect_fail "$LAP" help session nope
# a flag's value is never read as asking for help
expect_grep "not inside a lap repository" "$LAP" log --file -h

t "every flag a command's source reads is in that command's --help"
for f in "$SRC"/cmd_*.c; do
    c=$(basename "$f" .c); c=${c#cmd_}
    [ "$c" = common ] && continue
    help=$("$LAP" "$c" --help 2>&1)
    for flag in $(grep -o '"--*[a-zA-Z][a-zA-Z-]*"' "$f" | tr -d '"' | sort -u); do
        printf '%s\n' "$help" | grep -qE -e "(^|[ ,])$flag([ ,=]|\$)" ||
            fail "lap $c reads $flag, which lap $c --help does not list"
    done
done

# ---------------------------------------------------------------- init
t "init creates the repository"
expect_ok "$LAP" init
[ -d .lap ] || fail ".lap directory missing"
[ -f .lap/log/main.000001.jsonl ] || fail "the first chunk is missing"
[ -e .lap/log.jsonl ] && fail "init created the single-file log"
[ -f .lap/state.json ] || fail "state.json missing"
[ -f .lapignore ] || fail "starter .lapignore missing"
grep -qx '.coboard/' .lapignore || fail "the starter .lapignore does not list the board's folder"

t "second init fails"
expect_fail "$LAP" init

t "verify passes on a fresh repository"
expect_grep "chain ok" "$LAP" verify

# ------------------------------------------------------- session gating
t "commit without a session is rejected"
printf 'alpha\nbeta\ngamma\n' > notes.txt
expect_fail "$LAP" commit notes.txt -i "should be rejected" -b "applies test step 63"
expect_grep "no_session" "$LAP" commit notes.txt -i "x in this test" -b "applies test step 64" --json

t "commit with --no-session works without a session"
printf 'standalone\n' > solo.txt
expect_ok "$LAP" commit solo.txt -i "standalone note, deliberately outside sessions" -b "applies test step 68" --no-session
expect_grep '"session":null' "$LAP" log --json
expect_ok "$LAP" commit .lapignore -i "starter ignore list from lap init" -b "applies test step 70" --no-session

t "session start/current/end lifecycle"
expect_ok "$LAP" session start "capture the notes file"
expect_grep "S1" "$LAP" session current
expect_fail "$LAP" session start "second session while one is active"
expect_ok "$LAP" session end
expect_fail "$LAP" session end
expect_ok "$LAP" session start "capture the notes file, take two"

t "session needs a message"
"$LAP" session end >/dev/null 2>&1
expect_fail "$LAP" session start
expect_ok "$LAP" session start "real work"

# --------------------------------------------------------- create commit
t "new file commits whole content as one edit"
expect_ok "$LAP" commit notes.txt -i "seed notes: alpha/beta/gamma baseline" -b "applies test step 87"
expect_grep "create" "$LAP" log
expect_grep "no changes" "$LAP" commit notes.txt -i "nothing changed in this test" -b "applies test step 89"

# ------------------------------------------------- single edit commit
t "single-region change commits without a selector"
printf 'alpha\nBETA\ngamma\n' > notes.txt
expect_ok "$LAP" commit notes.txt -i "shout beta: it is the important one" -b "applies test step 94"
expect_grep "clean" "$LAP" status

# -------------------------------------------------- multi edit workflow
t "two separated edits are rejected and listed"
printf 'ALPHA\nBETA\nGAMMA\n' > notes.txt
expect_fail "$LAP" commit notes.txt -i "two edits at once" -b "applies test step 100"
expect_grep "2 separate edits" "$LAP" commit notes.txt -i "two edits in this test" -b "applies test step 101"
expect_grep "multiple_edits" "$LAP" commit notes.txt -i "x in this test" -b "applies test step 102" --json

t "--edit selects one region; the rest stays pending"
expect_ok "$LAP" commit notes.txt -i "uppercase alpha in this test" -b "applies test step 105" --edit 1
expect_grep "1 edit" "$LAP" status
expect_ok "$LAP" commit notes.txt -i "uppercase gamma in this test" -b "applies test step 107" --edit 1
expect_grep "clean" "$LAP" status

t "--lines names a whole edit; a range over two edits is refused"
printf 'ALPHA\nbeta2\nGAMMA\ndelta\n' > notes.txt
expect_fail "$LAP" commit notes.txt -i "bad range in this test" -b "applies test step 112" --lines 1-4
expect_ok "$LAP" commit notes.txt -i "lower beta again" -b "applies test step 113" --lines 2-2
expect_ok "$LAP" commit notes.txt -i "append delta in this test" -b "applies test step 114" --lines 4-4
expect_grep "clean" "$LAP" status

t "--edit out of range is a clean error"
printf 'ALPHA\nbeta3\nGAMMA\ndelta\n' > notes.txt
expect_fail "$LAP" commit notes.txt -i "x in this test" -b "applies test step 119" --edit 7
expect_ok "$LAP" commit notes.txt -i "beta version 3" -b "applies test step 120"

# ------------------------------------------------------------- status
t "status reports states and numbered edits"
printf 'one\ntwo\n' > fresh.txt
printf 'ALPHA\nbeta4\nGAMMA\nDELTA\n' > notes.txt
expect_grep "new       fresh.txt" "$LAP" status
expect_grep "modified  notes.txt" "$LAP" status
expect_grep "\[2\]" "$LAP" status
expect_grep '"state":"new"' "$LAP" status --json
rm fresh.txt
expect_ok "$LAP" commit notes.txt -i "beta version 4" -b "applies test step 131" --edit 1
expect_ok "$LAP" commit notes.txt -i "uppercase delta in this test" -b "applies test step 132" --edit 1

# --------------------------------------------------------------- log
t "log filters by file and session"
expect_grep "notes.txt" "$LAP" log --file notes.txt
expect_not_grep "solo.txt" "$LAP" log --file notes.txt
expect_grep '"commits"' "$LAP" log --json
expect_grep "uppercase delta" "$LAP" log -n 1
expect_not_grep "seed notes" "$LAP" log -n 1

# --------------------------------------------------------------- show
t "show renders a commit and reconstructs the file"
ID=$("$LAP" log --file notes.txt --json | sed 's/.*"commits":\[{"id":"\([^"]*\)".*/\1/')
[ -n "$ID" ] || fail "could not extract a commit id"
expect_grep "commit $ID" "$LAP" show "$ID"
expect_grep "@@" "$LAP" show "$ID"
expect_grep "file after this commit" "$LAP" show "$ID" --full-file
expect_grep '"file_content"' "$LAP" show "$ID" --full-file --json
expect_fail "$LAP" show L9999

# ------------------------------------------------------------- search
t "search --line traces a committed line"
expect_grep "last touched by" "$LAP" search --file notes.txt --line 2
expect_grep '"pending":false' "$LAP" search --file notes.txt --line 2 --json

t "search --line flags pending edits"
printf 'ALPHA\nbeta4\nGAMMA\nDELTA\nnew tail\n' > notes.txt
expect_grep "pending" "$LAP" search --file notes.txt --line 5
expect_ok "$LAP" commit notes.txt -i "tail marker for search tests" -b "applies test step 160"

t "search --text finds added content"
expect_grep "tail marker" "$LAP" search --text "new tail"
expect_grep "added line" "$LAP" search --text "new tail"
expect_grep "no matching commits" "$LAP" search --text "never-written-string"

t "search --msg and --session filters"
expect_grep "seed notes" "$LAP" search --msg "baseline"
expect_grep "standalone" "$LAP" search --msg "standalone"
expect_not_grep "standalone" "$LAP" search --session S3
expect_grep "no matching commits" "$LAP" search --msg baseline --session S1

# ------------------------------------------------------------- delete
t "deleting a file is a commit"
rm notes.txt
expect_grep "deleted   notes.txt" "$LAP" status
expect_ok "$LAP" commit notes.txt -i "notes.txt retired after the tests" -b "applies test step 177"
expect_grep "clean" "$LAP" status
expect_grep "delete" "$LAP" log -n 1

# ------------------------------------------------------------ ignore
t ".lapignore hides files and blocks commits"
printf '*.log\n' >> .lapignore
printf 'noise\n' > debug.log
expect_not_grep "debug.log" "$LAP" status
expect_fail "$LAP" commit debug.log -i "should be refused" -b "applies test step 186"
expect_ok "$LAP" commit .lapignore -i "ignore build noise: *.log" -b "applies test step 187"

# ------------------------------------------------------ subdirectories
t "files in subdirectories work from repo root and from inside"
mkdir -p src/deep
printf 'content\n' > src/deep/mod.c
expect_ok "$LAP" commit src/deep/mod.c -i "deep module placeholder" -b "applies test step 193"
( cd src/deep && "$LAP" status >/dev/null 2>&1 ) || fail "status from subdir"
( cd src/deep && "$LAP" commit mod.c -i "no change expected" -b "applies test step 195" ) \
    >/dev/null 2>&1 && fail "expected no-changes failure from subdir"

t "paths outside the repository are rejected"
expect_fail "$LAP" commit /etc/hosts -i "outside in this test" -b "applies test step 199"

# ------------------------------------------- trailing-newline handling
t "trailing-newline-only change is one committable edit"
printf 'x\ny' > tail.txt
expect_ok "$LAP" commit tail.txt -i "tail file without trailing newline" -b "applies test step 204"
printf 'x\ny\n' > tail.txt
expect_grep "1 edit" "$LAP" status
expect_ok "$LAP" commit tail.txt -i "add trailing newline for POSIX tools" -b "applies test step 207"
expect_grep "clean" "$LAP" status

# ------------------------------------------------------------- verify
t "verify --deep passes on a healthy repository"
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep '"chain_ok":true' "$LAP" verify --json

t "state.json loss self-heals (readers in memory, writers persist)"
NEXT_BEFORE=$(sed 's/.*"next_commit":\([0-9]*\).*/\1/' .lap/state.json)
rm .lap/state.json
expect_grep "clean" "$LAP" status
[ -f .lap/state.json ] && fail "a read-only command must not write state"
printf 'healed\n' > heal0.txt
expect_ok "$LAP" commit heal0.txt -i "the first writer after state loss persists the healed state" -b "applies test step 221"
NEXT_AFTER=$(sed 's/.*"next_commit":\([0-9]*\).*/\1/' .lap/state.json)
[ "$((NEXT_BEFORE + 1))" = "$NEXT_AFTER" ] || \
    fail "healed next_commit $NEXT_AFTER != $NEXT_BEFORE + 1"

t "log tampering is detected"
C=$(open_chunk)
cp "$C" .lap/tamper.bak
sed 's/retired after the tests/RETIRED AFTER THE TESTS/' \
    .lap/tamper.bak > "$C"
expect_grep "CHAIN BROKEN" "$LAP" verify
expect_fail "$LAP" verify
mv .lap/tamper.bak "$C"
expect_grep "chain ok" "$LAP" verify

# ------------------------------------------- blank lines are not anchors
t "edits separated only by blank lines are ONE edit"
printf 'aaa\n\nbbb\nxxx\nccc\n\nddd\n' > blanky.txt
expect_ok "$LAP" commit blanky.txt -i "blanky baseline: two blocks split by a real anchor line xxx" -b "applies test step 238"
printf 'AAA\n\nBBB\nxxx\nccc\n\nddd\n' > blanky.txt
expect_grep "1 edit" "$LAP" status
expect_ok "$LAP" commit blanky.txt -i "rewrite the first block: blank gap must not split it" -b "applies test step 241"
printf 'AAA\n\nBBB\nxxx\nCCC\n\nDDD\n' > blanky.txt
expect_grep "1 edit" "$LAP" status
expect_ok "$LAP" commit blanky.txt -i "rewrite the second block in one commit too" -b "applies test step 244"
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep

t "edits across a non-blank line still split"
printf 'ZZZ\n\nBBB\nxxx\nCCC\n\nQQQ\n' > blanky.txt
expect_grep "2 edits" "$LAP" status
expect_ok "$LAP" commit blanky.txt -i "first block again" -b "applies test step 251" --edit 1
expect_ok "$LAP" commit blanky.txt -i "last block again" -b "applies test step 252" --edit 1

# ------------------------------------------------- message via -F / stdin
t "message from a file with -F: Intent: and Behavior: sections"
printf 'Intent:\nsummary from file\n\nlong rationale line two\n\nBehavior:\nwrites the fmsg fixture file\n' > msg.tmp
printf 'file-msg-test\n' > fmsg.txt
expect_ok "$LAP" commit fmsg.txt -F msg.tmp
expect_grep "summary from file" "$LAP" log -n 1
# --msg matches the FULL intent (the hit word is on line 3), while the
# result row displays the summary line
expect_grep "summary from file" "$LAP" search --msg "rationale"
expect_grep "long rationale line two" "$LAP" search --msg "rationale" --json
# and the behavior too
expect_grep "summary from file" "$LAP" search --msg "fmsg fixture"
expect_grep "writes the fmsg fixture file" "$LAP" show L$(( $("$LAP" log -n 1 --json | sed 's/.*"id":"L\([0-9]*\)".*/\1/') ))

t "message from stdin with -F -, sections in either order"
printf 'stdin-msg-test\n' > smsg.txt
printf 'Behavior:\npiped behavior text here\nIntent:\npiped summary\npiped detail' | "$LAP" commit smsg.txt -F - \
    >/dev/null 2>&1 || fail "stdin commit failed"
expect_grep "piped summary" "$LAP" log -n 1

t "bad -F files are refused with bad_message_file"
printf 'x\n' > conflict.txt
printf 'preamble\nIntent:\na b c\nBehavior:\nd e f\n' > pre.tmp
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F pre.tmp --json
printf 'Intent:\na b c\n' > half.tmp
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F half.tmp --json
printf 'Intent:\na b c\nIntent:\nx y z\nBehavior:\nd e f\n' > twice.tmp
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F twice.tmp --json
printf 'Intent:\n\nBehavior:\nd e f\n' > hollow.tmp
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F hollow.tmp --json
: > empty.tmp
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F empty.tmp --json
expect_grep "bad_message_file" "$LAP" commit conflict.txt -F no-such.tmp --json

t "-i/-b and -F together are rejected; each field is required"
expect_fail "$LAP" commit conflict.txt -i "a b c" -b "d e f" -F msg.tmp
expect_grep "missing_intent" "$LAP" commit conflict.txt -b "records the conflict file" --json
expect_grep "missing_behavior" "$LAP" commit conflict.txt -i "land the conflict file" --json
expect_grep "missing_intent" "$LAP" commit conflict.txt -i "   " -b "records the conflict file" --json
expect_ok "$LAP" commit conflict.txt --intent "conflict.txt landed with long flags" --behavior "creates conflict.txt holding one x line"

t "commit confirmation echoes the id, short hash and intent summary"
printf 'echo-check\n' > echocheck.txt
expect_grep '^\[L[0-9]* [0-9a-f]\{7\}\] .*"message summary appears in output"' \
    "$LAP" commit echocheck.txt -i "message summary appears in output" -b "creates the echo-check fixture"
expect_grep '"hash":"[0-9a-f]\{64\}"' "$LAP" log -n 1 --json

# ------------------------------------------------------- message checks
t "the message checks refuse weak messages before anything is written"
BEFORE=$(history | wc -c)
printf 'check-a\n' > checks.txt
expect_grep "message_too_short" "$LAP" commit checks.txt -i "fix it" -b "adds the check-a line" --json
expect_grep "message_too_short" "$LAP" commit checks.txt -i "cover the message checks" -b "adds it" --json
expect_grep "behavior_repeats_intent" "$LAP" commit checks.txt -i "cover the message checks" -b "cover the message checks" --json
expect_grep "behavior_restates_code" "$LAP" commit checks.txt -i "cover the message checks" -b "check a check" --json
[ "$(history | wc -c)" = "$BEFORE" ] || fail "a refused commit wrote to the log"
expect_ok "$LAP" commit checks.txt -i "cover the message checks" -b "creates the file the checks run against"
printf 'check-a\ncheck-b\n' > checks.txt
expect_grep "behavior_repeats_previous" "$LAP" commit checks.txt -i "cover the message checks" -b "creates the file the checks run against" --json

t "--force-message skips the repetition checks, never the length, and is recorded"
expect_grep "message_too_short" "$LAP" commit checks.txt -i "fix it" -b "b" --force-message --json
expect_ok "$LAP" commit checks.txt -i "cover the message checks" -b "creates the file the checks run against" --force-message
expect_grep '"forced":true' "$LAP" log -n 1 --json
expect_grep "forced" "$LAP" show "$("$LAP" log -n 1 --json | sed 's/.*"id":"\([^"]*\)".*/\1/')"
history | grep -q '"forced":true' || fail "forced is not in the log"
printf 'check-a\ncheck-b\ncheck-c\n' > checks.txt
expect_ok "$LAP" commit checks.txt -i "cover the message checks" -b "appends a third line to exercise a plain commit"

t "deleting files for one reason repeats its behavior unforced; -b is optional for a delete"
printf 'one\n' > gone-a.txt; printf 'two\n' > gone-b.txt; printf 'three\n' > gone-c.txt
expect_ok "$LAP" commit gone-a.txt -i "files the delete checks remove" -b "creates the first file to delete"
expect_ok "$LAP" commit gone-b.txt -i "files the delete checks remove" -b "creates the second file to delete"
expect_ok "$LAP" commit gone-c.txt -i "files the delete checks remove" -b "creates the third file to delete"
rm gone-a.txt gone-b.txt gone-c.txt
expect_ok "$LAP" commit gone-a.txt -i "retire the files of the delete checks" -b "deletes the file; it is no longer needed"
expect_ok "$LAP" commit gone-b.txt -i "retire the files of the delete checks" -b "deletes the file; it is no longer needed"
expect_not_grep '"forced":true' "$LAP" log -n 1 --json
expect_grep "message_too_short" "$LAP" commit gone-c.txt -i "drop it" --json
expect_ok "$LAP" commit gone-c.txt -i "retire the files of the delete checks"
expect_grep '"behavior":"Deletes gone-c.txt."' "$LAP" log -n 1 --json
printf 'check-a\ncheck-b\ncheck-c\ncheck-d\n' > checks.txt
expect_grep "missing_behavior" "$LAP" commit checks.txt -i "only a delete may leave the behavior out" --json
printf 'check-a\ncheck-b\ncheck-c\n' > checks.txt
tail -1 "$(open_chunk)" | grep -q '"forced"' && fail "forced written on an unforced commit"

t "--no-session commits skip the previous-behavior check"
printf 'ns1\n' > ns.txt
expect_ok "$LAP" commit ns.txt -i "outside any session" -b "creates the ns fixture file" --no-session
printf 'ns1\nns2\n' > ns.txt
expect_ok "$LAP" commit ns.txt -i "outside any session" -b "creates the ns fixture file" --no-session

# --------------------------------------------------- commit references
t "a commit is found by id, full hash, prefix, with # and in upper case"
HID=$("$LAP" log -n 1 --json | sed 's/.*"id":"\([^"]*\)".*/\1/')
FULL=$("$LAP" log -n 1 --json | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/')
SHORT=$(printf '%s' "$FULL" | cut -c1-7)
UP=$(printf '%s' "$SHORT" | tr 'a-f' 'A-F')
expect_grep "commit $HID $FULL" "$LAP" show "$HID"
expect_grep "commit $HID " "$LAP" show "$FULL"
expect_grep "commit $HID " "$LAP" show "$SHORT"
expect_grep "commit $HID " "$LAP" show "#$SHORT"
expect_grep "commit $HID " "$LAP" show "$UP"
expect_grep "\"id\":\"$HID\"" "$LAP" show "$SHORT" --json
expect_grep "$HID  *$SHORT" "$LAP" log -n 1

t "bad references: unknown_ref, too short, not hex"
expect_grep "unknown_ref" "$LAP" show 0000000 --json
expect_grep "unknown_ref" "$LAP" show L99999 --json
expect_grep "unknown_ref" "$LAP" show abc12 --json
expect_grep "unknown_ref" "$LAP" show zzzzzzz --json

t "a hash prefix shared by two commits is ambiguous_ref, listing both"
# Seven hex digits almost never collide by chance, so the fixture forges a
# pair: a birthday search over commit records that differ only in a nonce
# finds two whose hashes share their first 7 digits in ~20k tries. They
# are appended to a throwaway repository's log with an arbitrary prev: the
# chain is broken, which readers tolerate, and lookup never consults it.
if command -v python3 >/dev/null 2>&1; then
    mkdir -p "$WORK/amb" && cd "$WORK/amb" || exit 1
    "$LAP" init >/dev/null 2>&1
    python3 - "$(open_chunk)" <<'PY' || fail "could not forge a collision"
import hashlib, sys
def rec(cid, nonce):
    return ('{"type":"commit","id":"%s","session":null,"file":"f.txt",'
            '"op":"create","old_start":1,"old_lines":0,"new_start":1,'
            '"new_lines":0,"eof_nl":true,"old_text":[],"new_text":[],'
            '"intent":"forge a hash prefix collision",'
            '"behavior":"nonce %d of the search","ts":"2026-01-01T00:00:00Z",'
            '"prev":"%s"}' % (cid, nonce, "0" * 64))
pfx = lambda l: hashlib.sha256(l.encode()).hexdigest()[:7]
one, two = {}, {}
n = 0
while True:
    a, b = rec("L1", n), rec("L2", n)
    one[pfx(a)] = a
    two[pfx(b)] = b
    hit = pfx(a) if pfx(a) in two else (pfx(b) if pfx(b) in one else None)
    if hit:
        with open(sys.argv[1], "a") as f:
            f.write(one[hit] + "\n" + two[hit] + "\n")
        break
    n += 1
PY
    PFX=$(python3 -c "
import hashlib
l=open('$(open_chunk)','rb').read().split(b'\\n')
print(hashlib.sha256(l[-2]).hexdigest()[:7])")
    expect_grep "ambiguous_ref" "$LAP" show "$PFX" --json
    expect_grep "L1 $PFX, L2 $PFX" "$LAP" show "$PFX"
    cd "$WORK" && rm -rf amb
else
    echo "skip: python3 not found, the ambiguous_ref fixture did not run"
fi

t "unknown flags are refused, naming the flag, before anything runs"
BEFORE=$(history | wc -c)
printf 'uf\n' > uf.txt
expect_grep "unknown_flag" "$LAP" commit uf.txt -m "old spelling" --json
expect_grep "unknown flag -m" "$LAP" commit uf.txt -m "old spelling"
expect_grep "unknown flag -x" "$LAP" commit uf.txt -x "text" -i "a b c" -b "d e f"
expect_grep "unknown_flag" "$LAP" session start "x y z" -m "old" --json
expect_grep "unknown_flag" "$LAP" log --since 2020 --json
expect_grep "unknown_flag" "$LAP" show L1 --bogus --json
expect_grep "unknown_flag" "$LAP" status --verbose --json
expect_grep "unknown_flag" "$LAP" verify --quick --json
expect_grep "unknown_flag" "$LAP" rebuild --force --json
expect_grep "unknown_flag" "$LAP" init --bare --json
expect_grep "unknown_flag" "$LAP" search --msg x --regex --json
expect_grep "unknown_flag" "$LAP" rr --session S1 --json
expect_grep "unknown_flag" "$LAP" rr --from L1 --to L2 --json
[ "$(history | wc -c)" = "$BEFORE" ] || fail "a refused command wrote to the log"
# colour flags belong to lap and are accepted by every command
expect_ok "$LAP" log -n 1 --color=never
expect_ok "$LAP" status --no-color
# a long value flag takes its value joined too; a value flag with none is usage
expect_grep '"error":"usage","message":"--branch needs a value"' "$LAP" log --json --branch
expect_grep "needs a value" "$LAP" commit uf.txt -i "a b c" -b "d e f" --lines
expect_grep '"error":"usage"' "$LAP" search --json --msg
[ "$("$LAP" log --session=S1 --json)" = "$("$LAP" log --session S1 --json)" ] ||
    fail "--session=S1 and --session S1 differ"
[ "$("$LAP" search --msg=a --json)" = "$("$LAP" search --msg a --json)" ] ||
    fail "--msg=a and --msg a differ"
expect_grep '"commits":\[{' "$LAP" search --msg=a --json
expect_grep "unknown_flag" "$LAP" log --bogus=1 --json
expect_grep "unknown_flag" "$LAP" commit uf.txt -i=x -b "d e f" --json
[ "$(history | wc -c)" = "$BEFORE" ] || fail "a refused command wrote to the log"
rm -f uf.txt

t "session start takes its purpose from -F, not both"
"$LAP" session end >/dev/null 2>&1
printf 'purpose from a file\n\nwith detail\n' > purpose.tmp
expect_grep "purpose from a file" "$LAP" session start -F purpose.tmp
"$LAP" session end >/dev/null 2>&1
expect_fail "$LAP" session start "an argument" -F purpose.tmp
printf 'piped purpose\n' | "$LAP" session start -F - >/dev/null 2>&1 \
    || fail "session start -F - failed"
expect_grep "piped purpose" "$LAP" session current
"$LAP" session end >/dev/null 2>&1
expect_ok "$LAP" session start "real work, resumed"

t "a log holding a msg-only commit is refused"
mkdir -p "$WORK/oldlog" && cd "$WORK/oldlog" || exit 1
"$LAP" init >/dev/null 2>&1
printf '{"type":"commit","id":"L1","session":null,"file":"f.txt","op":"create","old_start":1,"old_lines":0,"new_start":1,"new_lines":0,"eof_nl":true,"old_text":[],"new_text":[],"msg":"an old message","ts":"2026-01-01T00:00:00Z","prev":"%s"}\n' \
    "$(python3 -c "import hashlib;print(hashlib.sha256(open('$(open_chunk)','rb').read().rstrip(b'\\n')).hexdigest())" 2>/dev/null || echo 0)" >> "$(open_chunk)"
expect_fail "$LAP" log
expect_grep "no intent and behavior" "$LAP" log
cd "$WORK" && rm -rf oldlog

# -------------------------------------------------- crash-safety repairs
t "torn log tail: readers tolerate it, the next writer repairs it"
printf '{"type":"commit","id":"L9' >> "$(open_chunk)"
expect_ok "$LAP" log
expect_grep "torn trailing record" "$LAP" verify
printf 'torn-recovery\n' > torn.txt
expect_ok "$LAP" commit torn.txt -i "commit after a crash-torn append: the writer truncates the torn bytes first" -b "applies test step 289"
expect_grep "chain ok" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep

t "verify --deep detects a missing shadow file"
rm .lap/shadow/torn.txt
expect_fail "$LAP" verify --deep
expect_grep "missing shadow" "$LAP" verify --deep
# a changed shadow too; and the index-led check finds what the whole-log
# one does
SH=$(ls .lap/shadow | grep -v '^torn.txt$' | head -n 1)
cp ".lap/shadow/$SH" .lap/shadow.bak && printf 'changed\n' >> ".lap/shadow/$SH"
expect_grep "shadow/log mismatch: $SH" "$LAP" verify --deep
DEEP=$("$LAP" verify --deep --json)
cp .lap/index .lap/index.keep && rm .lap/index
[ "$("$LAP" verify --deep --json)" = "$DEEP" ] || fail "verify --deep differs without the index"
mv .lap/index.keep .lap/index
mv .lap/shadow.bak ".lap/shadow/$SH"

t "a writing command heals lost state.json and rebuilds shadows"
rm .lap/state.json
printf 'heal-me\n' > healfile.txt
expect_ok "$LAP" commit healfile.txt -i "this write triggers a full heal first" -b "applies test step 301"
expect_grep "chain ok" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep

# ------------------------------------ partial-commit coordinate integrity
t "partial commit stores committed-file coordinates; blame stays correct"
printf 'p1\np2\np3\np4\np5\n' > coord.txt
expect_ok "$LAP" commit coord.txt -i "coord baseline in this test" -b "applies test step 308"
printf 'TOP\nTOPB\np1\np2\np3\nP4\np5\n' > coord.txt
CID=$("$LAP" commit coord.txt -i "uppercase p4 (committed before the top insertion)" -b "applies test step 310" --edit 2 --json | sed 's/.*"id":"\([^"]*\)".*/\1/')
[ -n "$CID" ] || fail "could not extract the partial commit id"
expect_grep "last touched by $CID" "$LAP" search --file coord.txt --line 6
expect_ok "$LAP" commit coord.txt -i "top insertion, committed second" -b "applies test step 313"
expect_grep "last touched by $CID" "$LAP" search --file coord.txt --line 6

t "blame on an uncommitted new file reports pending"
printf 'n1\nn2\n' > newpend.txt
expect_grep "pending" "$LAP" search --file newpend.txt --line 1
expect_grep '"pending":true' "$LAP" search --file newpend.txt --line 2 --json
expect_ok "$LAP" commit newpend.txt -i "newpend baseline in this test" -b "applies test step 320"

# ----------------------------------------------------- argument hygiene
t "a message that looks like a flag is a message, not a flag"
printf 'f1\n' > flagmsg.txt
expect_ok "$LAP" commit flagmsg.txt -i "--no-session --json --edit" -b "--lines --force-message --bogus"
expect_grep "no-session --json --edit" "$LAP" log -n 1
expect_grep '"session":"S' "$LAP" log -n 1 --json

t "-- ends flags: files named like flags are committable"
printf 'd1\n' > ./-dash.txt
expect_ok "$LAP" commit -i "dash-named file survives the parser" -b "applies test step 330" -- -dash.txt
expect_grep "dash-named" "$LAP" log -n 1

t "paths with quotes stay valid JSON in blame output"
printf 'q1\n' > 'q"uote.txt'
expect_grep 'q\\"uote.txt' "$LAP" search --file 'q"uote.txt' --line 1 --json
expect_ok "$LAP" commit 'q"uote.txt' -i "quoted-name file landed" -b "applies test step 336"

# ------------------------------------------------------------- user field
t "commits record the user (LAP_USER wins the resolution)"
printf 'u1\n' > userfile.txt
LAP_USER="e2e-test-bot" "$LAP" commit userfile.txt -i "user field: recorded from LAP_USER" -b "applies test step 341"
expect_grep '"user":"e2e-test-bot"' "$LAP" log -n 1 --json
UID_SHOW=$("$LAP" log -n 1 --json | sed 's/.*"id":"\([^"]*\)".*/\1/')
expect_grep "user: e2e-test-bot" "$LAP" show "$UID_SHOW"

# --------------------------------------------- acceleration layer / rebuild
t "reads are identical with the index, without it, and after rebuild"
WITH_IDX=$("$LAP" log -n 3)
BLAME_IDX=$("$LAP" search --file coord.txt --line 6)
rm -f .lap/index .lap/paths .lap/heads
NO_IDX=$("$LAP" log -n 3)
BLAME_NO=$("$LAP" search --file coord.txt --line 6)
[ "$WITH_IDX" = "$NO_IDX" ] || fail "log -n differs without the index"
[ "$BLAME_IDX" = "$BLAME_NO" ] || fail "blame differs without the index"
expect_ok "$LAP" rebuild
AFTER=$("$LAP" log -n 3)
[ "$WITH_IDX" = "$AFTER" ] || fail "log -n differs after rebuild"

t "the cache contract, file by file: deleting ANY one cache changes only speed"
# group deletion is not enough — a half-present index is the dangerous state
BLAME=$("$LAP" search --file coord.txt --line 6)
LOGN=$("$LAP" log -n 3)
SHOWF=$("$LAP" show "$CID" --full-file)
# status reads the shadow store and rr replays the log; both answer from a
# different direction than blame does, so both belong in this loop
STAT=$("$LAP" status)
RR=$("$LAP" rr --no-diff)
# the backup lives outside the repository: a copy inside it would show up
# as untracked files and change what status reports
CACHEBAK=$(mktemp -d "${TMPDIR:-/tmp}/lap-cachebak.XXXXXX")
# an unchecked mktemp would leave CACHEBAK empty and aim the loop's
# rm -rf "$CACHEBAK/lap" at /lap
[ -n "$CACHEBAK" ] && [ -d "$CACHEBAK" ] || { echo "mktemp failed for the cache backup" >&2; exit 1; }
for cache in index paths heads state.json snapshots shadow statcache; do
    rm -rf "$CACHEBAK/lap" && cp -R .lap "$CACHEBAK/lap"
    rm -rf ".lap/$cache"
    OUT=$("$LAP" search --file coord.txt --line 6 2>&1)
    [ "$OUT" = "$BLAME" ] || fail "rm .lap/$cache changed blame output"
    OUT=$("$LAP" log -n 3 2>&1)
    [ "$OUT" = "$LOGN" ] || fail "rm .lap/$cache changed log output"
    OUT=$("$LAP" show "$CID" --full-file 2>&1)
    [ "$OUT" = "$SHOWF" ] || fail "rm .lap/$cache changed show --full-file"
    OUT=$("$LAP" status 2>&1)
    [ "$OUT" = "$STAT" ] || fail "rm .lap/$cache changed status output"
    OUT=$("$LAP" rr --no-diff 2>&1)
    [ "$OUT" = "$RR" ] || fail "rm .lap/$cache changed rr output"
    rm -rf .lap && cp -R "$CACHEBAK/lap" .lap
done
rm -rf "$CACHEBAK"
expect_ok "$LAP" rebuild

t "a stale sidecar cannot outlive the index it belongs to"
cp .lap/heads .lap/heads.old && cp .lap/paths .lap/paths.old
printf 'stale probe\n' > stale.txt
expect_ok "$LAP" commit stale.txt -i "commit that grows the path table" -b "applies test step 395"
cp .lap/heads.old .lap/heads && cp .lap/paths.old .lap/paths   # rewind sidecars
OUT=$("$LAP" search --file stale.txt --line 1 2>&1)
rm -f .lap/heads.old .lap/paths.old
expect_ok "$LAP" rebuild
EXPECT=$("$LAP" search --file stale.txt --line 1 2>&1)
[ "$OUT" = "$EXPECT" ] || fail "stale sidecars changed blame: [$OUT] vs [$EXPECT]"

t "commit ids are verified, not just parsed"
expect_fail "$LAP" show L1x
expect_grep "unknown_ref" "$LAP" show L1x --json
rm -f .lap/index
expect_grep "unknown_ref" "$LAP" show L1x --json
expect_grep "unknown_ref" "$LAP" show L1000000 --json
expect_ok "$LAP" rebuild

t "session filters mean the same thing with and without the index"
for s in S1 S01 S1x S ""; do
    A=$("$LAP" log --session "$s" -n 5 2>&1)
    mv .lap/index .lap/index.off
    B=$("$LAP" log --session "$s" -n 5 2>&1)
    mv .lap/index.off .lap/index
    [ "$A" = "$B" ] || fail "--session '$s' differs with/without the index"
done

t "--text results match with and without the index"
A=$("$LAP" search --text "tail marker" 2>&1)
mv .lap/index .lap/index.off
B=$("$LAP" search --text "tail marker" 2>&1)
mv .lap/index.off .lap/index
[ "$A" = "$B" ] || fail "--text differs with/without the index"

t "a crashed atomic write leaves no phantom in verify"
printf 'junk\n' > .lap/shadow/coord.txt.tmp.987654
expect_grep "0 mismatch" "$LAP" verify --deep
rm -f .lap/shadow/coord.txt.tmp.987654

t "commit --dry-run shows the record, fails as the commit would, and writes nothing"
mkdir -p "$WORK/dry" && cd "$WORK/dry" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "dry run fixture" >/dev/null 2>&1
lapsum() { find .lap -type f | LC_ALL=C sort | xargs shasum; }
printf 'a\nb\nc\n' > d.txt
BEFORE=$(lapsum)
expect_grep "would record L1 in S1" "$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run
expect_grep '"dry_run":true,"record":{"type":"commit","id":"L1"' "$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run --json
expect_grep '"intent":"seed the dry run fixture","behavior":"creates d.txt with three lines"' "$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run --json
expect_not_grep '"prev"\|"hash"' "$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run --json
# the same refusals as a real commit
expect_grep "message_too_short" "$LAP" commit d.txt -i "seed it" -b "creates d.txt with three lines" --dry-run --json
expect_grep "behavior_repeats_intent" "$LAP" commit d.txt -i "seed the dry run fixture" -b "seed the dry run fixture" --dry-run --json
expect_grep "unknown_file" "$LAP" commit nope.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run --json
[ "$(lapsum)" = "$BEFORE" ] || fail "a dry run changed .lap/"
# the id it predicts is the one the commit then gets
PRED=$("$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --dry-run --json | sed 's/.*"id":"\(L[0-9]*\)".*/\1/')
REAL=$("$LAP" commit d.txt -i "seed the dry run fixture" -b "creates d.txt with three lines" --json | sed 's/.*"id":"\(L[0-9]*\)".*/\1/')
[ -n "$PRED" ] && [ "$PRED" = "$REAL" ] || fail "dry run predicted $PRED, commit got $REAL"
expect_grep "no_changes" "$LAP" commit d.txt -i "seed the dry run fixture" -b "changes d.txt again" --dry-run --json
printf 'A\nb\nC\n' > d.txt
expect_grep "multiple_edits" "$LAP" commit d.txt -i "shout the edges" -b "uppercases the first line" --dry-run --json
expect_grep "would record L2 in S1" "$LAP" commit d.txt -i "shout the edges" -b "uppercases the first line" --dry-run --edit 1
expect_grep "behavior_repeats_previous" "$LAP" commit d.txt -i "shout the edges" -b "creates d.txt with three lines" --dry-run --edit 1 --json
# a dry run is a reader: it repairs nothing it finds broken
rm .lap/state.json
printf '{"type":"commit","id":"L9' >> "$(open_chunk)"
BEFORE=$(lapsum)
expect_grep "would record L2 in S1" "$LAP" commit d.txt -i "shout the edges" -b "uppercases the first line" --dry-run --edit 1
[ "$(lapsum)" = "$BEFORE" ] || fail "a dry run repaired the repository"
cd "$WORK" && rm -rf dry

t "times: stored in UTC, shown in local time, filtered as people write them"
mkdir -p "$WORK/tz" && cd "$WORK/tz" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "time zone fixture" >/dev/null 2>&1
printf 'x\n' > t.txt
"$LAP" commit t.txt -i "seed the time zone fixture" -b "creates t.txt with one line" >/dev/null 2>&1
UTC=$("$LAP" log -n 1 --json | sed 's/.*"ts":"\([^"]*\)".*/\1/')
case "$UTC" in *T*Z) ;; *) fail "the log's JSON time is not UTC ISO: $UTC" ;; esac
# Tokyo has no daylight saving, so its offset is always +09:00
SHOWN=$(TZ=Asia/Tokyo "$LAP" log -n 1 | head -1 | awk '{print $3" "$4}')
expect_grep "date: $SHOWN +09:00" env TZ=Asia/Tokyo "$LAP" show L1
TZ=UTC "$LAP" log -n 1 | grep -q "$(printf '%s' "$UTC" | tr 'T' ' ' | tr -d Z)" \
    || fail "in UTC the shown time is not the stored one"
# what the output shows is what a filter takes
expect_grep '"id":"L1"' env TZ=Asia/Tokyo "$LAP" search --since "$SHOWN" --json
expect_grep '"id":"L1"' env TZ=Asia/Tokyo "$LAP" search --until "$SHOWN" --json
expect_grep '"id":"L1"' env TZ=Asia/Tokyo "$LAP" search --since "$UTC" --json
expect_grep '"commits":\[\]' env TZ=UTC "$LAP" search --since "$SHOWN" --json
expect_grep "bad_time" "$LAP" search --since yesterday --json
cd "$WORK" && rm -rf tz

t "status keeps a stat cache and trusts it only for settled, unchanged files"
mkdir -p "$WORK/stat" && cd "$WORK/stat" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "stat cache fixture" >/dev/null 2>&1
printf 'one\ntwo\n' > kept.txt
printf 'alpha\nbeta\n' > same.txt
printf 'fresh\n' > racy.txt
for f in kept.txt same.txt racy.txt .lapignore; do
    "$LAP" commit "$f" -i "seed the stat cache fixture" -b "records $f as it was written" >/dev/null 2>&1
done
# settled: modified long before any status run; racy.txt is dated in the
# future, so it is never older than a run and must never be cached
touch -t 202001010000 kept.txt same.txt .lapignore
touch -t 209901010000 racy.txt
expect_grep "clean" "$LAP" status
[ -f .lap/statcache ] || fail "status wrote no stat cache"
grep -q ' kept.txt$' .lap/statcache || fail "a settled clean file has no entry"
grep -q ' racy.txt$' .lap/statcache && fail "a file not older than the run was cached"
# served from the cache, not read: new bytes, same size, the old mtime put
# back, and status still calls it clean — until the cache is gone
printf 'ONE\nTWO\n' > kept.txt && touch -t 202001010000 kept.txt
expect_grep "clean" "$LAP" status
rm .lap/statcache
expect_grep "modified  kept.txt" "$LAP" status
printf 'one\ntwo\n' > kept.txt && touch -t 202001010000 kept.txt
"$LAP" status >/dev/null 2>&1
# an edit that keeps the size is found: the mtime moved
printf 'ALPHA\nbeta\n' > same.txt
expect_grep "modified  same.txt" "$LAP" status
printf 'alpha\nbeta\n' > same.txt && touch -t 202001010000 same.txt
# a racy file's edit is found even with its size and mtime unchanged
printf 'FRESH\n' > racy.txt && touch -t 209901010000 racy.txt
expect_grep "modified  racy.txt" "$LAP" status
printf 'fresh\n' > racy.txt && touch -t 209901010000 racy.txt
# a commit moves the file's head, so its old entry no longer applies
printf 'one\ntwo\nthree\n' > kept.txt
"$LAP" commit kept.txt -i "seed the stat cache fixture" -b "appends a third line to kept.txt" >/dev/null 2>&1
touch -t 202001010000 kept.txt
expect_grep "clean" "$LAP" status
printf 'one\ntwo\nTHREE\n' > kept.txt && touch -t 202001010000 kept.txt
rm .lap/statcache
expect_grep "modified  kept.txt" "$LAP" status
printf 'one\ntwo\nthree\n' > kept.txt && touch -t 202001010000 kept.txt
# a deleted tracked file is found through the index, with no shadow walk
rm same.txt
expect_grep "deleted   same.txt" "$LAP" status
rm .lap/index
expect_grep "deleted   same.txt" "$LAP" status
"$LAP" rebuild >/dev/null 2>&1
printf 'alpha\nbeta\n' > same.txt && touch -t 202001010000 same.txt

t "status refreshes the stat cache only when the lock is free"
if command -v python3 >/dev/null 2>&1; then
    rm -f .lap/statcache
    # hold the writer lock while status runs: output unchanged, no cache
    python3 -c '
import fcntl, subprocess, sys
f = open(".lap/lock", "w")
fcntl.flock(f, fcntl.LOCK_EX)
sys.exit(subprocess.run([sys.argv[1], "status"], capture_output=True).returncode)
' "$LAP" || fail "status failed while a writer held the lock"
    [ -f .lap/statcache ] && fail "status wrote the stat cache under a held lock"
    expect_grep "clean" "$LAP" status
    [ -f .lap/statcache ] || fail "status wrote no stat cache once the lock was free"
else
    echo "skip: python3 not found, the held-lock case did not run"
fi
cd "$WORK" && rm -rf stat

t "the cache contract: rm every cache, readers still work, rebuild restores"
rm -rf .lap/shadow .lap/snapshots .lap/state.json \
       .lap/index .lap/paths .lap/heads .lap/statcache
expect_ok "$LAP" log -n 1
expect_ok "$LAP" rebuild
expect_grep "chain ok" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "clean" "$LAP" status

t "rebuild --verify fails on a tampered log"
C=$(open_chunk)
cp "$C" .lap/tamper.bak
sed 's/quoted-name file landed/QUOTED-NAME FILE LANDED/' \
    .lap/tamper.bak > "$C"
expect_fail "$LAP" rebuild --verify
mv .lap/tamper.bak "$C"
expect_ok "$LAP" rebuild --verify

# ----------------------------------------------------------- snapshots
t "hot files earn snapshots; replay stays exact; verify audits them"
printf 'snap base\n' > snapfile.txt
expect_ok "$LAP" commit snapfile.txt -i "snapshot probe baseline" -b "applies test step 451"
i=0
while [ $i -lt 20 ]; do
    printf 'snap base edited %s\n' "$i" > snapfile.txt
    "$LAP" commit snapfile.txt -i "snapshot probe edit $i" -b "applies test step 455 round $i" >/dev/null \
        || fail "snapshot probe commit $i"
    i=$((i + 1))
done
[ -f .lap/snapshots/snapfile.txt.jsonl ] || fail "no snapshot was taken"
SID=$("$LAP" log -n 1 --file snapfile.txt --json | \
      sed 's/.*"id":"\([^"]*\)".*/\1/')
expect_grep "snap base edited 19" "$LAP" show "$SID" --full-file
expect_grep "0 mismatch" "$LAP" verify --deep

t "a corrupted snapshot is caught by verify --deep and cured by rebuild"
cp .lap/snapshots/snapfile.txt.jsonl .lap/snap.bak
sed 's/snap base/SNAP BASE/' .lap/snapshots/snapfile.txt.jsonl \
    > .lap/snap.t && mv .lap/snap.t .lap/snapshots/snapfile.txt.jsonl
expect_grep "stale snapshot" "$LAP" verify --deep
expect_fail "$LAP" verify --deep
expect_ok "$LAP" rebuild
expect_grep "0 mismatch" "$LAP" verify --deep
rm -f .lap/snap.bak

t "snapshots are throwaway: deleting them changes nothing but speed"
BEFORE_SNAP=$("$LAP" show "$SID" --full-file)
rm -rf .lap/snapshots
AFTER_SNAP=$("$LAP" show "$SID" --full-file)
[ "$BEFORE_SNAP" = "$AFTER_SNAP" ] || fail "replay differs without snapshots"
expect_ok "$LAP" rebuild

# --------------------------------------------------------------- json
t "json outputs stay machine-readable"
expect_grep '"ok":true' "$LAP" status --json
expect_grep '"ok":true' "$LAP" session list --json
expect_grep '"ok":false' "$LAP" show L9999 --json

# ---------------------------------------------------- session metadata
t "a session carries metadata, and list filters by it"
mkdir -p "$WORK/meta" && cd "$WORK/meta"
"$LAP" init >/dev/null 2>&1
expect_grep '"id":"S1"' "$LAP" session start "fix the parser" \
    --meta ticket=T-12 --meta epic=E-1 --meta tries=2 --json
expect_grep '"meta":{"ticket":"T-12","epic":"E-1","tries":2}' \
    "$LAP" session current --json
expect_grep '"meta":{"ticket":"T-12","epic":"E-1","tries":2}' \
    history
"$LAP" session end >/dev/null 2>&1
"$LAP" session start "unrelated" >/dev/null 2>&1
expect_grep '"meta":{}' "$LAP" session list --json
expect_grep '"id":"S1"' "$LAP" session list --meta ticket=T-12 --json
expect_grep '"id":"S1"' "$LAP" session list --meta tries=2 --json
expect_not_grep '"id":"S1"' "$LAP" session list --meta tries=3 --json
expect_not_grep '"id":"S2"' "$LAP" session list --meta ticket=T-12 --json
expect_grep 'ticket=T-12' "$LAP" session list
expect_grep 'chain ok' "$LAP" verify
expect_ok "$LAP" rebuild
expect_grep '"ticket":"T-12"' "$LAP" session list --json

t "bad metadata is refused before anything is written"
"$LAP" session end >/dev/null 2>&1
expect_grep '"error":"bad_meta"' "$LAP" session start x --meta noequals --json
expect_grep '"error":"bad_meta"' "$LAP" session start x --meta 1up=1 --json
expect_grep '"error":"bad_meta"' "$LAP" session start x --meta a-b=1 --json
expect_grep '"error":"bad_meta"' "$LAP" session start x \
    --meta a=1 --meta a=2 --json
expect_grep 'no active session' "$LAP" session current
cd "$WORK"

# --------------------------------------------------- review requests
t "rr collapses a session into its trajectory and net change"
mkdir -p "$WORK/rr" && cd "$WORK/rr"
"$LAP" init >/dev/null 2>&1
"$LAP" session start "add retry handling" >/dev/null 2>&1
printf 'int fetch(void) {\n    return send();\n}\n' > fetch.c
"$LAP" commit fetch.c -i "the fetcher as it was" -b "creates fetch.c returning send() directly" >/dev/null 2>&1
printf 'int fetch(void) {\n    int s = send();\n    return s;\n}\n' > fetch.c
"$LAP" commit fetch.c -i "retry on 429: staging returns it under load" -b "hold the status so we can branch on it" >/dev/null 2>&1
printf 'int fetch(void) {\n    int s = send();\n    if (s == 429) return retry();\n    return s;\n}\n' > fetch.c
"$LAP" commit fetch.c -i "retry on 429: staging returns it under load" -b "calls retry() when send() answered 429" >/dev/null 2>&1
printf 'tmp\n' > scratch.txt
"$LAP" commit scratch.txt -i "scratch for the experiment" -b "applies test step 532" >/dev/null 2>&1
rm scratch.txt
"$LAP" commit scratch.txt -i "experiment done in this test" -b "applies test step 534" >/dev/null 2>&1
"$LAP" session end >/dev/null 2>&1

expect_grep "add retry handling" "$LAP" rr S1
expect_grep "trajectory:" "$LAP" rr S1
expect_grep "retry on 429" "$LAP" rr S1          # the reasoning, in order
expect_grep "net change:" "$LAP" rr S1
expect_grep "429" "$LAP" rr S1                   # the code, collapsed

t "rr shows edits that cancelled out as no net change"
expect_grep "no net change" "$LAP" rr S1

t "rr collapses many commits to one file into one hunk"
# three commits touched fetch.c; the net change must read as a single
# create, not as three successive diffs
HUNKS=$("$LAP" rr S1 | grep -c '@@')
[ "$HUNKS" = "1" ] || fail "expected 1 net hunk, got $HUNKS"

t "rr groups consecutive commits under their shared intent"
[ "$("$LAP" rr S1 --no-diff | grep -c 'retry on 429')" = "1" ] \
    || fail "a shared intent was printed more than once"
expect_grep "L2 .*hold the status" "$LAP" rr S1
expect_grep "L3 .*calls retry()" "$LAP" rr S1
[ "$("$LAP" rr S1 --json | grep -o '"intent":' | wc -l | tr -d ' ')" = "5" ] \
    || fail "the JSON trajectory is not one entry per commit"

t "rr accepts an inclusive commit range, by id or by hash"
expect_grep "L2..L3" "$LAP" rr L2 L3
expect_not_grep "the fetcher as it was" "$LAP" rr L2 L3
expect_grep "hold the status" "$LAP" rr L2 L3
H2=$("$LAP" show L2 --json | sed 's/.*"hash":"\([0-9a-f]\{7\}\).*/\1/')
H3=$("$LAP" show L3 --json | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/')
expect_grep "calls retry()" "$LAP" rr "#$H2" "$H3"
expect_not_grep "the fetcher as it was" "$LAP" rr "#$H2" "$H3"
expect_grep "unknown_ref" "$LAP" rr L2 L99 --json
expect_grep "empty_range" "$LAP" rr L3 L2 --json

t "rr with no target reviews the most recent session"
expect_grep "add retry handling" "$LAP" rr

t "rr is read-only and machine-readable"
BEFORE_RR=$("$LAP" verify)
"$LAP" rr S1 >/dev/null 2>&1
[ "$("$LAP" verify)" = "$BEFORE_RR" ] || fail "rr changed the repository"
expect_grep '"trajectory"' "$LAP" rr S1 --json
expect_grep '"added"' "$LAP" rr S1 --json
expect_fail "$LAP" rr S99

t "--no-diff drops the hunks but keeps the summary, in both shapes"
expect_not_grep '@@' "$LAP" rr S1 --no-diff
expect_grep "fetch.c" "$LAP" rr S1 --no-diff
expect_not_grep '"diff"' "$LAP" rr S1 --no-diff --json
expect_grep '"added"' "$LAP" rr S1 --no-diff --json
cd "$WORK"

# ------------------------------------------------------------- colour
# Every other scenario in this file reads lap through a pipe, which is
# exactly where colour must not appear — so these checks compare the two
# modes against each other instead of describing either one.
mkdir -p "$WORK/color" && cd "$WORK/color"
"$LAP" init >/dev/null 2>&1
"$LAP" session start "paint the terminal" >/dev/null 2>&1
printf 'alpha\nbeta\n' > tint.txt
"$LAP" commit tint.txt -i "seed the file the colour tests read" -b "applies test step 583" >/dev/null 2>&1
printf 'alpha\nBETA\n' > tint.txt
"$LAP" commit tint.txt -i "shout beta so there is a diff to colour" -b "applies test step 585" >/dev/null 2>&1
printf 'alpha\nBETA\ngamma\n' > tint.txt

ESC=$(printf '\033')
strip_ansi() { sed "s/${ESC}\[[0-9;]*m//g"; }
has_esc() { printf '%s' "$1" | grep -q "$ESC"; }

# check_color <args...>: a pipe stays plain, --color=never matches it
# byte for byte, --color=always adds escapes, and removing those escapes
# gives the piped bytes back — that last one is the layout guarantee.
check_color() {
    plain=$("$LAP" "$@" 2>&1)
    never=$("$LAP" --color=never "$@" 2>&1)
    always=$("$LAP" --color=always "$@" 2>&1)
    ! has_esc "$plain" || fail "escapes reached a pipe: lap $*"
    [ "$plain" = "$never" ] || fail "--color=never differs from a pipe: lap $*"
    has_esc "$always" || fail "--color=always printed no colour: lap $*"
    [ "$(printf '%s' "$always" | strip_ansi)" = "$plain" ] || \
        fail "colour changed the layout: lap $*"
}

t "colour reaches a terminal, never a pipe, and never moves anything"
check_color status
check_color log
check_color show L1
check_color show L1 --full-file
check_color search --text BETA
check_color search --file tint.txt --line 1
check_color session list
check_color session current
check_color rr
check_color rr --no-diff
check_color verify --deep

t "json is never coloured, in either spelling of an escape"
# a raw ESC cannot survive JSON encoding — it comes out as  — so
# grepping for the byte alone passes while escapes sit in the payload
no_escapes_json() {
    out=$("$LAP" --color=always "$@" 2>&1)
    ! printf '%s' "$out" | grep -q "$ESC" || fail "raw escape in json: lap $*"
    ! printf '%s' "$out" | grep -q 'u001b' || fail "encoded escape: lap $*"
}
no_escapes_json status --json
no_escapes_json log --json
no_escapes_json show L1 --json
no_escapes_json show L1 --full-file --json
no_escapes_json search --text BETA --json
no_escapes_json session list --json
no_escapes_json rr --json
no_escapes_json rr --no-diff --json
no_escapes_json verify --deep --json
no_escapes_json show L9999 --json

t "NO_COLOR overrides even an explicit --color=always"
has_esc "$(NO_COLOR=1 "$LAP" --color=always log 2>&1)" && \
    fail "NO_COLOR did not disable colour"
has_esc "$(NO_COLOR= "$LAP" --color=always log 2>&1)" || \
    fail "an empty NO_COLOR disabled colour"

t "the last colour flag on the line wins"
has_esc "$("$LAP" --color=always --no-color log 2>&1)" && \
    fail "--no-color did not override an earlier --color=always"
has_esc "$("$LAP" --no-color --color=always log 2>&1)" || \
    fail "--color=always did not override an earlier --no-color"

t "errors are coloured for a human and plain for a pipe"
has_esc "$("$LAP" --color=always show L9999 2>&1)" || fail "error uncoloured"
has_esc "$("$LAP" show L9999 2>&1)" && fail "escapes in a piped error"

t "--color rejects a mode that does not exist"
expect_fail "$LAP" --color=purple log
expect_grep "auto, always or never" "$LAP" --color=purple log
expect_grep '"ok":false' "$LAP" --color=purple status --json

t "the colour flag reads the same before or after the command"
[ "$("$LAP" --color=always log 2>&1)" = "$("$LAP" log --color=always 2>&1)" ] \
    || fail "--color behaved differently before and after the command"

t "a value that looks like a flag is data, not a flag"
# these used to abort before the command ran, committing nothing
expect_ok "$LAP" commit tint.txt -i "--color=true was replaced by --color=auto" -b "applies test step 665"
printf 'alpha\nBETA\ngamma\ndelta\n' > tint.txt
expect_ok "$LAP" commit tint.txt -i "--no-color is also spelled --color=never" -b "applies test step 667"
expect_ok "$LAP" search --text "--color=1"
has_esc "$("$LAP" log -n 1 2>&1)" && fail "a message switched colour on"

t "a path after -- is a path, not a colour flag"
printf 'x\n' > './--color=always'
has_esc "$("$LAP" commit -i "a file whose name looks like a flag" -b "applies test step 673" \
    -- --color=always 2>&1)" && fail "a filename switched colour on"
rm -f './--color=always'
cd "$WORK"

# ----------------------------------- control bytes in recorded data
# Recorded history is meant to be shared, so a message, a path or a line of
# a file may have been written by someone else. None of it may emit a raw
# escape when read back, and none of it may silently widen a column.
mkdir -p "$WORK/ctl" && cd "$WORK/ctl"
"$LAP" init >/dev/null 2>&1
"$LAP" session start "a purpose" >/dev/null 2>&1
printf 'line\033[31mone\n' > esc.c
"$LAP" commit esc.c -i "$(printf 'why \033[2J here')" -b "applies test step 686" >/dev/null 2>&1

t "recorded data cannot drive the reader's terminal"
for c in "log" "status" "show L1" "show L1 --full-file" \
         "search --text line" "rr --no-diff"; do
    out=$("$LAP" $c 2>&1)
    ! printf '%s' "$out" | grep -q "$ESC" || \
        fail "a raw escape reached the output of: lap $c"
done
# it is shown, not swallowed: caret notation, as a pager renders it
expect_grep '\^\[\[31m' "$LAP" show L1 --full-file
expect_grep '\^\[\[2J' "$LAP" log

# Column alignment needs no separate test: once no invisible byte can reach
# the output, every byte printed occupies the column it is counted for.

t "one deep path does not pad every other row"
mkdir -p "$WORK/ctl/a_very_deeply_nested_directory/with_another_level"
printf 'x\n' > a_very_deeply_nested_directory/with_another_level/deep.txt
printf 'y\n' > s.txt
"$LAP" commit a_very_deeply_nested_directory/with_another_level/deep.txt \
    -i "a deeply nested file" -b "applies test step 707" >/dev/null 2>&1
"$LAP" commit s.txt -i "a short one" -b "applies test step 708" >/dev/null 2>&1
SHORTW=$("$LAP" rr --no-diff | grep ' s.txt' | head -1 | awk '{print length}')
[ -n "$SHORTW" ] || fail "could not measure the short row"
# the path is 58 columns: uncapped it pads this row past 100, capped to 40
# it lands near 83
[ "$SHORTW" -lt 90 ] || fail "a short row was padded to $SHORTW columns"
cd "$WORK"

t "status over many files with only the log replays each shadow from one load"
mkdir -p "$WORK/many" && cd "$WORK/many"
"$LAP" init >/dev/null
i=0
while [ $i -lt 120 ]; do
    awk -v n=$i 'BEGIN { for (j = 1; j <= 150; j++) print "line " j " of file " n " with some text" }' > f$i.txt
    "$LAP" commit f$i.txt --no-session --whole-file -i "baseline file $i for the many-files test" \
        -b "records all of f$i.txt as its first commit" >/dev/null 2>&1 || fail "baseline f$i.txt"
    i=$((i + 1))
done
# a clone carries the log and the working tree, and no cache
mkdir -p "$WORK/many-clone/.lap"
cp f*.txt "$WORK/many-clone/"
cp -R .lap/log "$WORK/many-clone/.lap/"
cd "$WORK/many-clone"
sed 's/^line 7 of/LINE 7 OF/' f42.txt > f42.new && mv f42.new f42.txt
# Loading the log once per file grew with files x log size; one load stays
# small. Linux enforces the cap; elsewhere this only checks the answer. Under
# AddressSanitizer (ASAN_OPTIONS set, as ci's sanitizers job sets it) the cap
# is left off: ASan reserves terabytes of address space before main runs.
if [ -n "${ASAN_OPTIONS:-}" ]; then
    out=$("$LAP" status 2>&1)
else
    out=$( (ulimit -v 524288 2>/dev/null; "$LAP" status) 2>&1)
fi
printf '%s' "$out" | grep -q "modified  f42.txt" || fail "the edit to f42.txt was not found: $out"
[ "$(printf '%s\n' "$out" | grep -c 'modified')" -eq 1 ] || fail "files other than f42.txt were reported: $out"
[ ! -e .lap/index ] || fail "status, a reader, wrote the index"
cd "$WORK"

t "a CRLF checkout of LF-recorded files is clean, and its edits are recorded as LF"
mkdir -p "$WORK/eol" && cd "$WORK/eol"
"$LAP" init >/dev/null
"$LAP" commit .lapignore --no-session -i "keep the starter ignore list out of the test" \
    -b "records the .lapignore that lap init wrote" >/dev/null 2>&1 || fail "baseline .lapignore"
printf 'one\ntwo\nthree\n' > a.txt
printf 'no final newline' > b.txt
"$LAP" commit a.txt --no-session -i "baseline a.txt for the line-ending test" \
    -b "records a.txt with LF endings" >/dev/null 2>&1 || fail "baseline a.txt"
"$LAP" commit b.txt --no-session -i "baseline b.txt for the line-ending test" \
    -b "records b.txt without a final newline" >/dev/null 2>&1 || fail "baseline b.txt"
# what git writes on Windows with core.autocrlf=true
printf 'one\r\ntwo\r\nthree\r\n' > a.txt
expect_grep "clean" "$LAP" status
printf 'one\r\nTWO\r\nthree\r\n' > a.txt
out=$("$LAP" status)
printf '%s' "$out" | grep -q "a.txt  (1 edit)" || fail "a CRLF edit is not one edit: $out"
"$LAP" commit a.txt --no-session -i "shout two in the CRLF copy" \
    -b "uppercases the second line of a.txt" >/dev/null 2>&1 || fail "commit in the CRLF copy"
tail -1 "$(open_chunk)" | grep -q '\\r' && fail "a CRLF edit was recorded with its CR"
expect_grep "clean" "$LAP" status
expect_ok "$LAP" verify --deep
# a lone CR that no newline ends is content, not a line ending
printf 'no final newline\r' > b.txt
expect_grep "b.txt  (1 edit)" "$LAP" status
cd "$WORK"

# ------------------------------------------------------------- chunks
t "the history seals chunks at the limit and chains across them"
mkdir -p "$WORK/chunks" && cd "$WORK/chunks" || exit 1
export LAP_TEST_CHUNK_BYTES=700
"$LAP" init >/dev/null 2>&1
"$LAP" session start "fill several chunks" >/dev/null 2>&1
i=1
while [ $i -le 6 ]; do
    printf 'row %d\n' $i >> rows.txt
    "$LAP" commit rows.txt -i "grow the history past the chunk limit" \
        -b "appends row $i to rows.txt" >/dev/null 2>&1 || fail "commit row $i"
    i=$((i + 1))
done
N=$(ls .lap/log | grep -c '^main\.[0-9]*\.jsonl$')
[ "$N" -ge 3 ] || fail "expected at least three chunks, found $N"
for c in .lap/log/main.*.jsonl; do
    [ "$(wc -c < "$c")" -le 700 ] || fail "$c is past the limit"
done
# a chunk's first record chains from the previous chunk's last one
python3 - <<'PY' || fail "a chunk does not chain from the one before"
import glob, hashlib, json
prev = None
for c in sorted(glob.glob('.lap/log/main.*.jsonl')):
    lines = open(c, 'rb').read().split(b'\n')[:-1]
    if prev is not None:
        assert json.loads(lines[0])['prev'] == prev, c
    prev = hashlib.sha256(lines[-1]).hexdigest()
PY
expect_grep "chain ok: 8 records" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "appends row 1" "$LAP" show L1
rm -f .lap/index
expect_grep "appends row 2" "$LAP" show L2
expect_grep "L6 " "$LAP" log -n 1

t "a record larger than the limit is a chunk of its own"
BEFORE=$(ls .lap/log | wc -l)
python3 -c "print('x' * 900)" > big.txt
expect_ok "$LAP" commit big.txt -i "grow the history past the chunk limit" \
    -b "creates big.txt with one 900-byte line"
C=$(open_chunk)
[ "$(wc -l < "$C")" -eq 1 ] || fail "the large record shares its chunk"
grep -q '"file":"big.txt"' "$C" || fail "the large record is not in the open chunk"
[ "$(ls .lap/log | wc -l)" -gt "$BEFORE" ] || fail "no chunk was started"
expect_grep "chain ok" "$LAP" verify

t "a torn tail in the open chunk is dropped by readers, cut by writers"
printf '{"type":"commit","id":"L99' >> "$(open_chunk)"
expect_ok "$LAP" log
expect_grep "torn trailing record" "$LAP" verify
printf 'row 7\n' >> rows.txt
expect_ok "$LAP" commit rows.txt -i "grow the history past the chunk limit" \
    -b "appends row 7 after a torn append"
expect_not_grep "L99" history
expect_grep "chain ok" "$LAP" verify

t "verify names a sealed chunk that was modified"
cp .lap/log/main.000002.jsonl .lap/sealed.bak
sed 's/appends row/APPENDS ROW/' .lap/sealed.bak > .lap/log/main.000002.jsonl
expect_grep "chunk main.000003.jsonl does not continue sealed chunk main.000002.jsonl" "$LAP" verify
expect_fail "$LAP" verify
mv .lap/sealed.bak .lap/log/main.000002.jsonl
expect_grep "chain ok" "$LAP" verify

t "at a chunk boundary verify blames the side the chunks show changed"
LASTC=$(ls .lap/log/main.*.jsonl | tail -n 1)
NEXTC=$(printf '.lap/log/main.%06d.jsonl' $(( $(basename "$LASTC" .jsonl | sed 's/^main\.0*//') + 1 )))
# a stray chunk: a copy of chunk 2 after the last one
cp .lap/log/main.000002.jsonl "$NEXTC"
expect_grep "chunk $(basename "$NEXTC") does not belong after $(basename "$LASTC"): it continues main.000001.jsonl" "$LAP" verify
rm "$NEXTC"
# a sealed chunk appended to: a record chained onto its last one
cp .lap/log/main.000002.jsonl .lap/sealed.bak
python3 - .lap/log/main.000002.jsonl <<'PY'
import hashlib, sys
p = sys.argv[1]
last = open(p, "rb").read().rstrip(b"\n").split(b"\n")[-1]
h = hashlib.sha256(last).hexdigest()
open(p, "ab").write(('{"type":"session_end","id":"S9","ts":"2026-09-27T00:00:00Z","prev":"%s"}\n' % h).encode())
PY
expect_grep "sealed chunk main.000002.jsonl was modified" "$LAP" verify
mv .lap/sealed.bak .lap/log/main.000002.jsonl
# a sealed chunk truncated: its last record gone, nothing says which side
TC=$(for f in $(ls .lap/log/main.*.jsonl | sed '$d'); do [ "$(wc -l < "$f")" -ge 2 ] && echo "$f" && break; done)
[ -n "$TC" ] || fail "no sealed chunk of two records to truncate"
TN=$(printf 'main.%06d.jsonl' $(( $(basename "$TC" .jsonl | sed 's/^main\.0*//') + 1 )))
cp "$TC" .lap/sealed.bak
sed '$d' .lap/sealed.bak > "$TC"
expect_grep "chunk $TN does not continue sealed chunk $(basename "$TC")" "$LAP" verify
mv .lap/sealed.bak "$TC"
# the open chunk's first prev wrong, with no other clue: both named
cp "$LASTC" .lap/open.bak
sed '1s/"prev":"[0-9a-f]*"/"prev":"'"$(printf '1%.0s' $(seq 64))"'"/' .lap/open.bak > "$LASTC"
PREVC=$(ls .lap/log/main.*.jsonl | tail -n 2 | head -n 1)
expect_grep "chunk $(basename "$LASTC") does not continue sealed chunk $(basename "$PREVC")" "$LAP" verify
mv .lap/open.bak "$LASTC"
expect_grep "chain ok" "$LAP" verify

t "an index over a history rewritten to the same size is not trusted"
mkdir -p "$WORK/same" && cd "$WORK/same" && export LAP_TEST_CHUNK_BYTES=1000000 && "$LAP" init >/dev/null 2>&1
"$LAP" commit .lapignore --no-session -i "seed the same-size fixture" -b "records .lapignore as it starts" >/dev/null 2>&1
printf 'x\n' > a.txt && printf 'x\n' > b.txt
"$LAP" commit a.txt --no-session -i "seed the same-size fixture" -b "creates the first one-line file" >/dev/null 2>&1
"$LAP" commit b.txt --no-session -i "seed the same-size fixture" -b "creates the other one-line file" >/dev/null 2>&1
CH=$(ls .lap/log/main.*.jsonl | tail -n 1)
N=$(wc -l < "$CH")
A=$(sed -n "$((N - 1))p" "$CH"); B=$(sed -n "${N}p" "$CH")
[ "${#A}" = "${#B}" ] || fail "the fixture's two records differ in length"
"$LAP" log --file a.txt --json >/dev/null 2>&1 # the index covers both
cp "$CH" .lap/same.bak
# the two records swapped: same size, same boundaries, other files there
{ sed "$((N - 1)),\$d" .lap/same.bak; printf '%s\n%s\n' "$B" "$A"; } > "$CH"
cmp -s "$CH" .lap/same.bak && fail "the swap changed nothing"
WITH=$("$LAP" log --file a.txt --json 2>/dev/null)
cp .lap/index .lap/index.keep && rm .lap/index
WITHOUT=$("$LAP" log --file a.txt --json 2>/dev/null)
mv .lap/index.keep .lap/index
[ "$WITH" = "$WITHOUT" ] || fail "log --file over a same-size rewrite differs with the index"
mv .lap/same.bak "$CH"
expect_ok "$LAP" rebuild
expect_grep "chain ok" "$LAP" verify
export LAP_TEST_CHUNK_BYTES=700
cd "$WORK/chunks" || exit 1

t "a temp file left in .lap/log is never read as a chunk, and the next writer removes it"
cp "$LASTC" "$LASTC.tmp.4242"
printf 'junk\n' >> "$LASTC.tmp.4242"
expect_grep "chain ok" "$LAP" verify
expect_ok "$LAP" log
[ -e "$LASTC.tmp.4242" ] || fail "a reader removed the temp file"
expect_ok "$LAP" rebuild
[ -e "$LASTC.tmp.4242" ] && fail "the writer left the temp file in .lap/log"
ls .lap/log | grep -q '\.tmp\.' && fail "a writer left a temp file in .lap/log"

t "a gap in the chunk numbers is refused, naming the missing chunk"
mv .lap/log/main.000002.jsonl .lap/gap.bak
expect_grep "main.000002.jsonl is missing" "$LAP" log
expect_fail "$LAP" status
expect_grep '"error":"history_broken"' "$LAP" log --json
expect_grep '"error":"history_broken"' "$LAP" session start "on a broken history" --json
mv .lap/gap.bak .lap/log/main.000002.jsonl
expect_ok "$LAP" status
unset LAP_TEST_CHUNK_BYTES
cd "$WORK"

# ------------------------------------------------- the single-file log
t "a single-file log is read as it is and converted by the first write"
mkdir -p "$WORK/legacy" && cd "$WORK/legacy" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "a history from before chunks" >/dev/null 2>&1
i=1
while [ $i -le 4 ]; do
    printf 'old %d\n' $i >> old.txt
    "$LAP" commit old.txt -i "build a history to convert" \
        -b "appends old line $i" >/dev/null 2>&1 || fail "commit old $i"
    i=$((i + 1))
done
# the shape an older lap left: one file, no chunk directory
history > .lap/log.jsonl
rm .lap/log/main.*.jsonl && rmdir .lap/log
cp .lap/log.jsonl "$WORK/legacy-before.jsonl"
expect_grep "L4 .*old.txt" "$LAP" log
expect_grep "chain ok: 6 records" "$LAP" verify
expect_grep 'session: S1 "a history from before chunks"' "$LAP" status
expect_grep "appends old line 2" "$LAP" show L2
[ -d .lap/log ] && fail "a reader converted the log"
cmp -s .lap/log.jsonl "$WORK/legacy-before.jsonl" || fail "a reader changed the log"
printf 'new 1\n' >> old.txt
expect_grep "moved .lap/log.jsonl into 1 chunk" "$LAP" commit old.txt \
    -i "build a history to convert" -b "appends the first line after conversion"
[ -e .lap/log.jsonl ] && fail "the single-file log is still there"
[ -f .lap/log/main.000001.jsonl ] || fail "no chunk after the conversion"
# every record converted byte for byte, so every hash is unchanged
history | head -n 6 | cmp -s - "$WORK/legacy-before.jsonl" || \
    fail "the converted history differs from the old log"
[ "$(history | wc -l)" -eq 7 ] || fail "the commit after conversion is missing"
expect_grep "chain ok: 7 records" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep

t "a large single-file log converts into chunks at the limit"
history > .lap/log.jsonl
rm .lap/log/main.*.jsonl && rmdir .lap/log
cp .lap/log.jsonl "$WORK/legacy-before.jsonl"
expect_grep "into [3-9] chunks" env LAP_TEST_CHUNK_BYTES=600 "$LAP" rebuild
history | cmp -s - "$WORK/legacy-before.jsonl" || \
    fail "the converted history differs from the old log"
for c in .lap/log/main.*.jsonl; do
    [ "$(wc -c < "$c")" -le 600 ] || fail "$c is past the limit"
done
expect_grep "chain ok: 7 records" "$LAP" verify

t "a leftover single-file log beside complete chunks is removed"
cp "$WORK/legacy-before.jsonl" .lap/log.jsonl
expect_ok "$LAP" session end
[ -e .lap/log.jsonl ] && fail "the leftover single-file log is still there"
expect_grep "chain ok: 8 records" "$LAP" verify

t "a single-file log that differs from the chunks is refused, both kept"
printf '{"type":"init","version":1,"ts":"2026-01-01T00:00:00Z","prev":"x"}\n' > .lap/log.jsonl
expect_grep "hold history, and they differ" "$LAP" session start "x y z"
[ -e .lap/log.jsonl ] || fail "the differing log was removed"
expect_fail "$LAP" verify
expect_grep "HISTORY IN TWO SHAPES: both .*log.jsonl and .*log hold history, and they differ" "$LAP" verify
expect_grep '"ok":false,.*"history_error":"both ' "$LAP" verify --json
expect_grep "note: both .* hold history, and they differ" "$LAP" log
# the old file whole within the chunks (a conversion finished, the file
# left) is fine
history | head -n 3 > .lap/log.jsonl
expect_ok "$LAP" verify
expect_not_grep "TWO SHAPES" "$LAP" verify
rm .lap/log.jsonl
expect_ok "$LAP" status
cd "$WORK"

t "an empty single-file log converts into a working, empty history"
for e1 in empty torn; do
    mkdir -p "$WORK/e1-$e1/.lap" && cd "$WORK/e1-$e1" || exit 1
    if [ "$e1" = empty ]; then : > .lap/log.jsonl; else printf '{"type":"init' > .lap/log.jsonl; fi
    expect_grep "no commits yet" "$LAP" log
    expect_grep "moved .lap/log.jsonl into 1 chunk" "$LAP" session start "the first work here"
    [ -e .lap/log.jsonl ] && fail "the single-file log is still there ($e1)"
    printf 'a\n' > a.txt
    expect_grep "^\[L1 " "$LAP" commit a.txt -i "Start the empty repository's work." -b "Creates a.txt with one line."
    expect_grep "L1 " "$LAP" log
    expect_grep "chain ok: 2 records" "$LAP" verify
    expect_grep "0 mismatch" "$LAP" verify --deep
done
cd "$WORK"

# ------------------------------------------------------------ branches
# A parent folder with some history, as git and lap both keep it.
branch_parent() {
    mkdir -p "$1" && cd "$1" || exit 1
    git init -q . && git config user.name e2e && git config user.email e2e@lap
    printf '.lap/*\n!.lap/log/\n' > .gitignore
    "$LAP" init >/dev/null 2>&1
    "$LAP" session start "the parent's first work" >/dev/null 2>&1
    printf 'one\ntwo\nthree\n' > f.txt
    "$LAP" commit f.txt -i "seed the parent" -b "creates f.txt with three lines" >/dev/null 2>&1
    "$LAP" commit .lapignore -i "seed the parent" -b "records the starter ignore patterns" >/dev/null 2>&1
    "$LAP" commit .gitignore -i "seed the parent" -b "keeps only the chunk directory of .lap in git" >/dev/null 2>&1
    "$LAP" session end >/dev/null 2>&1
    git add -A && git commit -qm "parent base"
}

if command -v git >/dev/null 2>&1; then
t "branch start in a git worktree: own lineage, sealed parent, no session"
branch_parent "$WORK/bp"
C1=$(cat .lap/log/main.000001.jsonl | shasum)
git worktree add -q "$WORK/bw" -b feat
cd "$WORK/bw" || exit 1
expect_grep "branch feat (.*) started from .*/bp at" "$LAP" branch start feat --from ../bp
ID=$(cat .lap/lineage)
[ ${#ID} -eq 12 ] || fail "no branch id in .lap/lineage"
grep -q '^/.*/bp$' .lap/parent || fail ".lap/parent does not name the parent folder"
[ -f ".lap/log/$ID.000001.jsonl" ] || fail "the branch's first chunk is missing"
head -1 ".lap/log/$ID.000001.jsonl" | grep -q '"type":"branch","id":"'"$ID"'","name":"feat","parent":"main"' || fail "the branch record is not first"
grep -q '"base_chunk":1' ".lap/log/$ID.000001.jsonl" || fail "the base chunk is not 1"
[ -f "$WORK/bp/.lap/log/main.000002.jsonl" ] || fail "the parent's chunk was not sealed"
[ -s "$WORK/bp/.lap/log/main.000002.jsonl" ] && fail "the parent's new chunk is not empty"
[ "$(shasum < "$WORK/bp/.lap/log/main.000001.jsonl")" = "$C1" ] || fail "sealing changed the parent's chunk"
grep -q '"name":"feat"' "$WORK/bp/.lap/branches.json" || fail "the parent does not list the branch"
grep -q '"path":"/[^"]*/bw"' "$WORK/bp/.lap/branches.json" || fail "the registry has the wrong path"
expect_grep "session: none" "$LAP" status
expect_grep "clean" "$LAP" status
expect_grep "chain ok: 7 records" "$LAP" verify
expect_grep "0 mismatch" "$LAP" verify --deep

t "a second branch before the parent appends shares the base, no new seal"
cd "$WORK/bp" || exit 1
mkdir -p "$WORK/bw2" && cp f.txt .lapignore .gitignore "$WORK/bw2/" && cd "$WORK/bw2" || exit 1
expect_ok "$LAP" branch start second --from ../bp
[ -e "$WORK/bp/.lap/log/main.000003.jsonl" ] && fail "an empty open chunk was sealed again"
grep -q '"base_chunk":1' .lap/log/*.000001.jsonl 2>/dev/null || fail "the second branch has another base chunk"
expect_grep "chain ok: 7 records" "$LAP" verify
expect_grep "clean" "$LAP" status
cd "$WORK/bw" || exit 1

t "a branch's ids go on from its base, and both folders commit"
"$LAP" session start "branch work" --branch feat >/dev/null 2>&1
expect_grep "S2" "$LAP" session current
printf 'four\n' >> f.txt
expect_grep "L4 " "$LAP" commit f.txt --branch feat -i "extend on the branch" -b "appends a fourth line"
"$LAP" session end >/dev/null 2>&1
git add -A && git commit -qm "branch work"
cd "$WORK/bp" || exit 1
LAP_BRANCH=main "$LAP" session start "parent work" >/dev/null 2>&1
printf 'g\n' > g.txt
expect_grep "L4 " env LAP_BRANCH=main "$LAP" commit g.txt -i "extend on the parent" -b "creates g.txt on the parent"
"$LAP" session end >/dev/null 2>&1
[ -s .lap/log/main.000002.jsonl ] || fail "the parent did not append to its new chunk"
git add -A && git commit -qm "parent work"

t "git merges a branch into its parent with no conflict in .lap/log/"
git merge -q --no-edit feat >/dev/null 2>&1 || fail "git merge failed"
[ -z "$(git diff --name-only --diff-filter=U)" ] || fail "git reported conflicts: $(git diff --name-only --diff-filter=U)"
[ -f ".lap/log/$ID.000001.jsonl" ] || fail "git did not bring the branch's chunk"
expect_grep "chain ok: 9 records" "$LAP" verify
expect_grep "modified  f.txt" "$LAP" status
git checkout -q -- f.txt 2>/dev/null
git reset -q --hard HEAD~1 2>/dev/null
cd "$WORK/bw" && expect_grep "chain ok: 10 records" "$LAP" verify

t "a plain copy of the parent folder becomes a branch, caches and all"
cp -R "$WORK/bp" "$WORK/bc" && cd "$WORK/bc" || exit 1
expect_ok "$LAP" branch start copied --from ../bp
[ -e .lap/branches.json ] && fail "the copy kept the parent's registry"
expect_grep "clean" "$LAP" status
"$LAP" session start "work in the copy" --branch copied >/dev/null 2>&1
printf 'copy\n' >> f.txt
expect_grep "L5 " "$LAP" commit f.txt --branch copied -i "extend in the copy" -b "appends a line in the copied folder"
expect_grep "0 mismatch" "$LAP" verify --deep
grep -q '"name":"copied"' "$WORK/bp/.lap/branches.json" || fail "the parent does not list the copy"

t "a folder with live branches cannot become a branch of one of them"
mkdir -p "$WORK/sw-main" && cd "$WORK/sw-main" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in .lapignore a.txt; do "$LAP" commit "$f" --no-session -i "seed the swap fixture" -b "records $f as it starts" >/dev/null 2>&1; done
cp -R "$WORK/sw-main" "$WORK/sw-wt" && cd "$WORK/sw-wt" && "$LAP" branch start feat --from ../sw-main >/dev/null 2>&1 || fail "the branch did not start"
SWSUM=$(cd "$WORK" && find sw-main/.lap sw-wt/.lap -type f ! -name lock | LC_ALL=C sort | xargs shasum)
# the folders swapped by mistake: main started from its own branch
cd "$WORK/sw-main" && expect_grep '"error":"has_branches"' "$LAP" branch start oops --from ../sw-wt --json
expect_grep "has branches of its own (feat" "$LAP" branch start oops --from ../sw-wt
[ "$(cd "$WORK" && find sw-main/.lap sw-wt/.lap -type f ! -name lock | LC_ALL=C sort | xargs shasum)" = "$SWSUM" ] ||
    fail "a refused start changed a folder"
expect_grep '"name":"feat"' "$LAP" branch list --json
cd "$WORK"

t "branch start refuses what it cannot make a branch of"
cd "$WORK/bp" || exit 1
mkdir -p "$WORK/bx" && cp f.txt g.txt .lapignore .gitignore "$WORK/bx/" && cd "$WORK/bx" || exit 1
expect_grep "missing_from" "$LAP" branch start --json
expect_grep "same_folder" "$LAP" branch start --from . --json
expect_grep "bad_name" "$LAP" branch start main --from ../bp --json
expect_grep "name_taken" "$LAP" branch start feat --from ../bp --json
expect_grep "no_parent" "$LAP" branch start --from "$WORK/nothing-here" --json
printf 'changed\n' > f.txt
expect_grep "not_clean" "$LAP" branch start --from ../bp --json
expect_grep "f.txt" "$LAP" branch start --from ../bp
expect_grep "git-commit the parent's work first" "$LAP" branch start --from ../bp
expect_grep "Changed from what lap recorded (1): f.txt" "$LAP" branch start --from ../bp
# a file git tracks but lap never recorded: named apart, with its two ways out
printf 'tool state\n' > state.jsonl
expect_grep "Never recorded by lap there (1): state.jsonl" "$LAP" branch start --from ../bp
expect_grep "Commit them in the parent (lap commit <file>), or add them to .lapignore there" "$LAP" branch start --from ../bp
rm state.jsonl
# a file lap cannot read is never taken for equal
if [ "$(id -u)" != 0 ]; then
    chmod 000 g.txt
    expect_grep "Unreadable here, so not compared (1): g.txt" "$LAP" branch start --from ../bp
    expect_grep '"error":"not_clean"' "$LAP" branch start --from ../bp --json
    chmod 644 g.txt
fi
[ -e .lap/lineage ] && fail "a refused start left a lineage file"
grep -q '"path":"'"$WORK/bx"'"' "$WORK/bp/.lap/branches.json" && fail "a refused start was registered"
cp "$WORK/bp/f.txt" f.txt
# a history of its own (an init alone can match the parent's byte for byte
# when both were made in the same second)
"$LAP" init >/dev/null 2>&1
"$LAP" commit f.txt --no-session -i "start an unrelated history" -b "records f.txt in a history of its own" >/dev/null 2>&1
expect_grep "unrelated_history" "$LAP" branch start --from ../bp --json
cd "$WORK/bw" && expect_grep "already_branch" "$LAP" branch start --from ../bp --json

t "a folder is not a branch of itself under another spelling of its path"
cd "$WORK/bp" || exit 1
lapsum() { find .lap -type f | sort | xargs cksum; }
BEFORE=$(lapsum)
ln -s bp "$WORK/bp-link"
expect_grep "same_folder" "$LAP" branch start self --from ../bp-link --json
expect_grep "same_folder" "$LAP" branch start self --from ../bx/../bp --json
if [ -d ../BP ]; then # a disk that folds case
    expect_grep "same_folder" "$LAP" branch start self --from ../BP --json
fi
[ "$(lapsum)" = "$BEFORE" ] || fail "a refused start changed .lap"
rm "$WORK/bp-link"

t "where branches exist, commits and session starts say which branch"
cd "$WORK/bw" || exit 1
printf 'five\n' >> f.txt
expect_grep "branch_required" "$LAP" commit f.txt -i "say where it goes" -b "appends a fifth line" --json
expect_grep "with --branch feat" "$LAP" commit f.txt -i "say where it goes" -b "appends a fifth line"
expect_grep "branch_required" "$LAP" commit f.txt -i "say where it goes" -b "appends a fifth line" --dry-run --json
expect_grep "branch_required" "$LAP" session start "unnamed" --json
expect_grep "wrong_branch" "$LAP" commit f.txt --branch main -i "say where it goes" -b "appends a fifth line" --json
expect_grep "records to feat, not other" env LAP_BRANCH=other "$LAP" commit f.txt -i "say where it goes" -b "appends a fifth line"
expect_grep "would record" "$LAP" commit f.txt --branch feat -i "say where it goes" -b "appends a fifth line" --dry-run --no-session
expect_grep "would record" "$LAP" commit f.txt --branch "$(cat .lap/lineage)" -i "say where it goes" -b "appends a fifth line" --dry-run --no-session
# the flag wins over the environment
expect_grep "would record" env LAP_BRANCH=other "$LAP" commit f.txt --branch feat -i "say where it goes" -b "appends a fifth line" --dry-run --no-session
expect_grep "S3 started" env LAP_BRANCH=feat "$LAP" session start "named by the environment"
expect_ok env LAP_BRANCH=feat "$LAP" commit f.txt -i "say where it goes" -b "appends a fifth line"
cd "$WORK/bp" || exit 1
expect_grep "has branches: .*--branch main" "$LAP" session start "unnamed"
expect_grep "wrong_branch" "$LAP" session start "on the parent" --branch feat --json
cd "$WORK/legacy" || exit 1
printf 'plain\n' >> old.txt
expect_grep "wrong_branch" "$LAP" commit old.txt --no-session --branch feat -i "no branches here" -b "appends a plain line" --json
expect_ok "$LAP" commit old.txt --no-session --branch main -i "no branches here" -b "appends a plain line"
printf 'plain 2\n' >> old.txt
expect_ok "$LAP" commit old.txt --no-session -i "no branches here" -b "appends a second plain line"
# a folder with no branches ignores LAP_BRANCH (set for a whole run), while
# --branch still checks
printf 'plain 3\n' >> old.txt
expect_grep "^\[L[0-9]* " env LAP_BRANCH=feat "$LAP" commit old.txt --no-session -i "no branches here" -b "appends a third plain line"
printf 'plain 4\n' >> old.txt
expect_grep "wrong_branch" env LAP_BRANCH=feat "$LAP" commit old.txt --no-session --branch feat -i "no branches here" -b "appends a fourth plain line" --json
expect_grep "started" env LAP_BRANCH=feat "$LAP" session start "an orchestrated run here"
expect_ok "$LAP" session end

# A parent ($1-p) and a worktree branch of it ($1-w, git branch and lap
# branch both named b), f.txt holding sixty numbered lines.
merge_pair() {
    mkdir -p "$WORK/$1-p" && cd "$WORK/$1-p" || exit 1
    git init -q . && git config user.name e2e && git config user.email e2e@lap
    printf '.lap/*\n!.lap/log/\n' > .gitignore
    "$LAP" init >/dev/null 2>&1
    i=1; : > f.txt
    while [ $i -le 60 ]; do printf 'line %d\n' $i >> f.txt; i=$((i + 1)); done
    printf 'g1\ng2\ng3\n' > g.txt
    for f in f.txt g.txt .lapignore .gitignore; do
        "$LAP" commit "$f" --no-session --whole-file -i "seed the merge fixture" -b "records $f as the base" >/dev/null 2>&1
    done
    git add -A && git commit -qm base
    git worktree add -q "$WORK/$1-w" -b b
    cd "$WORK/$1-w" && "$LAP" branch start b --from "../$1-p" >/dev/null 2>&1
}
# in_branch/in_parent <file> <sed script> <behavior>: edit and commit there
in_branch() {
    cd "$BW" && sed "$2" "$1" > "$1.new" && mv "$1.new" "$1" &&
        "$LAP" commit "$1" --branch b -i "work on the branch" -b "$3" >/dev/null 2>&1 ||
        fail "branch commit: $3"
}
in_parent() {
    cd "$BP" && sed "$2" "$1" > "$1.new" && mv "$1.new" "$1" &&
        "$LAP" commit "$1" --branch main --no-session -i "work on the parent" -b "$3" >/dev/null 2>&1 ||
        fail "parent commit: $3"
}
git_merge_b() {
    cd "$BW" && git add -A && git commit -qm "branch work" >/dev/null
    cd "$BP" && git add -A && git commit -qm "parent work" >/dev/null
    git merge -q --no-edit b >/dev/null 2>&1
}

t "lap merge adopts a branch whose work is in other files, all of it"
merge_pair m1; BP="$WORK/m1-p"; BW="$WORK/m1-w"
cd "$BW" && "$LAP" session start "T-7: branch work" --branch b --meta ticket=T-7 >/dev/null 2>&1
in_branch g.txt 's/^g2$/G2/' "uppercases g2 on the branch"
in_branch g.txt '$a\
g4' "appends g4 on the branch"
cd "$BW" && "$LAP" session end >/dev/null 2>&1
in_parent f.txt 's/^line 30$/LINE 30/' "uppercases line 30 on the parent"
git_merge_b || fail "git merge m1"
cd "$BP" && "$LAP" session start "the parent's own session" --branch main >/dev/null 2>&1
BEFORE=$(find .lap -type f | LC_ALL=C sort | xargs shasum)
expect_grep "would adopt 2 of 2" "$LAP" merge b --dry-run
# a dry run gives no ids: commits is empty while adopted counts them
expect_grep '"dry_run":true,.*"adopted":2,.*"commits":\[\]}' "$LAP" merge b --dry-run --json
[ "$(find .lap -type f | LC_ALL=C sort | xargs shasum)" = "$BEFORE" ] || fail "a dry run wrote to .lap"
expect_grep "adopted 2 of 2 commits (L6, L7)" "$LAP" merge b
expect_grep "clean" "$LAP" status
expect_grep "the parent's own session" "$LAP" session current
expect_grep "T-7: branch work" "$LAP" session list --meta ticket=T-7
expect_grep '"hash":"[0-9a-f]\{64\}","from":"[0-9a-f]\{64\}","msg":"T-7: branch work"' "$LAP" session list --meta ticket=T-7 --json
expect_grep '"from":"' "$LAP" show L6 --json
expect_grep "^from: #" "$LAP" show L7
expect_grep "appends g4 on the branch (from #" "$LAP" rr S2 --no-diff
expect_grep '"type":"merge","branch":"' history
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "nothing new to adopt" "$LAP" merge b
ls .lap/log | grep -q '^[0-9a-f]\{12\}\.000001\.jsonl$' || fail "the branch's chunks were not brought"

t "lap merge moves a branch's function past the parent's import"
merge_pair m2; BP="$WORK/m2-p"; BW="$WORK/m2-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
in_branch f.txt '51i\
fn() {\
}' "inserts a function before line 51"
in_parent f.txt '4i\
import x' "inserts an import before line 4"
git_merge_b || fail "git merge m2"
cd "$BP" && expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "lines 52-53 (insertion)" "$LAP" log -n 1
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep

t "a conflict stops its file at the right commit; other files are adopted"
merge_pair m3; BP="$WORK/m3-p"; BW="$WORK/m3-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
in_branch f.txt 's/^line 50$/branch 50/' "rewrites line 50 on the branch"
in_branch f.txt 's/^line 10$/branch 10/' "rewrites line 10 on the branch"
in_branch f.txt 's/^line 55$/branch 55/' "rewrites line 55 on the branch"
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
# newest first: g1, line 55, line 10 — the stop is the line 10 commit
STOP=$("$LAP" log -n 3 --json | tr ',' '\n' | grep '"hash"' | sed -n 3p | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/')
in_parent f.txt 's/^line 10$/parent 10/' "rewrites line 10 on the parent"
git_merge_b && fail "git merged a real conflict cleanly"
cd "$BP" && sed 's/^<<<<<<<.*$//; s/^=======$//; s/^>>>>>>>.*$//' f.txt | grep -v '^$' > f.res && mv f.res f.txt
grep -q '^branch 50$' f.txt && grep -q '^parent 10$' f.txt || fail "the resolution fixture is wrong"
git add -A && git commit -qm "merge with a resolution" >/dev/null
expect_grep "stopped: f.txt at #$(printf %.7s "$STOP")" "$LAP" merge b --dry-run
expect_grep "adopted 2 of 4" "$LAP" merge b
expect_grep "modified  f.txt" "$LAP" status
expect_not_grep "g.txt" "$LAP" status
grep -q '"stopped":\[{"file":"f.txt","at":"'"$STOP"'"}\]' "$(open_chunk)" || fail "the merge record does not name the stop"
# what is left: the branch's line 10 beside the parent's, and its line 55
expect_grep "(2 edits)" "$LAP" status
expect_ok "$LAP" commit f.txt --branch main --no-session --edit 1 \
    -i "take the branch's work on f.txt" \
    -b "keeps the branch's line 10 beside the parent's, from #$(printf %.7s "$STOP")"
expect_ok "$LAP" commit f.txt --branch main --no-session --edit 1 \
    -i "take the branch's work on f.txt" \
    -b "carries the branch's line 55, which followed the stopped commit"
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep

t "a second merge adopts only what is new, and a stopped file stays stopped"
in_branch g.txt 's/^g3$/G3/' "uppercases g3 on the branch later"
in_branch f.txt 's/^line 20$/branch 20/' "rewrites line 20 on the branch later"
git_merge_b || fail "git merge m3 again"
cd "$BP" && expect_grep "stopped: f.txt at #[0-9a-f]\{7\} (an earlier merge stopped it here)" "$LAP" merge b --dry-run
expect_grep '"stopped":\[{"file":"f.txt","at":"[0-9a-f]\{64\}","why":"an earlier merge stopped it here"}\]' "$LAP" merge b --dry-run --json
expect_grep "adopted 1 of 2" "$LAP" merge b
[ "$(grep '"type":"merge"' .lap/log/main.*.jsonl | tail -n 1 | grep -c '"stopped":\[{"file":"f.txt"')" = 1 ] ||
    fail "the second merge record does not name the still-stopped file"
expect_grep "^b  *partly merged" "$LAP" branch list
expect_grep "  stopped: f.txt" "$LAP" branch list
expect_grep "uppercases g3 on the branch later" "$LAP" log -n 1 --json
expect_grep "modified  f.txt" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep

t "a plain-copy branch's chunks are copied by lap merge and outlive its folder"
cd "$WORK/m2-p" || exit 1
cp -R "$WORK/m2-p" "$WORK/m5-w" && cd "$WORK/m5-w" || exit 1
rm -rf "$WORK/m5-w/.git" # a plain copy: no git on this side
expect_ok "$LAP" branch start copy --from ../m2-p
ID5=$(cat .lap/lineage)
"$LAP" session start "copy work" --branch copy >/dev/null 2>&1
printf 'from the copy\n' >> g.txt
expect_ok "$LAP" commit g.txt --branch copy -i "work in a plain copy" -b "appends a line to g.txt in the copy"
cp g.txt "$WORK/m2-p/g.txt" # the code comes back by hand: no git here
cd "$WORK/m2-p" || exit 1
[ -e ".lap/log/$ID5.000001.jsonl" ] && fail "the copy's chunk was here before the merge"
expect_grep "adopted 1 of 1" "$LAP" merge copy
[ -e ".lap/log/$ID5.000001.jsonl" ] || fail "lap merge did not copy the branch's chunk"
[ -e "$WORK/m5-w/.lap/log/$ID5.000002.jsonl" ] && fail "lap merge sealed the branch's chunk"
rm -rf "$WORK/m5-w"
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "nothing new to adopt" "$LAP" merge copy

t "log, show and rr read a branch from its parent, before and after git merge"
merge_pair m6; BP="$WORK/m6-p"; BW="$WORK/m6-w"
cd "$BW" && "$LAP" session start "branch review work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/review me/' "puts a line to review in g.txt"
cd "$BP" || exit 1
# before git merge: the branch is read from its registered folder
expect_grep '"behavior":"puts a line to review in g.txt".*"branch":"b"' "$LAP" log --branch b --json
expect_not_grep "puts a line to review" "$LAP" log --json
expect_grep "puts a line to review in g.txt" "$LAP" rr --branch b
expect_grep '"msg":"branch review work".*"active":true' "$LAP" session list --branch b --json
expect_not_grep "branch review work" "$LAP" session list
expect_grep "branch: b" "$LAP" show L5 --branch b
expect_grep "unknown_branch" "$LAP" log --branch nope --json
cd "$BW" && expect_not_grep "puts a line" "$LAP" log --branch main
expect_grep '"branch":"main"' "$LAP" log --branch main --json
git_merge_b || fail "git merge m6"
# after git merge, with the branch folder gone: read from the chunks here
mv "$BW" "$WORK/m6-away"
cd "$BP" || exit 1
expect_grep "puts a line to review in g.txt" "$LAP" log --branch b --json
expect_grep "adopted 1 of 1" "$LAP" merge b
FROM=$("$LAP" log -n 1 --json | sed 's/.*"from":"\([0-9a-f]*\)".*/\1/')
[ ${#FROM} -eq 64 ] || fail "the adopted commit has no from link"
expect_grep "branch: b" "$LAP" show "$FROM"
expect_grep '"branch":"b"' "$LAP" show "#$(printf %.7s "$FROM")" --json
expect_not_grep "^branch:" "$LAP" show L5
expect_grep "branch b: chain ok: 8 records" "$LAP" verify
expect_grep '"branches":\[{"branch":"b","records":8,"chain_ok":true}\]' "$LAP" verify --json
BC=$(ls .lap/log/*.000001.jsonl | grep -v '/main\.')
cp "$BC" .lap/branch.bak
# the session start, which the branch's commit chains from
sed 's/branch review work/BRANCH REVIEW WORK/' .lap/branch.bak > "$BC"
expect_grep "branch b: CHAIN BROKEN" "$LAP" verify
expect_fail "$LAP" verify
mv .lap/branch.bak "$BC"
expect_ok "$LAP" verify

t "branch list shows each branch's state, and forget and move tend it"
merge_pair r1; BP="$WORK/r1-p"; BW="$WORK/r1-w"
cd "$BW" && "$LAP" session start "list work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/listed/' "changes g1 for the list"
for n in c d; do
    cp -R "$BP" "$WORK/r1-$n" && cd "$WORK/r1-$n" &&
        "$LAP" branch start "$n" --from ../r1-p >/dev/null 2>&1 || fail "start $n"
done
cd "$BP" || exit 1
expect_grep "^b  *active  */.*/r1-w\$" "$LAP" branch list
expect_grep "1 commit since its base, 1 since the last merge" "$LAP" branch list
expect_grep '"name":"b","state":"active","present":true' "$LAP" branch list --json
expect_grep '"self":null' "$LAP" branch list --json
cd "$BW" && expect_grep "this folder is branch b (.*) of main" "$LAP" branch list
expect_grep '"self":{"id":"[0-9a-f]*","name":"b","parent":"main"' "$LAP" branch list --json
# an unmerged branch whose folder is deleted is missing, until forgotten
rm -rf "$WORK/r1-c"
cd "$BP" || exit 1
expect_grep "^c  *missing" "$LAP" branch list
expect_grep "lap branch forget c if it is no more" "$LAP" branch list
expect_ok "$LAP" session start "a writer keeps an unmerged gone branch" --branch main
expect_grep "^c  *missing" "$LAP" branch list
expect_grep "forgot branch c" "$LAP" branch forget c
expect_not_grep "^c " "$LAP" branch list
expect_grep "unknown_branch" "$LAP" branch forget c --json
# a moved folder is missing until moved back into the registry
mv "$WORK/r1-d" "$WORK/r1-d-moved"
expect_grep "^d  *missing" "$LAP" branch list
expect_grep "not_that_branch" "$LAP" branch move d "$WORK/r1-w" --json
expect_grep "branch d now at" "$LAP" branch move d "$WORK/r1-d-moved"
expect_grep "^d  *active  */.*/r1-d-moved\$" "$LAP" branch list
# a folder reused for something else is not taken for the branch
mv "$WORK/r1-d-moved" "$WORK/r1-d-old"
mkdir -p "$WORK/r1-d-moved" && (cd "$WORK/r1-d-moved" && "$LAP" init >/dev/null 2>&1)
expect_grep "^d  *missing" "$LAP" branch list
expect_grep '"name":"d","state":"missing","present":false' "$LAP" branch list --json

t "a merged branch whose folder is gone leaves the registry on the next branch command, not on a write"
git_merge_b || fail "git merge r1"
cd "$BP" && expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "^b  *merged" "$LAP" branch list
rm -rf "$BW"
expect_grep "^b  *merged  *.* (gone)" "$LAP" branch list
OUT=$("$LAP" session end 2>&1)
[ "$OUT" = "session S1 ended" ] || fail "a write said something: $OUT"
grep -q '"name":"b"' .lap/branches.json || fail "an ordinary write touched the registry"
OUT=$("$LAP" branch forget no-such-branch 2>&1)
case "$OUT" in *"pruned"*) fail "pruning said something: $OUT" ;; esac
grep -q '"name":"b"' .lap/branches.json && fail "the merged, gone branch is still registered"
# its chunks are here: it is still listed, by its branch record, merged
expect_grep "^b  *merged  *(not registered here: its chunks are)$" "$LAP" branch list
expect_grep '"name":"b","state":"merged","present":false,"path":"","registered":false' "$LAP" branch list --json
expect_grep "^d  *missing" "$LAP" branch list
expect_grep "0 mismatch" "$LAP" verify --deep

t "sessions are named <branch>/S<n> where ids repeat across folders"
merge_pair q1; BP="$WORK/q1-p"; BW="$WORK/q1-w"
cd "$BW" || exit 1
expect_grep "session b/S1 started" "$LAP" session start "the branch's S1" --branch b
expect_grep '"ref":"b/S1"' "$LAP" session current --json
sed 's/^g2$/branch g2/' g.txt > g.txt.new && mv g.txt.new g.txt
expect_grep "^\[L5 [0-9a-f]*\] b/S1 g.txt" "$LAP" commit g.txt --branch b -i "work on the branch" -b "rewrites g2 in the branch's S1"
expect_grep "b/S1 " "$LAP" log -n 1
expect_grep '"session_ref":"b/S1"' "$LAP" log -n 1 --json
expect_grep "^b/S1 " "$LAP" session list
expect_grep "(session b/S1)" "$LAP" show L5
expect_grep '^session: b/S1 "the branch' "$LAP" status
expect_grep '"ref":"b/S1"' "$LAP" status --json
cp g.txt g.keep && printf 'g6\n' >> g.txt
expect_grep "would record L6 in b/S1" "$LAP" commit g.txt --dry-run --branch b -i "work on the branch" -b "appends g6 in a dry run"
mv g.keep g.txt
expect_grep "^session b/S1 ended$" "$LAP" session end
"$LAP" session start "the branch's S2" --branch b >/dev/null 2>&1
expect_grep '"ref":"b/S2"' "$LAP" session end --json
cd "$BP" || exit 1
expect_grep "session S1 started" "$LAP" session start "the parent's S1" --branch main
printf 'p\n' > p.txt
expect_grep "^\[L[0-9]* [0-9a-f]*\] S1 p.txt" "$LAP" commit p.txt --branch main -i "work on the parent" -b "creates p.txt in the parent's S1"
# from the parent, S1 is the parent's and b/S1 the branch's
expect_grep "review S1 — the parent's S1" "$LAP" rr S1
expect_grep "review b/S1 — the branch's S1" "$LAP" rr b/S1
expect_grep "rewrites g2 in the branch's S1" "$LAP" log --session b/S1 --json
expect_not_grep "creates p.txt" "$LAP" log --session b/S1 --json
expect_grep "unknown_session" "$LAP" rr b/S9 --json
expect_grep "unknown_branch" "$LAP" rr nope/S1 --json
"$LAP" session end >/dev/null 2>&1
cd "$BW" && "$LAP" session end >/dev/null 2>&1
git_merge_b || fail "git merge q1"
cd "$BP" && expect_grep "adopted 1 of 1" "$LAP" merge b
# after the merge, b/S1 leads to the session adopted from it, with its from link
expect_grep "review S2 (adopted from b/S1) — the branch's S1" "$LAP" rr b/S1
expect_grep "(from #" "$LAP" rr b/S1 --no-diff
expect_grep '"session":"S2"' "$LAP" log --session b/S1 --json

t "lap merge refuses what it cannot merge"
cd "$BP" && expect_grep "branch_not_found" "$LAP" merge nothing-by-that-name --json
cd "$BW" && expect_grep "merge_in_branch" "$LAP" merge b --json
cd "$WORK"

t "a refused merge leaves both folders' .lap as they were"
merge_pair m15; BP="$WORK/m15-p"; BW="$WORK/m15-w"
rm "$BW/.git" # a plain folder: lap merge would read and copy its chunks
cd "$BW" && "$LAP" session start "work to break" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/broken later/' "a commit after the damaged session start"
ID15=$(cat "$BW/.lap/lineage")
sed '2s/work to break/WORK TO BREAK/' ".lap/log/$ID15.000001.jsonl" > t.new && # the chain breaks after it
    mv t.new ".lap/log/$ID15.000001.jsonl"
both15() { (cd "$BP" && find .lap -type f | sort | xargs cksum; cd "$BW" && find .lap -type f | sort | xargs cksum); }
SUM15=$(both15)
cd "$BP" && expect_grep "history_broken" "$LAP" merge b --json
[ "$(both15)" = "$SUM15" ] || fail "a merge refused as history_broken changed a .lap"
# an unrelated history's branch, its chunk here as a git merge could bring it
mkdir -p "$WORK/m15-u" && cd "$WORK/m15-u" && "$LAP" init >/dev/null 2>&1
printf 'elsewhere\n' > u.txt
for f in u.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "start another project" -b "records $f there" >/dev/null 2>&1
done
cp -R "$WORK/m15-u" "$WORK/m15-ux" && cd "$WORK/m15-ux" && "$LAP" branch start x --from ../m15-u >/dev/null 2>&1 ||
    fail "unrelated branch start"
cp .lap/log/"$(cat .lap/lineage)".000001.jsonl "$BP/.lap/log/"
cd "$BP" && SUM15=$(both15)
expect_grep "unrelated_history" "$LAP" merge x --json
[ "$(both15)" = "$SUM15" ] || fail "a merge refused as unrelated_history changed a .lap"
cd "$WORK"

t "a branch name stays with one branch, and name/S<n> never means an inherited session"
mkdir -p "$WORK/m18-p" && cd "$WORK/m18-p" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
printf '.lap/*\n!.lap/log/\n' > .gitignore
"$LAP" init >/dev/null 2>&1
"$LAP" session start "before any branch" >/dev/null 2>&1 # S1, main's own
printf 'f\n' > f.txt
for f in f.txt .lapignore .gitignore; do
    "$LAP" commit "$f" -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
"$LAP" session end >/dev/null 2>&1
git add -A && git commit -qm base
git worktree add -q "$WORK/m18-w" -b b
cd "$WORK/m18-w" && "$LAP" branch start b --from ../m18-p >/dev/null 2>&1
"$LAP" session start "the branch's work" --branch b >/dev/null 2>&1 # S2
printf 'F\n' > f.txt && "$LAP" commit f.txt --branch b -i "change f in b" -b "rewrites f.txt in the branch" >/dev/null 2>&1
"$LAP" session end --branch b >/dev/null 2>&1
expect_grep "unknown_session" "$LAP" rr b/S1 --json
expect_grep "the branch's work" "$LAP" rr b/S2
git add -A && git commit -qm "b's work" >/dev/null
cd "$WORK/m18-p" && git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge m18"
expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "unknown_session" "$LAP" rr b/S1 --json
expect_grep "adopted from b/S2" "$LAP" rr b/S2
git add -A && git commit -qm "took in b" >/dev/null
git worktree remove --force "$WORK/m18-w"
"$LAP" session start "after b" --branch main >/dev/null 2>&1
"$LAP" branch forget no-such-branch >/dev/null 2>&1 # a branch command: b is pruned
grep -q '"name":"b"' .lap/branches.json 2>/dev/null && fail "the merged, gone branch was not pruned"
git worktree add -q "$WORK/m18-w2" -b b-again
cd "$WORK/m18-w2" && expect_grep "name_taken" "$LAP" branch start b --from ../m18-p --json
expect_ok "$LAP" branch start b2 --from ../m18-p
cd "$WORK"

t "folders reached through a symlink work for branch start, branch move and merge"
mkdir -p "$WORK/m19-p" && cd "$WORK/m19-p" && "$LAP" init >/dev/null 2>&1
printf 'f\n' > f.txt
for f in f.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
ln -s m19-p "$WORK/m19-link"
cp -R "$WORK/m19-p" "$WORK/m19-w" && cd "$WORK/m19-w" || exit 1
expect_ok "$LAP" branch start x --from ../m19-link
grep -q 'm19-link' "$WORK/m19-p/.lap/branches.json" && fail "the registry kept the symlink's spelling"
cp -R "$WORK/m19-p" "$WORK/m19-w2" && rm -f "$WORK/m19-w2/.lap/branches.json" && cd "$WORK/m19-w2" || exit 1
expect_ok "$LAP" branch start y --from "$WORK/m19-p" # $WORK may itself be under a symlink (/var)
cd "$WORK/m19-w" && "$LAP" session start "x work" --branch x >/dev/null 2>&1
printf 'F\n' > f.txt && "$LAP" commit f.txt --branch x -i "change f in x" -b "rewrites f.txt in x" >/dev/null 2>&1
mv "$WORK/m19-w" "$WORK/m19-w-moved" && ln -s m19-w-moved "$WORK/m19-wlink"
cd "$WORK/m19-p" && expect_ok "$LAP" branch move x ../m19-wlink
cp "$WORK/m19-w-moved/f.txt" f.txt # plain folders: the code comes back by hand
expect_grep "adopted 1 of 1" "$LAP" merge x
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a branch folder's lineage and parent never reach the parent through git"
mkdir -p "$WORK/m20-p" && cd "$WORK/m20-p" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
"$LAP" init >/dev/null 2>&1 # no .gitignore of the project's own: lap's guards .lap
[ -f .lap/.gitignore ] || fail "lap init wrote no .lap/.gitignore"
printf 'f\n' > f.txt
for f in f.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
git add -A && git commit -qm base
git ls-files .lap | grep -qv '^\.lap/\(\.gitignore\|log/\)' && fail "git tracks more of .lap than log/"
git worktree add -q "$WORK/m20-w" -b b
cd "$WORK/m20-w" && "$LAP" branch start b --from ../m20-p >/dev/null 2>&1
"$LAP" session start "b work" --branch b >/dev/null 2>&1
printf 'F\n' > f.txt && "$LAP" commit f.txt --branch b -i "change f in b" -b "rewrites f.txt in b" >/dev/null 2>&1
git add -A && git commit -qm "b's work" >/dev/null
git ls-files .lap | grep -q 'lineage\|parent' && fail "the branch's identity files went into git"
cd "$WORK/m20-p" && git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge m20"
[ -e .lap/lineage ] && fail "git brought the branch's lineage"
expect_grep '"self":null' "$LAP" branch list --json
expect_grep "adopted 1 of 1" "$LAP" merge b
# the safety net: a lineage and parent that did get here say nothing
cp "$WORK/m20-w/.lap/lineage" "$WORK/m20-w/.lap/parent" .lap/
expect_grep '"self":null' "$LAP" branch list --json
expect_grep "this folder is main" "$LAP" log -n 1
"$LAP" session start "after the leak" --branch main >/dev/null 2>&1
printf 'G\n' >> f.txt
expect_ok "$LAP" commit f.txt --branch main -i "work on main after the leak" -b "appends G to f.txt on main"
expect_grep "0 mismatch" "$LAP" verify --deep
"$LAP" session end >/dev/null 2>&1
# forced into git, the leak reaches a clone of the parent: main there too
git add -f .lap/lineage .lap/parent && git add -A && git commit -qm "the leak, forced" >/dev/null
git clone -q "$WORK/m20-p" "$WORK/m20-c" && cd "$WORK/m20-c" || fail "clone m20"
[ -e .lap/lineage ] || fail "the clone did not get the leaked lineage"
expect_grep "this folder is main" "$LAP" log -n 1
expect_ok "$LAP" session start "work in the clone" --branch main
printf 'C\n' >> f.txt
expect_ok "$LAP" commit f.txt --branch main -i "work in the clone" -b "appends C to f.txt on main"
# the branch folder itself, even with its parent carrying the leak, is b
cd "$WORK/m20-w" && printf 'W\n' >> f.txt
expect_not_grep "this folder is main" "$LAP" commit f.txt --branch b -i "change f in b" -b "appends W to f.txt in b"
cd "$WORK"

t "a branch moved away, before and after branch move, is still that branch though its parent carries the leak"
merge_pair lk1; BP="$WORK/lk1-p"; BW="$WORK/lk1-w"
cp "$BW/.lap/lineage" "$BW/.lap/parent" "$BP/.lap/"
cd "$WORK" && mv lk1-w lk1-w2 && BW="$WORK/lk1-w2" && cd "$BW" && printf 'M\n' >> g.txt
expect_not_grep "this folder is main" "$LAP" commit g.txt --branch b --no-session -i "change g in b" -b "appends M to g.txt after the move"
cd "$BP" && expect_ok "$LAP" branch move b "$BW"
cd "$BW" && printf 'N\n' >> g.txt
expect_not_grep "this folder is main" "$LAP" commit g.txt --branch b --no-session -i "change g in b" -b "appends N to g.txt after branch move"
expect_grep "chain ok" "$LAP" verify
cd "$WORK"

t "an older lap reads a newer history as far as it understands it, and never writes to it"
mkdir -p "$WORK/u24" && cd "$WORK/u24" && "$LAP" init >/dev/null 2>&1
"$LAP" session start "before the newer lap" >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" -i "seed the fixture" -b "records $f as it starts" >/dev/null 2>&1
done
"$LAP" session end >/dev/null 2>&1
CH24=$(ls .lap/log/main.*.jsonl | tail -n 1)
PREV24=$(tail -n 1 "$CH24" | tr -d '\n' | shasum -a 256 | cut -d' ' -f1)
# a record a newer lap would write, chained like any other
printf '{"type":"annotate","of":"x","intent":"better","behavior":"clearer","ts":"2026-09-27T00:00:00Z","prev":"%s"}\n' "$PREV24" >> "$CH24"
expect_grep "records a.txt as it starts" "$LAP" log --json
expect_grep 'newer type ("annotate")' "$LAP" log
expect_grep "records a.txt as it starts" "$LAP" show L1
expect_grep "before the newer lap" "$LAP" rr S1
expect_grep "clean" "$LAP" status
expect_grep "chain ok: 6 records" "$LAP" verify
expect_grep '1 record of a type this lap does not know ("annotate")' "$LAP" verify
printf 'b\n' >> a.txt
SUM24=$(find .lap -type f ! -name lock | sort | xargs cksum)
expect_grep '"error":"newer_history"' "$LAP" commit a.txt --no-session -i "try to write on it" -b "appends b to a.txt" --json
expect_grep "newer_history" "$LAP" session start "try again" --json
[ "$(find .lap -type f ! -name lock | sort | xargs cksum)" = "$SUM24" ] ||
    fail "a refused writer changed .lap"
cd "$WORK"

t "a file tracked before it was ignored shows the same with and without caches"
mkdir -p "$WORK/c23/ign" && cd "$WORK/c23" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt && printf 'x\n' > ign/x.txt
for f in a.txt ign/x.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f" >/dev/null 2>&1
done
printf 'ign/\n' >> .lapignore
"$LAP" commit .lapignore --no-session -i "ignore ign from now on" -b "adds ign/ to .lapignore" >/dev/null 2>&1
nocache23() { # status with only log/ left (a clone's .lap), then rebuilt
    mkdir -p "$WORK/c23-caches" && for c in index snapshots statcache heads paths shadow state.json; do
        [ -e ".lap/$c" ] && mv ".lap/$c" "$WORK/c23-caches/$c-$1"
    done
    "$LAP" status --json
}
printf 'changed\n' >> ign/x.txt
WITH=$("$LAP" status --json)
expect_grep '"path":"ign/x.txt"' "$LAP" status --json
[ "$(nocache23 m)" = "$WITH" ] || fail "modified: status differs without caches"
"$LAP" rebuild >/dev/null 2>&1
rm ign/x.txt
WITH=$("$LAP" status --json)
expect_grep '"path":"ign/x.txt"' "$LAP" status --json
[ "$(nocache23 d)" = "$WITH" ] || fail "deleted: status differs without caches"
cd "$WORK"

t "readers never see a half-converted history"
mkdir -p "$WORK/v22" && cd "$WORK/v22" && "$LAP" init >/dev/null 2>&1
"$LAP" commit .lapignore --no-session -i "seed the fixture" -b "records .lapignore" >/dev/null 2>&1
i=1
while [ $i -le 150 ]; do
    printf 'line %d\n' $i >> f.txt
    "$LAP" commit f.txt --no-session -i "grow a history to convert" -b "appends line $i to f.txt" >/dev/null 2>&1
    i=$((i + 1))
done
FULL22=$("$LAP" verify | sed -n 's/^chain ok: \([0-9]*\) records.*/\1/p')
[ -n "$FULL22" ] || fail "no record count"
cat .lap/log/main.*.jsonl > .lap/log.jsonl && rm -rf .lap/log # a log from before chunks
legacy22() { # a copy of the old-format folder
    rm -rf "$WORK/v22-$1" && cp -R "$WORK/v22" "$WORK/v22-$1" && cd "$WORK/v22-$1" || exit 1
}
# an older lap's conversion that stopped after two chunks
legacy22 partial && mkdir .lap/log && head -c 700 .lap/log.jsonl | sed '$d' > .lap/log/main.000001.jsonl
expect_grep "chain ok: $FULL22 records" "$LAP" verify
# a crash before this lap published its working folder
legacy22 working && mkdir .lap/log.converting && head -n 3 .lap/log.jsonl > .lap/log.converting/main.000001.jsonl
expect_grep "chain ok: $FULL22 records" "$LAP" verify
"$LAP" session start "after the crash" >/dev/null 2>&1
[ -d .lap/log.converting ] && fail "the working folder of a crashed conversion was left"
[ -e .lap/log.jsonl ] && fail "the conversion did not finish"
expect_grep "chain ok: $((FULL22 + 1)) records" "$LAP" verify
# a crash after publishing, before the old file went
legacy22 published && mkdir .lap/log && cp .lap/log.jsonl .lap/log/main.000001.jsonl
expect_grep "chain ok: $FULL22 records" "$LAP" verify
# a run under a large limit finished, with leftover higher chunks of an
# earlier run under a small one: the chunks hold the old file and more
legacy22 limits && mkdir .lap/log && python3 - <<'PY'
def split(data, limit):
    lines = data.split(b"\n")[:-1]
    out, cur = [], b""
    for l in lines:
        l += b"\n"
        if cur and len(cur) + len(l) > limit:
            out.append(cur); cur = b""
        cur += l
    return out + ([cur] if cur else [])
old = open(".lap/log.jsonl", "rb").read()
big, small = split(old, 4000), split(old, 1000)
chunks = big + small[len(big):len(big) + 2]
for i, c in enumerate(chunks, 1):
    open(".lap/log/main.%06d.jsonl" % i, "wb").write(c)
PY
"$LAP" session start "after two runs" >/dev/null 2>&1 || fail "the writer refused the leftovers"
[ -e .lap/log.jsonl ] && fail "the conversion over leftovers did not finish"
expect_grep "chain ok: $((FULL22 + 1)) records" "$LAP" verify
# live: readers loop while a conversion into many small chunks runs
legacy22 live
( i=0; bad=0; during=0; while [ $i -lt 40 ]; do
    [ -e .lap/log.jsonl ] && during=$((during + 1)) # still converting
    "$LAP" verify >/dev/null 2>&1 || bad=$((bad + 1)); i=$((i + 1))
  done; echo "$bad" > "$WORK/v22-live-bad"; echo "$during" > "$WORK/v22-live-during" ) &
LAP_TEST_CHUNK_BYTES=120 "$LAP" session start "convert under readers" >/dev/null 2>&1 ||
    fail "the conversion under readers failed"
wait
[ "$(cat "$WORK/v22-live-bad")" = 0 ] || fail "$(cat "$WORK/v22-live-bad") of 40 reads during the conversion failed"
[ "$(cat "$WORK/v22-live-during")" -gt 0 ] || fail "no read overlapped the conversion: the loop proved nothing"
expect_grep "chain ok: $((FULL22 + 1)) records" "$LAP" verify
cd "$WORK"

t "a damaged history is named by readers, and no writer builds on it"
mkdir -p "$WORK/d21" && cd "$WORK/d21" && "$LAP" init >/dev/null 2>&1
"$LAP" commit .lapignore --no-session -i "seed the fixture" -b "records .lapignore" >/dev/null 2>&1
for i in 1 2 3 4 5 6; do
    printf 'line %d\n' $i >> f.txt
    LAP_TEST_CHUNK_BYTES=500 "$LAP" commit f.txt --no-session -i "grow the fixture over chunks" \
        -b "appends line $i to f.txt" >/dev/null 2>&1
done
LAST21=$(ls .lap/log | grep '^main' | sort | tail -1)
[ "$LAST21" != "main.000001.jsonl" ] || fail "the fixture is one chunk"
sums21() { find .lap -type f ! -name lock | sort | xargs cksum; }
damaged21() { # $1: what was done; the rest: expected text from verify
    what="$1"; shift
    expect_grep "$1" "$LAP" verify
    printf 'more\n' >> f.txt
    SUM=$(sums21)
    "$LAP" commit f.txt --no-session -i "try to build on damage" -b "appends more to f.txt" >/dev/null 2>&1 &&
        fail "$what: a commit was made on a damaged history"
    [ "$(sums21)" = "$SUM" ] || fail "$what: the refused commit wrote something"
}
cp -R "$WORK/d21" "$WORK/d21-torn" && cd "$WORK/d21-torn" || exit 1
printf '{"type":"commit","partial' >> ".lap/log/$LAST21"
: > ".lap/log/main.$(printf %06d $(( $(echo "$LAST21" | sed 's/main\.0*\([0-9]*\)\.jsonl/\1/') + 1 ))).jsonl"
damaged21 "torn sealed chunk" "$LAST21 ends in a torn line"
cp -R "$WORK/d21" "$WORK/d21-cut" && cd "$WORK/d21-cut" || exit 1
C1=.lap/log/main.000001.jsonl
head -c $(( $(wc -c < "$C1") - 30 )) "$C1" > c1.new && mv c1.new "$C1"
damaged21 "sealed chunk cut short" "main.000001.jsonl ends in a torn line"
cp -R "$WORK/d21" "$WORK/d21-stray" && cd "$WORK/d21-stray" || exit 1
N21=$(ls .lap/log | grep -c '^main')
cp .lap/log/main.000001.jsonl ".lap/log/main.$(printf %06d $((N21 + 1))).jsonl"
damaged21 "stray chunk" "CHAIN BROKEN"
cd "$WORK"

t "an edit to an empty file the parent deleted stops that file"
mkdir -p "$WORK/m17-p" && cd "$WORK/m17-p" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
printf '.lap/*\n!.lap/log/\n' > .gitignore
"$LAP" init >/dev/null 2>&1
: > e.txt && printf 'f\n' > f.txt
for f in e.txt f.txt .lapignore .gitignore; do
    "$LAP" commit "$f" --no-session -i "seed the merge fixture" -b "records $f as the base" >/dev/null 2>&1
done
git add -A && git commit -qm base
git worktree add -q "$WORK/m17-w" -b b
cd "$WORK/m17-w" && "$LAP" branch start b --from ../m17-p >/dev/null 2>&1
"$LAP" session start "fill e" --branch b >/dev/null 2>&1
printf 'hello\n' > e.txt && "$LAP" commit e.txt --branch b -i "fill the empty file" -b "writes hello into e.txt" >/dev/null 2>&1 ||
    fail "branch edit of e.txt"
git add -A && git commit -qm "fill e" >/dev/null
cd "$WORK/m17-p" && rm e.txt && "$LAP" commit e.txt --branch main --no-session -i "drop the empty file" -b "deletes e.txt on the parent" >/dev/null 2>&1 ||
    fail "parent delete of e.txt"
git add -A && git commit -qm "drop e" >/dev/null
git merge -q --no-edit b >/dev/null 2>&1 # modify/delete: keep the parent's delete
git rm -q e.txt 2>/dev/null; git commit -qm "merged b, e.txt stays deleted" >/dev/null
expect_grep '"stopped":\[{"file":"e.txt","at":"[0-9a-f]*","why":"the parent deleted the file"}\]' "$LAP" merge b --json
[ -e e.txt ] && fail "e.txt came back"
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a merge stopped after any record is redone exactly by running it again"
merge_pair m16; BP="$WORK/m16-p"; BW="$WORK/m16-w"
cd "$BW" && "$LAP" session start "three edits" --branch b >/dev/null 2>&1
in_branch f.txt 's/^line 2$/TWO/' "edits line 2"
in_branch f.txt 's/^line 5$/FIVE/' "edits line 5"
in_branch f.txt 's/^line 9$/NINE/' "edits line 9"
cd "$BW" && "$LAP" session end --branch b >/dev/null 2>&1
git_merge_b || fail "git merge m16"
# its session, three commits, its end and the merge record: six records
cp -R "$BP" "$WORK/m16-ref" && cd "$WORK/m16-ref" &&
    expect_grep "adopted 3 of 3" "$LAP" merge b
logof() { sed 's/"ts":"[^"]*"//' .lap/log/main.*.jsonl; }
REF16=$(logof)
for n in 0 1 2 3 4 5; do
    cp -R "$BP" "$WORK/m16-c$n" && cd "$WORK/m16-c$n" || exit 1
    LAP_TEST_MERGE_FAIL_AFTER=$n "$LAP" merge b >/dev/null 2>&1 &&
        fail "the merge cut after $n records did not stop"
    expect_grep "adopted 3 of 3" "$LAP" merge b
    [ "$(logof)" = "$REF16" ] || fail "cut after $n records, the rerun's history differs"
    expect_grep "clean" "$LAP" status
    expect_grep "0 mismatch" "$LAP" verify --deep
done
cd "$WORK"

t "lap merge --dry-run counts the amendments the merge will carry and leave"
merge_pair am1; BP="$WORK/am1-p"; BW="$WORK/am1-w"
cd "$BW" && "$LAP" session start "amended work" --branch b >/dev/null 2>&1
lasthash() { "$LAP" log -n 1 --json | tr ',' '\n' | grep '"hash"' | head -n 1 | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/'; }
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
cd "$BW" && expect_ok "$LAP" amend "$(lasthash)" --branch b \
    -i "say what the g1 edit is for" -b "uppercases g1 so the branch's work stands out"
in_branch f.txt 's/^line 10$/branch 10/' "rewrites line 10 on the branch"
cd "$BW" && expect_ok "$LAP" amend "$(lasthash)" --branch b \
    -i "say what the line 10 edit is for" -b "rewrites line 10 as the branch wants it"
in_parent f.txt 's/^line 10$/parent 10/' "rewrites line 10 on the parent"
git_merge_b && fail "git merged a real conflict cleanly"
cd "$BP" && git checkout -q --ours f.txt && git add f.txt &&
    git commit -qm "merged b, keeping the parent's f.txt" >/dev/null
# g1's commit is adopted, its amendment carried; line 10's stops, its amendment stays
expect_grep '"amendments":{"carried":1,"left":1}' "$LAP" merge b --dry-run --json
expect_grep '"amendments":{"carried":1,"left":1}' "$LAP" merge b --json
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "lap merge adopts only what git merge brought, so .lap/log never conflicts"
merge_pair m12; BP="$WORK/m12-p"; BW="$WORK/m12-w"
cd "$BW" && "$LAP" session start "staged work" --branch b >/dev/null 2>&1
in_branch f.txt 's/^line 2$/B1/' "B1 edits line 2"
cd "$BW" && git add -A && git commit -qm G1 >/dev/null
cd "$BP" && git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge G1"
in_branch f.txt 's/^line 5$/B2/' "B2 edits line 5"
cd "$BW" && git add -A && git commit -qm G2 >/dev/null
in_branch f.txt 's/^line 9$/B3/' "B3 edits line 9" # not in git yet
cd "$BP" || exit 1
expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "clean" "$LAP" status # no B2 or B3 claimed without their code
git add -A && git commit -qm "lap merge of G1" >/dev/null
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge G2 conflicted"
expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "B2 edits line 5" "$LAP" log -n 2 --json
expect_not_grep "B3 edits line 9" "$LAP" log --json
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$BW" && expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "identical changes on both sides are already done, and later commits are adopted"
merge_pair m14; BP="$WORK/m14-p"; BW="$WORK/m14-w"
cd "$BW" && "$LAP" session start "same work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/same/' "makes g1 what the parent makes it"
in_branch g.txt 's/^g3$/later/' "a later branch-only change to g.txt"
cd "$BW" && rm f.txt && "$LAP" commit f.txt --branch b -i "drop f on both sides" \
    -b "deletes f.txt on the branch" >/dev/null 2>&1 || fail "branch delete"
printf 'twin\n' > n.txt && "$LAP" commit n.txt --branch b -i "add n on both sides" \
    -b "creates n.txt on the branch" >/dev/null 2>&1 || fail "branch create"
in_parent g.txt 's/^g1$/same/' "makes g1 what the branch makes it"
cd "$BP" && rm f.txt && "$LAP" commit f.txt --branch main --no-session \
    -i "drop f on both sides" -b "deletes f.txt on the parent" >/dev/null 2>&1 ||
    fail "parent delete"
printf 'twin\n' > n.txt && "$LAP" commit n.txt --branch main --no-session \
    -i "add n on both sides" -b "creates n.txt on the parent" >/dev/null 2>&1 ||
    fail "parent create"
git_merge_b || fail "git merge m14"
expect_grep '"adopted":1,"left":0' "$LAP" merge b --dry-run --json
expect_grep '"stopped":\[\],"already":\["[0-9a-f]*","[0-9a-f]*","[0-9a-f]*"\]' \
    "$LAP" merge b --dry-run --json
expect_grep "already done here: #" "$LAP" merge b
grep -q '"type":"merge".*"already":\["' .lap/log/main.*.jsonl ||
    fail "the merge record does not list the already-done commits"
expect_grep "clean" "$LAP" status
expect_grep "later" cat g.txt
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "lap merge before git merge is git_merge_first; --copy-from-folder takes the folder's"
merge_pair m13; BP="$WORK/m13-p"; BW="$WORK/m13-w"
cd "$BW" && "$LAP" session start "early work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g2$/early/' "changes g2 before any git merge"
ID13=$(cat "$BW/.lap/lineage")
cd "$BP" || exit 1
SUM13=$(ls .lap/log; cat .lap/log/*.jsonl | cksum)
expect_grep "git_merge_first" "$LAP" merge b --json
expect_grep "git_merge_first" "$LAP" merge b --dry-run --json
[ "$(ls .lap/log; cat .lap/log/*.jsonl | cksum)" = "$SUM13" ] ||
    fail "git_merge_first wrote something"
expect_grep "would adopt 1 of 1" "$LAP" merge b --dry-run --copy-from-folder
[ -e ".lap/log/$ID13.000001.jsonl" ] && fail "a dry run copied the chunk"
expect_grep "adopted 1 of 1" "$LAP" merge b --copy-from-folder
[ -e ".lap/log/$ID13.000001.jsonl" ] || fail "--copy-from-folder did not copy the chunk"
[ -e "$BW/.lap/log/$ID13.000002.jsonl" ] && fail "lap merge sealed the branch's chunk"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

# main ($NP), lap branch b in the worktree $N1 (git branch b) with one commit
# (line 10 of f.txt), and lap branch b2 started from it in the worktree $N2
# (git branch b2, from b's git head).
nest_trio() {
    merge_pair "$1"; NP="$WORK/$1-p"; N1="$WORK/$1-w"; N2="$WORK/$1-w2"
    cd "$N1" && "$LAP" session start "b work" --branch b >/dev/null 2>&1
    sed 's/^line 10$/B1 early/' f.txt > f.new && mv f.new f.txt &&
        "$LAP" commit f.txt --branch b -i "b1 work before b2" \
            -b "B1 edits line 10 before b2 starts" >/dev/null 2>&1 ||
        fail "b1 early"
    git add -A && git commit -qm "b1 early" >/dev/null
    git worktree add -q "$N2" -b b2
    cd "$N2" && "$LAP" branch start b2 --from "../$1-w" >/dev/null 2>&1 ||
        fail "nested start"
    cd "$N1" && git add -A && git commit -qm "b1 sealed for b2" >/dev/null
}
# edit_commit <folder> <branch> <file> <sed> <behavior>
edit_commit() {
    cd "$1" && sed "$4" "$3" > "$3.new" && mv "$3.new" "$3" &&
        "$LAP" commit "$3" --branch "$2" -i "nested branch work" -b "$5" \
            >/dev/null 2>&1 || fail "commit: $5"
}
once() { # the parent's history holds a behavior exactly once
    n=$("$LAP" log --json | grep -o "$1" | wc -l | tr -d ' ')
    [ "$n" = 1 ] || fail "\"$1\" is in the history $n times, not once"
}

t "a branch of a branch starts from its parent branch and reads its history"
nest_trio n1
cd "$N2" || exit 1
expect_grep "B1 edits line 10" "$LAP" log --json
expect_grep '"branch":"b"' "$LAP" log --json
expect_grep "this folder is branch b2 (.*) of b," "$LAP" branch list
cd "$N1" && expect_grep "^b2 *active" "$LAP" branch list
cd "$NP" && expect_grep "^  b2 .*(from b)" "$LAP" branch list
expect_grep "\"name\":\"b2\".*\"via\":\"[0-9a-f]*\"" "$LAP" branch list --json
cd "$N2" && expect_grep "0 mismatch" "$LAP" verify --deep

t "a branch of a branch merges into its parent branch, and that into main: each commit once"
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 work/' "B2 edits line 40"
git add -A && git commit -qm "b2 work" >/dev/null
cd "$N1" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into b"
expect_grep "adopted 1 of 1" "$LAP" merge b2
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
git add -A && git commit -qm "b took in b2" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
expect_grep "adopted 2 of 2" "$LAP" merge b
expect_grep "clean" "$LAP" status
once "B1 edits line 10 before b2 starts"
once "B2 edits line 40"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a branch of a branch merges straight into main, bringing its parent branch's work to its base"
nest_trio n2
cd "$N2" && S2REF=$("$LAP" session start "b2 work" --branch b2 2>/dev/null |
    sed -n 's/^session \([^ ]*\) started.*/\1/p')
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 work/' "B2 edits line 40"
git add -A && git commit -qm "b2 work" >/dev/null
edit_commit "$N1" b f.txt 's/^line 50$/B1 later/' "B1 edits line 50 after b2 started"
git add -A && git commit -qm "b1 later" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null
git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
expect_grep '"adopted":2,"left":0' "$LAP" merge b2 --dry-run --json
expect_grep "adopted 2 of 2" "$LAP" merge b2
expect_grep "clean" "$LAP" status
[ "$(grep -c '"type":"merge"' .lap/log/main.*.jsonl | awk -F: '{s+=$NF} END {print s}')" = 2 ] ||
    fail "a merge record for each of b and b2 was expected"
expect_grep "adopted from b2/" "$LAP" rr "$S2REF"
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "clean" "$LAP" status
once "B1 edits line 10 before b2 starts"
once "B2 edits line 40"
once "B1 edits line 50 after b2 started"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a conflict in the parent branch's part stops that file for the nested branch too"
nest_trio n3
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 work/' "B2 edits line 40"
edit_commit "$N2" b2 g.txt 's/^g2$/B2 g/' "B2 edits g2"
git add -A && git commit -qm "b2 work" >/dev/null
cd "$NP" && "$LAP" session start "main work" --branch main >/dev/null 2>&1
edit_commit "$NP" main f.txt 's/^line 10$/MAIN 10/' "main edits line 10 too"
cd "$NP" && git add -A && git commit -qm "main" >/dev/null
git merge -q --no-edit b2 >/dev/null 2>&1 # conflicts on f.txt line 10
[ "$(git diff --name-only --diff-filter=U)" = "f.txt" ] ||
    fail "git should conflict on f.txt alone"
git show :2:f.txt | sed 's/^line 40$/B2 work/' > f.txt
git add f.txt && git commit -qm "merged b2, keeping main's line 10" >/dev/null
expect_grep '"adopted":1,"left":2' "$LAP" merge b2 --json
grep '"type":"merge"' .lap/log/main.*.jsonl | grep -q '"name":"b",.*"stopped":\[{"file":"f.txt"' ||
    fail "b's merge record does not stop f.txt"
grep '"type":"merge"' .lap/log/main.*.jsonl | grep -q '"name":"b2",.*"stopped":\[{"file":"f.txt"' ||
    fail "b2's merge record does not stop f.txt"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "work that reached main through the branch between is not adopted again when its branch merges straight in"
nest_trio n4
cd "$N2" && "$LAP" session start "b2 work session" --branch b2 --meta ticket=T-9 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt '5a\
X' "B2 inserts X after line 5"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 X" >/dev/null
cd "$N1" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into b"
expect_grep "adopted 1 of 1" "$LAP" merge b2
"$LAP" session start "b1 takes X out" --branch b >/dev/null 2>&1
edit_commit "$N1" b f.txt '/^X$/d' "B1 deletes X again"
cd "$N1" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b1 without X" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null 2>&1
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
expect_ok "$LAP" merge b
expect_grep "clean" "$LAP" status
cd "$N2" && "$LAP" session start "b2 more" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 g.txt 's/^g3$/B2 g3/' "B2 edits g3 later"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 more" >/dev/null
cd "$NP" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
expect_grep "adopted 1 of 1 commit" "$LAP" merge b2
expect_grep "clean" "$LAP" status
once "B2 inserts X after line 5"
once "B2 edits g3 later"
[ "$("$LAP" session list --meta ticket=T-9 --json | grep -o '"msg":"b2 work session"' | wc -l | tr -d ' ')" = 1 ] ||
    fail "b2's session is listed more than once"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a branch's work taken straight into main is not adopted again from the branch between"
nest_trio n5
cd "$N2" && "$LAP" session start "b2 work session" --branch b2 --meta ticket=T-9 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt '5a\
X' "B2 inserts X after line 5"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 X" >/dev/null
cd "$N1" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into b"
expect_grep "adopted 1 of 1" "$LAP" merge b2
git add -A && git commit -qm "b took in b2" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null 2>&1
git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
expect_ok "$LAP" merge b2
cd "$N1" && "$LAP" session start "b1 later" --branch b >/dev/null 2>&1
edit_commit "$N1" b g.txt 's/^g1$/B1 g1/' "B1 edits g1 later"
cd "$N1" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b1 later" >/dev/null
cd "$NP" && git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
expect_ok "$LAP" merge b
expect_grep "clean" "$LAP" status
once "B2 inserts X after line 5"
once "B1 edits line 10 before b2 starts"
once "B1 edits g1 later"
[ "$("$LAP" session list --meta ticket=T-9 --json | grep -o '"msg":"b2 work session"' | wc -l | tr -d ' ')" = 1 ] ||
    fail "b2's session is listed more than once"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a change both sides made in two steps is already done, and an interrupted run of it finishes"
merge_pair ms1; BP="$WORK/ms1-p"; BW="$WORK/ms1-w"
cd "$BW" && "$LAP" session start "two steps" --branch b >/dev/null 2>&1
in_branch f.txt 's/^line 5$/five/' "rewrites line 5 in words"
in_branch f.txt 's/^five$/FIVE/' "shouts line 5"
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
in_parent f.txt 's/^line 5$/five/' "rewrites line 5 in words too"
in_parent f.txt 's/^five$/FIVE/' "shouts line 5 too"
git_merge_b || fail "git merge ms1"
cd "$BP" && cp -R .lap "$WORK/ms1-lap.bak"
expect_grep '"adopted":1,"left":0,.*"stopped":\[\],"already":\["[0-9a-f]*","[0-9a-f]*"\]' "$LAP" merge b --dry-run --json
expect_grep "adopted 1 of 3 commits" "$LAP" merge b
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "^b  *merged" "$LAP" branch list
# the same merge interrupted after two records, other work committed, rerun
rm -rf .lap && cp -R "$WORK/ms1-lap.bak" .lap
expect_fail env LAP_TEST_MERGE_FAIL_AFTER=2 "$LAP" merge b
printf 'other\n' > other.txt
expect_ok "$LAP" commit other.txt --branch main --no-session -i "other work after the failure" -b "creates other.txt meanwhile"
expect_ok "$LAP" merge b
expect_grep '"stopped":\[\]' "$LAP" branch list --json
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a nested branch's two-step change taken by two routes leaves its parent branch merged"
nest_trio n6
cd "$N2" && "$LAP" session start "b2 steps" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/forty/' "B2 writes line 40 in words"
edit_commit "$N2" b2 f.txt 's/^forty$/FORTY/' "B2 shouts line 40"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 steps" >/dev/null
cd "$N1" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into b"
expect_ok "$LAP" merge b2
git add -A && git commit -qm "b took in b2" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null 2>&1
git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
expect_ok "$LAP" merge b2
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
expect_ok "$LAP" merge b
expect_grep "clean" "$LAP" status
expect_grep "^b  *merged" "$LAP" branch list
once "B2 shouts line 40"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a nested branch's merge record stops a file at the commit where its parent branch's part stopped it"
cd "$WORK/n3-p" || exit 1
ATS=$(grep '"type":"merge"' .lap/log/main.*.jsonl | grep '"stopped":\[{"file":"f.txt"' |
    sed 's/.*"stopped":\[{"file":"f.txt","at":"\([0-9a-f]*\)".*/\1/' | sort -u)
[ "$(printf '%s\n' "$ATS" | wc -l | tr -d ' ')" = 1 ] ||
    fail "b's and b2's merge records stop f.txt at different commits: $ATS"
expect_grep "B1 edits line 10 before b2 starts" "$LAP" show "$ATS" --branch b
cd "$WORK"

t "a file stopped for a branch stays stopped when another branch brings that branch's work"
nest_trio n8
edit_commit "$N1" b f.txt 's/^line 30$/same 30/' "B1 rewrites line 30"
cd "$N1" && git add -A && git commit -qm "b1 line 30" >/dev/null
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 40/' "B2 rewrites line 40"
edit_commit "$N2" b2 f.txt 's/^line 30$/same 30/' "B2 rewrites line 30 as b1 did"
cd "$N2" && git add -A && git commit -qm "b2 work" >/dev/null
cd "$N1" && git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into b"
expect_ok "$LAP" merge b2
git add -A && git commit -qm "b took in b2" >/dev/null
cd "$NP" && "$LAP" session start "main work" --branch main >/dev/null 2>&1
edit_commit "$NP" main f.txt 's/^line 40$/MAIN 40/' "main rewrites line 40"
cd "$NP" && git add -A && git commit -qm "main 40" >/dev/null
git merge -q --no-edit b2 >/dev/null 2>&1 && fail "git merged b2's line 40 cleanly"
# the parent keeps its line 40 and, deciding by hand, its line 30 too
git show :3:f.txt | sed 's/^B2 40$/MAIN 40/; s/^same 30$/line 30/' > f.txt
git add f.txt && git commit -qm "merged b2, keeping main's lines 30 and 40" >/dev/null
expect_grep '"stopped":\[{"file":"f.txt"' "$LAP" merge b2 --json
expect_grep "clean" "$LAP" status
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b into main"
grep -q '^line 30$' f.txt || fail "git took b's line 30"
# b's own line 30 is the change the parent turned down from b2: stopped too
expect_grep "stopped: f.txt at #[0-9a-f]\{7\} (stopped here for b2, whose work this branch took in)" "$LAP" merge b
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a chain merge cut after its outer branch's merge record ends, run again, where the whole run does"
nest_trio n9
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
# b2 deletes the line under b's line 10, which the parent changes the same way
edit_commit "$N2" b2 f.txt '/^line 11$/d' "B2 deletes line 11"
cd "$N2" && git add -A && git commit -qm "b2 work" >/dev/null
cd "$NP" && "$LAP" session start "main work" --branch main >/dev/null 2>&1
edit_commit "$NP" main f.txt 's/^line 10$/B1 early/' "main rewrites line 10 as b did"
cd "$NP" && git add -A && git commit -qm "main 10" >/dev/null
git merge -q --no-edit b2 >/dev/null 2>&1 ||
    { git checkout -q --theirs f.txt && git add f.txt && git commit -qm "merged b2" >/dev/null; }
logcore() { sed 's/"ts":"[^"]*"//; s/"prev":"[^"]*"//; s/"hash":"[^"]*"//' .lap/log/main.*.jsonl; }
cp -R "$NP" "$WORK/n9-ref" && cd "$WORK/n9-ref" && expect_ok "$LAP" merge b2
REF9=$(logcore)
n=0
while [ $n -le 12 ]; do
    cp -R "$NP" "$WORK/n9-c$n" && cd "$WORK/n9-c$n" || exit 1
    LAP_TEST_MERGE_FAIL_AFTER=$n "$LAP" merge b2 >/dev/null 2>&1 && break
    expect_ok "$LAP" merge b2
    [ "$(logcore)" = "$REF9" ] || fail "cut after $n records, the rerun's history differs"
    [ "$(grep -c '"type":"merge"' .lap/log/main.*.jsonl | awk -F: '{s+=$NF} END {print s}')" = 2 ] ||
        fail "cut after $n records, the rerun wrote a merge record twice"
    n=$((n + 1))
done
[ $n -ge 3 ] || fail "the chain merge wrote too few records to cut ($n)"
cd "$WORK"

# sib_pair <name>: merge_pair's parent and branch b, and a sibling a from the
# same parent in <name>-a
sib_pair() {
    merge_pair "$1"; BP="$WORK/$1-p"; BW="$WORK/$1-w"; BA="$WORK/$1-a"
    cd "$BP" && git add -A && git commit -qm "b started" >/dev/null
    git worktree add -q "$BA" -b a
    cd "$BA" && "$LAP" branch start a --from "../$1-p" >/dev/null 2>&1 || fail "start a"
    cd "$BP" && git add -A && git commit -qm "a started" >/dev/null
    cd "$BA" && "$LAP" session start "a work" --branch a >/dev/null 2>&1
    cd "$BW" && "$LAP" session start "b work" --branch b >/dev/null 2>&1
}

t "sibling branches on one file: the second's commits land on top of the first's adopted work"
sib_pair sib1
edit_commit "$BA" a f.txt '5i\
a inserted' "A inserts a line before line 5"
edit_commit "$BA" a f.txt 's/^line 20$/A 20/' "A rewrites line 20"
cd "$BA" && git add -A && git commit -qm "a work" >/dev/null
in_branch f.txt 's/^line 40$/B 40/' "B rewrites line 40"
in_branch f.txt 's/^line 3$/B 3/' "B rewrites line 3"
cd "$BW" && git add -A && git commit -qm "b work" >/dev/null
cd "$BP" && git merge -q --no-edit a >/dev/null 2>&1 || fail "git merge a"
expect_grep "adopted 2 of 2" "$LAP" merge a
git merge -q --no-edit b >/dev/null 2>&1 || fail "git merge b"
expect_grep "adopted 2 of 2" "$LAP" merge b
# a's insertion above moves b's line 40 down one
expect_grep "f.txt  *line 41$" "$LAP" log -n 2
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "sibling branches on one file: the second stops where it touches the first's adopted change"
sib_pair sib2
edit_commit "$BA" a f.txt 's/^line 20$/A 20/' "A rewrites line 20"
cd "$BA" && git add -A && git commit -qm "a work" >/dev/null
in_branch f.txt 's/^line 40$/B 40/' "B rewrites line 40"
in_branch f.txt 's/^line 21$/B 21/' "B rewrites line 21, next to a's"
in_branch g.txt 's/^g1$/B g1/' "B rewrites g1"
cd "$BW" && git add -A && git commit -qm "b work" >/dev/null
cd "$BP" && git merge -q --no-edit a >/dev/null 2>&1 || fail "git merge a"
expect_grep "adopted 1 of 1" "$LAP" merge a
git merge -q --no-edit b >/dev/null 2>&1 && fail "git merged b's line 21 next to a's cleanly"
git show :3:f.txt | sed 's/^line 20$/A 20/' > f.txt
git add f.txt && git commit -qm "merged b beside a" >/dev/null
expect_grep '"adopted":2,"left":1,.*"stopped":\[{"file":"f.txt","at":"[0-9a-f]*","why":"it overlaps or touches a change the parent made"}\]' "$LAP" merge b --json
expect_grep "B g1" cat g.txt
expect_grep "(1 edit)" "$LAP" status
expect_ok "$LAP" commit f.txt --branch main --no-session \
    -i "take b's line 21 beside a's line 20" -b "keeps b's line 21, which the merge stopped next to a's change"
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a branch deleting a file the parent edited stops that file; its other work is adopted"
merge_pair de1; BP="$WORK/de1-p"; BW="$WORK/de1-w"
cd "$BW" && "$LAP" session start "drop g" --branch b >/dev/null 2>&1
rm g.txt && expect_ok "$LAP" commit g.txt --branch b -i "g.txt is not needed" -b "deletes g.txt on the branch"
in_branch f.txt 's/^line 5$/B 5/' "B rewrites line 5"
in_parent g.txt 's/^g2$/P2/' "rewrites g2 on the parent"
git_merge_b && fail "git merged a delete against an edit cleanly"
cd "$BP" && git add g.txt && git commit -qm "merged b, keeping the parent's g.txt" >/dev/null
expect_grep '"adopted":1,"left":1,.*"stopped":\[{"file":"g.txt"' "$LAP" merge b --json
expect_grep "P2" cat g.txt
expect_grep "B 5" cat f.txt
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "the parent deleting a file a branch edited stops that file; the branch's other work is adopted"
merge_pair de2; BP="$WORK/de2-p"; BW="$WORK/de2-w"
cd "$BW" && "$LAP" session start "edit g" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g2$/B2/' "rewrites g2 on the branch"
in_branch f.txt 's/^line 5$/B 5/' "B rewrites line 5"
cd "$BP" && rm g.txt && expect_ok "$LAP" commit g.txt --branch main --no-session \
    -i "g.txt is not needed" -b "deletes g.txt on the parent"
git_merge_b && fail "git merged an edit against a delete cleanly"
cd "$BP" && git rm -q g.txt && git commit -qm "merged b, g.txt stays deleted" >/dev/null
expect_grep '"adopted":1,"left":1,.*"stopped":\[{"file":"g.txt","at":"[0-9a-f]*","why":"the parent deleted the file"}\]' "$LAP" merge b --json
[ -e g.txt ] && fail "g.txt came back"
expect_grep "B 5" cat f.txt
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a long-lived branch merged four times adopts only what is new each round, each copy linked to its commit"
merge_pair ll1; BP="$WORK/ll1-p"; BW="$WORK/ll1-w"
cd "$BW" && "$LAP" session start "long work" --branch b >/dev/null 2>&1
for r in 1 2 3 4; do
    in_branch f.txt "s/^line $((r * 10))\$/branch round $r/" "the branch's work in round $r"
    cd "$BW" && BH=$("$LAP" log -n 1 --json | tr ',' '\n' | grep '"hash"' | head -n 1 | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/')
    in_parent f.txt "s/^line $((r * 10 + 5))\$/parent round $r/" "the parent's work in round $r"
    git_merge_b || fail "git merge, round $r"
    cd "$BP" && expect_grep "adopted 1 of 1 commit (L$((4 + 2 * r)))" "$LAP" merge b
    expect_grep "\"from\":\"$BH\"" "$LAP" show "L$((4 + 2 * r))" --json
    expect_grep "clean" "$LAP" status
done
for r in 1 2 3 4; do once "the branch's work in round $r"; done
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "a branch of a branch merged straight into main and cut after any record ends, run again, where the whole run does"
nest_trio nx1
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 40/' "B2 rewrites line 40"
edit_commit "$N2" b2 g.txt 's/^g2$/B2 g2/' "B2 rewrites g2"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 work" >/dev/null
cd "$NP" && "$LAP" session start "main work" --branch main >/dev/null 2>&1
edit_commit "$NP" main f.txt 's/^line 55$/MAIN 55/' "main rewrites line 55"
cd "$NP" && git add -A && git commit -qm "main" >/dev/null
git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
cp -R "$NP" "$WORK/nx1-ref" && cd "$WORK/nx1-ref" && expect_grep "adopted 3 of 3" "$LAP" merge b2
REFC=$(logcore)
n=0
while [ $n -le 12 ]; do
    cp -R "$NP" "$WORK/nx1-c$n" && cd "$WORK/nx1-c$n" || exit 1
    LAP_TEST_MERGE_FAIL_AFTER=$n "$LAP" merge b2 >/dev/null 2>&1 && break
    expect_ok "$LAP" merge b2
    [ "$(logcore)" = "$REFC" ] || fail "cut after $n records, the rerun's history differs"
    expect_grep "clean" "$LAP" status
    expect_grep "0 mismatch" "$LAP" verify --deep
    n=$((n + 1))
done
[ $n -ge 6 ] || fail "the nested merge wrote fewer records than expected ($n)"
cd "$WORK"

t "a torn first line in the open chunk a branch start left empty is cut by the next commit"
merge_pair tf1; BP="$WORK/tf1-p"; cd "$BP"
C=$(open_chunk)
[ ! -s "$C" ] || fail "the branch start left the open chunk non-empty"
printf '{"type":"commit","id":"L9' >> "$C"
expect_grep "torn trailing record" "$LAP" verify
in_parent g.txt 's/^g1$/G1/' "uppercases g1 after the torn append"
cd "$WORK/tf1-p"
expect_not_grep '"id":"L9' cat "$C"
expect_grep "chain ok" "$LAP" verify
expect_grep "uppercases g1 after the torn append" cat "$C"
cd "$WORK"

t "converting an old log under the old root .gitignore keeps the history in git's view"
mkdir -p "$WORK/gi1" && cd "$WORK/gi1" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
printf '.lap/*\n!.lap/log.jsonl\n' > .gitignore
"$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt --no-session -i "seed an old-shaped history" -b "creates a.txt" >/dev/null 2>&1
# the shape an older lap left: one file, and no .lap/.gitignore
history > .lap/log.jsonl
rm .lap/log/main.*.jsonl .lap/.gitignore && rmdir .lap/log
git add .gitignore a.txt .lap/log.jsonl && git commit -qm old
cp -R "$WORK/gi1" "$WORK/gi2"
printf 'b\n' >> a.txt
expect_grep "commit .lap/.gitignore and .lap/log/" "$LAP" commit a.txt --no-session \
    -i "write after an upgrade" -b "appends b to a.txt"
[ -f .lap/.gitignore ] || fail "the conversion wrote no .lap/.gitignore"
ST=$(git status --short --untracked-files=all)
echo "$ST" | grep -q '^?? .lap/.gitignore$' || fail "git does not see .lap/.gitignore: $ST"
echo "$ST" | grep -q '^?? .lap/log/main.000001.jsonl$' || fail "git does not see the chunks: $ST"
echo "$ST" | grep -q '^ D .lap/log.jsonl$' || fail "git does not see the old log's removal: $ST"
# a .lap/.gitignore already there is the user's, kept as it is
cd "$WORK/gi2" && printf '/*\n!/.gitignore\n!/log/\n# mine\n' > .lap/.gitignore
printf 'b\n' >> a.txt
expect_ok "$LAP" commit a.txt --no-session -i "write after an upgrade" -b "appends b to a.txt"
[ "$(tail -n 1 .lap/.gitignore)" = "# mine" ] || fail "the conversion rewrote .lap/.gitignore"
cd "$WORK"

t "a branch name is unique across nested branches, as main sees them"
merge_pair u1; UP="$WORK/u1-p"; UB="$WORK/u1-w"
cd "$UP" && git worktree add -q "$WORK/u1-x" -b xb
cd "$WORK/u1-x" && expect_ok "$LAP" branch start x --from ../u1-p
cd "$UB" && git worktree add -q "$WORK/u1-bx" -b bx
cd "$WORK/u1-bx" && expect_grep '"error":"name_taken"' "$LAP" branch start x --from ../u1-w --json
[ -e .lap/lineage ] && fail "the refused start made this folder a branch"
cd "$UB" && git worktree add -q "$WORK/u1-by" -b by
cd "$WORK/u1-by" && expect_ok "$LAP" branch start y --from ../u1-w
# two branches given one name before names were checked across folders
sed 's/"name": *"y"/"name":"x"/' "$UB/.lap/branches.json" > "$WORK/u1-reg" &&
    mv "$WORK/u1-reg" "$UB/.lap/branches.json"
grep -q '"name":"x"' "$UB/.lap/branches.json" || fail "the registry was not edited"
cd "$UP"
expect_grep '"error":"ambiguous_branch"' "$LAP" log --branch x --json
expect_fail "$LAP" merge x --dry-run
YID=$(cat "$WORK/u1-by/.lap/lineage")
expect_ok "$LAP" log --branch "$YID"
cd "$WORK"

t "a plain copy of a branch folder is not that branch"
mkdir -p "$WORK/cp1-main" && cd "$WORK/cp1-main" || exit 1
"$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the copy fixture" -b "records $f as the base" >/dev/null 2>&1
done
cp -R "$WORK/cp1-main" "$WORK/cp1-b1" && cd "$WORK/cp1-b1" &&
    expect_ok "$LAP" branch start b1 --from ../cp1-main
cp -R "$WORK/cp1-b1" "$WORK/cp1-x2" && cd "$WORK/cp1-x2"
SUM=$(cat .lap/log/*.jsonl | cksum)
printf 'x2\n' >> a.txt
expect_grep '"error":"copied_branch"' "$LAP" commit a.txt --branch b1 --no-session \
    -i "record in a copy" -b "appends x2 to a.txt" --json
[ "$(cat .lap/log/*.jsonl | cksum)" = "$SUM" ] || fail "the refused commit wrote history"
expect_grep "cp1-b1" "$LAP" commit a.txt --branch b1 --no-session -i "record in a copy" -b "appends x2 to a.txt"
printf 'a\n' > a.txt # back to b1's committed state
expect_ok "$LAP" branch start x --from ../cp1-b1
[ "$(cat .lap/lineage)" != "$(cat "$WORK/cp1-b1/.lap/lineage")" ] || fail "the copy kept b1's lineage"
printf 'x2\n' >> a.txt
expect_ok "$LAP" commit a.txt --branch x --no-session -i "record in the nested branch" -b "appends x2 to a.txt"
cd "$WORK/cp1-b1" && printf 'b1\n' >> a.txt
expect_ok "$LAP" commit a.txt --branch b1 --no-session -i "record in b1" -b "appends b1 to a.txt"
# a branch moved away, its registry entry not updated yet, is still that branch
cd "$WORK" && mv cp1-b1 cp1-b1moved && cd cp1-b1moved && printf 'moved\n' >> a.txt
expect_ok "$LAP" commit a.txt --branch b1 --no-session -i "record after a move" -b "appends moved to a.txt"
expect_grep "chain ok" "$LAP" verify
cd "$WORK"

t "unreadable files and folders are reported as such, never as deleted or clean"
mkdir -p "$WORK/ur1/d" && cd "$WORK/ur1" || exit 1
"$LAP" init >/dev/null 2>&1
printf 'q\n' > d/q.txt && printf '10\n' > a.txt
for f in d/q.txt a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
if [ "$(id -u)" != 0 ]; then
    SUM=$(cat .lap/log/*.jsonl | cksum)
    chmod 000 d
    expect_grep "unreadable  d/q.txt" "$LAP" status
    expect_grep "unreadable  d/ " "$LAP" status
    expect_not_grep "deleted" "$LAP" status
    expect_grep '"error":"unreadable"' "$LAP" commit d/q.txt --no-session \
        -i "commit what cannot be read" -b "would delete d/q.txt" --json
    expect_fail "$LAP" commit d/q.txt --no-session -i "commit what cannot be read" \
        -b "would delete d/q.txt" --dry-run
    chmod 755 d
    printf '11\n' >> a.txt
    chmod 000 a.txt
    expect_grep '"path":"a.txt","state":"unreadable"' "$LAP" status --json
    expect_not_grep "^clean" "$LAP" status
    expect_grep '"error":"unreadable"' "$LAP" commit a.txt --no-session \
        -i "commit what cannot be read" -b "would record a.txt" --json
    chmod 644 a.txt
    [ "$(cat .lap/log/*.jsonl | cksum)" = "$SUM" ] || fail "a refused commit wrote history"
    expect_grep "modified  a.txt" "$LAP" status
fi
cd "$WORK"

t "a branch undoing a change both sides made stops the file, keeping the parent's"
merge_pair un1; BP="$WORK/un1-p"; BW="$WORK/un1-w"
cd "$BW" && "$LAP" session start "insert and undo" --branch b >/dev/null 2>&1
in_branch f.txt '5a\
X' "inserts X after line 5 on the branch"
in_branch f.txt '/^X$/d' "removes X again on the branch"
UNDO=$("$LAP" log -n 1 --json | tr ',' '\n' | grep '"hash"' | sed -n 1p | sed 's/.*"hash":"\([0-9a-f]*\)".*/\1/')
in_parent f.txt '5a\
X' "inserts the same X after line 5 on the parent"
git_merge_b || fail "git merge un1"
grep -q '^X$' "$BP/f.txt" || fail "git dropped X"
cd "$BP"
expect_grep "stopped: f.txt at #$(printf %.7s "$UNDO")" "$LAP" merge b
expect_grep "clean" "$LAP" status
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "lap merge refuses a branch history holding a newer lap's records, and verify names them under the branch"
merge_pair nw1; BP="$WORK/nw1-p"; BW="$WORK/nw1-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
cd "$BW" && CHB=$(ls .lap/log/"$(cat .lap/lineage)".*.jsonl | tail -n 1)
PREVB=$(tail -n 1 "$CHB" | tr -d '\n' | shasum -a 256 | cut -d' ' -f1)
printf '{"type":"annotate","of":"x","intent":"better","behavior":"clearer","ts":"2026-09-27T00:00:00Z","prev":"%s"}\n' "$PREVB" >> "$CHB"
git_merge_b || fail "git merge nw1"
cd "$BP" && SUM=$(cat .lap/log/*.jsonl | cksum)
expect_grep '"error":"newer_history"' "$LAP" merge b --dry-run --json
expect_grep 'branch b.s history holds 1 record of a type this lap does not know ("annotate")' "$LAP" merge b
[ "$(cat .lap/log/*.jsonl | cksum)" = "$SUM" ] || fail "the refused merge wrote history"
expect_grep 'note: branch b holds 1 record of a type this lap does not know ("annotate")' "$LAP" verify
expect_grep '"branch":"b",[^}]*"unknown_records":1,"unknown_type":"annotate"' "$LAP" verify --json
cd "$WORK"

t "lap status in a folder whose .lap holds only log/, a fresh clone, sees what it sees with caches"
mkdir -p "$WORK/cl1/ig" && cd "$WORK/cl1" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
"$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt && printf 'b\n' > b.txt && printf 'c\n' > ig/c.txt
for f in a.txt b.txt ig/c.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
rm b.txt && printf 'ig/\n' >> .lapignore && printf 'C\n' >> ig/c.txt
"$LAP" commit .lapignore --no-session -i "ignore ig from now on" -b "adds ig/ to .lapignore" >/dev/null 2>&1
WITH=$("$LAP" status)
echo "$WITH" | grep -q "deleted   b.txt" || fail "the fixture shows no deletion: $WITH"
echo "$WITH" | grep -q "modified  ig/c.txt" || fail "the fixture shows no ignored edit: $WITH"
mkdir -p "$WORK/cl1-caches" && mv .lap/heads .lap/paths "$WORK/cl1-caches/" 2>/dev/null
[ "$("$LAP" status)" = "$WITH" ] || fail "status differs without the index"
for c in index shadow state.json snapshots statcache heads paths; do
    [ -e ".lap/$c" ] && mv ".lap/$c" "$WORK/cl1-caches/$c-2"
done
[ "$("$LAP" status)" = "$WITH" ] || fail "status differs with only log/"
# the same in a fresh clone: git carries the files as they are here
git add -A && git commit -qm "the fixture, as it stands" >/dev/null
git clone -q "$WORK/cl1" "$WORK/cl1-clone" && cd "$WORK/cl1-clone" || fail "clone cl1"
[ ! -e .lap/shadow ] && [ ! -e .lap/state.json ] || fail "the clone brought caches"
[ "$("$LAP" status)" = "$WITH" ] || fail "status differs in a fresh clone"
cd "$WORK"

t "a writer refuses a chain broken inside the open chunk and writes nothing"
mkdir -p "$WORK/cb1" && cd "$WORK/cb1" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
C=$(open_chunk) && tail -n 1 "$C" >> "$C" # a union-style resolution repeats a line
expect_grep "CHAIN BROKEN: hash chain broken at main.000001.jsonl line 4" "$LAP" verify
SUM=$(cat .lap/log/*.jsonl | cksum)
printf 'b\n' >> a.txt
expect_grep '"error":"history_broken".*hash chain broken at main.000001.jsonl line 4' \
    "$LAP" commit a.txt --no-session -i "commit on a broken chain" -b "appends b to a.txt" --json
expect_fail "$LAP" session start "work on a broken chain"
[ "$(cat .lap/log/*.jsonl | cksum)" = "$SUM" ] || fail "a refused writer wrote history"
cd "$WORK"

t "verify --deep checks the index it walks, and names it when it is wrong"
mkdir -p "$WORK/vi1" && cd "$WORK/vi1" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt && printf 'b\n' > b.txt
for f in a.txt b.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
expect_grep "0 mismatches" "$LAP" verify --deep
# the index loses a.txt's head, and a.txt's shadow is gone: a damaged index
# must not hide the missing shadow
python3 - <<'PY'
import struct
names = open('.lap/paths').read().splitlines()
fid = names.index('a.txt')
b = bytearray(open('.lap/heads', 'rb').read())
b[fid * 32:fid * 32 + 8] = struct.pack('=q', -1)
open('.lap/heads', 'wb').write(b)
PY
mkdir -p "$WORK/vi1-aside" && mv .lap/shadow/a.txt "$WORK/vi1-aside/"
expect_grep "index: the last commit it gives a.txt is not the history's" "$LAP" verify --deep
expect_grep "missing shadow: a.txt" "$LAP" verify --deep
expect_grep '"mismatched_files":\["a.txt",".lap/index"\]' "$LAP" verify --deep --json
expect_fail "$LAP" verify --deep
# without the index the missing shadow is found the same way
mv .lap/index .lap/heads .lap/paths "$WORK/vi1-aside/"
expect_grep "missing shadow: a.txt" "$LAP" verify --deep
expect_not_grep "index:" "$LAP" verify --deep
cd "$WORK"

t "a nested branch merged straight into main counts as merged there, and is gone from its list with its folder"
nest_trio n7
cd "$N2" && "$LAP" session start "b2 work" --branch b2 >/dev/null 2>&1
edit_commit "$N2" b2 f.txt 's/^line 40$/B2 forty/' "B2 rewrites line 40"
cd "$N2" && "$LAP" session end >/dev/null 2>&1 && git add -A && git commit -qm "b2 work" >/dev/null
cd "$NP" && git add -A && git commit -qm "main" >/dev/null 2>&1
git merge -q --no-edit b2 >/dev/null 2>&1 || fail "git merge b2 into main"
expect_grep "merged branch b2 .*adopted 2 of 2" "$LAP" merge b2
expect_grep '"name":"b2","state":"merged"' "$LAP" branch list --json
cd "$N1" && expect_grep '"name":"b2","state":"active"' "$LAP" branch list --json
cd "$WORK" && git -C "$NP" worktree remove --force "$N2" >/dev/null 2>&1 || fail "remove b2's folder"
cd "$NP" && expect_not_grep "b2" "$LAP" branch list
expect_not_grep '"name":"b2"' "$LAP" branch list --json
expect_grep '"name":"b"' "$LAP" branch list --json
cd "$N1" && expect_grep '"name":"b2","state":"missing"' "$LAP" branch list --json
cd "$WORK"

t "--copy-from-folder never rewrites a branch chunk git brought"
merge_pair cf1; BP="$WORK/cf1-p"; BW="$WORK/cf1-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
git_merge_b || fail "git merge cf1"
in_branch g.txt 's/^g2$/G2/' "uppercases g2 on the branch, not in git yet"
cd "$BP"
BCH=".lap/log/$(cat "$BW/.lap/lineage").000001.jsonl"
[ -f "$BCH" ] || fail "git brought no chunk of b"
SUMB=$(cksum < "$BCH")
expect_grep "comes with the next git merge" "$LAP" merge b --copy-from-folder
[ "$(cksum < "$BCH")" = "$SUMB" ] || fail "the chunk git brought was rewritten"
[ -z "$(git status --short "$BCH")" ] || fail "git sees b's chunk changed: $(git status --short "$BCH")"
expect_grep "uppercases g1 on the branch" "$LAP" log --json
expect_not_grep "not in git yet" "$LAP" log --json
cd "$WORK"

t "verify reports a branch whose first chunk is missing, instead of leaving it out"
merge_pair fc1; BP="$WORK/fc1-p"; BW="$WORK/fc1-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
export LAP_TEST_CHUNK_BYTES=500
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
in_branch g.txt 's/^g2$/G2/' "uppercases g2 on the branch"
in_branch g.txt 's/^g3$/G3/' "uppercases g3 on the branch"
unset LAP_TEST_CHUNK_BYTES
FID=$(cat "$BW/.lap/lineage")
[ -f "$BW/.lap/log/$FID.000003.jsonl" ] || fail "the branch wrote too few chunks"
git_merge_b || fail "git merge fc1"
cd "$BP" && git worktree remove --force "$BW" >/dev/null 2>&1 || fail "remove b's folder"
expect_grep '"branch":"b"' "$LAP" verify --json
rm ".lap/log/$FID.000001.jsonl"
expect_fail "$LAP" verify
expect_grep "$FID.000001.jsonl" "$LAP" verify
expect_grep '"ok":false,.*"chain_ok":false,"chain_error":"[^"]*'"$FID"'.000001.jsonl' "$LAP" verify --json
cd "$WORK"

t "a branch folder that lost .lap/lineage is warned of by rebuild and writers, never silently main"
mkdir -p "$WORK/ll1-main" && cd "$WORK/ll1-main" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
cp -R "$WORK/ll1-main" "$WORK/ll1-b1" && cd "$WORK/ll1-b1" &&
    "$LAP" branch start b1 --from ../ll1-main >/dev/null 2>&1 || fail "start b1"
printf 'x\n' >> a.txt
"$LAP" commit a.txt --branch b1 --no-session -i "branch work" -b "appends x to a.txt" >/dev/null 2>&1
ID=$(cat .lap/lineage)
mkdir -p "$WORK/ll1-aside" && mv .lap/lineage "$WORK/ll1-aside/"
expect_grep "warning: this folder holds branch b1 ($ID)" "$LAP" rebuild
expect_grep "printf '$ID\\\\n' > .lap/lineage" "$LAP" rebuild
expect_grep "holds branch b1" "$LAP" session end # any writer says it
cp "$WORK/ll1-aside/lineage" .lap/lineage
expect_not_grep "warning" "$LAP" rebuild
cd "$WORK/ll1-main" && expect_not_grep "warning" "$LAP" rebuild
cd "$WORK"

t "a branch whose chunks cannot be reached is named as unreadable, not as missing"
mkdir -p "$WORK/ur2-main" && cd "$WORK/ur2-main" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
cp -R "$WORK/ur2-main" "$WORK/ur2-feat" && cd "$WORK/ur2-feat" &&
    "$LAP" branch start feat --from ../ur2-main >/dev/null 2>&1 || fail "start feat"
if [ "$(id -u)" != 0 ]; then
    chmod 000 "$WORK/ur2-feat/.lap/log"
    cd "$WORK/ur2-main"
    expect_grep "cannot be reached (no permission on its folder)" "$LAP" log --branch feat
    expect_not_grep "missing or empty" "$LAP" log --branch feat
    chmod 755 "$WORK/ur2-feat/.lap/log"
fi
cd "$WORK"

t "merging a branch with no commits records the merge, so it can be pruned"
merge_pair nc1; BP="$WORK/nc1-p"; BW="$WORK/nc1-w"
git_merge_b || fail "git merge nc1"
cd "$BP"
expect_grep "would merge branch b (.*): nothing to adopt: it has no commits" "$LAP" merge b --dry-run
expect_grep "merged branch b (.*): nothing to adopt: it has no commits" "$LAP" merge b
expect_grep '"name":"b","state":"merged"' "$LAP" branch list --json
expect_grep "nothing new to adopt since the last merge" "$LAP" merge b
git worktree remove --force "$BW" >/dev/null 2>&1 || fail "remove b's folder"
expect_ok "$LAP" session start "after the empty branch"
expect_not_grep '"registered":true' "$LAP" branch list --json
expect_not_grep "missing" "$LAP" branch list
cd "$WORK"

t "branch list reads a branch once, and again when it changes"
merge_pair bc; BP="$WORK/bc-p"; BW="$WORK/bc-w"
cd "$BW" && "$LAP" session start "work to count" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 to count one commit"
cd "$BP" || exit 1
FIRST=$("$LAP" branch list)
[ -s .lap/branchcache ] || fail "branch list saved nothing"
[ "$("$LAP" branch list)" = "$FIRST" ] || fail "the second list differs from the first"
printf '%s\n' "$FIRST" | grep -q "1 commit since its base" || fail "the first count is wrong: $FIRST"
# the branch moves on: its last record changed, so it is read again
in_branch g.txt 's/^g2$/G2/' "uppercases g2 to count a second commit"
cd "$BP" && expect_grep "2 commits since its base" "$LAP" branch list
SECOND=$("$LAP" branch list)
# the cache only ever saves time: gone or damaged, the list is the same
rm .lap/branchcache
[ "$("$LAP" branch list)" = "$SECOND" ] || fail "the list differs without the cache"
printf 'not a cache\n' > .lap/branchcache
[ "$("$LAP" branch list)" = "$SECOND" ] || fail "the list differs with a damaged cache"
grep -q "not a cache" .lap/branchcache && fail "a damaged cache was kept"
git check-ignore -q .lap/branchcache || fail ".lap/branchcache is not ignored by git"
# a merge changes what is counted since it, under the same last record
git_merge_b || fail "git merge bc"
cd "$BP" && "$LAP" merge b >/dev/null 2>&1
expect_grep "2 commits since its base, 0 since the last merge" "$LAP" branch list
cd "$WORK"

t "a folder whose branches are all merged and gone records without --branch"
merge_pair rg; BP="$WORK/rg-p"; BW="$WORK/rg-w"
cd "$BW" && "$LAP" session start "work to merge" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 before the merge"
cd "$BW" && "$LAP" session end >/dev/null 2>&1
git_merge_b || fail "git merge rg"
cd "$BP" && "$LAP" merge b >/dev/null 2>&1
git worktree remove --force "$BW" >/dev/null 2>&1 || fail "remove b's folder"
grep -q '"name":"b"' .lap/branches.json || fail "the merge dropped b while its folder was there"
# a dry run holds no lock: it is refused, and writes nothing
printf 'new\n' > n.txt
expect_grep "branch_required" "$LAP" commit n.txt --dry-run --no-session -i "try the fixture without branch" -b "creates n.txt for the dry run" --json
grep -q '"name":"b"' .lap/branches.json || fail "a dry run touched the registry"
# a plain write goes through: nothing is left that needs a name
expect_ok "$LAP" commit n.txt --no-session -i "record a file after the merge" -b "creates n.txt in the parent"
grep -q '"name":"b"' .lap/branches.json && fail "the merged, gone branch stayed registered"
expect_ok "$LAP" session start "a session after the merge"
expect_ok "$LAP" session end
cd "$WORK"

t "a stray LAP_BRANCH is ignored once the only branch is merged and gone"
merge_pair re; BP="$WORK/re-p"; BW="$WORK/re-w"
git_merge_b || fail "git merge re"
cd "$BP" && "$LAP" merge b >/dev/null 2>&1
git worktree remove --force "$BW" >/dev/null 2>&1 || fail "remove b's folder"
printf 'e\n' > e.txt
expect_ok env LAP_BRANCH=some-run "$LAP" commit e.txt --no-session -i "record under a run wide branch name" -b "creates e.txt while LAP_BRANCH names no line here"
cd "$WORK"

t "a gone branch that is not merged still needs --branch"
merge_pair ru; BP="$WORK/ru-p"; BW="$WORK/ru-w"
cd "$BW" && "$LAP" session start "work never merged" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 and is never merged"
cd "$BP" && git worktree remove --force "$BW" >/dev/null 2>&1 || fail "remove b's folder"
printf 'u\n' > u.txt
expect_grep "branch_required" "$LAP" commit u.txt --no-session -i "try without naming the line" -b "creates u.txt with no branch named" --json
expect_ok "$LAP" commit u.txt --no-session --branch main -i "record with the line named" -b "creates u.txt on main as asked"
grep -q '"name":"b"' .lap/branches.json || fail "an unmerged branch left the registry"
cd "$WORK"

t "session list --all-branches answers each branch's own sessions, in one call"
merge_pair ab; BP="$WORK/ab-p"; BW="$WORK/ab-w"
cd "$BP" && "$LAP" session start "T-5: on the parent" --branch main --meta ticket=T-5 >/dev/null 2>&1
"$LAP" session end >/dev/null 2>&1
cd "$BW" && "$LAP" session start "T-5: on the branch" --branch b --meta ticket=T-5 >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 for the all-branches list"
cd "$BP" || exit 1
OUT=$("$LAP" session list --meta ticket=T-5 --all-branches --json)
case "$OUT" in *'T-5: on the branch'*) ;; *) fail "the branch's session is missing: $OUT" ;; esac
case "$OUT" in *'"active":true'*) ;; *) fail "the branch's open session is not active: $OUT" ;; esac
case "$OUT" in *'T-5: on the parent'*) fail "a branch listed its parent's session: $OUT" ;; esac
case "$OUT" in *'"commits":1'*) ;; *) fail "the session's commit is not counted: $OUT" ;; esac
expect_not_grep "T-5" "$LAP" session list --meta ticket=T-6 --all-branches --json
expect_grep "needs --json" "$LAP" session list --all-branches
expect_grep "usage" "$LAP" session list --all-branches --branch b --json
# one branch that cannot be read is named, and the rest still answer
chunk=$(ls "$BW"/.lap/log/*.000001.jsonl | grep -v main | head -1)
printf 'not a record\n' >> "$chunk"
expect_grep '"sessions":\[\],"error":' "$LAP" session list --meta ticket=T-5 --all-branches --json
cd "$WORK"

t "an empty flag value is refused as a missing one"
mkdir -p "$WORK/ev1" && cd "$WORK/ev1" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt --no-session -i "seed the fixture" -b "records a.txt as the base" >/dev/null 2>&1
expect_grep '"error":"usage","message":"-n needs a value"' "$LAP" log -n "" --json
expect_grep '"error":"usage","message":"--meta needs a value"' "$LAP" session list --meta= --json
expect_grep '"error":"usage","message":"--branch needs a value"' "$LAP" log --branch= --json
expect_grep '"error":"usage","message":"--branch needs a value"' "$LAP" session start "work" --branch= --json
cd "$WORK"

t "a branch folder inside the repository is skipped by the parent, as git skips a nested repository"
mkdir -p "$WORK/ns1" && cd "$WORK/ns1" || exit 1
git init -q . && git config user.name e2e && git config user.email e2e@lap
"$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
git add -A && git commit -qm base
git worktree add -q sub -b sub
cd "$WORK/ns1/sub" && expect_ok "$LAP" branch start sub --from ..
printf 'b\n' >> a.txt
cd "$WORK/ns1"
expect_not_grep "sub/" "$LAP" status
expect_grep "clean" "$LAP" status
expect_grep "outside this repository: sub has its own .lap/" "$LAP" commit sub/a.txt --no-session --branch main \
    -i "commit a branch file from main" -b "would record sub/a.txt"
cd "$WORK/ns1/sub" && expect_grep "modified  a.txt" "$LAP" status
cd "$WORK"

t "lap amend refuses a session or other record with not_a_commit"
mkdir -p "$WORK/am9" && cd "$WORK/am9" && "$LAP" init >/dev/null 2>&1
"$LAP" session start "work to amend" >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt -i "seed the fixture" -b "records a.txt as the base" >/dev/null 2>&1
SH=$("$LAP" session list --json | grep -o '"hash":"[0-9a-f]*"' | head -n 1 | cut -d'"' -f4)
expect_grep '"error":"not_a_commit".*session_start' "$LAP" amend "$(printf %.12s "$SH")" \
    -i "a new intent here" -b "a new behavior here" --json
expect_grep '"error":"not_a_commit"' "$LAP" amend S1 -i "a new intent here" -b "a new behavior here" --json
expect_ok "$LAP" amend L1 -i "a new intent here" -b "a new behavior here"
cd "$WORK"

t "leftovers outside .lap/log are cleared by a commit and by rebuild"
mkdir -p "$WORK/lo1" && cd "$WORK/lo1" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt --no-session -i "seed the fixture" -b "records a.txt as the base" >/dev/null 2>&1
leftovers() {
    printf 'x' > .lap/main.000130.jsonl.tmp.4243
    printf 'x' > .lap/shadow/a.txt.tmp.4244
    mkdir -p .lap/log.replaced .lap/log.converting
    printf 'old\n' > .lap/log.replaced/main.000001.jsonl
}
gone() {
    for f in .lap/main.000130.jsonl.tmp.4243 .lap/shadow/a.txt.tmp.4244 .lap/log.replaced .lap/log.converting; do
        [ -e "$f" ] && fail "$1 left $f"
    done
}
leftovers
printf 'b\n' >> a.txt
expect_ok "$LAP" commit a.txt --no-session -i "commit over leftovers" -b "appends b to a.txt"
gone "a commit"
leftovers
expect_ok "$LAP" rebuild
gone "rebuild"
expect_grep "0 mismatch" "$LAP" verify --deep
cd "$WORK"

t "branch start says why the parent could not be opened, with its own code"
mkdir -p "$WORK/bp9-main" && cd "$WORK/bp9-main" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
cp -R "$WORK/bp9-main" "$WORK/bp9-b"
CH=$(open_chunk)
PREV=$(tail -n 1 "$CH" | tr -d '\n' | shasum -a 256 | cut -d' ' -f1)
printf '{"type":"annotate","of":"x","ts":"2026-09-27T00:00:00Z","prev":"%s"}\n' "$PREV" >> "$CH"
cd "$WORK/bp9-b"
expect_grep '"error":"newer_history"' "$LAP" branch start b --from ../bp9-main --json
[ -e .lap/lineage ] && fail "a refused start made a branch"
mkdir -p "$WORK/bp9-plain"
expect_grep '"error":"no_parent"' "$LAP" branch start b --from ../bp9-plain --json
cd "$WORK"

t "the newer-history check trusts the index only while its last covered record is unchanged"
mkdir -p "$WORK/nh2" && cd "$WORK/nh2" && "$LAP" init >/dev/null 2>&1
"$LAP" session start "work" >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt -i "seed the fixture" -b "records a.txt as the base" >/dev/null 2>&1
"$LAP" status >/dev/null 2>&1
# the last record rewritten in place, at the same size, as a newer lap's
python3 - "$(open_chunk)" <<'PY'
import hashlib, json, sys
p = sys.argv[1]
lines = open(p, 'rb').read().decode().splitlines()
prev = json.loads(lines[-1])["prev"]
rec = {"type": "future_op", "pad": "", "ts": "2026-09-28T00:00:00Z", "prev": prev}
base = len(json.dumps(rec, separators=(",", ":")))
rec["pad"] = "x" * (len(lines[-1]) - base)
lines[-1] = json.dumps(rec, separators=(",", ":"))
open(p, 'w').write("\n".join(lines) + "\n")
PY
expect_grep '"error":"newer_history"' "$LAP" session end --json
cd "$WORK"

t "a blank or emptied sealed chunk is blamed alike by verify and writers, and a heal names chunk and line"
mkdir -p "$WORK/bl1" && cd "$WORK/bl1" && "$LAP" init >/dev/null 2>&1
i=1
while [ $i -le 8 ]; do
    printf 'row %d\n' $i >> rows.txt
    LAP_TEST_CHUNK_BYTES=400 "$LAP" commit rows.txt --no-session -i "grow the history over chunks" -b "appends row $i" >/dev/null 2>&1
    i=$((i + 1))
done
[ -f .lap/log/main.000004.jsonl ] || fail "the fixture has too few chunks"
cp -R .lap "$WORK/bl1-lap.bak"
printf '\n' > .lap/log/main.000003.jsonl
expect_grep "main.000003.jsonl" "$LAP" verify
printf 'x\n' >> rows.txt
expect_grep "sealed chunk main.000003.jsonl holds no record" "$LAP" commit rows.txt --no-session -i "commit on a damaged history" -b "appends x"
: > .lap/log/main.000003.jsonl
expect_grep "sealed chunk main.000003.jsonl is empty" "$LAP" verify
expect_grep "sealed chunk main.000003.jsonl is empty" "$LAP" commit rows.txt --no-session -i "commit on a damaged history" -b "appends x"
# a malformed record met while a reader heals its state is named by chunk and line
rm -rf .lap && cp -R "$WORK/bl1-lap.bak" .lap
C=$(open_chunk)
printf '{"type":"commit","broken\n' >> "$C"
rm -f .lap/state.json
expect_grep "$(basename "$C") line [0-9]*:" "$LAP" log
cd "$WORK"

t "lap branch list shows a nested branch under the branch it started from"
mkdir -p "$WORK/tr1-main" && cd "$WORK/tr1-main" && "$LAP" init >/dev/null 2>&1
printf 'a\n' > a.txt
for f in a.txt .lapignore; do
    "$LAP" commit "$f" --no-session -i "seed the fixture" -b "records $f as the base" >/dev/null 2>&1
done
cp -R "$WORK/tr1-main" "$WORK/tr1-b1" && cd "$WORK/tr1-b1" && "$LAP" branch start b1 --from ../tr1-main >/dev/null 2>&1 || fail "start b1"
cp -R "$WORK/tr1-main" "$WORK/tr1-x2" && cd "$WORK/tr1-x2" && "$LAP" branch start x2 --from ../tr1-main >/dev/null 2>&1 || fail "start x2"
cp -R "$WORK/tr1-b1" "$WORK/tr1-n1" && cd "$WORK/tr1-n1" && "$LAP" branch start n1 --from ../tr1-b1 >/dev/null 2>&1 || fail "start n1"
cd "$WORK/tr1-main"
ORDER=$("$LAP" branch list | grep -oE '^ *(b1|x2|n1) ' | tr -d ' ' | tr '\n' ' ')
[ "$ORDER" = "b1 n1 x2 " ] || fail "branch list order: $ORDER"
"$LAP" branch list | grep -q '^  n1 ' || fail "n1 is not indented under b1"
cd "$WORK"

t "usage errors list --branch where the command takes it, and an unknown flag points at the command's --help"
mkdir -p "$WORK/us1" && cd "$WORK/us1" && "$LAP" init >/dev/null 2>&1
expect_grep "usage: lap commit .*\[--branch <name>\]" "$LAP" commit
expect_grep "usage: lap amend .*\[--branch <name>\]" "$LAP" amend
expect_grep "usage: lap show .*\[--branch <name>\]" "$LAP" show
expect_grep "usage: lap session .*-F <file|->.*\[--branch <name>\]" "$LAP" session bogus
expect_grep "unknown flag --hlep (the command's --help lists its flags)" "$LAP" commit --hlep
cd "$WORK"

t "a read-only parent refuses the start and nothing is made here"
if [ "$(id -u)" != 0 ]; then
    mkdir -p "$WORK/br" && cp "$WORK/bp/f.txt" "$WORK/bp/g.txt" "$WORK/bp/.lapignore" "$WORK/bp/.gitignore" "$WORK/br/"
    cd "$WORK/bp" && "$LAP" session start "fill the open chunk" --branch main >/dev/null 2>&1 && cd "$WORK/br"
    chmod a-w "$WORK/bp/.lap" "$WORK/bp/.lap/log"
    expect_grep "parent_read_only" "$LAP" branch start --from ../bp --json
    chmod u+w "$WORK/bp/.lap" "$WORK/bp/.lap/log"
    [ -e .lap ] && fail "a refused start made .lap here"
    grep -q '"path":"'"$WORK/br"'"' "$WORK/bp/.lap/branches.json" && fail "a refused start was registered"
    # all of the parent's .lap read-only, files and lock too; then .lap
    # read-only with log/ writable: parent_read_only, and the parent as it was
    BPSUM=$(cd "$WORK/bp/.lap" && find . -type f | LC_ALL=C sort | xargs shasum)
    chmod -R a-w "$WORK/bp/.lap"
    expect_grep '"error":"parent_read_only"' "$LAP" branch start --from ../bp --json
    chmod -R u+w "$WORK/bp/.lap"
    chmod a-w "$WORK/bp/.lap"
    expect_grep '"error":"parent_read_only"' "$LAP" branch start --from ../bp --json
    chmod u+w "$WORK/bp/.lap"
    [ "$(cd "$WORK/bp/.lap" && find . -type f | LC_ALL=C sort | xargs shasum)" = "$BPSUM" ] ||
        fail "a refused start changed the parent's .lap"
    [ -e .lap ] && fail "a refused start made .lap here"
else
    echo "skip: running as root, a read-only parent cannot be made"
fi
cd "$WORK"

t "a branch start that cannot write .lap/parent succeeds and says so"
mkdir -p "$WORK/nopar/.lap/parent" && cp "$WORK/bp/f.txt" "$WORK/bp/g.txt" "$WORK/bp/.lapignore" "$WORK/bp/.gitignore" "$WORK/nopar/"
cd "$WORK/nopar" || exit 1
OUT=$("$LAP" branch start nopar --from ../bp --json 2>"$WORK/nopar.err")
printf '%s' "$OUT" | grep -q '"ok":true' || fail "the start failed: $OUT"
printf '%s' "$OUT" | grep -q '"parent_file":false' || fail "JSON does not say the parent file is missing: $OUT"
grep -q "could not write .*\.lap/parent.*COBOARD_DIR" "$WORK/nopar.err" || fail "no warning about .lap/parent"
cd "$WORK"

t "two branch starts in one folder at once: one succeeds, the other is already_branch"
for try in 1 2 3; do
    mkdir -p "$WORK/two$try" && cp "$WORK/bp/f.txt" "$WORK/bp/g.txt" "$WORK/bp/.lapignore" "$WORK/bp/.gitignore" "$WORK/two$try/"
    cd "$WORK/two$try" || exit 1
    "$LAP" branch start "one$try" --from ../bp --json > "$WORK/two$try-a.out" 2>&1 &
    "$LAP" branch start "other$try" --from ../bp --json > "$WORK/two$try-b.out" 2>&1 &
    wait
    oks=$(cat "$WORK/two$try-a.out" "$WORK/two$try-b.out" | grep -c '"ok":true')
    [ "$oks" = 1 ] || fail "try $try: $oks of 2 concurrent starts succeeded"
    cat "$WORK/two$try-a.out" "$WORK/two$try-b.out" | grep -q '"error":"already_branch"' ||
        fail "try $try: the losing start was not already_branch"
    [ "$(grep -o "\"path\":\"$(pwd -P)\"" "$WORK/bp/.lap/branches.json" | wc -l | tr -d ' ')" = 1 ] ||
        fail "try $try: the registry does not hold exactly one entry for the folder"
    [ "$(ls .lap/log | grep -c '^[0-9a-f]\{12\}\.000001\.jsonl$')" = 1 ] ||
        fail "try $try: the folder holds more than one lineage"
done
cd "$WORK"

t "lap amend corrects a commit's message, and nothing already written changes"
mkdir -p "$WORK/am" && cd "$WORK/am" && "$LAP" init >/dev/null 2>&1
"$LAP" session start "amend fixture" >/dev/null 2>&1
printf 'a\n' > a.txt
"$LAP" commit a.txt -i "Seed the amend fixture." -b "Creates a.txt with one line." >/dev/null 2>&1
printf 'b\n' >> a.txt
"$LAP" commit a.txt -i "Seed the amend fixture." -b "Appends a second letter to a.txt." >/dev/null 2>&1
AMB=$(cat .lap/log/main.*.jsonl)
expect_grep "amended (1)" "$LAP" amend L1 -i "Seed the amend fixture." -b "Creates a.txt holding the letter a."
expect_grep "amended (2)" "$LAP" amend L1 -i "Give the amend tests a file." -b "Creates a.txt holding the letter a."
case "$(cat .lap/log/main.*.jsonl)" in
"$AMB"*) ;;
*) fail "amend changed bytes already written" ;;
esac
expect_grep "Give the amend tests a file" "$LAP" show L1
expect_grep "^amended: 2 times" "$LAP" show L1
expect_grep "earlier text 1 of 2" "$LAP" show L1
expect_grep "Creates a.txt with one line" "$LAP" show L1
expect_grep '"earlier":\[{"intent":"Seed the amend fixture.","behavior":"Creates a.txt with one line."' "$LAP" show L1 --json
expect_grep "Give the amend tests a file. (amended 2 times)" "$LAP" log
expect_grep '"amended":2' "$LAP" log --json
[ "$("$LAP" log --json | grep -o '"id":"L[0-9]*"' | wc -l | tr -d ' ')" = 2 ] ||
    fail "log lists something besides the two commits"
expect_grep "Creates a.txt holding the letter a. (amended 2 times)" "$LAP" rr S1 --no-diff
[ "$("$LAP" rr S1 --json | grep -o '"id":"L[0-9]*"' | wc -l | tr -d ' ')" = 2 ] ||
    fail "rr lists something besides the two commits"
expect_grep "L1" "$LAP" search --msg "Give the amend tests"
expect_grep "message_too_short" "$LAP" amend L1 -i "too short" -b "still short" --json
expect_grep "behavior_repeats_intent" "$LAP" amend L1 -i "Creates a.txt holding the letter a." -b "Creates a.txt holding the letter a." --json
expect_grep "behavior_repeats_previous" "$LAP" amend L2 -i "Seed the amend fixture." -b "Creates a.txt holding the letter a." --json
expect_grep "same_message" "$LAP" amend L1 -i "Give the amend tests a file." -b "Creates a.txt holding the letter a." --json
expect_grep "unknown_ref" "$LAP" amend L9 -i "Give the amend tests a file." -b "Creates a.txt holding a letter." --json
expect_grep "0 mismatch" "$LAP" verify --deep
AMS=$("$LAP" show L1 --json); AML=$("$LAP" log --json); AMR=$("$LAP" rr S1 --json)
rm .lap/index
[ "$("$LAP" show L1 --json)" = "$AMS" ] || fail "show differs without the index"
[ "$("$LAP" log --json)" = "$AML" ] || fail "log differs without the index"
[ "$("$LAP" rr S1 --json)" = "$AMR" ] || fail "rr differs without the index"
cd "$WORK"

t "a branch's amendments reach the parent through git merge and lap merge; inherited commits are not its to amend"
merge_pair ma; BP="$WORK/ma-p"; BW="$WORK/ma-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
expect_grep "not_own_commit" "$LAP" amend L1 --branch b -i "Seed the merge fixture again." -b "Records f.txt as the base of it all." --json
in_branch g.txt 's/^g2$/G2/' "uppercases g2 on the branch"
MAH=$("$LAP" log -n 1 --json | grep -o '"hash":"[0-9a-f]*"' | head -n 1 | cut -d'"' -f4)
expect_grep "amended (1)" "$LAP" amend "$MAH" --branch b -i "work on the branch" -b "Turns g2 into upper case, on the branch."
cd "$BW" && "$LAP" session end >/dev/null 2>&1
in_parent f.txt 's/^line 30$/LINE 30/' "uppercases line 30 on the parent"
git_merge_b || fail "git merge ma"
cd "$BP" && expect_grep "amendments carried: 1" "$LAP" merge b
expect_grep "Turns g2 into upper case, on the branch. (amended)" "$LAP" rr --branch main S1 --no-diff
expect_grep '"amended":1' "$LAP" log --json -n 1
expect_grep "0 mismatch" "$LAP" verify --deep
expect_grep "nothing new to adopt" "$LAP" merge b
[ "$(cat .lap/log/main.*.jsonl | grep -c '"type":"amend"')" = 1 ] ||
    fail "the parent does not hold exactly one amend record"
# an amendment alone: no commits to adopt, never "0 of 0"
cd "$BW" && expect_grep "amended (2)" "$LAP" amend "$MAH" --branch b -i "work on the branch" -b "Turns g2 into upper case, on the branch, again."
git_merge_b || fail "git merge ma, again"
cd "$BP" && AMM=$("$LAP" merge b)
echo "$AMM" | grep -q "merged branch b (.*): no commits to adopt" || fail "merge of an amendment alone: $AMM"
echo "$AMM" | grep -q "amendments carried: 1" || fail "the amendment was not carried: $AMM"
echo "$AMM" | grep -q "0 of 0" && fail "merge said 0 of 0: $AMM"
cd "$WORK"

t "a merged branch whose folder now holds another branch leaves the registry on the next write"
merge_pair rf; BP="$WORK/rf-p"; BW="$WORK/rf-w"
cd "$BW" && "$LAP" session start "branch work" --branch b >/dev/null 2>&1
in_branch g.txt 's/^g3$/G3/' "uppercases g3 on the branch"
cd "$BW" && "$LAP" session end >/dev/null 2>&1
git_merge_b || fail "git merge rf"
cd "$BP" && expect_grep "adopted 1 of 1" "$LAP" merge b
# the folder is reused: its lap history goes, and it starts branch c
cd "$BW" && rm -rf .lap && git checkout -q --detach && git reset -q --hard "$(cd "$BP" && git rev-parse HEAD)"
expect_grep "branch c " "$LAP" branch start c --from ../rf-p
cd "$BP" && expect_ok "$LAP" session start "a write in the parent" --branch main
grep -q '"name":"b"' .lap/branches.json && fail "the merged branch whose folder holds c is still registered"
grep -q '"name":"c"' .lap/branches.json || fail "branch c left the registry"
[ "$("$LAP" branch list | grep -c "$(cd "$BW" && pwd -P)")" = 1 ] ||
    fail "branch list shows the folder more than once"
expect_grep "^b  *merged  *(not registered here" "$LAP" branch list
cd "$WORK"

t "a branch git merge brought from another clone is listed, with its sessions, though never registered here"
merge_pair uc; BP="$WORK/uc-p"; BW="$WORK/uc-w"
cd "$BW" && "$LAP" session start "T-8: work from elsewhere" --branch b --meta ticket=T-8 >/dev/null 2>&1
in_branch g.txt 's/^g1$/G1/' "uppercases g1 on the branch"
cd "$BW" && "$LAP" session end >/dev/null 2>&1
git_merge_b || fail "git merge uc"
# as in a clone that never started b: its registry does not know it
cd "$BP" && printf '{"branches":[]}\n' > .lap/branches.json
expect_grep "^b  *active  *(not registered here: its chunks are)$" "$LAP" branch list
expect_grep '"name":"b","state":"active","present":false,"path":"","registered":false' "$LAP" branch list --json
expect_grep "T-8: work from elsewhere" "$LAP" session list --branch b --meta ticket=T-8
# forgotten: off the list, its history as readable as before, and the board's JSON keeps it
expect_grep "forgot branch b" "$LAP" branch forget b
expect_not_grep "^b " "$LAP" branch list
expect_grep "^1 forgotten: --all shows it$" "$LAP" branch list
expect_grep "^b  *active  *(not registered here: its chunks are) (forgotten)$" "$LAP" branch list --all
expect_grep '"registered":false,"forgotten":true' "$LAP" branch list --json
expect_grep "T-8: work from elsewhere" "$LAP" session list --branch b --meta ticket=T-8
expect_grep "forgot branch b" "$LAP" branch forget b
[ "$(grep -c . .lap/forgotten)" = 1 ] || fail "forget twice wrote the branch twice"
git check-ignore -q .lap/forgotten || fail ".lap/forgotten is not ignored by git"
rm .lap/forgotten
expect_grep "adopted 1 of 1" "$LAP" merge b
expect_grep "^b  *merged" "$LAP" branch list
cd "$WORK"
else
    echo "skip: git not found, the branch scenarios did not run"
fi

t "a new file is committed in parts: --lines creates it with that range, the rest are edits"
mkdir -p "$WORK/wf" && cd "$WORK/wf" && "$LAP" init >/dev/null 2>&1
printf 'int f1(void) {\n    return 1;\n}\n\nint f2(void) {\n    return 2;\n}\n\nint f3(void) {\n    return 3;\n}\n' > f.c
expect_grep "f.c: lines 1-3 (insertion)" "$LAP" commit f.c --lines 5-7 -i "three small functions, one commit each" -b "f2 returns two to its callers" --no-session
"$LAP" show L1 --json | grep -q '"op":"create"' || fail "the part was not recorded as the create"
[ "$(cat .lap/shadow/f.c)" = "$(printf 'int f2(void) {\n    return 2;\n}')" ] || fail "the shadow is not f2 alone"
expect_grep "2 edits" "$LAP" status
expect_ok "$LAP" commit f.c --edit 1 -i "three small functions, one commit each" -b "f1 returns one to its callers" --no-session
expect_ok "$LAP" commit f.c --edit 1 -i "three small functions, one commit each" -b "f3 returns three to its callers" --no-session
expect_not_grep "f.c" "$LAP" status
expect_grep "chain ok" "$LAP" verify --deep
[ "$("$LAP" log --json | grep -o '"id":"L[0-9]*"' | wc -l | tr -d ' ')" = 3 ] || fail "not three commits"

t "--lines takes any part of an added run: a new file in parts, top, bottom, then middle"
seq 1 90 > p.txt
expect_ok "$LAP" commit p.txt --lines 1-30 -i "ninety numbers in parts" -b "one to thirty, the top" --no-session
expect_ok "$LAP" commit p.txt --lines 61-90 -i "ninety numbers in parts" -b "sixty-one to ninety, the bottom" --no-session
expect_ok "$LAP" commit p.txt --lines 40-50 -i "ninety numbers in parts" -b "forty to fifty, from the middle" --no-session
expect_grep "2 edits" "$LAP" status
expect_ok "$LAP" commit p.txt --edit 2 -i "ninety numbers in parts" -b "fifty-one to sixty close the lower gap" --no-session
expect_ok "$LAP" commit p.txt --edit 1 -i "ninety numbers in parts" -b "thirty-one to thirty-nine close the upper gap" --no-session
expect_not_grep "p.txt" "$LAP" status
[ "$(cat .lap/shadow/p.txt)" = "$(seq 1 90)" ] || fail "the committed file is not the working file"
expect_grep "chain ok" "$LAP" verify --deep
expect_grep "forty to fifty" "$LAP" search --file p.txt --line 45

t "a part of an insertion into an existing file leaves the rest as two edits; replacements and edges are refused"
printf 'a\nb\nc\nd\ne\n' > q.txt
expect_ok "$LAP" commit q.txt -i "five letters to edit" -b "a to e, a line each" --no-session
printf 'a\nB\nc\nx\ny\nz\nd\ne\n' > q.txt
expect_ok "$LAP" commit q.txt --lines 5-5 -i "letters from the end" -b "y goes between c and d" --no-session
expect_grep "3 edits" "$LAP" status
expect_grep '"error":"lines_mismatch","message":"--lines 1-2 touches edit 1 (lines 2-2), which replaces lines' \
    "$LAP" commit q.txt --lines 1-2 -i "letters from the end" -b "capital b" --no-session --json
expect_grep '"error":"lines_mismatch","message":"--lines 4-5 runs past edit 2' \
    "$LAP" commit q.txt --lines 4-5 -i "letters from the end" -b "x and y" --no-session --json

t "an interrupt in the middle of a commit waits until the commit is written, then ends it"
echo "hello" > sig.txt
out=$(sh -c 'LAP_TEST_PAUSE=commit "$1" commit sig.txt -i "a greeting to interrupt" -b "says hello once" --no-session & p=$!; sleep 1; kill -TERM $p; wait $p; echo "exit=$?"' sh "$LAP" 2>/dev/null)
echo "$out" | grep -q "exit=143" || fail "a commit sent SIGTERM did not end as SIGTERM does: $out"
echo "$out" | grep -q "sig.txt: line 1 (insertion)" || fail "the interrupted commit's line was not printed: $out"
expect_not_grep "sig.txt" "$LAP" status
# SIGINT only where this sh lets a background job receive it. Some start one
# with SIGINT ignored whatever `set -m` asks (dash without a terminal), and
# lap rightly keeps a signal it was started ignoring ignored; a sleep started
# the same way says which kind of sh this is.
probe=$(sh -c 'set -m; sleep 5 & p=$!; sleep 0.3; kill -INT $p; wait $p; echo $?' 2>/dev/null)
if [ "$probe" = 130 ]; then
    echo "bye" >> sig.txt
    out=$(sh -c 'set -m; LAP_TEST_PAUSE=commit "$1" commit sig.txt -i "a farewell to interrupt" -b "says bye after hello" --no-session & p=$!; sleep 1; kill -INT $p; wait $p; echo "exit=$?"' sh "$LAP" 2>/dev/null)
    echo "$out" | grep -q "exit=130" || fail "an interrupted commit did not end as SIGINT does: $out"
    expect_not_grep "sig.txt" "$LAP" status
else
    echo "skip: this sh starts background jobs with SIGINT ignored, so only SIGTERM was sent"
fi
expect_grep "chain ok" "$LAP" verify --deep

t "a part short of the end of a file without a final newline is committed with one"
printf 'one\ntwo\nthree' > r.txt
expect_ok "$LAP" commit r.txt --lines 1-1 -i "three words, no final newline" -b "one comes first" --no-session
expect_ok "$LAP" commit r.txt --lines 2-2 -i "three words, no final newline" -b "two follows one" --no-session
expect_ok "$LAP" commit r.txt --edit 1 -i "three words, no final newline" -b "three ends it without a newline" --no-session
expect_not_grep "r.txt" "$LAP" status
expect_grep "chain ok" "$LAP" verify --deep

t "a range outside a new file, --edit on it, and --lines on a deleted file are refused, and nothing is written"
printf 'a\nb\n' > g.c
before=$(history | wc -l)
expect_grep '"error":"bad_lines","message":"--lines 2-5 is not inside g.c (lines 1-2)' \
    "$LAP" commit g.c --lines 2-5 -i "two letters" -b "a and b are listed" --no-session --json
expect_grep '"error":"bad_edit_index","message":"g.c is a new file' \
    "$LAP" commit g.c --edit 1 -i "two letters" -b "a and b are listed" --no-session --json
[ "$(history | wc -l)" = "$before" ] || fail "a refused commit wrote to the log"
rm f.c
expect_grep '"error":"bad_lines","message":"f.c was deleted' \
    "$LAP" commit f.c --lines 1-3 -i "drop the functions" -b "the file and its three functions are gone" --no-session --json
expect_ok "$LAP" commit f.c -i "drop the functions" -b "the file and its three functions are gone" --no-session

t "a new file of more than 50 lines is refused whole unless --whole-file; 50 lines go through"
seq 1 51 > big.txt; seq 1 50 > fifty.txt
expect_grep '"error":"large_create","message":"big.txt is a new file of 51 lines: commit it in parts with --lines A-B, or pass --whole-file"' \
    "$LAP" commit big.txt -i "numbers to count with" -b "one to fifty-one, a line each" --no-session --json
expect_ok "$LAP" commit big.txt --whole-file -i "numbers to count with" -b "one to fifty-one, a line each" --no-session
expect_ok "$LAP" commit fifty.txt -i "fifty numbers to count with" -b "one to fifty, a line each" --no-session
expect_grep '"error":"usage"' "$LAP" commit g.c --whole-file --lines 1-2 -i "two letters" -b "a and b are listed" --no-session --json
echo c >> fifty.txt
expect_grep "not a new file: --whole-file" "$LAP" commit fifty.txt --whole-file -i "a letter after the numbers" -b "c follows fifty" --no-session
expect_grep "chain ok" "$LAP" verify --deep
cd "$WORK"

t "lap log shows each commit's intent and behavior; --intent-only and --behavior-only one of them"
mkdir -p "$WORK/lg" && cd "$WORK/lg" && "$LAP" init >/dev/null 2>&1
printf 'g1\ng2\n' > g.txt
"$LAP" commit g.txt --no-session -i "g edit for the test" -b "the test file lists g1 and g2" >/dev/null 2>&1
out=$("$LAP" log -n 1)
has_line() { printf '%s\n' "$1" | grep -qx "$2" || fail "expected the line [$2] in: $1"; }
has_line "$out" "       intent:   g edit for the test"
has_line "$out" "       behavior: the test file lists g1 and g2"
out=$("$LAP" log -n 1 --intent-only)
has_line "$out" "       g edit for the test"
printf '%s\n' "$out" | grep -q "g1 and g2" && fail "--intent-only printed the behavior"
out=$("$LAP" log -n 1 --behavior-only)
has_line "$out" "       the test file lists g1 and g2"
printf '%s\n' "$out" | grep -q "g edit for" && fail "--behavior-only printed the intent"
expect_grep '"error":"bad_args"' "$LAP" log --intent-only --behavior-only --json
expect_grep '"intent":"g edit for the test","behavior":"the test file lists g1 and g2"' "$LAP" log --json
"$LAP" amend L1 -i "g edit for the test, corrected" -b "the test file lists g1 then g2" >/dev/null 2>&1
out=$("$LAP" log -n 1)
has_line "$out" "       intent:   g edit for the test, corrected (amended)"
has_line "$out" "       behavior: the test file lists g1 then g2"
has_line "$("$LAP" log --behavior-only)" "       the test file lists g1 then g2 (amended)"
cd "$WORK"

# ------------------------------------------------ a session's end summary
t "a session ends with an optional Done / Decided / Left summary"
mkdir "$WORK/summary" && cd "$WORK/summary" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "greet the user" >/dev/null 2>&1
printf 'hello\n' > greet.txt
"$LAP" commit greet.txt -i "the app should greet its user" -b "greet.txt says hello" >/dev/null 2>&1
expect_grep '"error":"usage"' "$LAP" session end --done "x" -F - --json
expect_grep '"error":"usage"' "$LAP" session end --left "  " --json
printf 'preamble\nDone:\nx\n' > bad-summary.txt
expect_grep '"error":"bad_message_file"' "$LAP" session end -F bad-summary.txt --json
expect_grep "S1" "$LAP" session current
expect_ok "$LAP" session end --done "greets the user" --decided "plain text: it is one word
and needs no markup" --left "no translations"
history | tail -1 | grep -q '"type":"session_end","id":"S1","done":"greets the user","decided":"plain text: it is one word\\nand needs no markup","left":"no translations"' ||
    fail "the summary is not on the session_end line: $(history | tail -1)"
out=$("$LAP" rr S1 --no-diff 2>&1)
has_line "$out" "  done:    greets the user"
has_line "$out" "  decided: plain text: it is one word"
has_line "$out" "           and needs no markup"
has_line "$out" "  left:    no translations"
printf '%s\n' "$out" | awk '/done:/{d=NR} /trajectory:/{t=NR} END{exit !(d && t && d < t)}' ||
    fail "the summary is not above the trajectory: $out"
expect_grep '"purpose":"greet the user","summary":{"done":"greets the user","decided":"plain text: it is one word\\nand needs no markup","left":"no translations"}' "$LAP" rr S1 --json
expect_grep '"summary":{"done":"greets the user"' "$LAP" session list --json

t "a summary from -F, with only some sections; none at all reads as before"
"$LAP" session start "second pass" >/dev/null 2>&1
printf 'hello, you\n' > greet.txt
"$LAP" commit greet.txt -i "the greeting should name its reader" -b "greet.txt says hello, you" >/dev/null 2>&1
printf 'Left:\nthe name is not the real one yet\n\nDone:\nthe greeting has a reader\n' | "$LAP" session end -F - >/dev/null 2>&1
expect_grep '"summary":{"done":"the greeting has a reader","decided":null,"left":"the name is not the real one yet"}' "$LAP" rr S2 --json
"$LAP" session start "third pass" >/dev/null 2>&1
printf 'hello, reader\n' > greet.txt
"$LAP" commit greet.txt -i "the reader has a name now" -b "greet.txt says hello, reader" >/dev/null 2>&1
"$LAP" session end >/dev/null 2>&1
history | tail -1 | grep -q '^{"type":"session_end","id":"S3","ts":' || fail "an end without a summary changed shape: $(history | tail -1)"
expect_grep '"summary":null' "$LAP" rr S3 --json
expect_not_grep "done:" "$LAP" rr S3 --no-diff
expect_grep "chain ok" "$LAP" verify
cd "$WORK"

# ------------------------------------------------------------ untrack
t "a file recorded before it was ignored is named by status, and lap untrack stops tracking it"
mkdir "$WORK/untrack" && cd "$WORK/untrack" || exit 1
"$LAP" init >/dev/null 2>&1
"$LAP" session start "set up the project" >/dev/null 2>&1
mkdir gen
printf 'kept\n' > keep.txt
printf 'one\n' > gen/one.txt
printf 'two\n' > gen/two.txt
for f in keep.txt gen/one.txt gen/two.txt; do
    "$LAP" commit "$f" -i "add $f to the project" -b "the project has $f" >/dev/null 2>&1
done
printf 'gen/\n' >> .lapignore
"$LAP" commit .lapignore -i "generated output is not ours to record" -b "lap leaves gen/ alone" --whole-file >/dev/null 2>&1
expect_grep "tracked but ignored by .lapignore" "$LAP" status
expect_grep "^  gen/one.txt" "$LAP" status
expect_grep '"tracked_ignored":\["gen/one.txt","gen/two.txt"\]' "$LAP" status --json

t "untrack refuses what it cannot do, whole: a path lap does not track, a file with unrecorded edits, no intent, no session"
expect_grep '"error":"not_tracked"' "$LAP" untrack nope.txt -i "x" --json
expect_grep '"error":"not_tracked"' "$LAP" untrack gen nope.txt -i "x" --json
printf 'one, changed\n' > gen/one.txt
expect_grep '"error":"pending_edits"' "$LAP" untrack gen -i "generated output" --json
expect_grep "gen/one.txt has edits lap has not recorded" "$LAP" untrack gen -i "generated output"
expect_grep '"error":"usage"' "$LAP" untrack gen --json
expect_grep '"error":"usage"' "$LAP" untrack gen -i "   " --json
"$LAP" session end >/dev/null 2>&1
expect_grep '"error":"no_session"' "$LAP" untrack gen -i "generated output" --json
"$LAP" session start "stop tracking generated output" >/dev/null 2>&1
[ "$(history | grep -c '"op":"untrack"')" = 0 ] || fail "a refused untrack wrote a record"

t "untrack --force on a folder: one untrack commit per file, in the session, and the files stay on disk"
out=$("$LAP" untrack gen -i "generated output is not ours to track" --force --json 2>&1)
printf '%s\n' "$out" | grep -q '"ok":true,"session":"S2","untracked":\[{"id":"L5"' || fail "untrack --json: $out"
printf '%s\n' "$out" | grep -q '"not_ignored":\[\]' || fail "ignored files reported as not ignored: $out"
[ "$(history | grep -c '"op":"untrack"')" = 2 ] || fail "not one untrack record per file: $(history | grep untrack)"
history | grep '"file":"gen/one.txt","op":"untrack"' | grep -q '"session":"S2"' || fail "the untrack is not in the session"
[ -f gen/one.txt ] && [ -f gen/two.txt ] || fail "untrack touched the working files"
grep -qx 'one, changed' gen/one.txt || fail "untrack changed a working file"
expect_grep "clean" "$LAP" status
expect_not_grep "tracked but ignored" "$LAP" status
expect_grep '"tracked_ignored":\[\]' "$LAP" status --json
expect_grep "untrack  gen/one.txt" "$LAP" log -n 2
expect_not_grep "lines 0" "$LAP" log -n 2
expect_grep "diff: none" "$LAP" show L5
expect_grep '"op":"untrack"' "$LAP" log -n 1 --json
expect_grep '"error":"not_tracked"' "$LAP" untrack gen/one.txt -i "again" --json

t "the history before an untrack stays readable"
expect_grep "add gen/one.txt to the project" "$LAP" log --file gen/one.txt
expect_grep "add gen/one.txt" "$LAP" search --file gen/one.txt --msg "project"
expect_grep "add gen/one.txt" "$LAP" show L2

t "untracking a file that is not ignored warns that it will show as new"
printf 'notes\n' > notes.txt
"$LAP" commit notes.txt -i "keep notes beside the code" -b "the project has notes" >/dev/null 2>&1
expect_grep "not in .lapignore, so lap status will show it as new" "$LAP" untrack notes.txt -i "notes are mine, not the project's"
expect_grep "new       notes.txt" "$LAP" status

t "an untracked file comes back as new once it is not ignored, and committing it starts it afresh"
grep -v '^gen/$' .lapignore > .lapignore.next && mv .lapignore.next .lapignore
expect_grep "new       gen/two.txt" "$LAP" status
expect_ok "$LAP" commit gen/two.txt -i "two is the project's after all" -b "the project has gen/two.txt again"
history | tail -1 | grep -q '"file":"gen/two.txt","op":"create"' || fail "tracking again is not a create: $(history | tail -1)"
expect_not_grep "gen/two.txt" "$LAP" status

t "replay agrees: a rebuild, a deep verify, and a clone holding only the log see the same tracked files"
before=$("$LAP" status --json)
expect_ok "$LAP" rebuild
[ "$("$LAP" status --json)" = "$before" ] || fail "status changed across a rebuild"
expect_grep "0 mismatches" "$LAP" verify --deep
mkdir "$WORK/untrack-clone" && mkdir "$WORK/untrack-clone/.lap" &&
    cp -R .lap/log "$WORK/untrack-clone/.lap/" && cp -R gen keep.txt notes.txt .lapignore "$WORK/untrack-clone/"
(cd "$WORK/untrack-clone" && "$LAP" status --json) | grep -q '"path":"gen/one.txt","state":"new"' ||
    fail "a clone tracks an untracked file: $(cd "$WORK/untrack-clone" && "$LAP" status 2>&1)"
(cd "$WORK/untrack-clone" && "$LAP" status --json) | grep -q 'gen/two.txt' &&
    fail "a clone does not track a file committed again"
cd "$WORK"

# ------------------------------------------------------------ summary
echo "e2e: $TESTS scenarios, $FAILED failure(s)"
[ "$FAILED" -eq 0 ] || exit 1
exit 0
