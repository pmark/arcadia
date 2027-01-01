/**
 * A Project's Site, one of its views (#/p/<slug>/site): set the site up once in guided steps. From then on the
 * host builds the newest merge by itself, and this page says how far behind the live site is, opens that build
 * and publishes exactly it with your own press. The settings stay folded away. After a Publish it says whether
 * the new version answers at its address, or that the old one was put back.
 */
import { useEffect, useRef, useState } from "react";
import { shortSha, type ProjectSiteCounting, type ProjectSiteCountingView, type ProjectSiteMust, type ProjectSitePreview, type ProjectSiteSettings, type ProjectSiteState, type ProjectSiteView } from "../contract/projectSite.ts";
import { fixtureProjectSite, httpProjectSite, type ProjectSiteClient } from "../client/projectSite.ts";
import { useOverHttp } from "../client/data.tsx";
import { Reading } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import type { Status } from "../contract/operator.ts";
import { href } from "../client/router.ts";
import { ProjectSiteEditor } from "./LabSite.tsx";

let fixture: ProjectSiteClient | null = null;

/** Common things a site must carry, offered as one tap in step 4. */
export const MUST_OFFERS: ProjectSiteMust[] = [
  { label: "Visitor counting", file: "index.html", text: "" },
  { label: "The feed", file: "feed.xml" }
];

/** How often the page reads again: soon while a build is on its way, calmly otherwise. */
const SOON_MS = 4000;
const CALM_MS = 30_000;

/** Where the site stands; a host that doesn't watch for merges only has its last preview to go by. */
function stateOf(view: ProjectSiteView): ProjectSiteState | "none" {
  if (view.latest) return view.latest.state;
  const p = view.preview;
  if (!p) return "none";
  if (view.live?.buildId === p.id) return "live";
  return p.missing.length || p.refused.length ? "refused" : p.press ? "ready" : "none";
}

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** One site's view, kept current, and the presses on it. `hold` stops the reading again while something else is open over it. */
function useSite(slug: string, given: ProjectSiteClient | undefined, hold: boolean) {
  const overHttp = useOverHttp();
  const [client] = useState<ProjectSiteClient>(() => given ?? (overHttp ? httpProjectSite() : (fixture ??= fixtureProjectSite())));
  const [view, setView] = useState<ProjectSiteView | null>(null);
  const [busy, setBusy] = useState<"save" | "preview" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  const why = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    client.open(slug).then(setView, why);
  }, [client, slug]);
  const state = !view ? null : busy === "preview" ? "building" : stateOf(view);
  const reads = !!view?.latest && !busy && !hold;
  useEffect(() => {
    if (!reads) return;
    let current = true;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") client.open(slug).then((next) => current && setView(next), () => undefined);
    }, state === "checking" || state === "behind" || state === "building" ? SOON_MS : CALM_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [client, slug, reads, state]);
  const act = async (kind: "save" | "preview" | "publish", work: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    setSaid([]);
    try {
      await work();
    } catch (e) {
      why(e);
      // A refused or failed press leaves the host's own state: read it again, so a spent press isn't offered.
      await client.open(slug).then(setView, () => undefined);
    } finally {
      setBusy(null);
    }
  };
  const again = () => void client.open(slug).then(setView, why);
  const build = () => void act("preview", async () => setView(await client.preview(slug)));
  const publish = (id: string, press: string) => void act("publish", async () => {
    const done = await client.publish(slug, id, press);
    setView(done.view);
    setSaid(done.said);
  });
  return { client, view, setView, state, busy, error, said, setSaid, act, again, build, publish };
}

function Said({ said, error }: { said: string[]; error: string | null }) {
  if (!said.length && !error) return null;
  return (
    <div className="panel" role={error ? "alert" : "status"}>
      <ul className="t-small stack">
        {said.map((line) => <li key={line}>{line}</li>)}
        {error && <li className="lab-error">{error}</li>}
      </ul>
    </div>
  );
}

