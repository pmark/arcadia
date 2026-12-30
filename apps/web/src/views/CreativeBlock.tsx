import { useState } from "react";
import { useSource, useWrite } from "../client/data.tsx";
import type { FocusAlert, FocusView, Portfolio } from "../contract/operator.ts";
import { whenWords } from "./protectedFocus.ts";

export function CreativeBlock({ projects, reservation }: { projects: Portfolio["projects"]; reservation?: FocusView }) {
  const source = useSource();
  const { run, busy, error } = useWrite();
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [minutes, setMinutes] = useState(60);
  const project = projects.find((entry) => entry.slug === slug) ?? projects[0];
  if (!source.beginFocus || !source.changeFocusInterruption) return null;
  if (reservation) {
    const { period } = reservation;
    return <section className="panel stack" aria-label="Reserved creative block">
      <h2 className="t-label">Creative block reserved</h2>
      <p>{period.title} · {projects.find((entry) => entry.slug === period.project)?.title ?? period.project}</p>
      <p><time dateTime={period.since}>{whenWords(period.since)}</time> to <time dateTime={period.returnAt}>{whenWords(period.returnAt)}</time></p>
      {reservation.vision && <p>{reservation.vision}</p>}
      <button type="button" className="btn" disabled={busy} onClick={() => void run((s) => s.endFocus!(period.since, period.id))}>Cancel reservation</button>
      {error && <p role="alert">{error.message}</p>}
    </section>;
  }
  if (!project) return null;
  return <details className="panel tool-fold">
    <summary>Reserve creative time<span className="chevron" aria-hidden="true" /></summary>
    <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      void run((s) => s.beginFocus!({
        kind: "creative", title, project: project.slug, minutes,
        ...(start ? { startsAt: new Date(start).toISOString() } : {})
      }));
    }}>
      <label><span className="t-label">Project</span>{" "}<select className="select" value={project.slug} onChange={(event) => setSlug(event.target.value)}>
        {projects.map((entry) => <option key={entry.slug} value={entry.slug}>{entry.title}</option>)}
      </select></label>
      <label><span className="t-label">What will you explore?</span>{" "}<input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <button type="button" className="btn" onClick={() => setTitle(`Explore ideas for ${project.title}`.slice(0, 200))}>Use suggestion</button>
      <label><span className="t-label">Start (leave blank to start now)</span>{" "}<input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label><span className="t-label">Minutes</span>{" "}<input type="number" min={1} max={480} required value={minutes || ""} onChange={(event) => setMinutes(Number(event.target.value))} /></label>
      <button type="submit" className="btn" disabled={busy || !title.trim()}>Reserve block</button>
      {error && <p role="alert">{error.message}</p>}
    </form>
  </details>;
}

export function CreativeInterruption({ since, id, alert }: { since: string; id: string; alert: FocusAlert }) {
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState(alert.waitingCost);
  const { run, busy, error } = useWrite();
  const change = (reason: string | null) => {
    void run(async (source) => {
      if (!source.changeFocusInterruption) throw new Error("This host couldn't change the interruption.");
      await source.changeFocusInterruption({ since, id, cardId: alert.cardId, reason });
      setEditing(false);
    });
  };
  return <div className="stack">
    <div className="row row-wrap">
      <button type="button" className="btn" aria-expanded={editing} onClick={() => { setReason(alert.waitingCost); setEditing(!editing); }}>Change reason</button>
      <button type="button" className="btn" disabled={busy} onClick={() => change(null)}>Hold for this block</button>
    </div>
    {editing && <form className="stack" onSubmit={(event) => { event.preventDefault(); change(reason); }}>
      <label>Reason for interrupting{" "}<input required maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <button type="submit" className="btn" disabled={busy || !reason.trim()}>Save reason</button>
    </form>}
    {error && <p role="alert">{error.message}</p>}
  </div>;
}
