import { useEffect, useId, useRef, useState } from "react";
import { draftClient, draftRequestId, DraftWriteError } from "../client/drafts.ts";
import { useOverHttp } from "../client/data.tsx";
import { listenOnce, localRecognition, recognitionAvailable, type Listening } from "../voice/speech.ts";
import type { DraftItem, DraftView } from "../contract/drafts.ts";

/** `beside`: the step it was kept beside (its task id or pull request URL), so the step's working record finds it (views/workingRecord.ts). */
type Project = { slug: string; title: string; beside?: string };
const RETURN = "It comes back when you open the back burner.";

function terms(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
}

/** Match only records on this project's shelf, without calling a model. */
function relatedIdeas(item: DraftItem, shelf: DraftItem[]): DraftItem[] {
  const words = terms(item.text);
  return shelf
    .filter((other) => other.id !== item.id)
    .map((other) => ({ other, shared: [...terms(other.text)].filter((word) => words.has(word)).length }))
    .filter(({ shared }) => shared >= 2)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, 3)
    .map(({ other }) => other);
}

function Ideas({ view, saved }: { view: DraftView; saved?: string | null }) {
  const prefix = useId();
  const ideas = view.design.items.filter((item) => item.kind === "idea").reverse();
  if (!ideas.length) return <p className="t-small">No passing ideas saved here.</p>;
  const current = ideas.find((item) => item.id === saved);
  return <>
    {current && relatedIdeas(current, ideas).map((item) =>
      <p key={item.id}><a href={`#${prefix}-${item.id}`} onClick={(event) => {
        event.preventDefault();
        const target = document.getElementById(`${prefix}-${item.id}`);
        target?.focus();
      }}>Related idea · {item.text}</a></p>
    )}
    <ul className="stack">
      {ideas.map((item) => <li key={item.id} id={`${prefix}-${item.id}`} tabIndex={-1} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.text}</li>)}
    </ul>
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
    {view ? <Ideas view={view} /> : <p role="status">{view === null ? "Could not read saved ideas." : "Reading saved ideas…"}</p>}
  </div>;
}

export function PassingIdea({ project }: { project: Project | undefined }) {
  const overHttp = useOverHttp();
  // The destination belongs to the moment the box was opened, even if the view behind it changes.
  const [destination, setDestination] = useState<Project | null>(null);
  if (!overHttp) return null;
  return <>
    {project && <button type="button" className="btn" onClick={() => setDestination(project)}>Keep an idea</button>}
    {destination && <IdeaBox project={destination} close={() => setDestination(null)} />}
  </>;
}

function IdeaBox({ project, close }: { project: Project; close: () => void }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const listening = useRef<Listening | null>(null);
  const [hearing, setHearing] = useState(false);
  const [local, setLocal] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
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
    setSaved(null);
    try {
      // An add has no dependency on the current draft revision. An id is reused if its reply was lost.
      const receipt = await draftClient.submit(project.slug, 0, [{ op: "add", kind: "idea", text, ...(project.beside ? { ref: project.beside } : {}) }], attempt.current.id);
      attempt.current = null;
      setSaved(receipt.itemIds[0] ?? null);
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

  return <dialog ref={dialog} className="panel focus-period" aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy && !hearing) close();
  }}>
    <form className="stack" onSubmit={(event) => { event.preventDefault(); void keep(words); }}>
      <h2 id={heading}>Keep an idea</h2>
      <label className="stack">Your idea
        <textarea autoFocus className="field" rows={2} value={words} disabled={busy || hearing} onChange={(event) => setWords(event.target.value)} />
      </label>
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
      {shelf && view ? <Ideas view={view} saved={saved} /> : <button type="button" className="btn btn-quiet" disabled={busy || hearing} onClick={() => {
        setShelf(true);
        void draftClient.read(project.slug).then(setView, () => setView(null));
      }}>Open {project.title}’s back burner</button>}
      {shelf && !view && <p className="t-small">Saved ideas are unavailable.</p>}
    </form>
  </dialog>;
}