/** The same card on a home screen: look at the newest version and publish it without going to the project. */
export function SiteCard({ slug, name, client: given, onPublish }: { slug: string; name: string; client?: ProjectSiteClient; /** Publish was pressed: what comes of it is said on this card, so it has to stay. */ onPublish?: () => void }) {
  const { view, state, busy, error, said, build, publish } = useSite(slug, given, false);
  const publishing = busy === "publish";
  useEffect(() => {
    if (publishing) onPublish?.();
    // Told once for each press.
  }, [publishing]);
  if (!view?.settings || !state) return error ? <p className="panel lab-error" role="alert">{error}</p> : <Reading what="the site" />;
  return (
    <section className="stack project-site" aria-label={`${name}'s site`}>
      <Now view={view} name={name} state={state} busy={busy} build={build} publish={publish} />
      <Said said={said} error={error} />
    </section>
  );
}

/** A link straight to the Site view lands on it, not on what the project's page shows above it. */
function useLandHere(ready: boolean) {
  const at = useRef<HTMLElement>(null);
  useEffect(() => {
    const pane = at.current?.closest<HTMLElement>(".pane-map") ?? at.current;
    if (!ready || !pane || pane.getBoundingClientRect().top < window.innerHeight / 2) return;
    pane.scrollIntoView?.({ block: "start" });
    const landed = window.scrollY;
    // What is above may still be loading and push this down; once more, unless the operator has moved.
    const timer = setTimeout(() => window.scrollY === landed && pane.scrollIntoView?.({ block: "start" }), 800);
    return () => clearTimeout(timer);
  }, [ready]);
  return at;
}

export function ProjectSite({ slug, client: given }: { slug: string; client?: ProjectSiteClient }) {
  const [editing, setEditing] = useState(false);
  const [arranging, setArranging] = useState(false);
  const { client, view, setView, state, busy, error, said, setSaid, act, again, build, publish } = useSite(slug, given, editing || arranging);
  const at = useLandHere(!!view);
  if (!view) return error ? <p className="panel lab-error" role="alert">{error}</p> : <Reading what="the site" />;
  if (view.lab) return <a className="btn" href={href({ name: "lab", experiment: "site" })}>Your site in the Lab</a>;
  if (view.pieces && client.pieces && client.changePieces && client.resetPieces && arranging) {
    return <ProjectSiteEditor client={client} slug={slug} back={() => {
      setView({ ...view, preview: null });
      setArranging(false);
      again();
    }} />;
  }
  const address = view.settings?.address ?? view.live?.address;
  return (
    <section ref={at} className="stack project-site" aria-labelledby={`site-head-${slug}`}>
      <header className="stack">
        <h2 className="t-heading" id={`site-head-${slug}`}>Site</h2>
        {address && view.settings ? <p className="t-small"><a href={address} target="_blank" rel="noopener noreferrer">{new URL(address).host}</a></p>
          : <p className="t-small">Set it up once. After that, every merge is ready here to look at and publish.</p>}
        {view.pieces && client.pieces && <div><button type="button" className="btn" disabled={!!busy} onClick={() => setArranging(true)}>Your site</button></div>}
      </header>
      <Said said={said} error={error} />
      {editing || !view.settings ? (
        <SetUp view={view} busy={busy === "save"} cancel={view.settings ? () => setEditing(false) : null}
          save={(settings) => void act("save", async () => {
            const next = await client.save(slug, settings);
            setView(next);
            setEditing(false);
            setSaid(["Saved."]);
          })} />
      ) : (
        <>
          <Now view={view} state={state!} busy={busy} build={build} publish={publish} />
          <Settings view={view} busy={!!busy} change={() => setEditing(true)} build={build} />
        </>
      )}
    </section>
  );
}

