import { useEffect, useId, useRef, useState } from "react";
import { draftClient, draftRequestId, DraftWriteError } from "../client/drafts.ts";
import { useOverHttp } from "../client/data.tsx";
import { listenOnce, localRecognition, recognitionAvailable, type Listening } from "../voice/speech.ts";
import type { DraftView } from "../contract/drafts.ts";
import "../styles/focus-period.css";

/**
 * `beside`: what the open step's working record finds the idea by (its task id, pull request URL or board step;
 * views/workingRecord.ts). Null on a step that can't be named now, which the box says. Absent away from a step.
 */
type Project = { slug: string; title: string; beside?: string | null };
const RETURN = "It comes back when you open the back burner.";

/**
 * The shelf's ideas, newest first, each with the ideas the host recorded as
 * related (src/loop/drafts.ts relatedIdeaIds). The links come from the host's
 * records, so they read the same after closing, a reload or on another
 * device. Drop takes one idea off the shelf; Bring back returns it with its
 * links. Nothing else changes.
 */
function Ideas({ project, view, onView }: { project: Project; view: DraftView; onView: (view: DraftView | null) => void }) {
  const prefix = useId();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const ideas = view.design.items.filter((item) => item.kind === "idea").reverse();
  const byId = new Map(ideas.map((item) => [item.id, item]));
  const dropped = view.design.droppedIdeas ?? [];

  async function change(op: "remove" | "restore", id: string) {
    setBusy(true);
    setNote("");
    try {
      await draftClient.submit(project.slug, view.revision, [{ op, id }]);
      onView(await draftClient.read(project.slug).catch(() => null));
    } catch (error) {
      setNote(error instanceof DraftWriteError ? error.message : "Couldn’t change the back burner. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {ideas.length === 0 && <p className="t-small">No passing ideas saved here.</p>}
    {ideas.length > 0 && <ul className="stack">
      {ideas.map((item) => <li key={item.id} data-idea className="stack">
        <span id={`${prefix}-${item.id}`} data-idea-text tabIndex={-1} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.text}</span>
        {(item.related ?? []).map((id) => byId.get(id)).filter((other) => other !== undefined).map((other) =>
          <a key={other.id} className="t-small" href={`#${prefix}-${other.id}`} onClick={(event) => {
            event.preventDefault();
            document.getElementById(`${prefix}-${other.id}`)?.focus();
          }}>Related idea · {other.text}</a>
        )}
        <span><button type="button" className="btn btn-quiet" disabled={busy} aria-label={`Drop idea: ${item.text}`} onClick={() => void change("remove", item.id)}>Drop</button></span>
      </li>)}
    </ul>}
    {dropped.length > 0 && <ul className="stack" aria-label="Dropped ideas">
      {dropped.map((item) => <li key={item.id}>
        <span className="t-small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>Dropped · {item.text}</span>{" "}
        <button type="button" className="btn btn-quiet" disabled={busy} aria-label={`Bring back idea: ${item.text}`} onClick={() => void change("restore", item.id)}>Bring back</button>
      </li>)}
    </ul>}
    {note && <p role="status">{note}</p>}
  </>;
}

/** Read from the same durable records when the operator goes back to the shelf. */
export function PassingIdeasOnShelf({ project }: { project: Project }) {
  const [view, setView] = useState<DraftView | null>();
  useEffect(() => {
    let active = true;
    void draftClient.read(project.slug).then(
      (next) => { if (active) setView(next); },
      () => { if (active) setView(null); },
    );
    return () => { active = false; };
  }, [project.slug]);
  return <div className="stack">
    <h3>Passing ideas · {project.title}</h3>
    {view ? <Ideas project={project} view={view} onView={setView} /> : <p role="status">{view === null ? "Could not read saved ideas." : "Reading saved ideas…"}</p>}
  </div>;
}

export function PassingIdea({ project, onKept }: { project: Project | undefined; onKept?: () => void }) {
  const overHttp = useOverHttp();
  // The destination belongs to the moment the box was opened, even if the view behind it changes.
  const [destination, setDestination] = useState<Project | null>(null);
  if (!overHttp) return null;
  // Opened before the step was read: its link is filled in once it is.
  const shown = destination?.beside === null && project?.slug === destination.slug && project.beside ? { ...destination, beside: project.beside } : destination;
  return <>
    {project && <button type="button" className="btn" onClick={() => setDestination(project)}>Keep an idea</button>}
    {shown && <IdeaBox project={shown} onKept={onKept} close={() => setDestination(null)} />}
  </>;
}

function IdeaBox({ project, onKept, close }: { project: Project; onKept?: () => void; close: () => void }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const listening = useRef<Listening | null>(null);
  const [hearing, setHearing] = useState(false);
  const [local, setLocal] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [view, setView] = useState<DraftView | null>(null);
  const [shelf, setShelf] = useState(false);
  const attempt = useRef<{ words: string; id: string } | null>(null);
  const abort = useRef(false);

  useEffect(() => {
    abort.current = false;
    const node = dialog.current;
    node?.showModal();
    void localRecognition().then((status) => { if (!abort.current) setLocal(status === "available"); });
    return () => {
      abort.current = true;
      listening.current?.abort();
      node?.close();
    };
  }, []);

  async function keep(text: string) {
    if (!text.trim() || busy) return;
    if (attempt.current?.words !== text) attempt.current = { words: text, id: draftRequestId() };
    setBusy(true);
    setNote("");
    try {
      // An add has no dependency on the current draft revision. An id is reused if its reply was lost.
      await draftClient.submit(project.slug, 0, [{ op: "add", kind: "idea", text, ...(project.beside ? { ref: project.beside } : {}) }], attempt.current.id);
      attempt.current = null;
      onKept?.();
      setWords("");
      setAsking(false);
      setNote(`Saved to ${project.title}’s back burner. ${RETURN}`);
      const latest = await draftClient.read(project.slug).catch(() => null);
      setView(latest);
      setShelf(!!latest);
    } catch (error) {
      setAsking(error instanceof DraftWriteError && error.refusal === "no-consent");
      setNote(error instanceof DraftWriteError && error.refusal === "no-consent"
        ? "Capture hasn’t been allowed for this project. Your words are still here."
        : error instanceof DraftWriteError && error.refusal === "excluded"
          ? "Capture is off for this project. Your words are still here."
          : "Couldn’t confirm the save. Your words are still here. " + (error instanceof DraftWriteError ? error.message : "Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function answer(yes: boolean) {
    setBusy(true);
    try {
      const latest = await draftClient.consent(project.slug, "operator", yes ? "on" : "off", true);
      setView(latest);
      setAsking(false);
      if (yes && latest.consent.operator === "on") await keep(words);
      else setNote(latest.consent.operator === "off"
        ? "Capture is off for this project. Your words are still here."
        : "Capture is already on for this project. Your words are still here.");
    } catch (error) {
      setNote(error instanceof DraftWriteError ? error.message : "Couldn’t set consent. Your words are still here.");
    } finally {
      setBusy(false);
    }
  }

  function speakIdea() {
    if (listening.current) {
      listening.current.stop();
      return;
    }
    setNote("");
    const ear = listenOnce({
      local,
      onText: (text, final) => {
        if (final && !abort.current && text) {
          setWords(text);
          void keep(text);
        }
      },
      onEnd: () => { listening.current = null; if (!abort.current) setHearing(false); },
      onError: (message) => { if (!abort.current) setNote(message); },
    });
    listening.current = ear;
    setHearing(!!ear);
  }

  return <dialog ref={dialog} className="panel focus-period" aria-labelledby={heading} onKeyDown={(event) => {
    // Escape closes this box only, not the step's sheet it was opened from.
    if (event.key === "Escape") event.stopPropagation();
  }} onCancel={(event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy && !hearing) close();
  }}>
    <form className="stack" onSubmit={(event) => { event.preventDefault(); void keep(words); }}>
      <h2 id={heading}>Keep an idea</h2>
      <label className="stack">Your idea
        <textarea autoFocus className="field" rows={2} value={words} disabled={busy || hearing} onChange={(event) => setWords(event.target.value)} />
      </label>
      {project.beside === null && <p className="t-small">This step couldn’t be read, so an idea kept now goes to {project.title}’s back burner without a link to the step.</p>}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || hearing || !words.trim()}>Save idea</button>
        {recognitionAvailable() && <button type="button" className="btn" disabled={busy || (!!words && !hearing)} onClick={speakIdea}>{hearing ? "Finish speaking" : "Say it"}</button>}
        <button type="button" className="btn btn-quiet" disabled={busy || hearing} onClick={close}>Close</button>
      </div>
      {hearing && <p className="t-small">Listening {local ? "on this device" : "with this browser’s speech service"}.</p>}
      <p role="status">{note}</p>
      {asking && <fieldset disabled={busy || hearing}>
        <legend>Allow capture for {project.title}?</legend>
        <button type="button" className="btn" onClick={() => void answer(true)}>Allow capture</button>
        <button type="button" className="btn" onClick={() => void answer(false)}>Don't allow</button>
      </fieldset>}
      {shelf && view ? <Ideas project={project} view={view} onView={setView} /> : <button type="button" className="btn btn-quiet" disabled={busy || hearing} onClick={() => {
        setShelf(true);
        void draftClient.read(project.slug).then(setView, () => setView(null));
      }}>Open {project.title}’s back burner</button>}
      {shelf && !view && <p className="t-small">Saved ideas are unavailable.</p>}
    </form>
  </dialog>;
}
