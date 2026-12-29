import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AspirationLink, Suggestion } from "../../../../src/loop/visionTrace.ts";
import type { VisionView } from "../../../../src/loop/visions.ts";
import { useBump, useRead, useWrite } from "../client/data.tsx";
import { useRequestId } from "../client/visionRequest.ts";
import { useKeptText } from "../client/keptWords.ts";
import { href, type VisionPlace } from "../client/router.ts";
import { LANDMARKS, type LinkedMilestone, type ReviewSuggestion, type VisionBoard } from "../contract/vision.ts";
import { VisionLandmarks } from "./VisionLandmarks.tsx";
import { ProductRecoveries } from "./ProductRecoveries.tsx";
import { TradeOffs } from "./TradeOffs.tsx";

export function Vision({ place }: { place: VisionPlace }) {
  const { project } = place;
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [connection, setConnection] = useState(0);
  const read = useRead(JSON.stringify(["vision", project, connection]), (s) => s.vision?.(project) ?? Promise.reject(new Error("Vision is unavailable on this host.")));
  const bump = useBump();
  const heading = useRef<HTMLHeadingElement>(null);
  const selection = href(place);
  useEffect(() => {
    const offline = () => setOnline(false);
    const reconnect = () => { setOnline(true); setConnection((n) => n + 1); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setConnection((n) => n + 1); };
    window.addEventListener("offline", offline);
    window.addEventListener("online", reconnect);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("pageshow", restore);
    };
  }, [bump]);
  useEffect(() => { heading.current?.focus(); }, [selection]);
  const board = online && read.state === "ready" ? read.data : null;
  const suggestion = place.suggestion && board?.synthesis.suggested.find((s) => s.id === place.suggestion);
  const isArcadia = (project === undefined || project === "arcadia") && (!place.landmark || LANDMARKS.some((id) => id === place.landmark));
  const title = place.intention ? `${place.intention} evidence` : place.suggestion ? "Synthesis suggestion"
    : place.landmark ? `${project ?? "Arcadia"} · ${place.landmark}` : project ? `${project} Vision` : "Portfolio Vision";

  return <div className="vision-page">
    <header>
      <h1 tabIndex={-1} ref={heading}>{title}</h1>
      {project !== undefined && <a className="btn" href={href({ name: "vision" })}>Portfolio Vision</a>}
      {!board && <p role="status">{online && read.state === "reading" ? "Reading Vision…" : "Vision data is unknown. Reconnect or refresh to check again."}</p>}
      {!board && online && read.state === "error" && <button className="btn" onClick={bump}>Check again</button>}
    </header>
    {!place.suggestion && <>
      {isArcadia && <VisionLandmarks evidence={board?.evidence ?? null} place={place} />}
      {place.landmark && (!isArcadia || board?.milestones.some((m) => m.project === (project ?? "arcadia") && m.milestone === place.landmark)) &&
        <LinkedMilestoneDetails board={board} project={project ?? "arcadia"} milestone={place.landmark} />}
      {board && (!place.landmark || (place.landmark === "M5" && (!place.intention || place.intention === "F10"))) &&
        <ProductRecoveries rows={board.productRecoveries} />}
      {board && (!place.landmark || (place.landmark === "M5" && (!place.intention || place.intention === "F11"))) &&
        <TradeOffs views={board.tradeOffs} project={project} />}
      {board && <Declaration key={project ?? "portfolio"} project={project} vision={board.declaration} />}
      {board && <Contributions board={board} project={project} />}
      {!!board?.followUps?.length && <section aria-labelledby="vision-follow-ups">
        <h2 id="vision-follow-ups">Open follow-ups</h2>
        <ul className="vision-list">{board.followUps.map((row) => <li key={row.key}>
          {row.intention ?? row.milestone ?? row.project} · {row.owner} · {row.next}
        </li>)}</ul>
      </section>}
    </>}
    {project === undefined && board && <section aria-labelledby="vision-synthesis">
      <h2 id="vision-synthesis">Suggested synthesis</h2>
      {place.suggestion ? suggestion ? <SuggestionDetail key={suggestion.id} suggestion={suggestion} /> : <p>Suggestion unknown</p>
        : <>
          {board.synthesis.suggested.length === 0 && <p>No suggestions recorded.</p>}
          <ul className="vision-list">{board.synthesis.suggested.map((s) => <li key={s.id}>
            <a className="btn" href={href({ name: "vision", suggestion: s.id })}>{s.kind} · {s.text} · {s.status}</a>
          </li>)}</ul>
          {board.synthesis.heldChoices.map((choice) => <p key={choice.suggestion}>{choice.choice} · {choice.text ?? choice.suggestion} · {choice.at}</p>)}
        </>}
    </section>}
  </div>;
}