// Waiting, not amber: amber is for cards and stopped plans that need the operator now (design/attention.ts); a version ready to publish holds nothing up.
const GLYPH: Record<ProjectSiteState | "none", Status> = { checking: "working", building: "working", behind: "working", ready: "waiting", refused: "blocked", failed: "failed", same: "done", live: "done", none: "idle" };

function headline(view: ProjectSiteView, state: ProjectSiteState | "none"): string {
  const behind = view.latest?.liveBehind;
  switch (state) {
    case "checking": return view.latest?.problem ? "Couldn't look for newer changes" : "Looking for the newest changes…";
    case "behind": return view.latest?.problem ? "Couldn't get the newest version yet" : "Building the newest version…";
    case "building": return "Building the newest version…";
    case "ready": return behind ? `${changes(behind)} ready to publish` : "The newest version is ready to publish";
    case "refused": return "The newest version can't be published yet";
    case "failed": return "The newest version didn't build";
    case "same": return "Nothing visitors see has changed";
    case "live": return "The newest version is live";
    case "none": return "No preview yet";
  }
}

/** How far the live site is from the newest merge, as its own address says. */
function liveWords({ live, latest }: ProjectSiteView): string {
  if (!live) return "Nothing published from Operator yet";
  if (latest?.liveElsewhere) {
    const how = latest.liveSha ? `${shortSha(latest.liveSha)}, published outside Operator` : latest.liveNaming ? "Published outside Operator. Working out which version it is…" : "Published outside Operator, so which version it is can't be told";
    return latest.liveBehind === null ? how : `${latest.liveBehind ? `${changes(latest.liveBehind)} behind` : "Has every change"} (${how})`;
  }
  const since = `${shortSha(live.sha)}, since ${when(live.at)}`;
  if (!latest || latest.liveBehind === null) return since;
  return `${latest.liveBehind ? `${changes(latest.liveBehind)} behind` : "Has every change"} (${since})`;
}

function previewWords({ preview, latest }: ProjectSiteView, state: ProjectSiteState | "none"): string {
  if (!preview) return state === "failed" ? "None" : state === "live" ? "Not needed" : state === "none" ? "None yet" : "On its way";
  const built = `${shortSha(preview.sha)}, built ${when(preview.builtAt)}`;
  if (!latest || latest.previewBehind === null) return built;
  return `${latest.previewBehind ? `${changes(latest.previewBehind)} behind` : "The newest"} (${built})`;
}

/** The build last opened with Look at it, by site: kept for the tab, through a card coming and going or the page loading again, so a newer build never takes its place unsaid. */
const lookedKey = (slug: string) => `arcadia-site-looked:${slug}`;
function lastLookedAt(slug: string): string | null {
  try {
    return sessionStorage.getItem(lookedKey(slug));
  } catch {
    return null;
  }
}
function keepLookedAt(slug: string, build: string): void {
  try {
    sessionStorage.setItem(lookedKey(slug), build);
  } catch {
    // Without storage it holds while the card is on screen.
  }
}

