/* A lap session as a review: what it was for, what it changed, and how it got
 * there. The files first, with their net change over the session; then the
 * trajectory as a timeline (timeline.ts) — every change in the order it was
 * made, the steps on one file that share an intent drawn as one node with a
 * line per step for its behavior — each step opening as the same
 * diff-with-comment a ticket's commit list opens. */

import { Button, Icon } from "baukasten-ui/core";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { LapReviewStep } from "coboard/lap";
import { reviewKey, type ReviewDecision, type ReviewTarget, type ReviewThread } from "coboard/review";
import type { ToView } from "../src/protocol";
import { splitPath } from "../src/commits";
import { decisionFor, fileTarget, filesForIntent, reviewFiles, reviewIntents, type ReviewFile } from "../src/review";
import { reviewRows } from "../src/review-rows";
import { TimelineItem, gapLabel, linesOf, timeline } from "../src/timeline";
import { CommitLine, CommitText, IdLink, SessionSummary } from "./parts";
import { send } from "./rpc";
import { EditDiff } from "./review-edit";
import { Diff } from "./review-diff";
import { ActionButton, Composer, DecisionBar, Thread } from "./review-feedback";

function when(iso: string): string {
    return iso.replace("T", " ").replace(/:\d\dZ$/, "").replace(/Z$/, "");
}

type Presentation = "individual" | "combined";

function ChangeRow(props: { individual: boolean; title: string; children: ReactNode }): JSX.Element {
    if (props.individual) return <details className="cb-review-edit" open>
        <summary><Icon name="chevron-right" /><span>{props.title}</span></summary>
        <div className="cb-review-change cb-review-edit-content">{props.children}</div>
    </details>;
    return <div className="cb-review-change">
        <h3 className="cb-review-column-title cb-review-code-title">{props.title}</h3>
        <h3 className="cb-review-column-title cb-review-intent-title">Recorded edits in this region</h3>
        {props.children}
    </div>;
}

