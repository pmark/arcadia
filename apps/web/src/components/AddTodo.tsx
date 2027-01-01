import { useId, useState, type FormEvent } from "react";
import { useSourceWithRefresh } from "../client/data.tsx";
import type { ProjectSummary } from "../contract/operator.ts";
import { MAX_OWN_TITLE } from "../../../../src/loop/ownStep.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { TapRow } from "./TapRow.tsx";

const LAST = "arcadia.todo.project";
const TIMES = [5, 15, 30, 60];
const lastProject = () => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
};
/** Not randomUUID: a phone on the home network has no secure page to call it from. */
const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** One row that opens into a short form: what, for which project, and roughly how long. */
export function AddTodo({ projects, live, onAdded }: { projects: ProjectSummary[]; live: boolean; onAdded: (added: { id: string; code: string; title: string }) => void }) {
  const { source, refresh } = useSourceWithRefresh();
  const at = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [project, setProject] = useState(() => lastProject() ?? "");
  const [minutes, setMinutes] = useState("");
  /** One id for this thing, kept through a retry, so a lost answer can't add it twice. */
  const [id, setId] = useState(newId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!source.addOwnStep || projects.length === 0) return null;
  if (!open) return <nav className="panel tap-rows" aria-label="Add"><TapRow onPress={() => setOpen(true)}>Add something to my list</TapRow></nav>;
  const chosen = projects.some(({ slug }) => slug === project) ? project : projects.length === 1 ? projects[0].slug : "";
  const ready = live && !busy && title.trim() !== "" && chosen !== "";
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const step = await source.addOwnStep!({ id, project: chosen, title: title.trim(), ...(minutes ? { minutes: Number(minutes) } : {}) });
      try {
        localStorage.setItem(LAST, chosen);
      } catch {
        // Only a shortcut for next time.
      }
      onAdded({ id: `step:${step.project}:${step.code}`, code: step.code, title: step.title });
      setTitle("");
      setMinutes("");
      setId(newId());
      setOpen(false);
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel stack todo-add" onSubmit={(event) => void add(event)} aria-label="Add something to my list">
      <label className="stack todo-field" htmlFor={`${at}-what`}>
        <span className="t-heading">What do you want to do?</span>
        <input id={`${at}-what`} className="field" autoFocus maxLength={MAX_OWN_TITLE} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="stack todo-field" htmlFor={`${at}-project`}>
        <span>Which project?</span>
        <select id={`${at}-project`} className="field" value={chosen} disabled={busy} onChange={(event) => setProject(event.target.value)}>
          {!chosen && <option value="">Choose one</option>}
          {projects.map(({ slug, title: name }) => <option key={slug} value={slug}>{name}</option>)}
        </select>
      </label>
      <label className="stack todo-field" htmlFor={`${at}-time`}>
        <span>How long will it take?</span>
        <select id={`${at}-time`} className="field" value={minutes} disabled={busy} onChange={(event) => setMinutes(event.target.value)}>
          <option value="">I'm not sure</option>
          {TIMES.map((time) => <option key={time} value={time}>{time === 60 ? "About an hour" : `About ${time} minutes`}</option>)}
        </select>
      </label>
      {error && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error}</p>}
      <div className="todo-sides">
        <button type="button" className="btn btn-large" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        <button type="submit" className="btn btn-large" disabled={!ready}>{busy ? "Adding" : "Add it"}</button>
      </div>
    </form>
  );
}