/** The whole job on one card: where the site stands, the newest version to look at, and Publish. */
function Now({ view, name, state, busy, build, publish }: { view: ProjectSiteView; /** Said first where the card stands away from its project. */ name?: string; state: ProjectSiteState | "none"; busy: string | null; build: () => void; publish: (build: string, press: string) => void }) {
  const [looked, setLooked] = useState<string | null>(() => lastLookedAt(view.project));
  const preview = view.preview;
  const { latest } = view;
  // Only the newest version is offered: an older preview is never the one to look at or publish.
  const offered = preview && (state === "ready" || state === "refused" || state === "same") ? preview : null;
  const blocked = offered ? [...offered.missing, ...offered.refused] : [];
  const seen = looked === offered?.id;
  // Previews build themselves, so one may arrive while the operator reads the last: that one needs its own look before Publish.
  const replaced = !!offered && !!looked && !seen && looked !== view.live?.buildId;
  const look = () => {
    if (!offered) return;
    keepLookedAt(view.project, offered.id);
    setLooked(offered.id);
  };
  const ready = !!offered?.press && blocked.length === 0;
  const canPublish = ready && !replaced;
  return (
    <div className="panel stack site-now">
      <h3 className="t-heading row"><StatusGlyph status={GLYPH[state]} size="sm" /><span role="status">{name && `${name}: `}{headline(view, state)}</span></h3>
      <dl className="stack t-small site-settings">
        <div><dt>Live</dt><dd>{liveWords(view)}</dd></div>
        {state !== "live" && <div><dt>Preview</dt><dd>{previewWords(view, state)}</dd></div>}
      </dl>
      {(state === "building" || (state === "behind" && !latest?.problem)) && <p className="t-small">You can leave this page. It's on your home screen when it's ready.</p>}
      {state === "same" && <p className="t-small">{latest?.liveBehind === 0 ? "Its files are already live, published outside Operator. Publish it from here to put it on record." : "The merges since the live version don't change the site, so there's nothing you need to publish."}</p>}
      {state === "failed" && latest?.why && <p className="t-small lab-error" role="alert">{latest.why}</p>}
      {blocked.length > 0 && <div role="alert" className="stack lab-error"><ul>{blocked.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {replaced && ready && <p className="t-small" role="status">A newer version was built since you looked. Look at this one to publish it.</p>}
      {latest?.problem && <p className="t-small">{latest.problem}</p>}
      <div className="row row-wrap site-actions">
        {offered && <a className={`btn${ready && !seen && state === "ready" ? " btn-primary" : ""}`} href={offered.href} target="_blank" rel="noopener noreferrer" onClick={look} onAuxClick={look} onContextMenu={look}>Look at it</a>}
        {offered && canPublish && (
          <button type="button" className={`btn${seen && state === "ready" ? " btn-primary" : ""}`} disabled={!!busy}
            onClick={(event) => { if (event.nativeEvent.isTrusted && offered.press) publish(offered.id, offered.press); }}>
            {busy === "publish" ? "Publishing and checking it is live…" : "Publish"}
          </button>
        )}
        {(state === "failed" || state === "none") && <button type="button" className="btn btn-primary" disabled={!!busy} onClick={build}>{state === "failed" ? "Try again" : "Build the newest version"}</button>}
      </div>
      {offered && <Changes preview={offered} />}
    </div>
  );
}

/** What the newest version brings, in the merges' own titles; the files are one tap further. */
function Changes({ preview }: { preview: ProjectSitePreview }) {
  const c = preview.changes;
  const files = (label: string, list: string[]) => list.length > 0 && (
    <div><strong>{label}: {list.length}</strong><ul>{list.slice(0, 50).map((f) => <li key={f}><code>{f}</code></li>)}{list.length > 50 && <li>and {list.length - 50} more</li>}</ul></div>
  );
  const tag = preview.tag;
  return (
    <div className="stack t-small site-changes">
      {c.unknown ? <p>The live site was published outside Operator, so what changed since can't be listed.</p>
        : c.commits.length > 0 && <ul>{c.commits.slice(0, 5).map((line) => <li key={line}>{line.replace(/^[0-9a-f]{7,40} /, "")}</li>)}{c.commits.length + c.more > 5 && <li>and {c.commits.length + c.more - 5} more</li>}</ul>}
      <details>
        <summary>Details</summary>
        <div className="stack">
          <p>{preview.files} {preview.files === 1 ? "file" : "files"}, built from merged main. A preview remembers nothing: what a page saves is gone when you leave it. The published site keeps it.</p>
          {files("New files", c.added)}
          {files("Changed files", c.changed)}
          {files("Files taken off", c.removed)}
          {tag && (
            <p>
              {tag.own ? `The build counts its own visits, so nothing was added.${tag.uncounted ? ` It leaves ${tag.uncounted} ${tag.uncounted === 1 ? "page" : "pages"} uncounted.` : ""}` : tag.added ? `Cloudflare's counting tag was added to ${tag.added} ${tag.added === 1 ? "page" : "pages"}; this preview leaves it out, so looking is never counted.` : "No counting tag was added."}
              {tag.skip.length > 0 && ` Left out: ${tag.skip.join(", ")}.`}
            </p>
          )}
        </div>
      </details>
    </div>
  );
}

/** Set once, so folded away. Opens by itself only when something in it needs the operator. */
function Settings({ view, busy, change, build }: { view: ProjectSiteView; busy: boolean; change: () => void; build: () => void }) {
  const s = view.settings!;
  const needs = view.counting.choice === null || view.counting.report?.state === "bad";
  return (
    <details className="panel site-setup-kept" open={needs || undefined}>
      <summary>Site settings</summary>
      <div className="stack">
        <dl className="stack t-small site-settings">
          <div><dt>Built with</dt><dd>{s.build ? <code>{s.build}</code> : "Nothing: the folder is the site"}</dd></div>
          <div><dt>Folder</dt><dd><code>{s.out}</code></dd></div>
          <div><dt>Address</dt><dd>{s.address}</dd></div>
          <div><dt>Must appear</dt><dd>{s.must.length ? s.must.map((m) => m.label).join(", ") : "Nothing listed"}</dd></div>
          {view.ownConfig && <div><dt>Cloudflare</dt><dd>Its own {view.ownConfig}, used as it is</dd></div>}
        </dl>
        <Counting counting={view.counting} />
        <div className="row row-wrap">
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={change}>Change the site's settings</button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={build}>Build the preview again</button>
        </div>
      </div>
    </details>
  );
}

/** What the Site page says about counting: the choice, what it rests on, the daily report's config and the one prepared step. */
function Counting({ counting }: { counting: ProjectSiteCountingView }) {
  return (
    <div className="stack t-small site-counting" aria-label="Visitor counting">
      <p><strong>{counting.label}.</strong> {counting.words}</p>
      {counting.report && <p className={counting.report.state === "bad" ? "lab-error" : undefined}>{counting.report.words}</p>}
      {counting.choice === "counted" && counting.step && <TagStep step={counting.step} />}
    </div>
  );
}

/** The one prepared step for a new domain's Cloudflare tag. */
function TagStep({ step }: { step: NonNullable<ProjectSiteCountingView["step"]> }) {
  return (
    <div className="stack t-small site-tag-step">
      <strong>One step for its Cloudflare tag, about {step.minutes} minutes</strong>
      <ol className="stack">
        <li>Open <a href={step.page} target="_blank" rel="noopener noreferrer">Cloudflare Web Analytics</a>.</li>
        <li>{step.access}.</li>
        <li>Then {step.keyPlace}.</li>
      </ol>
    </div>
  );
}

/** The four guided steps, filled in from what the host read in the project's checkout. */
function SetUp({ view, busy, save, cancel }: { view: ProjectSiteView; busy: boolean; save: (s: ProjectSiteSettings) => void; cancel: (() => void) | null }) {
  const from = view.settings ?? { build: view.guess.build, out: view.guess.out, address: view.guess.address, must: [] };
  const [build, setBuild] = useState(from.build);
  const [out, setOut] = useState(from.out);
  const [address, setAddress] = useState(from.address);
  const [worker, setWorker] = useState(view.settings?.worker ?? "");
  const [must, setMust] = useState<ProjectSiteMust[]>(from.must);
  const had = view.settings?.counting;
  const g = view.counting.guess;
  const [choice, setChoice] = useState<ProjectSiteCounting["choice"] | "">(had?.choice ?? "");
  const [where, setWhere] = useState(had?.where ?? "");
  const [reason, setReason] = useState(had?.reason ?? "");
  const [hosts, setHosts] = useState((had?.hosts ?? g.hosts).join(" "));
  const [token, setToken] = useState(had?.token ?? g.token ?? "");
  const [siteTag, setSiteTag] = useState(had?.siteTag ?? g.siteTag ?? "");
  const [skip, setSkip] = useState((had?.skip ?? []).join(" "));
  const [config, setConfig] = useState(had?.config ?? g.config ?? "");
  const [key, setKey] = useState(had?.key ?? "");
  const words = (text: string) => text.split(/[\s,]+/).map((w) => w.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
  const counting = (): ProjectSiteCounting | undefined => {
    if (!choice) return undefined;
    const kept = { ...(config.trim() ? { config: config.trim() } : {}), ...(words(skip).length ? { skip: words(skip) } : {}) };
    if (choice === "counted-elsewhere") return { choice, where: where.trim(), ...kept };
    if (choice === "not-counted") return { choice, reason: reason.trim(), ...kept };
    return {
      choice, ...kept, hosts: words(hosts.toLowerCase()),
      ...(token.trim() ? { token: token.trim().toLowerCase() } : {}), ...(siteTag.trim() ? { siteTag: siteTag.trim().toLowerCase() } : {}), ...(key.trim() ? { key: key.trim() } : {})
    };
  };
  const setOne = (i: number, patch: Partial<ProjectSiteMust>) => setMust(must.map((m, at) => (at === i ? { ...m, ...patch } : m)));
  return (
    <form className="panel stack site-setup" onSubmit={(event) => {
      event.preventDefault();
      const count = counting();
      save({ build, out, address, ...(worker.trim() ? { worker: worker.trim() } : {}), must: must.map((m) => ({ label: m.label, file: m.file, ...(m.text ? { text: m.text } : {}) })), ...(count ? { counting: count } : {}) });
    }}>
      <h3 className="t-heading">Set up this project's site</h3>
      {view.ownConfig && <p className="t-small">This site has its own Cloudflare config, {view.ownConfig}. Publish uses it as it is and never writes over it.</p>}
      <ol className="stack site-steps">
        <li className="stack">
          <label className="stack">1. How it's built
            <input className="field" value={build} disabled={busy} onChange={(e) => setBuild(e.target.value)} placeholder="npm ci && npm run build" />
          </label>
          <span className="t-small">Run in a clean copy of merged main on this host. Leave it empty when the folder is already the site.</span>
        </li>
        <li className="stack">
          <label className="stack">2. The folder that holds the result
            <input className="field" value={out} disabled={busy} onChange={(e) => setOut(e.target.value)} placeholder="dist" />
          </label>
        </li>
        <li className="stack">
          <label className="stack">3. Its address
            <input className="field" type="url" value={address} disabled={busy} onChange={(e) => setAddress(e.target.value)} placeholder="https://example.com/" />
          </label>
          <span className="t-small">A domain on your Cloudflare account, or your workers.dev address.</span>
        </li>
        <li className="stack">
          <span>4. What must appear in it</span>
          <span className="t-small">Publish is refused, and says what, when one is missing.</span>
          {must.map((m, i) => (
            <fieldset key={i} className="stack site-must">
              <legend className="sr-only">{m.label || `Thing ${i + 1}`}</legend>
              <label className="stack">What it is<input className="field" value={m.label} disabled={busy} onChange={(e) => setOne(i, { label: e.target.value })} /></label>
              <label className="stack">In the file<input className="field" value={m.file} disabled={busy} onChange={(e) => setOne(i, { file: e.target.value })} /></label>
              <label className="stack">Containing (optional)<input className="field" value={m.text ?? ""} disabled={busy} onChange={(e) => setOne(i, { text: e.target.value })} placeholder="the counting script's address" /></label>
              <div className="row"><button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setMust(must.filter((_, at) => at !== i))}>Remove {m.label || "this"}</button></div>
            </fieldset>
          ))}
          <div className="row row-wrap site-offers">
            {MUST_OFFERS.filter((offer) => !must.some((m) => m.label === offer.label)).map((offer) => (
              <button key={offer.label} type="button" className="btn" disabled={busy} onClick={() => setMust([...must, { ...offer }])}>Add {offer.label.toLowerCase()}</button>
            ))}
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setMust([...must, { label: "", file: "index.html" }])}>Add something else</button>
          </div>
        </li>
        <li className="stack">
          <fieldset className="stack site-count-choice">
            <legend>5. Are its visits counted?</legend>
            <span className="t-small">Publish waits for this. Counted means the daily report counts it, from its first Publish.</span>
            {([["counted", "Counted, in the daily report"], ["counted-elsewhere", "Counted elsewhere"], ["not-counted", "Not counted"]] as const).map(([value, label]) => (
              <label key={value} className="row"><input type="radio" name="site-count" value={value} required checked={choice === value} disabled={busy} onChange={() => {
                setChoice(value);
                // The address filter starts as the site's own host.
                if (value === "counted" && !hosts.trim()) {
                  try {
                    setHosts(new URL(address).hostname);
                  } catch {
                    // No address yet.
                  }
                }
              }} /> {label}</label>
            ))}
          </fieldset>
          {choice === "counted-elsewhere" && <label className="stack">Where it is counted<input className="field" value={where} required maxLength={200} disabled={busy} onChange={(e) => setWhere(e.target.value)} placeholder="its own analytics, in the client's account" /></label>}
          {choice === "not-counted" && <label className="stack">Why not<input className="field" value={reason} required maxLength={300} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="the site promises no tracking" /></label>}
          {choice === "counted" && (
            <>
              <label className="stack">Its address filter<input className="field" value={hosts} required disabled={busy} onChange={(e) => setHosts(e.target.value)} placeholder="example.com www.example.com" /></label>
              <span className="t-small">The hosts whose visits are this site's. Sites that share a Cloudflare tag each need their own.</span>
              <label className="stack">Cloudflare's public token<input className="field" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} placeholder="32 letters and digits" autoComplete="off" spellCheck={false} /></label>
              <span className="t-small">When the build has no counting of its own, Preview adds Cloudflare's tag with it. A site that counts itself is left as it is.</span>
              <label className="stack">Web Analytics site tag<input className="field" value={siteTag} disabled={busy} onChange={(e) => setSiteTag(e.target.value)} placeholder="32 letters and digits" autoComplete="off" spellCheck={false} /></label>
              {view.counting.step && !(token.trim() && siteTag.trim()) && <TagStep step={view.counting.step} />}
            </>
          )}
          {choice && (
            <details>
              <summary className="t-small">Folders left out, and the daily report</summary>
              <label className="stack t-small">Folders left out of counting<input className="field" value={skip} disabled={busy} onChange={(e) => setSkip(e.target.value)} placeholder="games" /></label>
              <label className="stack t-small">The daily report's config on this host<input className="field" value={config} disabled={busy} onChange={(e) => setConfig(e.target.value)} placeholder="/Users/you/Library/Application Support/site-analytics/sites.json" /></label>
              <span className="t-small">A counted site is written into it; its account, email, key name and your own entries stay as they are.</span>
              {choice === "counted" && <label className="stack t-small">Its key in the daily report<input className="field" value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} placeholder={view.project} /></label>}
            </details>
          )}
        </li>
      </ol>
      <details>
        <summary className="t-small">Cloudflare Worker name</summary>
        <label className="stack t-small">Leave empty to use {view.ownConfig ? `the name in ${view.ownConfig}` : `“${view.guess.worker}”`}. Name it when this site already has a Worker of its own.
          <input className="field" value={worker} disabled={busy} onChange={(e) => setWorker(e.target.value)} placeholder={view.guess.worker} />
        </label>
      </details>
      {view.guess.notes.length > 0 && !view.settings && <ul className="t-small stack">{view.guess.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="row">
        {cancel && <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