function FileRow(props: { presentation: Presentation; intent?: string; f: ReviewFile; purpose: string; scope: ReviewTarget | null; threads: readonly ReviewThread[]; decisions: readonly ReviewDecision[] }): JSX.Element {
    const f = props.f;
    const scope = props.scope && fileTarget(f, props.scope);
    const [active, setActive] = useState<{ target: ReviewTarget; place: string; focus: boolean } | null>(null);
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const comment = active?.target ?? null;
    const openComment = (target: ReviewTarget, place: string, focus = true) => setActive({ target, place, focus });
    const composer = (place: string) => {
        if (!active || active.place !== place) return null;
        const key = JSON.stringify(active.target);
        const close = () => {
            setDrafts((all) => { const next = { ...all }; delete next[key]; return next; });
            setActive((now) => now && JSON.stringify(now.target) === key ? null : now);
        };
        return <Composer key={key} target={active.target} autoFocus={active.focus}
            draft={{ body: drafts[key] ?? "", onChange: (body) => setDrafts((all) => ({ ...all, [key]: body })) }}
            onDone={close} onCancel={close} />;
    };
    const state = scope && decisionFor(scope, props.decisions);
    const rows = props.presentation === "individual"
        ? f.steps.filter((s) => props.intent === undefined || s.intent === props.intent).map((s) => ({ diff: null, steps: [s], edit: s }))
        : reviewRows(f).map((row) => ({ ...row, edit: undefined }));
    const visibleEdits = new Set(rows.flatMap((row) => row.steps.map((s) => s.hash)));
    const fileThreads = props.threads.filter((t) => t.target.path === f.path);
    const otherThreads = fileThreads.filter((t) => t.target.kind !== "edit" || !visibleEdits.has(t.target.to));
    const selectLine = (target: ReviewTarget, place: string, side: "before" | "after", line: number, extend: boolean) => {
        const start = extend && comment?.side === side && reviewKey(comment) === reviewKey(target) ? comment.start ?? line : line;
        openComment({ ...target, side, start: Math.min(start, line), end: Math.max(start, line) }, place, false);
    };
    return (
        <section className="cb-review-file">
            <header className="cb-review-filehead">
                <code>{f.path}</code>
                {f.net?.deleted ? <span className="cb-label">deleted</span> : null}
                <span className="cb-review-stat">
                    +{f.net?.added ?? 0} −{f.net?.removed ?? 0}
                </span>
                {scope && <>
                    <span className={state && !state.current ? "cb-review-stale" : "cb-muted"}>
                        {state ? state.current ? state.decision.decision.replaceAll("_", " ") : "Review again" : "Not reviewed"}
                    </span>
                    <ActionButton action={{ kind: "decide", target: scope, decision: "reviewed" }}>Mark file reviewed</ActionButton>
                    <Button variant="link" size="sm" onClick={() => openComment(scope, "file")}>Comment on file</Button>
                </>}
            </header>
            {composer("file")}
            {scope && <p className="cb-review-hint cb-muted">Select a line number to comment. Shift-click another on the same side to select a range.</p>}
            {rows.map((row, index) => {
                const target: ReviewTarget | null = scope && (row.edit ? {
                    kind: "edit", from: row.edit.hash, to: row.edit.hash, path: f.path,
                    ...(scope.branch ? { branch: scope.branch } : {}),
                } : scope);
                const selected = target && comment && reviewKey(comment) === reviewKey(target) ? comment : null;
                const linePlace = `line:${props.presentation}:${row.edit?.hash ?? index}`;
                const onLine = target ? (side: "before" | "after", line: number, extend: boolean) => selectLine(target, linePlace, side, line, extend) : undefined;
                return <ChangeRow key={row.edit?.hash ?? index} individual={!!row.edit}
                    title={row.edit ? `${row.edit.id} · individual edit` : row.diff ? `Change ${index + 1} · net diff` : "Earlier edits"}>
                <div className="cb-review-code">
                    {row.edit ? <EditDiff hash={row.edit.hash} path={f.path} hideLeadingSeparator selected={selected} onLine={onLine} /> :
                    row.diff ? <Diff text={row.diff} path={f.path} hideLeadingSeparator selected={selected} onLine={onLine} /> : <p>No matching net change remains; these edits are retained for review.</p>}
                    {composer(linePlace)}
                </div>
                <aside className="cb-review-behaviors" aria-label={`Behaviors for ${f.path}`}>
                    {row.steps.length === 0 && <p className="cb-muted">No recorded edit could be matched to this region.</p>}
                    {row.steps.map((s) => (
                        <div className="cb-review-behavior" key={s.hash}>
                            <p className="cb-muted">Intent: <CommitText text={s.intent} /></p>
                            <p><CommitText text={s.behavior} /></p>
                            <Button variant="link" size="sm" onClick={() => send({ type: "showEdit", commit: s.hash, sessionMsg: props.purpose })}>
                                <Icon name="diff" /> {s.id} · {s.hash.slice(0, 7)}
                            </Button>
                            {scope && <Button variant="link" size="sm" onClick={() => openComment({
                                kind: "edit", from: s.hash, to: s.hash, path: f.path, ...(scope.branch ? { branch: scope.branch } : {}),
                            }, `edit:${s.hash}`)}>Comment on edit</Button>}
                            {composer(`edit:${s.hash}`)}
                            {fileThreads.filter((t) => t.target.kind === "edit" && t.target.to === s.hash).map((t) =>
                                <Thread key={t.id} thread={t} current={true} />)}
                        </div>
                    ))}
                </aside>
            </ChangeRow>; })}
            {!!otherThreads.length && <section className="cb-review-file-feedback" aria-label="Other feedback on this file">
                <h4>File and other edit feedback</h4>
                {otherThreads.map((t) => <Thread key={t.id} thread={t} current={!!scope && (
                    reviewKey(t.target) === reviewKey(scope) || reviewKey(t.target) === reviewKey(props.scope!)
                )} />)}
            </section>}
        </section>
    );
}

const OP_TITLE: Record<string, string> = { create: "created", edit: "edited", delete: "deleted" };

/* One change on the rail: the file, the intent its steps share, and a line
 * per step with its behavior and short hash, each opening its own diff. */
function Node(props: { item: Extract<TimelineItem<LapReviewStep>, { kind: "node" }>; purpose: string }): JSX.Element {
    const { item } = props;
    const { name, dir } = splitPath(item.file);
    const show = (id: string) => send({ type: "showEdit", commit: id, sessionMsg: props.purpose });
    return (
        <li className={`cb-tl-node cb-tl-${item.op}`}>
            <span className="cb-tl-dot" title={OP_TITLE[item.op] ?? item.op} aria-hidden="true">
                {item.op === "delete" ? <Icon name="close" /> : null}
            </span>
            <div className="cb-tl-card">
                <div className="cb-edit-head">
                    <span className="cb-edit-name">{name}</span>
                    {dir ? <span className="cb-edit-dir">{dir}</span> : null}
                    {item.op !== "edit" ? <span className="cb-label">{item.op}</span> : null}
                    {item.steps.length > 1 ? <span className="cb-edit-count">{item.steps.length} edits</span> : null}
                </div>
                <div className="cb-edit-intent" title={item.intent}>
                    <CommitText text={item.intent} />
                </div>
            </div>
            <ol className="cb-steps">
                {item.steps.map((s) => (
                    <CommitLine
                        key={s.id}
                        commit={s}
                        lines={
                            (s.op === "delete" ? "deleted" : `line${s.new_lines === 1 ? "" : "s"} ${linesOf(s)}`) +
                            (s.from ? ` · from #${s.from.slice(0, 7)}` : "")
                        }
                        onOpen={() => show(s.hash)}
                    />
                ))}
            </ol>
        </li>
    );
}