function Declaration({ project, vision }: { project?: string; vision: VisionView }) {
  const words = useKeptText(`vision-statement:${project ?? "portfolio"}`);
  const [draft, setDraft] = useState<{ baseRevision: number; shareable?: boolean } | null>(null);
  const write = useWrite();
  const refresh = useBump();
  const idFor = useRequestId();
  const consent = project === undefined || vision.consent === "on";
  const changed = draft !== null && draft.baseRevision !== vision.revision;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || changed || write.busy || !consent) return;
    const input = { ...draft, text: words.text };
    const receipt = await write.run((s) => s.saveVision!(project, { ...input, requestId: idFor(input) }));
    if (receipt) { words.setText(""); setDraft(null); }
  };
  return <section aria-labelledby="vision-declaration">
    <h2 id="vision-declaration">Declared {project ? "Project" : "portfolio"} vision</h2>
    {vision.current ? <>
      <blockquote>{vision.current.text}</blockquote>
      <p>Revision {vision.revision} · {vision.current.at}{project && (vision.current.shareable && consent ? " · Shared with portfolio" : " · Project only")}</p>
    </> : <p>No vision declared.</p>}
    {!consent && <p>Enable operator capture in the <a href={href({ name: "project", slug: project, tab: "map", sheet: null })}>Project’s shared draft</a> to save a vision.</p>}
    {draft ? <form onSubmit={(e) => void save(e)}>
      <label htmlFor="vision-words">{project ? "Project" : "Portfolio"} statement</label>
      <textarea id="vision-words" value={words.text} required maxLength={2000} rows={5} onChange={(e) => words.setText(e.target.value)} data-keeps-draft />
      {project && <label className="vision-checkbox"><input type="checkbox" checked={draft.shareable ?? false} onChange={(e) => setDraft({ ...draft, shareable: e.target.checked })} /> Share with portfolio</label>}
      {changed && <p role="status">The saved statement is now revision {vision.revision}. Review it above before saving this draft.{" "}
        <button className="btn" type="button" onClick={() => setDraft({ ...draft, baseRevision: vision.revision })}>Edit revision {vision.revision}</button>
      </p>}
      <button className="btn" disabled={!words.text.trim() || !consent || changed || write.busy}>Save vision</button>{" "}
      <button className="btn" type="button" disabled={write.busy} onClick={() => { words.setText(""); setDraft(null); }}>Cancel</button>
      {write.error && <p role="alert">{write.error.message}{" "}<button className="btn" type="button" onClick={refresh}>Check saved vision</button></p>}
    </form> : consent && <button className="btn" onClick={() => {
      if (!words.text) words.setText(vision.current?.text ?? "");
      setDraft({ baseRevision: vision.revision, shareable: project ? vision.current?.shareable ?? false : undefined });
    }}>{words.text ? "Resume vision draft" : vision.declared ? "Edit vision" : "Declare vision"}</button>}
  </section>;
}

function milestonePath(project: string, milestone: string) {
  return href({ name: "vision", project, landmark: milestone });
}

export function measureAspiration(links: AspirationLink[], milestones: LinkedMilestone[]) {
  const groups = new Map<string, AspirationLink[]>();
  for (const link of links) {
    const key = JSON.stringify([link.project, link.milestone]);
    groups.set(key, [...(groups.get(key) ?? []), link]);
  }
  let advancing = 0, blocked = 0, unknown = 0, strains = 0;
  for (const rows of groups.values()) {
    const { project, milestone } = rows[0];
    const current = new Set(rows.filter((r) => !r.stale).map((r) => r.stance));
    const status = milestones.find((m) => m.project === project && m.milestone === milestone)?.status;
    if (status === "blocked") blocked++;
    else if (current.size !== 1) unknown++;
    else if (current.has("advances")) advancing++;
    else strains++;
  }
  return { total: groups.size, advancing, blocked, unknown, strains };
}

