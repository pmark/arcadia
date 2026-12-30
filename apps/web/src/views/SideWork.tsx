import { withoutCode } from "../design/titles.ts";
import { useId, useState } from "react";
import type { SideEntry, SideReturn, SideTarget, SideWorkView } from "../../../../src/loop/sideWork.ts";
import { useRead, useSource, useWrite } from "../client/data.tsx";
import { draftClient } from "../client/drafts.ts";
import { endProtectedFocus, type ProtectedFocus as Focus } from "../client/protectedFocus.ts";
import { keepRecord, keptRecord } from "../client/workingRecord.ts";
import { ProtectFocusButton } from "../components/ProtectFocusButton.tsx";
import type { BoardStep, FocusRecap } from "../contract/operator.ts";
import { isStepDone } from "../design/status.ts";
import { whenWords } from "./protectedFocus.ts";
import type { KeptRecord } from "./workingRecord.ts";

/**
 * Welcome side work without losing the commitment (F04, src/loop/sideWork.ts).
 * Turning to something else says in one line what it would set aside, then
 * offers two choices: keep it with a time or event that brings it back, or
 * switch now. Neither asks or judges why.
 */

type ReturnChoice = "focus-ends" | "two-hours" | "morning" | "at";

/** Tomorrow at 09:00 on this device. */
function morning(now = new Date()): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(9, 0, 0, 0);
  return next;
}

function returnOf(choice: ReturnChoice, custom: string, now = new Date()): SideReturn | null {
  if (choice === "focus-ends") return { kind: "focus-ends" };
  if (choice === "two-hours") return { kind: "at", at: new Date(now.getTime() + 2 * 3_600_000).toISOString() };
  if (choice === "morning") return { kind: "at", at: morning(now).toISOString() };
  const at = Date.parse(custom);
  return Number.isFinite(at) ? { kind: "at", at: new Date(at).toISOString() } : null;
}

export function returnSentence(returns: SideReturn): string {
  return returns.kind === "focus-ends" ? "when this focus ends" : `at ${whenWords(returns.at)}`;
}

function nextActionOf(record: unknown): string | null {
  const next = (record as Partial<KeptRecord> | null | undefined)?.record?.nextAction;
  return next && typeof next.text === "string" ? next.text : null;
}

/** The one line: what turning to something else would set aside. */
export function displacementLine(focus: Pick<Focus, "title">, projectTitle: string, returnAt: string | undefined): string {
  return `Switching now sets aside “${withoutCode(focus.title)}” in ${projectTitle}${returnAt ? `, protected until ${whenWords(returnAt)}` : ""}.`;
}

/** In the protected view: turn to something else, keep it or switch. Only when the host keeps the focus. */
export function TurnAside({ focus, title, projectTitle, returnAt, onEnd }: {
  focus: Focus; title: string; projectTitle: string; returnAt?: string; onEnd: (recap: FocusRecap) => void;
}) {
  const source = useSource();
  const board = useRead("board", (s) => s.board());
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState("");
  const [words, setWords] = useState("");
  const [choice, setChoice] = useState<ReturnChoice>("focus-ends");
  const [custom, setCustom] = useState("");
  const [note, setNote] = useState("");
  const [consent, setConsent] = useState(false);
  const { run, busy, error } = useWrite();
  const ids = useId();
  if (!source.changeSideWork) return null;

  const steps = (board.data?.steps ?? []).filter((step: BoardStep) => step.kind === "you" && !isStepDone(step) &&
    !(focus.kind === "step" && step.code === focus.id && step.project === focus.project));
  const projectOf = (slug: string) => board.data?.projects.find((entry) => entry.slug === slug)?.title ?? slug;
  const step = what.startsWith("step:") ? steps.find((entry) => `step:${entry.project}:${entry.code}` === what) ?? null : null;
  const idea = what === "idea";
  const target: SideTarget | null = step ? { kind: "step", code: step.code, project: step.project }
    : idea && words.trim() ? { kind: "idea", project: focus.project, text: words } : null;
  const returns = returnOf(choice, custom);
  // Switching to an idea ends the protection, so the step can't wait for that end.
  const switchBlocked = idea && choice === "focus-ends";
  const sideTitle = step?.title ?? words.trim();

  async function captureAllowed(): Promise<boolean> {
    if (!idea) return true;
    const view = await draftClient.read(focus.project).catch(() => null);
    if (view?.consent.operator === "on") return true;
    setConsent(view?.consent.operator !== "off");
    setNote(view?.consent.operator === "off" ? "Capture is off for this project, so the idea can't be kept. Your words are still here." : "Capture hasn’t been allowed for this project. Your words are still here.");
    return false;
  }

  const act = (switching: boolean) => void run(async (s) => {
    if (!target) return null;
    setNote("");
    if (!(await captureAllowed())) return null;
    const returns = returnOf(choice, custom);
    if (!returns) return null;
    const { since, kind, id, project } = focus;
    const input = { focus: { since, kind, id, project }, target, returns };
    if (!switching) {
      await s.changeSideWork!({ keep: input });
      setNote(`Kept for later: ${sideTitle}. It comes back ${returnSentence(returns)}. “${withoutCode(title)}” is still protected.`);
      setWhat("");
      setWords("");
      return true;
    }
    const record = keptRecord(focus);
    const result = await s.changeSideWork!({ switch: { ...input, ...(record ? { record } : {}) } });
    if (result.recap) {
      endProtectedFocus();
      onEnd(result.recap);
    }
    return true;
  });

  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)}>Turn to something else</button>;
  return <section className="stack" aria-labelledby={`${ids}-title`}>
    <h2 id={`${ids}-title`}>Turn to something else</h2>
    <label className="stack">What you're turning to
      <select className="field" value={what} disabled={busy} onChange={(event) => { setWhat(event.target.value); setNote(""); }}>
        <option value="">Choose…</option>
        {steps.map((entry) => <option key={`${entry.project}:${entry.code}`} value={`step:${entry.project}:${entry.code}`}>{entry.code} · {entry.title} · {projectOf(entry.project)}</option>)}
        <option value="idea">An idea, in my words</option>
      </select>
    </label>
    {idea && <label className="stack">Your idea
      <textarea className="field" rows={2} value={words} disabled={busy} onChange={(event) => setWords(event.target.value)} />
    </label>}
    {target && <>
      <p role="status">{displacementLine({ title }, projectTitle, returnAt)}</p>
      <fieldset className="stack" disabled={busy}>
        <legend>What brings the one that waits back</legend>
        {([["focus-ends", "When this focus ends"], ["two-hours", "In two hours"], ["morning", "Tomorrow at 9:00"], ["at", "At a time I choose"]] as const).map(([value, label]) =>
          <label key={value}><input type="radio" name={`${ids}-return`} checked={choice === value} onChange={() => setChoice(value)} /> {label}</label>)}
        {choice === "at" && <label>Time <input type="datetime-local" className="field" value={custom} onChange={(event) => setCustom(event.target.value)} /></label>}
      </fieldset>
      <div className="row row-wrap">
        <button type="button" className="btn" disabled={busy || !returns} onClick={() => act(false)}>Keep it for later</button>
        <button type="button" className="btn" disabled={busy || !returns || switchBlocked} onClick={() => act(true)}>Switch now</button>
      </div>
      {switchBlocked && <p className="t-small">Switching to an idea ends this focus, so choose a time for “{title}” to come back.</p>}
    </>}
    {consent && <fieldset disabled={busy}>
      <legend>Allow capture for {projectTitle}?</legend>
      <button type="button" className="btn" onClick={() => void run(async () => {
        await draftClient.consent(focus.project, "operator", "on", true);
        setConsent(false);
        setNote("Capture is allowed. Choose again to keep it or switch.");
        return true;
      })}>Allow capture</button>
    </fieldset>}
    <p role="status">{note}</p>
    {error && <p role="alert">{error.message}</p>}
    <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => { setOpen(false); setNote(""); }}>Close</button>
  </section>;
}

