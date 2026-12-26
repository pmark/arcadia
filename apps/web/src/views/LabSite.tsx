/**
 * Your site, #/lab/site (docs/design/lab-site/README.md, section 6): the pages
 * as small layout pictures, Add a page, every experiment with a switch and one
 * status line, and a bar saying how many changes only the operator can see.
 * Each change is committed to the Lab's site/ files on the host; nothing here
 * publishes. Off (ARCADIA_LAB_SITE unset) it is the page of an experiment called "site", as before.
 */
import { useEffect, useState, type ChangeEvent } from "react";
import { LAYOUT_NAME, SITE_LAYOUTS, type LabSiteView, type PieceStatus, type SiteChange, type SiteLayout, type SitePage, type SitePiece } from "../contract/labSite.ts";
import { useLab } from "../client/lab.ts";
import { fixtureLabSite, httpLabSite, type LabSiteClient } from "../client/labSite.ts";
import { holdPicture } from "../client/ask.ts";
import { useOverHttp } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading } from "../components/Reading.tsx";
import { ExperimentPage } from "./ExperimentPage.tsx";

const STATUS: Record<PieceStatus, string> = { live: "On your site", up: "Goes up when you publish", down: "Comes down when you publish", you: "Only you" };
let fixture: LabSiteClient | null = null;
type Change = (c: SiteChange) => Promise<void>;

export function LabSite() {
  const lab = useLab();
  if (!lab.view) return lab.state === "reading" ? <Reading what="your site" /> : <ExperimentPage name="site" />;
  return lab.view.site ? <SiteScreen /> : <ExperimentPage name="site" />;
}

function SiteScreen() {
  const overHttp = useOverHttp();
  const [client] = useState<LabSiteClient>(() => (overHttp ? httpLabSite() : (fixture ??= fixtureLabSite())));
  const [view, setView] = useState<LabSiteView | null>(null);
  const [did, setDid] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<SiteChange | null>(null);
  const why = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    client.open().then((v) => (setView(v), setDid(v.did)), why);
  }, [client]);
  const change: Change = async (c) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const report = await client.change(c);
      setView(report.view);
      setDid(report.did);
      setUndo(report.undo ?? null);
    } catch (e) {
      why(e);
    } finally {
      setBusy(false);
    }
  };
  if (!view) return error ? <p className="panel lab-error" role="alert">{error}</p> : <Reading what="your site" />;
  return (
    <div className="lab-page stack site-page">
      <header className="panel stack lab-head">
        <div className="row">
          <h1 className="t-title grow">Your site</h1>
          <a className="btn btn-quiet" href={href({ name: "lab" })}>Lab</a>
        </div>
        <p className="t-small lab-note">Nothing is public until you switch it on and press Publish.</p>
      </header>
      {view.risk && <p className="panel lab-error" role="alert">{view.risk}</p>}
      {(did.length > 0 || error || undo) && (
        <div className="panel row site-said" role="status">
          <ul className="t-small lab-did grow">
            {did.map((line, i) => <li key={i}>{line}</li>)}
            {error && <li className="lab-error">{error}</li>}
          </ul>
          {undo && <button type="button" className="btn" disabled={busy} onClick={() => void change(undo)}>Undo</button>}
        </div>
      )}
      <Pages pages={view.pages} busy={busy} change={change} />
      <section className="panel stack lab-list" aria-labelledby="site-pieces-head">
        <h2 className="t-heading" id="site-pieces-head">Experiments</h2>
        <ul className="stack lab-rows">
          {view.pieces.map((p) => <PieceRow key={p.id} piece={p} busy={busy} change={change} />)}
        </ul>
      </section>
      <div className="panel row site-bar" role="status">
        <span className="grow">{view.pending === 0 ? "Everything you see is on your site." : `${view.pending} ${view.pending === 1 ? "change" : "changes"} only you can see`}</span>
        <button type="button" className="btn btn-primary" disabled title="Publishing comes in the next step of this plan">Publish</button>
      </div>
    </div>
  );
}

