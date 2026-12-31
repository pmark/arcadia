/**
 * A Project's Site, one of its views (#/p/<slug>/site): set the site up once in four guided steps, Preview
 * merged main built in a clean copy on the host, and Publish that exact preview with your own press. After
 * a Publish it says whether the new version answers at its address, or that the old one was put back.
 */
import { useEffect, useState } from "react";
import { shortSha, type ProjectSiteCounting, type ProjectSiteCountingView, type ProjectSiteMust, type ProjectSitePreview, type ProjectSiteSettings, type ProjectSiteView } from "../contract/projectSite.ts";
import { fixtureProjectSite, httpProjectSite, type ProjectSiteClient } from "../client/projectSite.ts";
import { useOverHttp } from "../client/data.tsx";
import { Reading } from "../components/Reading.tsx";
import { href } from "../client/router.ts";
import { ProjectSiteEditor } from "./LabSite.tsx";

let fixture: ProjectSiteClient | null = null;

/** Common things a site must carry, offered as one tap in step 4. */
export const MUST_OFFERS: ProjectSiteMust[] = [
  { label: "Visitor counting", file: "index.html", text: "" },
  { label: "The feed", file: "feed.xml" }
];

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function ProjectSite({ slug, client: given }: { slug: string; client?: ProjectSiteClient }) {
  const overHttp = useOverHttp();
  const [client] = useState<ProjectSiteClient>(() => given ?? (overHttp ? httpProjectSite() : (fixture ??= fixtureProjectSite())));
  const [view, setView] = useState<ProjectSiteView | null>(null);
  const [editing, setEditing] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [busy, setBusy] = useState<"save" | "preview" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  const why = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    client.open(slug).then((v) => (setView(v), setEditing(!v.settings)), why);
  }, [client, slug]);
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
  if (!view) return error ? <p className="panel lab-error" role="alert">{error}</p> : <Reading what="the site" />;
  if (view.lab) return <a className="btn" href={href({ name: "lab", experiment: "site" })}>Your site in the Lab</a>;
  if (view.pieces && client.pieces && client.changePieces && client.resetPieces && arranging) {
    return <ProjectSiteEditor client={client} slug={slug} back={() => {
      setView({ ...view, preview: null });
      setArranging(false);
      void client.open(slug).then(setView, why);
    }} />;
  }
  const live = view.live;
  return (
    <section className="stack project-site" aria-labelledby={`site-head-${slug}`}>
      <header className="stack">
        <h2 className="t-heading" id={`site-head-${slug}`}>Site</h2>
        <p className="t-small">
          {live ? (
            <>Live: {shortSha(live.sha)} since {when(live.at)} at <a href={live.address} target="_blank" rel="noopener noreferrer">{new URL(live.address).host}</a>.</>
          ) : view.settings ? "Not published from Operator yet." : "Nothing goes public until you preview it and press Publish on that version."}
        </p>
        {view.pieces && client.pieces && <div><button type="button" className="btn" disabled={!!busy} onClick={() => setArranging(true)}>Your site</button></div>}
      </header>
      {(said.length > 0 || error) && (
        <div className="panel" role={error ? "alert" : "status"}>
          <ul className="t-small stack">
            {said.map((line) => <li key={line}>{line}</li>)}
            {error && <li className="lab-error">{error}</li>}
          </ul>
        </div>
      )}
      {editing || !view.settings ? (
        <SetUp view={view} busy={busy === "save"} cancel={view.settings ? () => setEditing(false) : null}
          save={(settings) => void act("save", async () => {
            const next = await client.save(slug, settings);
            setView(next);
            setEditing(false);
            setSaid(["Saved in this host's settings. Preview builds merged main with them."]);
          })} />
      ) : (
        <Settings view={view} change={() => setEditing(true)} />
      )}
      {view.settings && !editing && (
        <div className="row row-wrap site-actions">
          <button type="button" className="btn" disabled={!!busy} onClick={() => void act("preview", async () => setView(await client.preview(slug)))}>
            {busy === "preview" ? "Building merged main…" : view.preview ? "Preview again" : "Preview"}
          </button>
        </div>
      )}
      {view.settings && !editing && view.preview && (
        <Preview preview={view.preview} live={!!live} busy={busy}
          publish={(build, press) => void act("publish", async () => {
            const done = await client.publish(slug, build, press);
            setView(done.view);
            setSaid(done.said);
          })} />
      )}
    </section>
  );
}

