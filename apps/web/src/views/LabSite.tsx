/**
 * Your site, #/lab/site (docs/design/lab-site/README.md, section 6): the pages
 * as small layout pictures, Add a page, every experiment with a switch and one
 * status line, and a bar saying how many changes only the operator can see.
 * Each edit is committed to the Lab's site/ files on the host. Publish reviews
 * the exact preview before asking for confirmation.
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { LAYOUT_NAME, LAYOUT_OFFERS, SITE_LAYOUTS, SITE_SIZES, borrowNotice, changeLines, type BorrowableSite, type LabSiteView, type SiteChangeReport, type SitePreview, type PieceStatus, type SiteChange, type SiteLayout, type SitePage, type SitePiece, type SitePlace, type SitePlayCount, type SitePublishReview, type SiteSize } from "../contract/labSite.ts";
import { useLab } from "../client/lab.ts";
import { fixtureLabSite, httpLabSite, type LabSiteClient } from "../client/labSite.ts";
import { holdPicture } from "../client/ask.ts";
import { useOverHttp } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading } from "../components/Reading.tsx";
import { ExperimentPage } from "./ExperimentPage.tsx";
import type { ProjectSiteClient } from "../client/projectSite.ts";
import type { ProjectPiecesView } from "../contract/projectSite.ts";

const STATUS: Record<PieceStatus, string> = { live: "On your site", up: "Goes up when you publish", down: "Comes down when you publish", you: "Only you" };
let fixture: LabSiteClient | null = null;
/** Resolves true when the change was made. */
/** Sends one change; the report, or false when it failed (the error is shown). */
type Change = (c: SiteChange) => Promise<SiteChangeReport | false>;
type Screen = { kind: "site" } | { kind: "arrange"; page: string } | { kind: "add" };

export function LabSite() {
  const lab = useLab();
  if (!lab.view) return lab.state === "reading" ? <Reading what="your site" /> : <ExperimentPage name="site" />;
  return lab.view.site ? <SiteScreen /> : <ExperimentPage name="site" />;
}

function SiteScreen() {
  const overHttp = useOverHttp();
  const [client] = useState<LabSiteClient>(() => (overHttp ? httpLabSite() : (fixture ??= fixtureLabSite())));
  return <SiteEditor client={client} />;
}

export function ProjectSiteEditor({ client, slug, back }: { client: ProjectSiteClient; slug: string; back: () => void }) {
  const editor = useMemo(() => ({ open: () => client.pieces!(slug), change: (change: SiteChange) => client.changePieces!(slug, change) }), [client, slug]);
  return <SiteEditor client={editor} project={{ back, reset: () => client.resetPieces!(slug) }} />;
}

type SiteEditorClient = Pick<LabSiteClient, "open" | "change"> & Partial<LabSiteClient>;

