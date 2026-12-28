import { useState } from "react";
import type { CodeSession } from "coboard/model";
import { Markdown } from "./parts";

function Session({ session, number, latest }: { session: CodeSession; number: number; latest: boolean }) {
    const [active, select] = useState(-1);
    const review = session.reports[active];
    return <details className="cb-code-session" open={latest}>
        <summary>
            <strong>Session {number}</strong> · {session.outcome.replaceAll("_", " ")}
            <span className="cb-muted"> · {new Date(session.started).toLocaleString()}</span>
        </summary>
        <div className="cb-code-tabs" role="group" aria-label="Review reports">
            <button aria-pressed={active === -1} onClick={() => select(-1)}>Summary</button>
            {session.reports.map((r, i) => <button key={r.name} aria-pressed={active === i}
                onClick={() => select(i)}>{r.name} {r.verdict === "approved" ? "✓" : r.verdict === "failed" ? "!" : "✗"}</button>)}
        </div>
        {review ? <>
            <p><strong>{review.name}</strong> · {review.verdict.replaceAll("_", " ")}</p>
            <p className="cb-muted">{[review.provider, review.model, review.effort].filter(Boolean).join(" · ")}
                {" · "}{new Date(review.started).toLocaleString()} – {new Date(review.finished).toLocaleTimeString()}</p>
            <Markdown text={review.report} />
        </> : <>
            <p className="cb-muted">Base {session.base.slice(0, 10)} · {session.reports.length} reports</p>
            <details><summary>Self-review</summary>
                {session.reflection.map(q => <div key={q.question}><strong>{q.question}</strong><Markdown text={q.answer} /></div>)}
            </details>
        </>}
        {(review ? [review] : session.reports).map(r => <div key={r.name}>
            {!review && <p><strong>{r.name}</strong> · {r.verdict.replaceAll("_", " ")} · {r.findings.length} findings</p>}
            {r.findings.map((f, index) => <article className="cb-review-thread" key={index}>
                <strong>{f.severity}</strong> {f.file}{f.line && ":" + f.line}
                <Markdown text={f.description} />
            </article>)}
        </div>)}
    </details>;
}

export function CodeReviews({ sessions }: { sessions?: readonly CodeSession[] }) {
    if (!sessions?.length) return null;
    return <section className="cb-section">
        <h3>Code reviews</h3>
        {sessions.map((s, i) => <Session key={s.id} session={s} number={i + 1} latest={i === sessions.length - 1} />).reverse()}
    </section>;
}
