import { useEffect, useRef, useState } from "react";
import { href } from "../client/router.ts";
import { advanceDay, answerDecision, breakDecisions, decisionSummary, displacedWork, recheckM3, replayWindows, startDay, stopDay, type Day } from "./timeReplay.ts";
import { WhatMatters } from "./WhatMatters.tsx";
import { threadRecord } from "./walkAwayReplay.ts";

const goal = "Confirm the next step on Arcadia’s PR #12";

const originalWork = <ul>{displacedWork.map(({ project, work, returnAt }) =>
  <li key={project}>{project} · {work}. {returnAt}.</li>)}</ul>;

/** Continues inside the sample walk-away dialog after an explicit successful return. */
export function EnoughToday({ checkEarlier, onClose }: {
  checkEarlier: () => { m1: boolean; m2: boolean };
  onClose: () => void;
}) {
  const [day, setDay] = useState<Day | null>(null);
  const [pastDays, setPastDays] = useState<Day[]>([]);
  const [rehearsePriority, setRehearsePriority] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const phase = day?.phase;
  useEffect(() => { heading.current?.focus(); }, [phase]);

  const proof = checkEarlier();
  const observed = day?.phase === "stopped" ? [...pastDays, day] : pastDays;
  const canContinue = proof.m1 && proof.m2;
  const stop = (metGoal: boolean) => setDay((current) => current && stopDay(current, metGoal && canContinue));
  const m3 = observed.some(({ metGoal }) => metGoal);

  if (rehearsePriority) {
    return <WhatMatters onClose={onClose} checkEarlier={() => {
      const earlier = checkEarlier();
      return { ...earlier, m3: m3 && recheckM3() };
    }} />;
  }

  return <div className="stack">
    <header>
      <p className="t-label">Sample day · starts at 09:00</p>
      <h2 id="walk-away-promise" ref={heading} tabIndex={-1}>My time belongs to me</h2>
    </header>
    <p>{proof.m1 ? "M1 rechecked · one replay alert and zero missed urgent decisions." : "M1 recheck failed. The milestone stays open."}{" "}
      {proof.m2 ? "M2 rechecked · the thread, capture and off-duty checks held." : "M2 recheck failed. The milestone stays open."}</p>
    {!canContinue && <p role="status">Rowan owns the failed recheck. Continue once the earlier proof holds.</p>}
    {canContinue && !day && <>
      <p>You planned a full day across four projects. Choose the time you have and agree to one goal.</p>
      <p><strong>{goal}.</strong></p>
      <details><summary>Other work from the full day</summary>{originalWork}</details>
      <button type="button" className="btn btn-wrap" onClick={() => setDay(startDay("shortened"))}>Set this goal and stop by 09:45 (45 minutes)</button>
      <button type="button" className="btn btn-wrap" onClick={() => setDay(startDay("phone"))}>Set this goal and stop by 09:05 (five minutes on the phone)</button>
    </>}
    {day && <>
      <p><strong>Goal</strong> · {goal}. Stop by 09:{String(replayWindows[day.window].minutes).padStart(2, "0")}.</p>
      {canContinue && day.phase === "focus" && <button type="button" className="btn btn-wrap" onClick={() => setDay(advanceDay(day))}>
        Work until the next break (minute {replayWindows[day.window].naturalBreak})
      </button>}
      {canContinue && day.phase === "break" && <>
        <section aria-label="Decisions at this break" className="stack">
          <h3>Two decisions for this break</h3>
          {breakDecisions.map((decision) => <section key={decision.id} className="stack">
            <h4>{decision.project} · {decision.question}</h4>
            <p>{decision.reason} Answer by {decision.deadline}.</p>
            {day.answers[decision.id] === undefined ? <>
              {decision.options.map(({ label, consequence }, index) => <button type="button" key={label} className="btn btn-wrap"
                onClick={() => setDay((current) => current && answerDecision(current, decision.id, index === 0 ? 0 : 1))}>{label} · {consequence}</button>)}
              <button type="button" className="btn btn-wrap" onClick={() => setDay((current) => current && answerDecision(current, decision.id, "defer"))}>
                Defer · Returns {decision.returnAt}
              </button>
            </> : <p role="status">{decisionSummary(decision, day.answers[decision.id])}</p>}
          </section>)}
        </section>
        <button type="button" className="btn" onClick={() => setDay(advanceDay(day))}>Return to the goal</button>
      </>}
      {canContinue && day.phase === "check" && <>
        <p>{threadRecord().nextAction}</p>
        <button type="button" className="btn btn-wrap" onClick={() => stop(true)}>Confirm the next step and stop</button>
      </>}
      {day.phase !== "stopped" && <button type="button" className="btn btn-wrap" onClick={() => stop(false)}>Stop with the goal still open</button>}
      {day.phase === "stopped" && <>
        <p role="status">{day.metGoal ? "Goal met by your chosen stop. You’re done for this window." : "Stopped. The goal stays open for your next Arcadia focus block."}</p>
        <section aria-label="What carries forward">
          <h3>What carries forward</h3>
          {originalWork}
        </section>
        <section aria-label="Decision outcomes">
          <h3>Decision outcomes</h3>
          <ul>{breakDecisions.map((decision) => <li key={decision.id}>{decision.project} · {decision.question} {decisionSummary(decision, day.answers[decision.id])}</li>)}</ul>
        </section>
        {canContinue && <button type="button" className="btn" onClick={() => {
          setPastDays(observed);
          setDay(null);
        }}>Rehearse another day</button>}
        {canContinue && m3 && <button type="button" className="btn" onClick={() => setRehearsePriority(true)}>Rehearse what matters</button>}
      </>}
    </>}
    <p>Goal met by the chosen stop · {observed.filter(({ metGoal }) => metGoal).length} of {observed.length} observed sample days.</p>
    <p className="t-small">The choices and day counts stay in this rehearsal.</p>
    <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
    <a onClick={onClose} href={href({ name: "vision", landmark: "M3" })}>M3 milestone proof</a>
  </div>;
}
