import { Button, Checkbox, Icon, Input, Select, Tag, TextArea } from "baukasten-ui/core";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Reviewer, ReviewSettings } from "coboard";
import { builtins, matchesPreset, presets } from "../src/reviewer-presets";
import type { EditorRequest, EditorResponse } from "../src/reviewers";

declare function acquireVsCodeApi(): { postMessage(message: EditorRequest): void };
const host = acquireVsCodeApi();
const empty: Reviewer = { name: "", provider: presets[0].provider, command: presets[0].command, args: presets[0].args, enabled: true };
type Options = Extract<EditorResponse, { type: "tested" }>["result"];

function Choice({ label, value, choices, allowDefault, onChange }: {
    label: string;
    value: string;
    choices: { value: string; name: string }[];
    allowDefault?: boolean;
    onChange: (value: string, custom: boolean) => void;
}) {
    const [manual, setManual] = useState(false);
    const custom = manual || (!value && !allowDefault) || (!!value && !choices.some(c => c.value === value));
    const id = "reviewer-" + label.replaceAll(" ", "-");
    return <div className="ra-choice">
        <label htmlFor={id}>{label}</label>
        <Select<string> id={id} fullWidth searchable={choices.length > 10}
            value={custom ? "custom" : value ? "id:" + value : "default"}
            options={[
                ...(allowDefault ? [{ value: "default", label: "Agent default" }] : []),
                ...choices.map(c => ({ value: "id:" + c.value, label: c.name || c.value })),
                { value: "custom", label: "Custom…" },
            ]}
            onChange={choice => {
                if (custom && choice === "custom") return;
                setManual(choice === "custom");
                onChange(choice.startsWith("id:") ? choice.slice(3) : "", choice === "custom");
            }} />
        {custom && <Input fullWidth aria-label={"Custom " + label} placeholder={"Enter " + label.toLowerCase()}
            value={value} onChange={event => onChange(event.target.value, true)} />}
    </div>;
}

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
    const [discovered, setDiscovered] = useState<Record<string, Options>>({});
    const [advanced, setAdvanced] = useState(false);
    const [checked, setChecked] = useState(false);
    const current = list[selected];
    const adapter = current ? JSON.stringify([current.provider, current.command, current.args]) : "";
    const modelId = current?.model ?? "";
    const modelKey = JSON.stringify([adapter, modelId]);
    const options = discovered[modelKey] ?? discovered[adapter];
    const dirty = JSON.stringify(saved?.profiles) !== JSON.stringify(list);

    function send(message: EditorRequest) {
        setBusy(message.type);
        setError("");
        setConfirm(null);
        host.postMessage(message);
    }

    function choose(index: number) {
        select(index);
        setAdvanced(false);
        setError("");
        setConfirm(null);
        setChecked(false);
    }

    function patch(fields: Partial<Reviewer>, index = selected) {
        setList(previous => previous.map((item, i) => i === index ? { ...item, ...fields } : item));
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
                    setChecked(false);
                    break;
                case "executable": patch({ command: m.path }, selected); break;
                case "tested":
                    setDiscovered(previous => ({ ...previous,
                        [adapter]: { models: m.result.models, efforts: [] }, [modelKey]: m.result,
                    }));
                    setChecked(true);
                    break;
                case "error": setError(m.message); break;
            }
        }
        window.addEventListener("message", receive);
        return () => window.removeEventListener("message", receive);
    }, [selected, adapter, modelKey]);
    useEffect(() => { host.postMessage({ type: "load" }); }, []);

    if (!saved) return <main className="ra-page">{error || "Loading reviewers…"}</main>;
    const catalog = current && (options ?? builtins(current));
    const showCommand = current && (advanced || !matchesPreset(current));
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
                    <Choice key={selected} label="Provider" value={current.provider}
                        choices={presets.map(p => ({ value: p.provider, name: p.label }))}
                        onChange={(provider, custom) => {
                            if (custom && provider) return patch({ provider });
                            if (!custom && provider === current.provider) return;
                            const preset = presets.find(p => p.provider === provider);
                            setAdvanced(false);
                            patch({ provider, command: preset?.command ?? "", args: preset?.args ?? [], model: "", effort: "" });
                        }} />
                </div>
                <div className="ra-block">
                    <div className="ra-row ra-between">
                        <h3><Icon name="terminal" /> ACP connection</h3>
                        {matchesPreset(current) ? <Button variant="ghost" size="sm" onClick={() => setAdvanced(!advanced)}>
                            {advanced ? "Hide command" : "Advanced"}
                        </Button> : presets.some(p => p.provider === current.provider) && <Button variant="ghost" size="sm"
                            onClick={() => {
                                const preset = presets.find(p => p.provider === current.provider)!;
                                patch({ command: preset.command, args: preset.args, model: "", effort: "" });
                                setAdvanced(false);
                            }}>Use preset</Button>}
                    </div>
                    {showCommand ? <>
                    <p className="ra-muted">Use an ACP v1 stdio command on PATH or select its executable.</p>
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
                    </> : <p className="ra-muted">{current.command === "npx"
                        ? "Codex runs via npx, which downloads the ACP adapter on first use."
                        : "Uses the installed " + current.command + " command on PATH."}</p>}
                    <div className="ra-row">
                        <Button variant="secondary" disabled={!current.command.trim() || !!busy} onClick={() => {
                            setChecked(false);
                            send({ type: "test", profile: { ...current, effort: "" } });
                        }}><Icon name="plug" />{busy === "test" ? "Connecting…" : "Connect & load models"}</Button>
                        {checked && options && <span role="status" className="ra-success">Connected · {options.models.length} {options.models.length === 1 ? "model" : "models"} · {options.efforts.length} {options.efforts.length === 1 ? "effort level" : "effort levels"}</span>}
                    </div>
                </div>
                <div className="ra-block">
                    <h3><Icon name="settings-gear" /> Review settings</h3>
                    <div className="ra-pair">
                        <Choice key={selected + ":" + current.provider} label="Model" value={current.model ?? ""}
                            allowDefault choices={catalog.models} onChange={(model, custom) => {
                                if (model === (current.model ?? "") && !custom) return;
                                patch({ model, effort: "" });
                                if (options && !custom) send({ type: "test", profile: { ...current, model, effort: "" } });
                            }} />
                        <Choice key={selected + ":" + current.provider + ":" + current.model} label="Reasoning effort"
                            value={current.effort ?? ""} choices={catalog.efforts} allowDefault
                            onChange={effort => patch({ effort })} />
                    </div>
                    <span className="ra-muted">{options ? "Choices come from the connected adapter. Changing models resets reasoning effort."
                        : "Connect for account-specific choices, or select Custom to enter an ID."}</span>
                    <label>Additional instructions<TextArea fullWidth minRows={4} maxRows={12} value={current.prompt ?? ""}
                        placeholder="Optional guidance appended to the shared review prompt" onChange={e => patch({ prompt: e.target.value })} /></label>
                </div>
                <small className="ra-muted">Profiles are shared with the project. Authenticate through the adapter and keep credentials out of these fields.</small>
            </section>}
        </fieldset>
    </main>;
}

createRoot(document.getElementById("root")!).render(<Editor />);
