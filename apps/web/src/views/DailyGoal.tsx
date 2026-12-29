import { useId, useState } from "react";
import type { DailyGoal, DailyGoalChange } from "../../../../src/loop/dailyGoal.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Scope } from "../components/Scope.tsx";
import { DecisionBreak } from "./DecisionBreak.tsx";

function useGoalChange() {
  const { run, busy, error } = useWrite();
  const change = (input: DailyGoalChange) => {
    void run((source) => {
      if (!source.changeDailyGoal) throw new Error("The host couldn't save today's goal.");
      return source.changeDailyGoal(input);
    });
  };
  return { change, busy, error };
}

export function DailyGoalPanel({ goal, suggestion }: { goal: DailyGoal; suggestion?: string }) {
  const { change, busy, error } = useGoalChange();
  const [title, setTitle] = useState("");
  const [stopTime, setStopTime] = useState("");
  const heading = useId();
  if (goal.state !== "unset" && goal.state !== "set") return null;
  const day = goal.day;
  const save = (title: string) => change({ day, action: "set", title, stopTime: stopTime || undefined });
  return <section className="panel stack" aria-labelledby={heading}>
    <h2 id={heading}>Today's goal</h2>
    {goal.state === "set" ? <>
      <p>{goal.title}</p>
      {goal.stopTime && <p>Stop by <time dateTime={goal.stopTime}>{goal.stopTime}</time> (host time).</p>}
      <button type="button" className="btn" disabled={busy} onClick={() => change({ day, action: "meet" })}>Mark goal met</button>
    </> : <>
      {suggestion && <p>Suggested goal · <strong>{suggestion}</strong></p>}
      <label>Stopping time (optional, host time) <input type="time" value={stopTime} onChange={(event) => setStopTime(event.target.value)} /></label>
      {suggestion && <button type="button" className="btn" disabled={busy} onClick={() => save(suggestion)}>Use suggested goal</button>}
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        if (!busy && title.trim()) save(title);
      }}>
        <label>Goal in your own words <input type="text" maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <button type="submit" className="btn" disabled={busy || !title.trim()}>Set my goal</button>
      </form>
      <button type="button" className="btn" disabled={busy} onClick={() => change({ day, action: "skip" })}>Skip today</button>
    </>}
    {error && <p role="alert">{error.message}</p>}
  </section>;
}

export function DailyGoalRest({ goal, passive, onOffDuty }: { goal: DailyGoal & { title: string }; passive: boolean; onOffDuty?: () => void }) {
  const { change, busy, error } = useGoalChange();
  const cards = useRead("cards:open", (source) => source.cards({ open: true }));
  // The one request a met goal doesn't hold (src/loop/tick.ts): customers are affected now.
  const outages = (cards.data ?? []).filter((card) => card.kind === "product-outage" && card.answer === null);
  return <Scope kind="portfolio" brand={null} className="protected-focus">
    <main className="protected-focus-body stack" aria-labelledby="goal-met">
      <h1 id="goal-met">Today's goal is met</h1>
      {passive && outages.length > 0 && <p>Check Operator. Something needs you now.</p>}
      {!passive && <>
        <p>{goal.title}</p>
        {outages.map((card) => <section key={card.id} role="alert" className="stack" aria-label="Urgent">
          <h2>Needs you now</h2>
          <p><strong>{card.title}</strong></p>
          <p>{card.body}</p>
          {card.links.map((url) => <p key={url}><ExtLink url={url} /></p>)}
        </section>)}
        {cards.state === "error" && <p role="status">Urgent problems couldn't be refreshed, so there may be news.</p>}
        <p>{outages.length ? "Other requests" : "Requests"} will wait. Agents can keep working.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => change({ day: goal.day, action: "continue" })}>See more work today</button>
        {onOffDuty && <button type="button" className="btn" onClick={onOffDuty}>Off duty</button>}
        <DecisionBreak reason="goal-met" breakKey={`goal-met:${goal.day}`} folded />
        {error && <p role="alert">{error.message}</p>}
      </>}
    </main>
  </Scope>;
}
