import { useEffect, useRef, useState, type FormEvent } from "react";
import { href } from "../client/router.ts";
import { advanceDay, answerDecision, breakDecisions, decisionSummary, displacedWork, recheckM3, startDay, stopDay, suggestedResult, type Day } from "./timeReplay.ts";
import { WhatMatters } from "./WhatMatters.tsx";
import { threadRecord } from "./walkAwayReplay.ts";

const originalWork = <ul>{displacedWork.map(({ project, work, returnAt }) =>
  <li key={project}>{project} · {work}. {returnAt}.</li>)}</ul>;

/** Continues inside the sample walk-away dialog after an explicit successful return. */
export function EnoughToday({ checkEarlier, onClose }: {
  checkEarlier: () => { m1: boolean; m2: boolean };
  onClose: () => void;
}) {
  const [day, setDay] = useState<Day | null>(null);
  const [rehearsePriority, setRehearsePriority] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const phase = day?.phase;
  useEffect(() => { heading.current?.focus(); }, [phase]);

  const proof = checkEarlier();
  const canContinue = proof.m1 && proof.m2;
  const stop = (metGoal: boolean) => setDay((current) => current && stopDay(current, metGoal && canContinue));
  const advance = () => setDay((current) => current && advanceDay(current));
  const setOwnGoal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = String(fields.get("result")).trim();
    const stopAt = String(fields.get("stopAt"));
    if (result) setDay(startDay("shortened", { result, stopAt: stopAt || undefined }));
  };

  if (rehearsePriority) {
    return <WhatMatters onClose={onClose} checkEarlier={() => {
      const earlier = checkEarlier();
      return { ...earlier, m3: day?.metGoal === true && recheckM3() };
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
      <p>You planned a full day across four projects. You can choose one result for today.</p>
      <p><strong>{suggestedResult}.</strong></p>
      <details><summary>Other work from the full day</summary>{originalWork}</details>
      <button type="button" className="btn" onClick={() => setDay(startDay("shortened", { result: suggestedResult }))}>Set this goal</button>
      <button type="button" className="btn btn-wrap" onClick={() => setDay(startDay("shortened"))}>Set this goal and stop by 09:45 (45 minutes)</button>
      <button type="button" className="btn btn-wrap" onClick={() => setDay(startDay("phone"))}>Set this goal and stop by 09:05 (five minutes on the phone)</button>
      <details>
        <summary>Write my own goal</summary>
        <form className="stack" onSubmit={setOwnGoal}>
          <label>What will be done? <input className="field" name="result" required pattern=".*\S.*" /></label>
          <label>Stop by (optional) <input className="field" name="stopAt" type="time" min="09:01" /></label>
          <button type="submit" className="btn">Set my goal</button>
        </form>
      </details>
      <button type="button" className="btn" onClick={() => setDay(startDay("shortened", null))}>Skip today’s goal</button>
    </>}
    {day && <>
      {day.goal && <p><strong>Goal</strong> · {day.goal.result}{day.goal.stopAt && <> · Stop by {day.goal.stopAt}</>}</p>}
      <details>
        <summary>Ellis is working on PR #12</summary>
        <p>{threadRecord().nextAction}</p>
      </details>
      {canContinue && day.phase === "focus" && <button type="button" className="btn btn-wrap" onClick={advance}>
        {day.naturalBreak > 0 ? `Work until the next break (minute ${day.naturalBreak})` : "Work on today’s goal"}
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
        <button type="button" className="btn" onClick={advance}>{day.goal ? "Return to the goal" : "End the break"}</button>
      </>}
      {canContinue && day.phase === "check" && day.goal &&
        <button type="button" className="btn btn-wrap" onClick={() => stop(true)}>Mark goal met and stop</button>}
      {day.phase !== "stopped" && <button type="button" className="btn btn-wrap" onClick={() => stop(false)}>
        {day.goal ? "Stop with the goal still open" : "Stop for today"}
      </button>}
      {day.phase === "stopped" && <>
        <p role="status">{day.metGoal ? "Goal met. That’s enough for today." : "Stopped for today."}</p>
        <section aria-label="What carries forward">
          <h3>What carries forward</h3>
          {day.goal && !day.metGoal && <p>{day.goal.result} · Returns at your next focus block.</p>}
          {originalWork}
        </section>
        <section aria-label="Decision outcomes">
          <h3>Decision outcomes</h3>
          <ul>{breakDecisions.map((decision) => <li key={decision.id}>{decision.project} · {decision.topic} · {decisionSummary(decision, day.answers[decision.id])}</li>)}</ul>
        </section>
        {canContinue && <button type="button" className="btn" onClick={() => setDay(null)}>Rehearse another day</button>}
        {canContinue && day.metGoal && <button type="button" className="btn" onClick={() => setRehearsePriority(true)}>Continue for today</button>}
      </>}
    </>}
    <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
    <a onClick={onClose} href={href({ name: "vision", landmark: "M3" })}>M3 milestone proof</a>
  </div>;
}
