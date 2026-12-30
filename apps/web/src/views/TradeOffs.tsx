import { withoutCode } from "../design/titles.ts";
import { useState, type FormEvent } from "react";
import { TRADE_OFF_FACTORS, type TradeOffChange, type TradeOffColumn, type TradeOffFactor, type TradeOffView } from "../../../../src/loop/tradeOffShape.ts";
import { useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";

const NO_CAUSE = "Arcadia doesn't add these up, rank the two or say a release caused income. A figure nobody typed stays unknown.";

/** F11: money trade-offs, per Project, only after the operator turns them on (src/loop/tradeOffs.ts). */
export function TradeOffs({ views, project }: { views?: TradeOffView[]; project?: string }) {
  if (!views) return null;
  return <section aria-labelledby="trade-offs">
    <h2 id="trade-offs">Money trade-offs</h2>
    {project === undefined && (views.length === 0
      ? <p>Off for every Project. Turn them on in a Project’s Vision.</p>
      : <p>On for {views.map((v) => v.title).join(", ")}. Each Project keeps its own switch.</p>)}
    {views.map((view) => <ProjectTradeOffs key={view.project} view={view} portfolio={project === undefined} />)}
  </section>;
}

function ProjectTradeOffs({ view, portfolio }: { view: TradeOffView; portfolio: boolean }) {
  const write = useWrite();
  const change = (input: TradeOffChange) => write.run((s) => s.changeTradeOffs!(view.project, input));
  const error = write.error && <p role="alert">{write.error.message}</p>;
  if (!view.on) return <div className="stack">
    <p>Off. Arcadia shows no money figures for {view.title} until you turn this on. It then uses only figures you type here, kept on this Mac. It opens no account, reads no payment data, spends nothing and changes no order of work.</p>
    {view.kept > 0 && <p>{view.kept} {view.kept === 1 ? "figure is" : "figures are"} kept from before, hidden while off.</p>}
    <button className="btn" type="button" disabled={write.busy} onClick={() => void change({ kind: "on" })}>Turn on money trade-offs</button>
    {view.kept > 0 && <>{" "}<button className="btn" type="button" disabled={write.busy} onClick={() => void change({ kind: "forget" })}>Forget kept figures</button></>}
    {error}
  </div>;
  return <article className="vision-inset" aria-label={`${view.title} money trade-offs`}>
    {portfolio && <h3><a href={href({ name: "vision", project: view.project })}>{view.title}</a></h3>}
    <p>On since <time dateTime={view.changedAt}>{new Date(view.changedAt).toLocaleString()}</time>. {NO_CAUSE}</p>
    <button className="btn" type="button" disabled={write.busy} onClick={() => void change({ kind: "off" })}>Turn off money trade-offs</button>
    {error}
    <Pair view={view} onCompare={(a, b) => void change({ kind: "compare", a, b })} busy={write.busy} />
    {view.compare && <>
      {view.unknown > 0 && <p>{view.unknown} of {view.compare.length * TRADE_OFF_FACTORS.length} figures unknown.</p>}
      <div className="stack">{view.compare.map((column) => <Column key={column.id} column={column}
        onClear={(factor) => void change({ kind: "clear", work: column.id, factor })} busy={write.busy} />)}</div>
      <FigureForm view={view} busy={write.busy} onSave={(input) => change(input)} />
    </>}
  </article>;
}

function Pair({ view, onCompare, busy }: { view: Extract<TradeOffView, { on: true }>; onCompare: (a: string, b: string) => void; busy: boolean }) {
  const [a, setA] = useState(view.compare?.[0].id ?? "");
  const [b, setB] = useState(view.compare?.[1].id ?? "");
  const id = `trade-off-${view.project}`;
  if (view.choices.length < 2) return <p>This Project needs two pieces of open work to compare.</p>;
  const options = view.choices.map((work) => <option key={work.id} value={work.id}>{work.kind === "plan" ? "Plan" : "Task"} · {withoutCode(work.title)}</option>);
  return <form className="stack" style={{ maxWidth: "var(--space-measure)" }} onSubmit={(e: FormEvent) => { e.preventDefault(); if (a && b && a !== b) onCompare(a, b); }}>
    <label className="stack" htmlFor={`${id}-a`}>First piece of work
      <select className="field" id={`${id}-a`} value={a} onChange={(e) => setA(e.target.value)}><option value="">Choose…</option>{options}</select>
    </label>
    <label className="stack" htmlFor={`${id}-b`}>Second piece of work
      <select className="field" id={`${id}-b`} value={b} onChange={(e) => setB(e.target.value)}><option value="">Choose…</option>{options}</select>
    </label>
    <button className="btn" disabled={busy || !a || !b || a === b}>Compare these two</button>
  </form>;
}

function Column({ column, onClear, busy }: { column: TradeOffColumn; onClear: (factor: TradeOffFactor) => void; busy: boolean }) {
  return <section aria-label={withoutCode(column.title)}>
    <h3>{column.kind === "plan" ? "Plan" : "Task"} · {withoutCode(column.title)}</h3>
    {column.missing && <p>This work is no longer in the Project record.</p>}
    {column.outages.map((outage) => <p key={outage.id}>Linked to a customer outage open since <time dateTime={outage.since}>{new Date(outage.since).toLocaleString()}</time> (a record, not a money figure).</p>)}
    <dl>{column.rows.map((row) => <div key={row.factor}>
      <dt><strong>{row.label}</strong></dt>
      {row.value ? <>
        <dd>{row.value.figure}</dd>
        <dd>Source · {row.value.source} · as of <time dateTime={row.value.asOf}>{row.value.asOf}</time></dd>
        <dd>Uncertainty · {row.value.uncertainty}</dd>
        <dd><button className="btn" type="button" disabled={busy} onClick={() => onClear(row.factor)}>Make unknown</button></dd>
      </> : <dd>Unknown · no figure given</dd>}
    </div>)}</dl>
  </section>;
}

function FigureForm({ view, busy, onSave }: { view: Extract<TradeOffView, { on: true }>; busy: boolean; onSave: (input: TradeOffChange) => Promise<unknown> }) {
  const empty = { work: view.compare![0].id, factor: TRADE_OFF_FACTORS[0].id as TradeOffFactor, figure: "", source: "", asOf: "", uncertainty: "" };
  const [draft, setDraft] = useState(empty);
  const id = `trade-off-figure-${view.project}`;
  const set = (key: keyof typeof empty) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await onSave({ kind: "figure", ...draft })) setDraft({ ...empty, work: draft.work });
  };
  return <form className="stack" style={{ maxWidth: "var(--space-measure)" }} onSubmit={(e) => void save(e)}>
    <h3>Enter a figure</h3>
    <label className="stack" htmlFor={`${id}-work`}>Work
      <select className="field" id={`${id}-work`} value={draft.work} onChange={set("work")}>
        {view.compare!.map((c) => <option key={c.id} value={c.id}>{withoutCode(c.title)}</option>)}
      </select>
    </label>
    <label className="stack" htmlFor={`${id}-factor`}>Factor
      <select className="field" id={`${id}-factor`} value={draft.factor} onChange={set("factor")}>
        {TRADE_OFF_FACTORS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
    </label>
    <label className="stack" htmlFor={`${id}-figure`}>Figure, as you’d say it
      <input className="field" id={`${id}-figure`} required maxLength={200} value={draft.figure} onChange={set("figure")} />
    </label>
    <label className="stack" htmlFor={`${id}-source`}>Source
      <input className="field" id={`${id}-source`} required maxLength={200} value={draft.source} onChange={set("source")} />
    </label>
    <label className="stack" htmlFor={`${id}-date`}>Date
      <input className="field" id={`${id}-date`} type="date" required value={draft.asOf} onChange={set("asOf")} />
    </label>
    <label className="stack" htmlFor={`${id}-uncertainty`}>Uncertainty
      <input className="field" id={`${id}-uncertainty`} required maxLength={200} value={draft.uncertainty} onChange={set("uncertainty")} />
    </label>
    <button className="btn" disabled={busy}>Save figure</button>
  </form>;
}
