import { useId, useState } from "react";
import type { DailyGoal, DailyGoalChange } from "../../../../src/loop/dailyGoal.ts";
import { useWrite } from "../client/data.tsx";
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
  return <Scope kind="portfolio" brand={null} className="protected-focus">
    <main className="protected-focus-body stack" aria-labelledby="goal-met">
      <h1 id="goal-met">Today's goal is met</h1>
      {!passive && <>
        <p>{goal.title}</p>
        <p>Requests will wait. Agents can keep working.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => change({ day: goal.day, action: "continue" })}>See more work today</button>
        {onOffDuty && <button type="button" className="btn" onClick={onOffDuty}>Off duty</button>}
        <DecisionBreak reason="goal-met" breakKey={`goal-met:${goal.day}`} folded />
        {error && <p role="alert">{error.message}</p>}
      </>}
    </main>
  </Scope>;
}