function Waiting({ entry }: { entry: SideEntry }) {
  const next = nextActionOf(entry.record);
  return <li>
    <strong>{withoutCode(entry.work.title)}</strong> · comes back {returnSentence(entry.returns)}
    {entry.role === "displaced" ? <> · set aside for “{entry.beside}”. Its working record is kept{next ? <>: next action “{next}”</> : ""}.</> : <> · kept for later.</>}
    {entry.stayed && <> {entry.stayed}</>}
  </li>;
}

/** In the protected view: what waits for this focus, each saying when it returns. */
export function SetAside({ since }: { since: string }) {
  const view = useRead("side-work", (s) => s.sideWork?.() ?? Promise.resolve(null));
  const waiting = (view.data?.waiting ?? []).filter((entry) => entry.since === since);
  if (!waiting.length) return null;
  return <section className="stack" aria-label="Waiting with its return">
    <h2 className="t-label">Waiting with its return</h2>
    <ul>{waiting.map((entry) => <Waiting key={entry.id} entry={entry} />)}</ul>
  </section>;
}

/** At a natural break (the end of a focus, the Focus Board): what came back as asked. */
export function BackAsYouAsked({ view: given }: { view?: SideWorkView | null }) {
  const read = useRead("side-work", (s) => s.sideWork?.() ?? Promise.resolve(null));
  const { run, busy, error } = useWrite();
  const view = read.data ?? given ?? null;
  const back = view?.back ?? [];
  if (!back.length) return null;
  return <section className="stack" aria-label="Back as you asked">
    <h2>Back as you asked</h2>
    <ul className="stack">{back.map((entry) => {
      const next = nextActionOf(entry.record);
      const work = entry.work;
      return <li key={entry.id} className="stack">
        <p><strong>{withoutCode(work.title)}</strong> · {entry.role === "displaced" ? `set aside ${whenWords(entry.at)} for “${entry.beside}”` : `kept for later ${whenWords(entry.at)}`}</p>
        {entry.role === "displaced" && <p>{next ? `Its working record is kept. Next action when you left: ${next}` : "Its working record is kept; the next action wasn't recorded when you left."}</p>}
        {work.kind === "idea" && <p className="t-small">It is on its project's back burner, word for word.</p>}
        <div className="row row-wrap">
          {work.kind !== "idea" && <ProtectFocusButton target={{ kind: work.kind, id: work.id, project: work.project, title: work.title }}
            label="Pick it up" onStarted={() => { if (entry.record) keepRecord(entry.record as KeptRecord); }} />}
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run(async (s) => s.changeSideWork?.({ dismiss: entry.id }))}>Put it away</button>
        </div>
      </li>;
    })}</ul>
    {error && <p role="alert">{error.message}</p>}
  </section>;
}
