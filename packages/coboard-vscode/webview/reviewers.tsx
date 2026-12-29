import { Button, Checkbox, Icon, Input, Tag, TextArea } from "baukasten-ui/core";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Reviewer, ReviewSettings } from "coboard";
import type { EditorRequest, EditorResponse } from "../src/reviewers";

declare function acquireVsCodeApi(): { postMessage(message: EditorRequest): void };
const host = acquireVsCodeApi();
const empty: Reviewer = { name: "", provider: "", command: "", args: [], enabled: true };
type Options = Extract<EditorResponse, { type: "tested" }>["result"];

function problem(list: Reviewer[]) {
    const seen = new Set<string>();
    for (const [index, agent] of list.entries()) {
        const name = agent.name.trim();
        if (!name) return "Enter a name for reviewer " + (index + 1) + ".";
        if (seen.has(name.toLowerCase())) return "Give each reviewer a unique name.";
        seen.add(name.toLowerCase());
        if (!agent.provider.trim() || !agent.command.trim()) return "Enter a provider and executable for " + name + ".";
    }
    return "";
}

function Editor() {
    const [saved, setSaved] = useState<ReviewSettings>();
    const [list, setList] = useState<Reviewer[]>([]);
    const [selected, select] = useState(0);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [confirm, setConfirm] = useState<"remove" | "discard" | null>(null);
    const [options, setOptions] = useState<Options>();
    const [checked, setChecked] = useState(false);
    const current = list[selected];
    const dirty = JSON.stringify(saved?.profiles) !== JSON.stringify(list);

    function send(message: EditorRequest) {
        setBusy(message.type);
        setError("");
        setConfirm(null);
        host.postMessage(message);
    }

    function choose(index: number) {
        select(index);
        setError("");
        setConfirm(null);
        setOptions(undefined);
        setChecked(false);
    }

    function patch(fields: Partial<Reviewer>, index = selected) {
        setList(previous => previous.map((item, i) => i === index ? { ...item, ...fields } : item));
        if ("command" in fields || "args" in fields) setOptions(undefined);
        if ("model" in fields || "effort" in fields || "command" in fields || "args" in fields) setChecked(false);
        setConfirm(null);
        setError("");
    }

    useEffect(() => {
        function receive(event: MessageEvent<EditorResponse>) {
            const m = event.data;
            setBusy("");
            switch (m.type) {
                case "settings":
                    setSaved(m.settings);
                    setList(m.settings.profiles);
                    select(index => Math.min(index, Math.max(0, m.settings.profiles.length - 1)));
                    setOptions(undefined);
                    setChecked(false);
                    break;
                case "executable": patch({ command: m.path }, selected); break;
                case "tested": setOptions(m.result); setChecked(true); break;
                case "error": setError(m.message); break;
            }
        }
        window.addEventListener("message", receive);
        return () => window.removeEventListener("message", receive);
    }, [selected]);
    useEffect(() => { host.postMessage({ type: "load" }); }, []);

    if (!saved) return <main className="ra-page">{error || "Loading reviewers…"}</main>;
    const enabled = list.filter(p => p.enabled).length;
    const add = (agent: Reviewer) => { setList([...list, agent]); choose(list.length); };
    const save = () => {
        const issue = problem(list);
        if (issue) return setError(issue);
        send({ type: "save", revision: saved.revision, profiles: list.map(p => ({
            ...p, name: p.name.trim(), provider: p.provider.trim(), command: p.command.trim(),
            model: p.model?.trim() || undefined, effort: p.effort?.trim() || undefined,
            prompt: p.prompt?.trim() || undefined,
        })) });
    };
    return <main className="ra-page">
        <header className="ra-top">
            <div>
                <h1>Code reviewers</h1>
                <div className="ra-muted ra-row" title={saved.file}><Icon name="folder" />.coboard/review-agents.jsonl</div>
            </div>
            <div className="ra-row">
                {dirty && <span className="ra-muted">Unsaved changes</span>}
                <Button variant="secondary" disabled={!!busy} onClick={() => dirty ? setConfirm("discard") : send({ type: "load" })}>
                    {dirty ? "Discard" : "Reload"}
                </Button>
                <Button disabled={!!busy || (!dirty && saved.trusted && saved.source !== "legacy")} onClick={save}>
                    {busy === "save" ? "Saving…" : !saved.trusted ? "Review and allow" : saved.source === "legacy" ? "Save to project" : "Save changes"}
                </Button>
            </div>
        </header>
        {saved.source === "legacy" && <p className="ra-notice">These are your global reviewers. Saving copies all listed profiles to this project. Remove any private settings first.</p>}
        {!saved.trusted && <p className="ra-notice">These project settings have not been approved on this computer. Check the commands before allowing them.</p>}
        {error && <p role="alert" className="ra-error">{error}</p>}
        {confirm && <div className="ra-notice ra-row">
            {confirm === "remove" ? "Remove " + (current.name || "this reviewer") + " from the list?" : "Discard all edits and reload from disk?"}
            <Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button size="sm" onClick={() => {
                if (confirm === "discard") return send({ type: "load" });
                setList(list.filter((_, i) => i !== selected));
                choose(Math.max(0, selected - 1));
            }}>{confirm === "remove" ? "Remove" : "Discard"}</Button>
        </div>}
        <fieldset className="ra-layout" disabled={!!busy}>
            <aside>
                <div className="ra-row ra-between"><h2>Reviewers</h2><span className="ra-muted">{enabled} of {list.length} enabled</span></div>
                <div className="ra-list">
                    {list.map((p, index) => <div key={index} className="ra-item" data-selected={index === selected}>
                        <button className="ra-choose" aria-pressed={index === selected} onClick={() => choose(index)}>
                            <strong>{p.name || "New reviewer"}</strong>
                            <span className="ra-muted">{[p.provider, p.model].filter(Boolean).join(" · ") || "Set up connection"}</span>
                        </button>
                        <Checkbox variant="switch" role="switch" size="sm" aria-label={"Enable " + (p.name || "reviewer")}
                            checked={p.enabled} onChange={e => patch({ enabled: e.target.checked }, index)} />
                    </div>)}
                </div>
                <Button variant="secondary" onClick={() => add(empty)}><Icon name="add" /> Add reviewer</Button>
                <p className="ra-muted">Enabled reviewers run in parallel on each submission.</p>
            </aside>
            {!current ? <section className="ra-empty">
                <Icon name="organization" size="xl" />
                <h2>Add your first reviewer</h2>
                <p>Connect an installed agent that speaks ACP over standard input and output.</p>
                <Button onClick={() => add(empty)}>Add reviewer</Button>
            </section> : <section className="ra-editor">
                <div className="ra-row ra-between">
                    <div className="ra-row"><h2>{current.name || "New reviewer"}</h2>
                        <Tag size="sm" variant={current.enabled ? "success" : "default"} outline>{current.enabled ? "Enabled" : "Disabled"}</Tag>
                    </div>
                    <div className="ra-row">
                        <Button variant="ghost" size="sm" onClick={() => add({ ...current, name: current.name + " copy" })}><Icon name="copy" /> Duplicate</Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirm("remove")}><Icon name="trash" /> Remove</Button>
                    </div>
                </div>
                <div className="ra-pair">
                    <label>Reviewer name<Input fullWidth value={current.name} placeholder="Athena" onChange={e => patch({ name: e.target.value })} /></label>
                    <label>Provider<Input fullWidth list="providers" value={current.provider} placeholder="Provider or local runtime" onChange={e => patch({ provider: e.target.value })} /></label>
                    <datalist id="providers">{["OpenAI", "Anthropic", "Mistral", "Google", "Local"].map(p => <option key={p}>{p}</option>)}</datalist>
                </div>
                <div className="ra-block">
                    <h3><Icon name="terminal" /> ACP connection</h3>
                    <p className="ra-muted">Use any ACP v1 stdio adapter. The executable determines which agent runs.</p>
                    <label htmlFor="executable">Executable</label>
                    <div className="ra-argument">
                        <Input id="executable" fullWidth value={current.command} placeholder="Command or absolute path" onChange={e => patch({ command: e.target.value })} />
                        <Button variant="secondary" onClick={() => send({ type: "browse" })}><Icon name="folder-opened" /> Browse</Button>
                    </div>
                    <div className="ra-row ra-between"><strong>Arguments</strong>
                        <Button size="sm" variant="ghost" onClick={() => patch({ args: [...current.args, ""] })}><Icon name="add" /> Add argument</Button>
                    </div>
                    {current.args.map((arg, index) => <div key={index} className="ra-argument">
                        <Input aria-label={"Argument " + (index + 1)} fullWidth value={arg} placeholder="One argument, without shell quotes"
                            onChange={e => patch({ args: current.args.map((a, i) => index === i ? e.target.value : a) })} />
                        <Button variant="ghost" aria-label={"Remove argument " + (index + 1)}
                            onClick={() => patch({ args: current.args.filter((_, i) => index !== i) })}><Icon name="close" /></Button>
                    </div>)}
                    <div className="ra-row">
                        <Button variant="secondary" disabled={!current.command.trim() || !!busy} onClick={() => {
                            setChecked(false);
                            send({ type: "test", profile: current });
                        }}><Icon name="plug" />{busy === "test" ? "Connecting…" : "Test connection"}</Button>
                        {checked && <span role="status" className="ra-success">Connected · {options?.models.length} models · {options?.efforts.length} effort levels</span>}
                    </div>
                </div>
                <div className="ra-block">
                    <h3><Icon name="settings-gear" /> Review settings</h3>
                    <div className="ra-pair">
                        {(["model", "effort"] as const).map(key => <label key={key}>{key === "model" ? "Model" : "Reasoning effort"}
                            <Input fullWidth list={key} value={current[key] ?? ""} placeholder="Agent default" onChange={e => patch({ [key]: e.target.value })} />
                            <datalist id={key}>{options?.[key === "model" ? "models" : "efforts"].map(o => <option key={o.value} value={o.value}>{o.name}</option>)}</datalist>
                        </label>)}
                    </div>
                    <span className="ra-muted">Test the connection to discover available IDs, or leave these blank for agent defaults.</span>
                    <label>Additional instructions<TextArea fullWidth minRows={4} maxRows={12} value={current.prompt ?? ""}
                        placeholder="Optional guidance appended to the shared review prompt" onChange={e => patch({ prompt: e.target.value })} /></label>
                </div>
                <small className="ra-muted">Profiles are shared with the project. Authenticate through the adapter and keep credentials out of these fields.</small>
            </section>}
        </fieldset>
    </main>;
}

createRoot(document.getElementById("root")!).render(<Editor />);
