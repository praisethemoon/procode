import { Icon, Tag } from "baukasten-ui/core";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "baukasten-ui/extra";
import type { KeyboardEvent } from "react";
import type { AgentReport, CodeSession } from "coboard/model";
import { Markdown } from "./parts";

const outcomes = {
    approved: ["Approved", "success", "pass"],
    changes_requested: ["Changes requested", "error", "request-changes"],
    failed: ["Failed", "warning", "warning"],
    running: ["In progress", "info", "clock"],
    incomplete: ["Incomplete", "warning", "warning"],
    outdated: ["Outdated", "default", "history"],
} as const;

const severities = {
    blocker: ["Blocker", "error"], major: ["Major", "error"],
    minor: ["Minor", "warning"], suggestion: ["Suggestion", "info"],
} as const;

function Verdict({ value }: { value: keyof typeof outcomes }) {
    const [label, variant, icon] = outcomes[value];
    return <Tag variant={variant} outline className="cb-code-tag"><Icon name={icon} />{label}</Tag>;
}

function Findings({ reports, summary }: { reports: AgentReport[]; summary: boolean }) {
    const items = reports.flatMap(r => r.findings.map(f => ({ ...f, author: r.name })));
    if (!items.length) return null;
    return <div className="cb-code-findings">
        <h4>Findings <span className="cb-code-meta">({items.length})</span></h4>
        {items.map((item, index) => {
            const [label, variant] = severities[item.severity];
            return <details key={index} open className="cb-code-finding">
                <summary>
                    <Icon name="chevron-right" />
                    <Tag size="sm" variant={variant} outline className="cb-code-tag">{label}</Tag>
                    {item.verification && <Tag size="sm" variant="default" outline>
                        {({ reproduced: "Reproduced", verified: "Verified", suspected: "Suspected" })[item.verification]}
                    </Tag>}
                    {item.file ? <code>{item.file}{item.line && ":" + item.line}</code> :
                        <span className="cb-code-meta">Finding {index + 1}</span>}
                    {summary && <span className="cb-code-meta cb-code-end">{item.author}</span>}
                </summary>
                <Markdown text={item.description} />
            </details>;
        })}
    </div>;
}

function Overview({ session }: { session: CodeSession }) {
    const { reports, reflection, base } = session;
    return <>
        <div className="cb-code-row">
            {(["approved", "changes_requested", "failed"] as const).map(value => {
                const count = reports.filter(r => r.verdict === value).length;
                const [label, variant, icon] = outcomes[value];
                return count ? <span className="cb-code-count" key={value}>
                    <Icon name={icon} className={"cb-code-" + variant} />
                    {count} {value === "changes_requested" ? "requested changes" : label.toLowerCase()}
                </span> : null;
            })}
            <span className="cb-code-meta cb-code-end">Base <code title={base}>{base.slice(0, 8)}</code></span>
        </div>
        <Findings reports={reports} summary />
        {!!reflection.length && <details className="cb-code-reflection">
            <summary><Icon name="chevron-right" />Self-review <span className="cb-code-meta">({reflection.length})</span></summary>
            {reflection.map(q => <div key={q.question}><strong>{q.question}</strong><Markdown text={q.answer} /></div>)}
        </details>}
    </>;
}

function Report({ report }: { report: AgentReport }) {
    const { name, provider, model, effort, verdict, started, finished } = report;
    const time = (date: string) => new Date(date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return <>
        <div className="cb-code-row">
            <strong>{name}</strong>
            <Verdict value={verdict} />
            <span className="cb-code-meta cb-code-end">{time(started)} – {time(finished)}</span>
        </div>
        <div className="cb-code-meta">{[provider, model, effort && effort + " effort"].filter(Boolean).join(" · ")}</div>
        <Markdown text={report.report} />
        <Findings reports={[report]} summary={false} />
        {report.extraLogs && <details className="cb-code-reflection">
            <summary><Icon name="chevron-right" />Extra logs
                {verdict === "failed" && <span className="cb-code-meta">Raw response</span>}
            </summary>
            <pre className="cb-code-logs" tabIndex={0}>{report.extraLogs}</pre>
        </details>}
    </>;
}

// Baukasten makes only the selected tab tabbable. Move focus and selection together.
function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.getAttribute("role") !== "tab") return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const index = tabs.findIndex(tab => tab === target);
    let next: number;
    switch (event.key) {
        case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
        case "ArrowRight": next = (index + 1) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
    }
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
}

function Session({ session, number, latest }: { session: CodeSession; number: number; latest: boolean }) {
    return <details className="cb-code-session" open={latest}>
        <summary>
            <Icon name="chevron-right" />
            <strong>Session {number}</strong>
            <Verdict value={session.outcome} />
            <time className="cb-code-meta cb-code-end" dateTime={session.started}>
                {new Date(session.started).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
            </time>
        </summary>
        <div onKeyDown={navigate}>
            <Tabs defaultValue="summary" variant="line" indicatorPosition="end">
                <TabList className="cb-code-tabs">
                    <Tab value="summary"><Icon name="list-unordered" />Summary</Tab>
                    {session.reports.map(r => {
                        const [label, variant, icon] = outcomes[r.verdict];
                        return <Tab key={r.name} value={"agent:" + r.name}>
                            <Icon name={icon} className={"cb-code-" + variant} aria-label={label} title={label} />{r.name}
                        </Tab>;
                    })}
                </TabList>
                <TabPanels>
                    <TabPanel value="summary"><Overview session={session} /></TabPanel>
                    {session.reports.map(r => <TabPanel key={r.name} value={"agent:" + r.name}><Report report={r} /></TabPanel>)}
                </TabPanels>
            </Tabs>
        </div>
    </details>;
}

export function CodeReviews({ sessions }: { sessions?: readonly CodeSession[] }) {
    if (!sessions?.length) return null;
    return <section className="cb-section">
        <h3>Code reviews</h3>
        {sessions.map((s, i) => <Session key={s.id} session={s} number={i + 1} latest={i === sessions.length - 1} />).reverse()}
    </section>;
}