function Pages({ pages, busy, change }: { pages: SitePage[]; busy: boolean; change: Change }) {
  const [open, setOpen] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [layout, setLayout] = useState<SiteLayout>("front");
  const add = () => title.trim() && void change({ op: "add-page", title: title.trim(), layout }).then(() => setTitle(""));
  return (
    <section className="panel stack lab-list" aria-labelledby="site-pages-head">
      <h2 className="t-heading" id="site-pages-head">Pages</h2>
      <ul className="stack lab-rows">
        {pages.map((p) => (
          <li key={p.id} className="panel-sunken stack lab-row">
            <button type="button" className="btn btn-quiet row site-page-row" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
              {/* A small picture of the layout, in the shapes visitors see. */}
              <span className="site-thumb" data-layout={p.layout} aria-hidden="true">
                <span /><span /><span /><span />
              </span>
              <span className="stack grow site-words">
                <span className="lab-title">{p.title}</span>
                <span className="t-small lab-note">{LAYOUT_NAME[p.layout]} · {p.pieces} {p.pieces === 1 ? "piece" : "pieces"}</span>
              </span>
            </button>
            {open === p.id && <PageEdit page={p} last={pages.length === 1} busy={busy} change={change} />}
          </li>
        ))}
      </ul>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), add())}>
        <label className="stack">
          <span className="t-label">Add a page</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="Games" autoComplete="off" />
        </label>
        <LayoutPick value={layout} onPick={setLayout} busy={busy} label="Its layout" />
        <div className="row">
          <button type="submit" className="btn" disabled={busy || !title.trim()}>Add the page</button>
        </div>
      </form>
    </section>
  );
}

function LayoutPick({ value, onPick, busy, label }: { value: SiteLayout; onPick: (l: SiteLayout) => void; busy: boolean; label: string }) {
  return (
    <div className="stack" role="group" aria-label={label}>
      <span className="t-label">{label}</span>
      <span className="seg site-seg">
        {SITE_LAYOUTS.map((l) => (
          <button key={l} type="button" aria-pressed={value === l} disabled={busy} onClick={() => onPick(l)}>{LAYOUT_NAME[l]}</button>
        ))}
      </span>
    </div>
  );
}

function PageEdit({ page, last, busy, change }: { page: SitePage; last: boolean; busy: boolean; change: Change }) {
  const [title, setTitle] = useState(page.title);
  const same = !title.trim() || title.trim() === page.title;
  return (
    <div className="stack">
      <form className="row site-rename" onSubmit={(e) => (e.preventDefault(), !same && void change({ op: "rename-page", page: page.id, title: title.trim() }))}>
        <label className="stack grow">
          <span className="t-label">Name</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoComplete="off" />
        </label>
        <button type="submit" className="btn" disabled={busy || same}>Rename</button>
      </form>
      <LayoutPick value={page.layout} onPick={(l) => void change({ op: "layout", page: page.id, layout: l })} busy={busy} label="Layout" />
      <div className="row">
        <button type="button" className="btn" disabled={busy || last} onClick={() => void change({ op: "remove-page", page: page.id })}>Take this page off</button>
      </div>
    </div>
  );
}

function PieceRow({ piece: p, busy, change }: { piece: SitePiece; busy: boolean; change: Change }) {
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await change({ op: "cover", piece: p.id, picture: (await holdPicture(file)).id }).catch(() => undefined);
  };
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row site-piece">
        {p.cover ? <img className="site-cover" src={p.cover} alt="" /> : <span className="site-cover site-card" aria-hidden="true">{p.title}</span>}
        <span className="stack grow site-words">
          <span className="lab-title">{p.title}</span>
          <span className="t-small lab-note">{STATUS[p.status]}</span>
        </span>
        <Switch on={p.shown} label={`${p.title} on your site`} busy={busy} onFlip={() => void change({ op: "show", piece: p.id, shown: !p.shown })} />
      </div>
      {p.shown && (
        <div className="stack">
          <Switch on={p.embed} label="Others can put it on their sites" shown busy={busy} onFlip={() => void change({ op: "embed", piece: p.id, embed: !p.embed })} />
          <p className="t-small lab-note">Plays show here once it has been published.</p>
          {p.kind === "experiment" && (
            <div className="row site-links">
              <button type="button" className="btn" disabled={busy} onClick={() => void change({ op: "capture", piece: p.id })}>Take a new picture</button>
              <label className="btn">
                Use my picture
                <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={(e) => void pick(e)} />
              </label>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Switch({ on, label, shown = false, busy, onFlip }: { on: boolean; label: string; shown?: boolean; busy: boolean; onFlip: () => void }) {
  return (
    <button type="button" className="btn btn-quiet switch" role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={onFlip}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-word">{on ? "On" : "Off"}</span>
      </span>
      {shown && <span>{label}</span>}
    </button>
  );
}