function Settings({ view, change }: { view: ProjectSiteView; change: () => void }) {
  const s = view.settings!;
  return (
    <div className="panel stack">
      <dl className="stack t-small site-settings">
        <div><dt>Built with</dt><dd>{s.build ? <code>{s.build}</code> : "Nothing: the folder is the site"}</dd></div>
        <div><dt>Folder</dt><dd><code>{s.out}</code></dd></div>
        <div><dt>Address</dt><dd>{s.address}</dd></div>
        <div><dt>Must appear</dt><dd>{s.must.length ? s.must.map((m) => m.label).join(", ") : "Nothing listed"}</dd></div>
        {view.ownConfig && <div><dt>Cloudflare</dt><dd>Its own {view.ownConfig}, used as it is</dd></div>}
      </dl>
      <Counting counting={view.counting} />
      <div className="row"><button type="button" className="btn btn-quiet" onClick={change}>Change the site's settings</button></div>
    </div>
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

function Preview({ preview, live, busy, publish }: { preview: ProjectSitePreview; live: boolean; busy: string | null; publish: (build: string, press: string) => void }) {
  const c = preview.changes;
  const files = (label: string, list: string[]) => list.length > 0 && (
    <details><summary>{label}: {list.length}</summary><ul className="t-small">{list.slice(0, 50).map((f) => <li key={f}><code>{f}</code></li>)}{list.length > 50 && <li>and {list.length - 50} more</li>}</ul></details>
  );
  return (
    <div className="panel stack site-preview" aria-labelledby={`preview-${preview.id}`}>
      <h3 className="t-heading" id={`preview-${preview.id}`}>Preview of {shortSha(preview.sha)}</h3>
      <p className="t-small">Merged main, built {when(preview.builtAt)} in a clean copy: {preview.files} {preview.files === 1 ? "file" : "files"}.</p>
      <p><a className="btn" href={preview.href} target="_blank" rel="noopener noreferrer">Open this preview</a></p>
      <p className="t-small">A preview remembers nothing: what a page saves is gone when you leave that page. The published site keeps it.</p>
      <div className="stack t-small">
        <strong>{c.first ? "What goes up: the first publish from Operator" : live ? "What changed since the live version" : "What changed"}</strong>
        {c.commits.length > 0 ? <ul>{c.commits.map((line) => <li key={line}>{line}</li>)}{c.more > 0 && <li>and {c.more} more commits</li>}</ul> : !c.first && <p>No new commits since the live version.</p>}
        {files("New files", c.added)}
        {files("Changed files", c.changed)}
        {files("Files taken off", c.removed)}
      </div>
      {preview.tag && (
        <p className="t-small">
          {preview.tag.own ? `The build counts its own visits, so nothing was added.${preview.tag.uncounted ? ` It leaves ${preview.tag.uncounted} ${preview.tag.uncounted === 1 ? "page" : "pages"} uncounted.` : ""}` : preview.tag.added ? `Cloudflare's counting tag was added to ${preview.tag.added} ${preview.tag.added === 1 ? "page" : "pages"}; this preview leaves it out, so looking is never counted.` : "No counting tag was added."}
          {preview.tag.skip.length > 0 && ` Left out: ${preview.tag.skip.join(", ")}.`}
        </p>
      )}
      {(preview.missing.length > 0 || preview.refused.length > 0) && (
        <div role="alert" className="stack lab-error">
          <strong>{preview.missing.length ? "Publish is refused: something that must appear is missing." : "Publish is refused."}</strong>
          <ul>{[...preview.missing, ...preview.refused].map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={!!busy || !preview.press || preview.missing.length > 0 || preview.refused.length > 0}
          onClick={(event) => { if (event.nativeEvent.isTrusted && preview.press) publish(preview.id, preview.press); }}>
          {busy === "publish" ? "Publishing and checking it is live…" : `Publish ${shortSha(preview.sha)}`}
        </button>
      </div>
      {!preview.press && preview.missing.length === 0 && preview.refused.length === 0 && <p className="t-small">This preview's press was used. Preview again to publish a version.</p>}
    </div>
  );
}
