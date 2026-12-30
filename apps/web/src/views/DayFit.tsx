import { useEffect, useId, useRef, useState } from "react";
import type { DayFitView, FitDevice, FitEnergy } from "../../../../src/loop/dayFit.ts";
import { MAX_FIT_MINUTES } from "../../../../src/loop/dayFit.ts";
import { useRead, useWrite, type Read } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { usePhone } from "../client/ui.ts";
import type { RankedWork } from "../contract/operator.ts";
import { withoutCode } from "../design/titles.ts";
import { goalWords } from "./DailyGoal.tsx";

const CHOICES = [5, 15, 60] as const;

export const minutesWords = (minutes: number) => minutes === 60 ? "1 hour" : minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minute${minutes === 1 ? "" : "s"}`;
const deviceWords = (device: FitDevice) => device === "phone" ? "on a phone" : "at the desk";

export function returnWords(at: string): string {
  const on = new Date(at);
  return `Comes back ${on.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} at ${on.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} (host time)`;
}

/** Why Focus has other work first than the step offered here. Null when they agree or Focus has none. */
export function focusDiffers(focus: RankedWork | undefined, code: string, minutes: number): string | null {
  if (!focus || (focus.target.kind === "step" && focus.target.id === code)) return null;
  const why = focus.effortMinutes === null ? "How long that takes isn't recorded, so it can't be offered as fitting." :
    focus.effortMinutes > minutes ? `That takes about ${minutesWords(focus.effortMinutes)}.` :
    "Focus goes by importance or your own choice; this looks only for a step of yours that fits.";
  return `Focus has “${withoutCode(focus.title)}” first. ${why}`;
}

/** F09 on the live Focus Board: say how long there is and how much energy, get one step that fits, and shorten today without losing anything. */
export function DayFitPanel({ base, energy, setEnergy, focus }: {
  base: Read<DayFitView | null>;
  energy: FitEnergy | null;
  setEnergy: (energy: FitEnergy) => void;
  /** What Focus puts first, so a different offer here says why. */
  focus?: RankedWork;
}) {
  const phone = usePhone();
  const [device, setDevice] = useState<FitDevice | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [other, setOther] = useState("");
  const [undone, setUndone] = useState<DayFitView["undone"] | null>(null);
  const on = device ?? (phone ? "phone" : "desk");
  const asked = minutes ? { minutes, device: on, ...(energy === "low" ? { energy } : {}) } : undefined;
  const preview = useRead(`day-fit:${asked ? `${asked.minutes}:${asked.device}:${energy}` : ""}`, (s) => asked && s.dayFit ? s.dayFit(asked) : Promise.resolve(null));
  const fit = asked ? preview : base;
  const { run, busy, error } = useWrite();
  const heading = useId();
  // Each choice asks the host again. The last answer keeps the panel standing (and open) meanwhile; only its offer waits.
  const last = useRef<DayFitView | null>(null);
  if (fit.data) last.current = fit.data;
  const view = fit.data ?? last.current ?? base.data;
  const [open, setOpen] = useState(false);
  const shortened = !!view?.shortened;
  useEffect(() => { if (shortened) setOpen(true); }, [shortened]);
  if (!view) return null;
  const change = (input: Parameters<NonNullable<import("../contract/operator.ts").OperatorSource["changeDayFit"]>>[0]) => {
    setUndone(null);
    void run(async (source) => {
      if (!source.changeDayFit) throw new Error("The host couldn't change today.");
      const result = await source.changeDayFit(input);
      if (result.undone) {
        setUndone(result.undone);
        // The host's answer stands until the next read, so the shortening just undone doesn't linger.
        last.current = result;
        setMinutes(null);
      }
      return result;
    });
  };
  const goalTitle = "title" in view.goal && (view.goal.state === "set") ? view.goal.title : null;
  const first = view.shortened?.goalBefore;
  const backToFirst = !!first && "title" in first && first.title === view.smallerGoal;
  const shorten = (goal: "keep" | "smaller") => asked && change({ day: view.day, shorten: { ...asked, goal } });
  const { step, others, usualStep } = view;
  const low = view.asked?.energy === "low";
  const differs = step && view.asked ? focusDiffers(focus, step.code, view.asked.minutes) : null;
  const notOffered = [
    others.tooLong && `${others.tooLong} take longer`,
    others.needsDesk && `${others.needsDesk} need the Mac`,
    others.unknownMinutes && `${others.unknownMinutes} with minutes unknown`,
  ].filter(Boolean);
  return <section aria-labelledby={heading}><details className="panel tool-fold" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><h2 id={heading}>How long do you have?</h2><span className="chevron" aria-hidden="true" /></summary>
    <div className="stack">
    <fieldset className="choice-row">
      <legend className="t-label">On</legend>
      <label><input type="radio" name={`${heading}-device`} checked={on === "phone"} onChange={() => setDevice("phone")} /> A phone</label>
      <label><input type="radio" name={`${heading}-device`} checked={on === "desk"} onChange={() => setDevice("desk")} /> The desk (Mac)</label>
    </fieldset>
    <fieldset className="choice-row">
      <legend className="t-label">Energy</legend>
      <label><input type="radio" name={`${heading}-energy`} checked={energy === "usual"} onChange={() => setEnergy("usual")} /> Usual</label>
      <label><input type="radio" name={`${heading}-energy`} checked={energy === "low"} onChange={() => setEnergy("low")} /> Low</label>
    </fieldset>
    <div className="row row-wrap">
      {CHOICES.map((choice) => <button key={choice} type="button" className="btn" aria-pressed={minutes === choice} onClick={() => setMinutes(choice)}>{minutesWords(choice)}</button>)}
      <form className="field-with-button" onSubmit={(event) => {
        event.preventDefault();
        const value = Number(other);
        if (Number.isInteger(value) && value >= 1 && value <= MAX_FIT_MINUTES) setMinutes(value);
      }}>
        <label><span className="t-label">Other, in minutes</span> <input type="number" min={1} max={MAX_FIT_MINUTES} value={other} onChange={(event) => setOther(event.target.value)} /></label>
        <button type="submit" className="btn">Fit</button>
      </form>
    </div>
    <div className="stack" aria-live="polite">{fit.data && view.asked && <>
      {step ? <>
        <p>{step.known ? `Fits ${minutesWords(view.asked.minutes)} ${deviceWords(view.asked.device)}` : `Nothing of yours is known to fit ${minutesWords(view.asked.minutes)}. This one's minutes are unknown`} ·{" "}
          <a href={href({ name: "board", step: null, focus: { kind: "step", id: step.code } })}><strong>{step.title}</strong></a></p>
        <p className="t-small">{step.minutes === null ? "Minutes unknown" : `About ${minutesWords(step.minutes)}`}{step.needsDesk ? " · needs the Mac" : ""}</p>
        {low && <p className="t-small">{usualStep
          ? <>Your energy is low, so this comes first because {step.known ? "it's the lightest" : "it has the fewest parts left; its minutes are unknown"}. With your usual energy it would be {usualStep.title}{usualStep.minutes === null ? "" : `, about ${minutesWords(usualStep.minutes)}`}.</>
          : step.known ? "This stays with low energy: it's already the lightest of yours that fits." : "This stays with low energy: nothing of yours that fits has its minutes recorded, so there's no lighter one to offer."}</p>}
        {differs && <p className="t-small">{differs}</p>}
      </> : <p>Nothing of yours fits {minutesWords(view.asked.minutes)} {deviceWords(view.asked.device)}.</p>}
      {notOffered.length > 0 && <p className="t-small">Not offered: {notOffered.join(", ")}.</p>}
      <p className="t-small">Shortening moves your other open steps to the back burner until tomorrow. Agents keep working.</p>
      <div className="row row-wrap">
        <button type="button" className="btn btn-wrap" disabled={busy} onClick={() => shorten("keep")}>
          {goalTitle ? `Shorten today and keep my goal: ${goalWords(goalTitle)}` : "Shorten today"}</button>
        {view.smallerGoal && (view.goal.state === "set" || view.goal.state === "unset") &&
          <button type="button" className="btn btn-wrap" disabled={busy} onClick={() => shorten("smaller")}>
            {backToFirst ? `Shorten today with your first goal: ${goalWords(view.smallerGoal)}` : goalTitle ? `Shorten today with a smaller goal: ${goalWords(view.smallerGoal)}` : `Shorten today with the goal: ${goalWords(view.smallerGoal)}`}</button>}
      </div>
    </>}</div>
    {view.shortened && <section className="stack" aria-label="Today, shortened">
      <h3>Today is shortened to {minutesWords(view.shortened.minutes)}{view.shortened.energy === "low" ? ", with low energy" : ""}</h3>
      {view.shortened.goalAfter && view.shortened.goalBefore && "title" in view.shortened.goalAfter &&
        <p>Goal: {goalWords(view.shortened.goalAfter.title)}{"title" in view.shortened.goalBefore ? ` (was: ${goalWords(view.shortened.goalBefore.title)})` : " (there was no goal before)"}</p>}
      {view.shortened.moved.length > 0 ? <>
        <p>Moved to the back burner:</p>
        <ul>{view.shortened.moved.map((moved) => <li key={moved.code}>{moved.code} · {moved.title}. {returnWords(moved.returnsAt)}.</li>)}</ul>
      </> : <p>No step needed to move.</p>}
      {view.shortened.stayed.length > 0 && <>
        <p>Stayed on today:</p>
        <ul>{view.shortened.stayed.map((stayed) => <li key={stayed.code}>{stayed.code} · {stayed.title}. {stayed.why}</li>)}</ul>
      </>}
      <button type="button" className="btn" disabled={busy} onClick={() => change({ day: view.day, undo: true })}>Undo shortening</button>
    </section>}
    {undone && <p role="status">
      Today is back as it was: {undone.restored.length ? `${undone.restored.join(", ")} back on today` : "no step needed to come back"}{undone.goalRestored ? ", and the goal is restored" : ""}.
      {undone.left.map(({ code, why }) => ` ${code}: ${why}`).join("")}
    </p>}
    {fit.state === "error" && <p role="alert">{fit.error.message}</p>}
    {error && <p role="alert">{error.message}</p>}
    </div>
  </details></section>;
}