function Contributions({ board, project }: { board: VisionBoard; project?: string }) {
  const projects = board.portfolio.projects;
  return <section aria-labelledby="vision-contributions">
    <h2 id="vision-contributions">{project ? "Linked portfolio aspirations" : "Portfolio aspirations"}</h2>
    {board.portfolio.aspirations.length === 0 && <p>No aspirations recorded.</p>}
    {board.portfolio.aspirations.map((a) => {
      const links = a.contributions.filter((l) => project === undefined || l.project === project);
      if (project && links.length === 0) return null;
      const { total, advancing, blocked, unknown, strains } = measureAspiration(links, board.milestones);
      const stops = [...new Map(links.map((l) => [milestonePath(l.project, l.milestone), l])).entries()];
      return <article key={a.id} className="vision-inset">
        <h3>{a.text}</h3>
        <p>{total ? `${advancing} of ${total} advancing · ${strains} of ${total} straining · ${blocked} of ${total} blocked · ${unknown} of ${total} unknown. Counts use distinct linked Project milestones.` : "0 mapped milestones · progress unknown"}</p>
        <ul className="vision-list">{stops.map(([path, l]) => <li key={path}><a className="btn" href={path}>{l.project} · {l.milestone}</a></li>)}</ul>
      </article>;
    })}
    {project && !projects.find((p) => p.project === project)?.aspirations.length && <p>{projects.find((p) => p.project === project)?.authorized ? "No mapped milestones." : "Portfolio evidence unknown."}</p>}
    {project === undefined && <>
      <h3>Project visions</h3>
      <ul className="vision-list">{projects.map((p) => <li key={p.project}>
        <a className="btn" href={href({ name: "vision", project: p.project })}>{p.project} Vision</a>
        <p>{p.standalone ? "Stand-alone" : p.aspirations.length ? `${p.aspirations.length} linked aspirations` : p.authorized ? "No mapped milestones" : "Portfolio evidence unknown"}</p>
        {p.ownVision && <blockquote>{p.ownVision.text}</blockquote>}
      </li>)}</ul>
    </>}
  </section>;
}

function LinkedMilestoneDetails({ board, project, milestone }: { board: VisionBoard | null; project: string; milestone: string }) {
  const links = board?.synthesis.observed.filter((l) => l.project === project && l.milestone === milestone) ?? [];
  const mark = board?.milestones.find((m) => m.project === project && m.milestone === milestone);
  const sources = [...new Map(links.map((l) => [JSON.stringify([l.evidence, l.sourceRevision, l.stale]), l])).values()];
  return <section aria-label="Milestone evidence">
    <h2>Milestone evidence</h2>
    <p>{mark?.status ?? "Unknown"}</p>
    {sources.map((l) => <dl key={l.requestId} className="vision-facts">
      <dt>Source</dt><dd>{l.evidence} · {l.sourceRevision}</dd>
      <dt>Time window</dt><dd>Link recorded {l.at}</dd>
      <dt>Evidence freshness</dt><dd>{l.stale ? "Stale" : "Linked vision revision is current"}</dd>
      <dt>Denominator</dt><dd>1 distinct Project milestone</dd>
      <dt>Owner</dt><dd>Unknown</dd>
      <dt>Next step</dt><dd>Unknown</dd>
    </dl>)}
    <nav className="vision-marks" aria-label="Milestone records">
      <a className="btn" href={href({ name: "activity" })}>Activity</a>
      {mark?.target && <a className="btn" href={href({ name: "project", slug: project, tab: "map", sheet: mark.target })}>Open {mark.target.kind}</a>}
    </nav>
  </section>;
}

function SuggestionDetail({ suggestion }: { suggestion: Suggestion }) {
  const write = useWrite();
  const idFor = useRequestId();
  const [edit, setEdit] = useState<string | null>(null);
  const citations = [...new Map(suggestion.citations.map((c) => [JSON.stringify([c.project, c.milestone, c.revision, c.evidence, c.aspiration]), c])).values()];
  const choose = async (choice: ReviewSuggestion["choice"]) => {
    const input = { suggestion: suggestion.id, choice, ...(choice === "edit" ? { text: edit ?? "" } : {}) };
    const receipt = await write.run((s) => s.reviewSuggestion!({ ...input, requestId: idFor(input) }));
    if (receipt) setEdit(null);
  };
  return <>
    <p>{suggestion.text}</p>
    <p role="status">{suggestion.status}{suggestion.choice?.text && ` · ${suggestion.choice.text}`}</p>
    <ul className="vision-list" aria-label="Suggestion citations">{citations.map((c, index) => <li key={c.link ?? index}>
      {c.project ? <a className="btn" href={c.milestone ? milestonePath(c.project, c.milestone) : href({ name: "vision", project: c.project })}>{c.project}{c.milestone ? ` · ${c.milestone}` : " Vision"}</a> : c.aspiration}
      <p>{c.revision}{c.evidence && ` · ${c.evidence}`}</p>
    </li>)}</ul>
    {edit !== null && <label>Edited suggestion <textarea value={edit} maxLength={1000} onChange={(e) => setEdit(e.target.value)} /></label>}
    <div className="vision-marks">
      <button className="btn" disabled={write.busy} onClick={() => void choose("adopt")}>Adopt suggestion</button>
      {edit === null ? <button className="btn" disabled={write.busy} onClick={() => setEdit(suggestion.choice?.text ?? suggestion.text)}>Edit suggestion</button>
        : <button className="btn" disabled={!edit.trim() || write.busy} onClick={() => void choose("edit")}>Save edited suggestion</button>}
      <button className="btn" disabled={write.busy || suggestion.status === "dismissed"} onClick={() => void choose("dismiss")}>Dismiss suggestion</button>
    </div>
    {write.error && <p role="alert">{write.error.message}</p>}
  </>;
}
