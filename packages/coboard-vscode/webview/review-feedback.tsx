import { Button, TextArea } from "baukasten-ui/core";
import { useEffect, useState, type ReactNode } from "react";
import type { ResolvedReview } from "coboard";
import type { ReviewDecision, ReviewTarget, ReviewThread } from "coboard/review";
import type { ReviewAction } from "../src/protocol";
import { decisionFor } from "../src/review";
import { Markdown } from "./parts";
import { Diff } from "./review-diff";
import { submitReview } from "./review-rpc";
import { listen, send } from "./rpc";

export function targetLabel(t: ReviewTarget): string {
    const hash = t.from === t.to ? t.from.slice(0, 7) : `${t.from.slice(0, 7)}…${t.to.slice(0, 7)}`;
    return `${t.path ?? "Whole review"} · ${hash}${t.side ? ` · ${t.side} ${t.start}–${t.end}` : ""}`;
}

export function ActionButton(props: { action: ReviewAction; children: ReactNode; disabled?: boolean }): JSX.Element {
    const [busy, setBusy] = useState(false), [error, setError] = useState("");
    return <span className="cb-review-action">
        <Button variant="secondary" size="sm" disabled={busy || props.disabled} onClick={async () => {
            setBusy(true); setError("");
            try { await submitReview(props.action); } catch (e) { setError((e as Error).message); }
            finally { setBusy(false); }
        }}>{busy ? "Saving…" : props.children}</Button>
        {error && <span role="alert" className="cb-review-error">{error}</span>}
    </span>;
}

export function Composer(props: { target?: ReviewTarget; thread?: string; onDone?: () => void; onCancel?: () => void }): JSX.Element {
    const [body, setBody] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
    return <form className="cb-review-compose" onSubmit={async (e) => {
        e.preventDefault();
        if (!body.trim() || busy) return;
        setBusy(true); setError("");
        try {
            await submitReview(props.thread ? { kind: "reply", thread: props.thread, body } : { kind: "comment", target: props.target!, body });
            setBody(""); props.onDone?.();
        } catch (e) { setError((e as Error).message); }
        finally { setBusy(false); }
    }}>
        {props.target && <p className="cb-muted">Comment on {targetLabel(props.target)}</p>}
        <TextArea fullWidth rows={3} maxLength={20000} disabled={busy} value={body}
            aria-label={props.thread ? `Reply to ${props.thread}` : "Review comment"}
            placeholder={props.thread ? "Reply to this thread…" : "What should be checked or changed?"}
            onChange={(e) => setBody(e.target.value)} />
        <div className="cb-review-toolbar">
            <Button type="submit" size="sm" disabled={busy || !body.trim()}>{busy ? "Saving…" : props.thread ? "Reply" : "Post comment"}</Button>
            {props.onCancel && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={props.onCancel}>Cancel</Button>}
        </div>
        {error && <p role="alert" className="cb-review-error">{error}</p>}
    </form>;
}

function Original(props: { original: ResolvedReview; target: ReviewTarget }): JSX.Element {
    const r = props.original;
    if (!r.ok) return <p role="status" className="cb-review-error">{r.error} Discussion is still available.</p>;
    if (r.edit) {
        const e = r.edit;
        const removed = e.before.split("\n").slice(e.oldStart - 1, e.oldStart - 1 + e.oldLines).map((l) => `    - ${l}`);
        const added = e.after.split("\n").slice(e.newStart - 1, e.newStart - 1 + e.newLines).map((l) => `    + ${l}`);
        return <section aria-label="Original edit">
            <p>{e.intent}</p><p>{e.behavior}</p>
            <Diff path={e.file} text={[`    @@ -${e.oldStart},${e.oldLines} +${e.newStart},${e.newLines} @@`, ...removed, ...added].join("\n")} selected={props.target} />
        </section>;
    }
    const files = r.review?.files.filter((f) => !props.target.path || f.path === props.target.path) ?? [];
    return <section aria-label="Original range">
        {files.map((f) => <div key={f.path}><h4>{f.path}</h4><Diff text={f.diff} path={f.path} selected={props.target} /></div>)}
        {!files.length && <p>No net change remained in this original range.</p>}
    </section>;
}

