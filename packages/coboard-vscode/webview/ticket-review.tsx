import { Button } from "baukasten-ui/core";
import type { ReviewDecision, ReviewThread } from "coboard/review";
import type { TicketReviewData } from "../src/protocol";
import { ticketReviewSummary } from "../src/ticket-review";
import { Markdown, StatusBadge } from "./parts";

function Decision(props: { value: ReviewDecision }): JSX.Element {
    const d = props.value;
    return <p><strong>{d.decision.replaceAll("_", " ")}</strong> by {d.author} · <time dateTime={d.at}>{new Date(d.at).toLocaleString()}</time>
        {d.ticketStatus && <> · ticket set to {d.ticketStatus.replaceAll("_", " ")}</>}
        <br /><span className="cb-muted">Session range {d.target.from.slice(0, 7)}…{d.target.to.slice(0, 7)}</span>
    </p>;
}

function Feedback(props: { thread: ReviewThread }): JSX.Element {
    const t = props.thread;
    return <article className="cb-review-thread" aria-label={`Review feedback ${t.id}`}>
        <strong>{t.id} · {t.resolved ? "Resolved" : "Open"}</strong>
        <p className="cb-muted">{t.target.path ?? "Session range"} · {t.target.from.slice(0, 7)}…{t.target.to.slice(0, 7)}</p>
        {t.comments.map((c, i) => <div className="cb-review-message" key={i}>
            <p className="cb-muted">{c.author} · <time dateTime={c.at}>{new Date(c.at).toLocaleString()}</time></p>
            <Markdown text={c.body} />
        </div>)}
    </article>;
}

export function TicketReview(props: { status: string; data?: TicketReviewData }): JSX.Element {
    const { latest, previous, open, resolved } = ticketReviewSummary(props.data);
    return <section className="cb-section cb-review-decision" aria-label="Ticket review">
        <div className="cb-section-head">
            <h3>Lap review</h3>
            <StatusBadge status={props.status} />
            <Button size="sm" variant="secondary" onClick={() => {
                const work = document.getElementById("ticket-work");
                work?.scrollIntoView({ behavior: "smooth", block: "start" }); work?.focus({ preventScroll: true });
            }}>Lap sessions</Button>
        </div>
        {latest ? <><p className="cb-muted">Latest review decision</p><Decision value={latest} /></> :
            <p className="cb-muted">No whole-session review decision recorded.</p>}
        {latest?.ticketStatus && latest.ticketStatus !== props.status &&
            <p className="cb-muted">The ticket status has changed since this decision.</p>}
        {open.length ? <><h4>Outstanding feedback ({open.length})</h4>{open.map((t) => <Feedback key={t.id} thread={t} />)}</> :
            <p className="cb-muted">No open review threads.</p>}
        {!!resolved.length && <details><summary>Resolved feedback ({resolved.length})</summary>
            {resolved.map((t) => <Feedback key={t.id} thread={t} />)}
        </details>}
        {!!previous.length && <details><summary>Earlier decisions ({previous.length})</summary>
            {previous.map((d, i) => <Decision key={i} value={d} />)}
        </details>}
    </section>;
}