function SiteEditor({ client, project }: { client: SiteEditorClient; project?: { back: () => void; reset: () => Promise<ProjectPiecesView> } }) {
  const [view, setView] = useState<LabSiteView | null>(null);
  const [did, setDid] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<SiteChange | null>(null);
  const [screen, setScreen] = useState<Screen>({ kind: "site" });
  const [preview, setPreview] = useState<SitePreview | null>(null);
  const [review, setReview] = useState<SitePublishReview | null>(null);
  const [address, setAddress] = useState("");
  const [sending, setSending] = useState(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  // What the operator said for Iris, kept across screens and failures until she makes the change.
  const [words, setWords] = useState("");
  const why = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    client.open().then((v) => (setView(v), setDid(v.did), setAddress(v.publishAddress ?? "")), why);
  }, [client]);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);
  const change: Change = async (c) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const report = await client.change(c);
      // Reading another site changes nothing here, so Undo, the preview and the publish review stay.
      if (c.op === "read-site") return report;
      setView((previous) => report.view.plays === undefined && previous?.publicAddress === report.view.publicAddress
        ? { ...report.view, plays: previous?.plays } : report.view);
      setDid(report.did);
      setUndo(report.undo ?? null);
      setPreview(null);
      setReview(null);
      return report;
    } catch (e) {
      why(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const makePreview = async () => {
    if (busy || !client.preview) return;
    setBusy(true);
    setError(null);
    try {
      setReview(null);
      setPreview(await client.preview());
    } catch (e) {
      why(e);
    } finally {
      setBusy(false);
    }
  };
  const resetPieces = async () => {
    if (!project || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await project.reset();
      setView((previous) => ({ ...next, plays: previous?.plays }));
      setUndo(null);
      setScreen({ kind: "site" });
      setDid(["Restored the repository's site settings."]);
    } catch (e) {
      why(e);
    } finally {
      setBusy(false);
    }
  };
  const reviewPublish = async () => {
    if (busy || !client.reviewPublish) return;
    setBusy(true);
    setError(null);
    setDid([]);
    try {
      setReview(await client.reviewPublish(address, preview?.id));
    } catch (e) {
      why(e);
    } finally {
      setBusy(false);
    }
  };
  const confirmPublish = async () => {
    if (busy || !client.confirmPublish || !review) return;
    setBusy(true);
    setSending(true);
    setError(null);
    setReview(null);
    try {
      const live = await client.confirmPublish(review.confirmation);
      setView(live.view);
      setPreview(null);
      setDid(["The new version is live."]);
    } catch (e) {
      why(e);
    } finally {
      setBusy(false);
      setSending(false);
    }
  };
  if (!view) return error ? <div className="panel stack">
    <p className="lab-error" role="alert">{error}</p>
    {project && <button type="button" className="btn btn-quiet" onClick={project.back}>Back to Site</button>}
  </div> : <Reading what="your site" />;
  const editing = busy || (!!project && !!view.risk);
  return (
    <div className="lab-page stack site-page">
      <header className="panel stack lab-head">
        <div className="row">
          <h1 className="t-title grow">{screen.kind === "arrange" ? "Arrange a page" : screen.kind === "add" ? "Add to your site" : "Your site"}</h1>
          {screen.kind === "site" && !project && <button type="button" className="btn" onClick={() => setScreen({ kind: "add" })}>Add to your site</button>}
          {screen.kind === "site" ? project ? <button type="button" className="btn btn-quiet" disabled={busy} onClick={project.back}>Back to Site</button> : <a className="btn btn-quiet" href={href({ name: "lab" })}>Lab</a> : <button type="button" className="btn btn-quiet" onClick={() => setScreen({ kind: "site" })}>Your site</button>}
        </div>
        <p className="t-small lab-note">{project ? "Changes are saved here. Preview and publish them from the project's Site page." : "Nothing is public until you switch it on and press Publish."}</p>
      </header>
      {view.risk && <p className="panel lab-error" role="alert">{view.risk}</p>}
      {project && "draft" in view && view.draft === true && <div className="panel row row-wrap">
        <span className="t-small grow">Use the repository version to discard the changes made here.</span>
        <button type="button" className="btn" disabled={busy} onClick={() => void resetPieces()}>Use repository version</button>
      </div>}
      {view.publicAddress && <p className="panel"><a href={view.publicAddress} target="_blank" rel="noopener noreferrer">Open your public site</a></p>}
      {(did.length > 0 || error || undo) && (
        <div className="panel row site-said" role="status">
          <ul className="t-small lab-did grow">
            {did.map((line, i) => <li key={i}>{line}</li>)}
            {error && <li className="lab-error">{error}</li>}
          </ul>
          {undo && <button type="button" className="btn" disabled={editing} onClick={() => void change(undo)}>Undo</button>}
        </div>
      )}
      {screen.kind === "arrange" && <Arrange view={view} pageId={screen.page} busy={editing} change={change} undo={undo} words={words} setWords={setWords} />}
      {screen.kind === "add" && <AddScreen view={view} busy={busy} change={change} />}
      {screen.kind === "site" && <Pages pages={view.pages} busy={editing} change={change} arrange={(page) => setScreen({ kind: "arrange", page })} />}
      {screen.kind === "site" && <SitePlays view={view} busy={editing} change={change} />}
      {screen.kind === "site" && (
        <section className="panel stack lab-list" aria-labelledby="site-pieces-head">
          <h2 className="t-heading" id="site-pieces-head">{project ? "Pieces" : "Experiments"}</h2>
          <ul className="stack lab-rows">
            {view.pieces.filter((p) => project || p.kind === "experiment").map((p) => <PieceRow key={p.id} piece={p} busy={editing} change={change} pictures={!project} />)}
          </ul>
        </section>
      )}
      {!project && screen.kind === "site" && view.pieces.some((p) => p.kind === "borrowed") && (
        <section className="panel stack lab-list" aria-labelledby="site-borrowed-head">
          <h2 className="t-heading" id="site-borrowed-head">Borrowed from other sites</h2>
          <ul className="stack lab-rows">{view.pieces.filter((p) => p.kind === "borrowed").map((p) => <BorrowedRow key={p.id} piece={p} busy={busy} change={change} />)}</ul>
        </section>
      )}
      {review ? (
        <section className="panel stack" aria-labelledby="site-confirm-head">
          <h2 className="t-heading" id="site-confirm-head" ref={reviewHeading} tabIndex={-1}>Publish to {review.address}</h2>
          {review.legacy.map((line) => <p key={line}>{line}</p>)}
          <PreviewPanel preview={review.preview} />
          <div className="row">
            <button type="button" className="btn" onClick={() => { setPreview(review.preview); setReview(null); }}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={(event) => { if (event.nativeEvent.isTrusted) void confirmPublish(); }}>Confirm Publish</button>
          </div>
        </section>
      ) : preview && <PreviewPanel preview={preview} />}
      {!view.publicAddress && client.reviewPublish && !review && (
        <section className="panel stack">
          {screen.kind === "site" && <ConnectCloudflare name={view.siteName} />}
          <label className="stack">
            Public site address
            <input type="url" className="field" value={address} disabled={busy} onChange={(event) => setAddress(event.target.value)} />
            <span className="t-small">Use your workers.dev address or a domain already on your Cloudflare account.</span>
          </label>
        </section>
      )}
      {!project && <div className="panel row site-bar">
        <span className="grow" role="status">{sending ? "Sending your site and checking it is live…" : view.pending === 0 ? "There are no site settings waiting to go up." : `${view.pending} ${view.pending === 1 ? "change" : "changes"} only you can see`}</span>
        <button type="button" className="btn" disabled={busy} onClick={() => void makePreview()}>Preview</button>
        <button type="button" className="btn btn-primary" disabled={busy || !!review || !client.reviewPublish || !!view.risk} onClick={(event) => { if (event.nativeEvent.isTrusted) void reviewPublish(); }}>Publish</button>
      </div>}
    </div>
  );
}

/** What a first Publish needs, for someone who has never used Cloudflare. */
function ConnectCloudflare({ name = "<your Lab's name>" }: { name?: string }) {
  return (
    <details className="site-connect">
      <summary>First time? Connect Cloudflare</summary>
      <p className="t-small lab-note">Your site is hosted by Cloudflare, in your own account. Its free plan is enough to start. You do this once.</p>
      <ol className="stack">
        <li>Make a free account at <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener noreferrer">cloudflare.com</a>.</li>
        <li>On the computer that runs Arcadia, open a new Terminal window and install Cloudflare's tool: <code>mise exec node@22 -- npm install -g --prefix ~/.local wrangler</code>. If Terminal can't find mise, Arcadia was set up without its installer: leave out <code>mise exec node@22 --</code> in both commands.</li>
        <li>Then sign in with <code>mise exec node@22 -- ~/.local/bin/wrangler login</code> and press Allow in the browser page it opens.</li>
        <li>In Cloudflare, open Workers &amp; Pages and find Your subdomain. If there isn't one yet, Cloudflare asks you to choose it there. Your site's address is <code>{`https://${name}.<your subdomain>.workers.dev`}</code>, with your own subdomain in it. Type it below, then press Publish.</li>
      </ol>
    </details>
  );
}

export function SitePlays({ view, busy, change }: { view: Pick<LabSiteView, "plays" | "pieces" | "publicAddress" | "hot">; busy: boolean; change: Change }) {
  const byPiece = new Map<string, SitePlayCount[]>();
  for (const row of Array.isArray(view.plays) ? view.plays : []) {
    const rows = byPiece.get(row.piece) ?? [];
    rows.push(row);
    byPiece.set(row.piece, rows);
  }
  const counts = (plays: number, seconds: number, fresh = 0) =>
    `${plays} ${plays === 1 ? "play" : "plays"}, ${fresh ? `${fresh} new ${fresh === 1 ? "player" : "players"}, ` : ""}${(seconds / 60).toLocaleString(undefined, { maximumFractionDigits: 1 })} minutes`;
  return (
    <section className="panel stack lab-list" aria-labelledby="site-plays-head">
      <h2 className="t-heading" id="site-plays-head">Plays this week</h2>
      <p className="t-small lab-note">Approximate plays and minutes since Monday (UTC). A new player is a browser that hadn't played the piece before.</p>
      {view.plays === "publish" ? <p>Play counts start after you publish an update.</p> :
        view.plays === "own-worker" ? <p>This site's Worker manages its own play counts.</p> :
        view.plays === null ? <p>Couldn't read this week's plays.</p> :
        view.plays === undefined && view.publicAddress ? <p>Reopen Your site to read this week's plays.</p> :
        !byPiece.size ? <p>No plays this week.</p> :
        <ul className="stack">
          {[...byPiece].map(([piece, rows]) => (
            <li key={piece}>
              <strong>{view.pieces.find((entry) => entry.id === piece)?.title ?? piece}</strong>
              <p>{counts(rows.reduce((total, row) => total + row.plays, 0), rows.reduce((total, row) => total + row.seconds, 0), rows.reduce((total, row) => total + row.newcomers, 0))}</p>
              <ul>{rows.map((row) => <li key={row.host}>{row.host === "unknown" ? "Unknown site" : row.host} · {counts(row.plays, row.seconds, row.newcomers)}</li>)}</ul>
            </li>
          ))}
        </ul>}
      <Switch on={view.hot} label="Show visitors what's hot" shown busy={busy} onFlip={() => void change({ op: "hot", hot: !view.hot })} />
      <p className="t-small lab-note">Visitors see "Hot now" and a piece's numbers once it has 20 plays in 7 days.</p>
    </section>
  );
}

function PreviewPanel({ preview }: { preview: SitePreview }) {
  return (
    <section className="panel stack lab-list" aria-labelledby="site-preview-head">
      <h2 className="t-heading" id="site-preview-head">What will change</h2>
      {!preview.changes.live && <p className="t-small lab-note">Nothing was published from here yet, so all of it goes up.</p>}
      <ul className="t-small lab-did">
        {changeLines(preview.changes).map((line, i) => <li key={i}>{line}</li>)}
      </ul>
      {preview.href && (
        <p className="row">
          <a className="btn btn-primary" href={preview.href} target="_blank" rel="noopener noreferrer">Open the preview</a>
          <span className="t-small lab-note grow">Only you can open it. Saves there last only while the page is open.</span>
        </p>
      )}
      {preview.left.length > 0 && (
        <ul className="t-small lab-did" aria-label="Left out">
          {preview.left.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      )}
    </section>
  );
}

function Pages({ pages, busy, change, arrange }: { pages: SitePage[]; busy: boolean; change: Change; arrange: (page: string) => void }) {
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
            {open === p.id && <PageEdit page={p} last={pages.length === 1} busy={busy} change={change} arrange={() => arrange(p.id)} />}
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

function PageEdit({ page, last, busy, change, arrange }: { page: SitePage; last: boolean; busy: boolean; change: Change; arrange: () => void }) {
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
      <div className="row site-links">
        <button type="button" className="btn btn-primary" onClick={arrange}>Arrange this page</button>
        <button type="button" className="btn" disabled={busy || last} onClick={() => void change({ op: "remove-page", page: page.id })}>Take this page off</button>
      </div>
    </div>
  );
}

function UsePicture({ piece, busy, change }: { piece: string; busy: boolean; change: Change }) {
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await change({ op: "cover", piece, picture: (await holdPicture(file)).id }).catch(() => undefined);
  };
  return (
    <label className="btn">
      Use my picture
      <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={(e) => void pick(e)} />
    </label>
  );
}

function PieceRow({ piece: p, busy, change, pictures }: { piece: SitePiece; busy: boolean; change: Change; pictures: boolean }) {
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
          {p.kind !== "borrowed" && <Switch on={p.embed} label="Others can put it on their sites" shown busy={busy} onFlip={() => void change({ op: "embed", piece: p.id, embed: !p.embed })} />}
          {p.kind === "experiment" && <p className="t-small lab-note">Plays show here once it has been published.</p>}
          {pictures && p.kind === "experiment" && (
            <div className="row site-links">
              <button type="button" className="btn" disabled={busy} onClick={() => void change({ op: "capture", piece: p.id })}>Take a new picture</button>
              <UsePicture piece={p.id} busy={busy} change={change} />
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

/** The look's colours the page is drawn in (410-back-lab-velocity.css reads them). */
const LOOK_VARS = { paper: "--l-paper", accent: "--l-accent", tile: "--l-tile", tileInk: "--l-tile-ink", drawn: "--l-drawn", drawnInk: "--l-drawn-ink" } as const;
const SIZE_NAME: Record<SiteSize, string> = { small: "Small", medium: "Medium", large: "Large" };
const newestFirst = (a: SitePiece, b: SitePiece) => (b.date ?? "").localeCompare(a.date ?? "");

/** The page as visitors see it, in the site's look: tap a piece for what its layout lets change. */
export function Arrange({ view, pageId, busy, change, undo, words, setWords }: { view: LabSiteView; pageId: string; busy: boolean; change: Change; undo: SiteChange | null; words: string; setWords: (w: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const page = view.pages.find((p) => p.id === pageId);
  if (!page) return <p className="panel lab-note">That page is gone.</p>;
  const offers = LAYOUT_OFFERS[page.layout];
  const byId = new Map(view.pieces.map((p) => [p.id, p]));
  // A hidden piece keeps its place and isn't drawn; the feed is newest first whatever the places say.
  const drawn = page.places.filter((p) => byId.get(p.piece)?.shown);
  const order = page.layout === "feed" ? [...drawn].sort((a, b) => newestFirst(byId.get(a.piece)!, byId.get(b.piece)!)) : drawn;
  const at = drawn.findIndex((p) => p.piece === picked);
  const place = (places: SitePlace[]) => change({ op: "arrange", page: page.id, places });
  const move = (by: -1 | 1) => {
    const [a, b] = [page.places.indexOf(drawn[at]), page.places.indexOf(drawn[at + by])];
    const next = [...page.places];
    [next[a], next[b]] = [next[b], next[a]];
    void place(next);
  };
  const look = view.look;
  const unplaced = view.pieces.filter((p) => p.shown && !page.places.some((q) => q.piece === p.id));
  return (
    <>
      <section className="panel stack" aria-labelledby="arrange-head">
        <h2 className="t-heading" id="arrange-head">{page.title === LAYOUT_NAME[page.layout] ? page.title : `${page.title} · ${LAYOUT_NAME[page.layout]}`}</h2>
        <div className="arrange-page" data-layout={page.layout} data-scheme={look.scheme} style={Object.fromEntries(Object.entries(LOOK_VARS).map(([k, v]) => [v, look.colors[k as keyof typeof LOOK_VARS]]))}>
          {order.map((p, i) => {
            const piece = byId.get(p.piece)!;
            const size = page.layout === "gallery" ? (i === 0 ? "large" : "small") : page.layout === "feed" ? "medium" : p.size;
            return (
              <button key={p.piece} type="button" className={`arrange-piece size-${size}`} aria-pressed={picked === p.piece} aria-label={`${piece.title}${offers.sizes ? `, ${p.size}` : ""}, ${i + 1} of ${order.length}`} onClick={() => setPicked(picked === p.piece ? null : p.piece)}>
                {piece.cover ? <img src={piece.cover} alt="" /> : <span className="arrange-drawn" aria-hidden="true">{piece.title}</span>}
                <strong>{piece.title}</strong>
                {(piece.line || piece.date) && <span className="arrange-line">{piece.kind === "post" ? piece.date : piece.line}</span>}
                {page.layout === "feed" && piece.words && <span className="arrange-line">{piece.words.slice(0, 200)}</span>}
              </button>
            );
          })}
        </div>
        <div className="row site-links" role="toolbar" aria-label={at >= 0 ? `Change ${byId.get(drawn[at].piece)!.title}` : "Tap a piece to change it"}>
          {offers.sizes && SITE_SIZES.map((size) => (
            <button key={size} type="button" className="btn" aria-pressed={at >= 0 && drawn[at].size === size} disabled={busy || at < 0} onClick={() => void place(page.places.map((p) => (p.piece === picked ? { ...p, size } : p)))}>{SIZE_NAME[size]}</button>
          ))}
          {offers.order && <button type="button" className="btn" disabled={busy || at <= 0} onClick={() => move(-1)}>Earlier</button>}
          {offers.order && <button type="button" className="btn" disabled={busy || at < 0 || at >= drawn.length - 1} onClick={() => move(1)}>Later</button>}
          <button type="button" className="btn" disabled={busy || at < 0} onClick={() => void place(page.places.filter((p) => p.piece !== picked)).then((ok) => ok && setPicked(null))}>Take off</button>
          <button type="button" className="btn" disabled={busy || !undo} onClick={() => undo && void change(undo)}>Undo</button>
        </div>
        {page.layout === "feed" && <p className="t-small lab-note">A feed shows the newest first, all one size.</p>}
        {unplaced.length > 0 && (
          <ul className="stack lab-rows" aria-label="Shown pieces not on this page">
            {unplaced.map((p) => (
              <li key={p.id} className="row">
                <span className="grow">{p.title}</span>
                <button type="button" className="btn" disabled={busy} onClick={() => void place([...page.places, { piece: p.id, size: "small" }])}>Put on this page</button>
              </li>
            ))}
          </ul>
        )}
        <div className="stack" role="group" aria-label="Look">
          <span className="t-label">Look</span>
          <span className="seg site-seg">
            {[...view.looks, ...(look.made ? [{ name: look.name, label: look.label }] : [])].map((l) => (
              <button key={l.name} type="button" aria-pressed={look.name === l.name} disabled={busy || look.name === l.name} onClick={() => void change({ op: "arrange", look: l.name })}>{l.label}</button>
            ))}
          </span>
        </div>
      </section>
      <form className="panel stack" onSubmit={(e) => (e.preventDefault(), words.trim() && void change({ op: "ask", page: page.id, words: words.trim() }).then((ok) => ok && setWords("")))}>
        <label className="stack">
          <span className="t-label">Or say what you want</span>
          <textarea className="field" rows={3} maxLength={4000} value={words} onChange={(e) => setWords(e.target.value)} placeholder="Put the kite game first and make it big; a warm sunset look" />
        </label>
        {!view.iris && <p className="t-small lab-note">Iris isn't on this host, so your words wait here; tapping still works.</p>}
        <div className="row">
          <button type="submit" className="btn" disabled={busy || !words.trim()}>Ask Iris</button>
        </div>
      </form>
    </>
  );
}

/** One box for an https: address or a written post; then links, posts newest first, and the Lab's hidden experiments. */
export function AddScreen({ view, busy, change }: { view: LabSiteView; busy: boolean; change: Change }) {
  const [box, setBox] = useState("");
  const [title, setTitle] = useState("");
  const [found, setFound] = useState<{ at: string; site: BorrowableSite } | null>(null);
  // The box can't change while its address is being read, so what comes back is always about what it shows.
  const [reading, setReading] = useState(false);
  const address = /^https:\/\/\S+$/.test(box.trim());
  const done = (ok: unknown) => ok && (setBox(""), setTitle(""), setFound(null));
  const addLink = (at: string) => void change({ op: "add-link", address: at }).then(done);
  // An address is first read as another Arcadia site. One that isn't, or whose list can't be read, is added as a
  // link, which checks the address itself.
  const submit = () => {
    if (!address) return void change({ op: "add-post", words: box.trim(), ...(title.trim() ? { title: title.trim() } : {}) }).then(done);
    const at = box.trim();
    setReading(true);
    void change({ op: "read-site", address: at }).then((report) => {
      setReading(false);
      if (report && report.found) setFound({ at, site: report.found });
      else addLink(at);
    });
  };
  const links = view.pieces.filter((p) => p.kind === "link");
  const posts = view.pieces.filter((p) => p.kind === "post").sort(newestFirst);
  const hidden = view.pieces.filter((p) => p.kind === "experiment" && !p.shown);
  return (
    <>
      <form className="panel stack" onSubmit={(e) => (e.preventDefault(), box.trim() && submit())}>
        <label className="stack">
          <span className="t-label">An https: address, or a post</span>
          <textarea className="field" rows={4} maxLength={4000} value={box} readOnly={reading} onChange={(e) => (setBox(e.target.value), setFound(null))} placeholder="https://… or what you want to say" />
        </label>
        {!address && box.trim() && (
          <label className="stack">
            <span className="t-label">Its title (optional)</span>
            <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoComplete="off" />
          </label>
        )}
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy || !box.trim()}>{address ? "Add" : "Add the post"}</button>
        </div>
      </form>
      {found && <BorrowList site={found.site} busy={busy} borrow={(piece) => void change({ op: "borrow", address: found.site.address, piece }).then(done)} asLink={() => addLink(found.at)} />}
      {links.length > 0 && (
        <section className="panel stack lab-list" aria-labelledby="site-links-head">
          <h2 className="t-heading" id="site-links-head">Links</h2>
          <ul className="stack lab-rows">{links.map((p) => <LinkRow key={`${p.id} ${p.title} ${p.line}`} piece={p} busy={busy} change={change} />)}</ul>
        </section>
      )}
      {posts.length > 0 && (
        <section className="panel stack lab-list" aria-labelledby="site-posts-head">
          <h2 className="t-heading" id="site-posts-head">Posts, newest first</h2>
          <ul className="stack lab-rows">{posts.map((p) => <PostRow key={`${p.id} ${p.words}`} piece={p} busy={busy} change={change} />)}</ul>
        </section>
      )}
      <section className="panel stack lab-list" aria-labelledby="site-hidden-head">
        <h2 className="t-heading" id="site-hidden-head">The Lab's hidden experiments</h2>
        {hidden.length === 0 && <p className="t-small lab-note">Every experiment is on your site.</p>}
        <ul className="stack lab-rows">
          {hidden.map((p) => (
            <li key={p.id} className="panel-sunken row lab-row">
              <span className="grow lab-title">{p.title}</span>
              <button type="button" className="btn" disabled={busy} aria-label={`Add ${p.title}`} onClick={() => void change({ op: "show", piece: p.id, shown: true })}>Add</button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function LinkRow({ piece: p, busy, change }: { piece: SitePiece; busy: boolean; change: Change }) {
  const [title, setTitle] = useState(p.title);
  const [line, setLine] = useState(p.line ?? "");
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row site-piece">
        {p.cover ? <img className="site-cover" src={p.cover} alt="" /> : <span className="site-cover site-card" aria-hidden="true">{p.title}</span>}
        <a className="grow lab-title" href={p.address ?? undefined} target="_blank" rel="noopener noreferrer">{p.address}</a>
      </div>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), title.trim() && void change({ op: "edit-piece", piece: p.id, title: title.trim(), line: line.trim() }))}>
        <label className="stack"><span className="t-label">Name</span><input className="field" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} autoComplete="off" /></label>
        <label className="stack"><span className="t-label">Line</span><input className="field" value={line} maxLength={160} onChange={(e) => setLine(e.target.value)} autoComplete="off" /></label>
        <div className="row site-links">
          <button type="submit" className="btn" disabled={busy || !title.trim() || (title.trim() === p.title && line.trim() === (p.line ?? ""))}>Save</button>
          <UsePicture piece={p.id} busy={busy} change={change} />
          <button type="button" className="btn" disabled={busy} onClick={() => void change({ op: "remove-piece", piece: p.id })}>Take off</button>
        </div>
      </form>
    </li>
  );
}

function PostRow({ piece: p, busy, change }: { piece: SitePiece; busy: boolean; change: Change }) {
  const [words, setWords] = useState(p.words ?? "");
  return (
    <li className="panel-sunken stack lab-row">
      <form className="stack" onSubmit={(e) => (e.preventDefault(), words.trim() && void change({ op: "edit-post", piece: p.id, words: words.trim(), ...(p.title !== p.date ? { title: p.title } : {}) }))}>
        <label className="stack"><span className="lab-title">{p.title}</span>{p.title !== p.date && <span className="t-small lab-note">{p.date}</span>}<textarea className="field" rows={3} maxLength={4000} value={words} onChange={(e) => setWords(e.target.value)} /></label>
        <div className="row site-links">
          <button type="submit" className="btn" disabled={busy || !words.trim() || words.trim() === p.words}>Save</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void change({ op: "remove-piece", piece: p.id })}>Take off</button>
        </div>
      </form>
    </li>
  );
}

/** Another Arcadia site's pieces, after what borrowing means; every word from that site is shown as plain text. */
export function BorrowList({ site, busy, borrow, asLink }: { site: BorrowableSite; busy: boolean; borrow: (piece: string) => void; asLink: () => void }) {
  return (
    <section className="panel stack lab-list" aria-labelledby="site-borrow-head">
      <h2 className="t-heading" id="site-borrow-head">{site.name}, by {site.maker}</h2>
      <p className="t-small" role="note">{borrowNotice(site)}</p>
      {site.pieces.length === 0 && <p className="t-small lab-note">It offers no pieces for other sites just now.</p>}
      <ul className="stack lab-rows">
        {site.pieces.map((p) => (
          <li key={p.id} className="panel-sunken row lab-row">
            <span className="stack grow site-words">
              <span className="lab-title">{p.title}</span>
              {p.line && <span className="t-small lab-note">{p.line}</span>}
            </span>
            <button type="button" className="btn" disabled={busy} aria-label={`Add ${p.title} by ${site.maker}`} onClick={() => borrow(p.id)}>Add</button>
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={asLink}>Add it as a link instead</button>
      </div>
    </section>
  );
}

/** A borrowed piece: who made it and where it runs, a switch to hide it in one tap, and Take off. */
export function BorrowedRow({ piece: p, busy, change }: { piece: SitePiece; busy: boolean; change: Change }) {
  const host = (p.address && URL.canParse(p.address) && new URL(p.address).host) || "its maker's site";
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row site-piece">
        <span className="site-cover site-card" aria-hidden="true">{p.title}</span>
        <span className="stack grow site-words">
          <span className="lab-title">{p.title}</span>
          <span className="t-small lab-note">By {p.maker ?? host}, running from {host}. {STATUS[p.status]}</span>
        </span>
        <Switch on={p.shown} label={`${p.title} on your site`} busy={busy} onFlip={() => void change({ op: "show", piece: p.id, shown: !p.shown })} />
      </div>
      <div className="row site-links">
        <button type="button" className="btn" disabled={busy} onClick={() => void change({ op: "remove-piece", piece: p.id })}>Take off</button>
      </div>
    </li>
  );
}