export function Review(props: Omit<Extract<ToView, { type: "review" }>, "type">): JSX.Element {
    const r = props.review;
    const [mode, setMode] = useState<"files" | "intents">("files");
    const [presentation, setPresentation] = useState<Presentation>("individual");
    const [selected, setSelected] = useState("");
    const content = useRef<HTMLDivElement>(null);
    const previousSelection = useRef(selected);
    useLayoutEffect(() => {
        if (previousSelection.current === selected) return;
        previousSelection.current = selected;
        content.current?.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    }, [selected]);
    if (r === null) {
        return (
            <article className="cb-review">
                <h1>{props.session} review</h1>
                <p className="cb-muted">lap could not answer: {props.error ?? "no review"}</p>
                <Button variant="secondary" onClick={() => send({ type: "reviewRefresh" })}>Refresh review</Button>
                {props.threads.map((t) => <Thread key={t.id} thread={t} current={false} />)}
            </article>
        );
    }
    const added = r.files.reduce((n, f) => n + f.added, 0);
    const removed = r.files.reduce((n, f) => n + f.removed, 0);
    const files = reviewFiles(r);
    const choices = mode === "files" ? files.map((f) => f.path) : reviewIntents(r);
    const at = choices.includes(selected) ? selected : choices[0] ?? "";
    const visible = mode === "files" ? files.filter((f) => f.path === at) : filesForIntent(files, at);
    const visiblePaths = new Set(visible.map((f) => f.path));
    const otherDiscussion = props.threads.filter((t) => !t.target.path || !visiblePaths.has(t.target.path));
    return (
        <article className="cb-review">
            <header className="cb-header">
                <div className="cb-trail">
                    {props.ticket ? (
                        <span>
                            <IdLink id={props.ticket} />
                            <span className="cb-sep"> › </span>
                        </span>
                    ) : null}
                    <span className="cb-muted">
                        lap session {props.session}
                        {props.branch ? ` · in branch ${props.branch}, not merged yet` : ""}
                        {props.adoptedFrom ? ` · adopted from branch ${props.adoptedFrom}` : ""}
                    </span>
                </div>
                <h1>{r.purpose.split("\n")[0] || props.session}</h1>
                <p className="cb-muted">
                    {r.commits} edit{r.commits === 1 ? "" : "s"} to {r.files.length} file{r.files.length === 1 ? "" : "s"} ·{" "}
                    <span className="cb-plus">+{added}</span> <span className="cb-minus">−{removed}</span> · {when(r.from)} → {when(r.to)}
                </p>
            </header>

            {r.summary ? (
                <section className="cb-section">
                    <h3>How it ended</h3>
                    <SessionSummary summary={r.summary} />
                </section>
            ) : null}

            <div className="cb-review-toolbar cb-review-controls" role="toolbar" aria-label="Review navigation" onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
                const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                if (index < 0) return;
                e.preventDefault();
                const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 :
                    (index + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next].focus();
            }}>
                <div className="cb-review-mode" role="group" aria-label="Group changes by">
                    <Button variant="ghost" size="sm" aria-pressed={mode === "files"} onClick={() => setMode("files")}><Icon name="files" /> Files first</Button>
                    <Button variant="ghost" size="sm" aria-pressed={mode === "intents"} onClick={() => setMode("intents")}><Icon name="lightbulb" /> Intent first</Button>
                </div>
                <span className="cb-review-control-divider" aria-hidden="true" />
                <div className="cb-review-mode" role="group" aria-label="Diff presentation">
                    <Button variant="ghost" size="sm" aria-pressed={presentation === "individual"} onClick={() => setPresentation("individual")}>Individual edits</Button>
                    <Button variant="ghost" size="sm" aria-pressed={presentation === "combined"} onClick={() => setPresentation("combined")}>Combined changes</Button>
                </div>
                <span className="cb-review-control-divider" aria-hidden="true" />
                <Button variant="ghost" size="sm" onClick={() => send({ type: "reviewRefresh" })}><Icon name="refresh" /> Refresh</Button>
                <span className="cb-review-thread-count cb-muted"><Icon name="comment-discussion" /> {props.threads.filter((t) => !t.resolved).length} open threads on {props.ticket ?? "this review"}</span>
            </div>
            {props.ticket && props.target && <DecisionBar target={props.target} ticketStatus={props.ticketStatus} decisions={props.decisions} openThreads={props.threads.filter((t) => !t.resolved).length} />}
            <div className="cb-review-layout">
                <nav className="cb-review-nav" aria-label={mode === "files" ? "Changed files" : "Recorded intents"}>
                    <header className="cb-review-nav-heading">
                        <span>{mode === "files" ? "Changed files" : "Recorded intents"}</span><span>{choices.length}</span>
                    </header>
                    <ul className="cb-review-nav-list" onKeyDown={(e) => {
                        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
                        const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".cb-review-nav-row"));
                        if (!rows.length) return;
                        e.preventDefault();
                        const i = rows.indexOf(document.activeElement as HTMLButtonElement);
                        const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 :
                            (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
                        rows[next].focus();
                    }}>
                        {choices.map((choice) => {
                            const affected = mode === "files" ? files.filter((f) => f.path === choice) : filesForIntent(files, choice);
                            const paths = new Set(affected.map((f) => f.path));
                            const open = props.threads.filter((t) => !t.resolved && t.target.path && paths.has(t.target.path)).length;
                            const stale = props.target && affected.some((f) => {
                                const state = decisionFor(fileTarget(f, props.target!), props.decisions);
                                return state && !state.current;
                            });
                            const { name, dir } = splitPath(choice);
                            return <li key={choice}><Button variant="ghost" size="sm" className="cb-review-nav-row"
                                aria-current={choice === at ? "true" : undefined} title={choice}
                                onClick={() => setSelected(choice)}>
                                <span className="cb-review-nav-main">
                                    <Icon name={mode === "files" ? "file-code" : "lightbulb"} />
                                    <span className="cb-review-choice">
                                        <span className="cb-review-nav-name">{mode === "files" ? name : choice || "No intent recorded"}</span>
                                        <span className="cb-review-nav-detail">{mode === "files" ? dir || "Repository root" : `${affected.length} affected file${affected.length === 1 ? "" : "s"}`}</span>
                                    </span>
                                </span>
                                <span className="cb-review-nav-meta">
                                    {stale && <span className="cb-review-stale" title="Review again" aria-label="Review again"><Icon name="refresh" /></span>}
                                    {open > 0 && <span className="cb-review-nav-count" title={`${open} open comments`} aria-label={`${open} open comments`}><Icon name="comment" /> {open}</span>}
                                </span>
                            </Button></li>;
                        })}
                    </ul>
                </nav>
                <div className="cb-review-content" ref={content}>
                    {mode === "intents" && <><h3><CommitText text={at} /></h3><p className="cb-muted">{presentation === "individual" ? "Individual edits for this intent, in recorded order." : "Complete net diffs for affected files. Other contributing intents remain visible beside their behaviors."}</p></>}
                    {visible.map((f) => <FileRow key={f.path} f={f} purpose={r.purpose} presentation={presentation} intent={mode === "intents" ? at : undefined}
                        scope={props.ticket ? props.target : null} threads={props.threads} decisions={props.decisions} />)}
                    {files.length === 0 && <p>No recorded edits in this session.</p>}
                </div>
            </div>

            <details className="cb-section">
                <summary>Other ticket discussion ({otherDiscussion.length})</summary>
                <p className="cb-muted">Session-wide feedback and files outside this selection. Feedback for visible edits is shown beside their descriptions.</p>
                {otherDiscussion.map((t) => <Thread key={t.id} thread={t} current={!!props.target && reviewKey(t.target) === reviewKey(props.target)} />)}
            </details>

            {props.stops && props.stops.length > 0 ? (
                <section className="cb-section">
                    <h3>Stopped by the merge</h3>
                    <p className="cb-muted">
                        lap merge placed none of branch {props.adoptedFrom}'s edits to these files from the one named on: they
                        met the parent's own changes. The rest was committed by hand, or is still pending.
                    </p>
                    <ul className="cb-sessions">
                        {props.stops.map((s) => (
                            <li key={s.file} className="cb-session">
                                <Icon name="warning" /> <code>{s.file}</code> <span className="cb-muted">at</span>{" "}
                                <a
                                    className="cb-link cb-ref"
                                    href="#"
                                    title="The first edit to this file that was not adopted"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        send({ type: "showEdit", commit: s.at });
                                    }}
                                >
                                    #{s.at.slice(0, 7)}
                                </a>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            <details className="cb-section">
                <summary>Chronological edit history</summary>
                <ol className="cb-tl">
                    {timeline(r.trajectory).map((item, i) =>
                        item.kind === "node" ? (
                            <Node key={item.steps[0].id} item={item} purpose={r.purpose} />
                        ) : item.kind === "move" ? (
                            <li key={`move-${i}`} className="cb-tl-move">
                                <Icon name="arrow-right" /> <code>{item.area || "the repository root"}</code>
                            </li>
                        ) : (
                            <li key={`gap-${i}`} className="cb-tl-gap">
                                {gapLabel(item.ms)}
                            </li>
                        ),
                    )}
                </ol>
            </details>
        </article>
    );
}