export function Thread(props: { thread: ReviewThread; current: boolean }): JSX.Element {
    const t = props.thread;
    const [reply, setReply] = useState(false), [showOriginal, setShowOriginal] = useState(false);
    const [original, setOriginal] = useState<ResolvedReview | null>(null);
    useEffect(() => listen((m) => {
        if (m.type === "reviewOriginal" && m.thread === t.id) setOriginal(m.original);
    }), [t.id]);
    return <section className="cb-review-thread" aria-label={`Review thread ${t.id}`}>
        <header className="cb-review-toolbar">
            <strong>{t.id} · {t.resolved ? "Resolved" : "Open"}</strong>
            {!props.current && <span className="cb-review-stale">Earlier / other scope</span>}
        </header>
        <p className="cb-muted">{targetLabel(t.target)}</p>
        {t.comments.map((c, i) => <div className="cb-review-message" key={i}>
            <p className="cb-muted">{c.author} · <time dateTime={c.at}>{new Date(c.at).toLocaleString()}</time></p>
            <Markdown text={c.body} />
        </div>)}
        <div className="cb-review-toolbar">
            <Button variant="link" size="sm" onClick={() => setReply(!reply)}>{reply ? "Hide reply" : "Reply…"}</Button>
            <ActionButton action={{ kind: "resolve", thread: t.id, resolved: !t.resolved }}>{t.resolved ? "Reopen" : "Resolve"}</ActionButton>
            <Button variant="link" size="sm" onClick={() => {
                setShowOriginal(!showOriginal);
                if (!showOriginal && !original) send({ type: "reviewOriginal", thread: t.id });
            }}>{showOriginal ? "Hide original" : "Open original change"}</Button>
        </div>
        {reply && <Composer thread={t.id} onDone={() => setReply(false)} />}
        {showOriginal && (original ? <Original original={original} target={t.target} /> : <p role="status">Loading original change…</p>)}
    </section>;
}

export function DecisionBar(props: { target: ReviewTarget; decisions: readonly ReviewDecision[]; openThreads: number }): JSX.Element {
    const state = decisionFor(props.target, props.decisions);
    return <section className="cb-review-decision" aria-label="Review decision">
        <p role="status">{state?.current && state.decision.decision === "approved" && props.openThreads > 0 ? "Approval needs attention: this ticket has open concerns." :
            state?.current ? `This range: ${state.decision.decision.replaceAll("_", " ")} by ${state.decision.author}.` :
            state ? "Review again: the previous decision covers different recorded changes." : "This recorded range has no review decision yet."}</p>
        <div className="cb-review-toolbar">
            <ActionButton action={{ kind: "decide", target: props.target, decision: "reviewed" }}>Mark reviewed</ActionButton>
            <ActionButton action={{ kind: "decide", target: props.target, decision: "changes_requested" }}>Request changes</ActionButton>
            <ActionButton action={{ kind: "decide", target: props.target, decision: "approved" }} disabled={props.openThreads > 0}>Approve this range</ActionButton>
            <Button variant="secondary" size="sm" onClick={() => send({ type: "reviewHandoff" })}>Copy agent handoff</Button>
        </div>
        <p className="cb-muted">{props.openThreads ? `${props.openThreads} open thread(s) must be resolved before approval. ` : ""}Decisions apply to this session range. Ticket status and Git merges are separate actions.</p>
        {!!props.decisions.length && <details><summary>Previous decisions ({props.decisions.length})</summary>
            {props.decisions.map((d, i) => <p key={i}>{d.author}: {d.decision.replaceAll("_", " ")} · {targetLabel(d.target)} · {new Date(d.at).toLocaleString()}</p>)}
        </details>}
    </section>;
}
