import { useEffect, useRef, useState } from "react";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { wakeSentence } from "../components/BackBurner.tsx";
import type { Board, BoardStep, DecisionCard, Persona } from "../contract/operator.ts";
import { isStepDone } from "../design/status.ts";
import { advanceReplay, COVERAGE_GAP, missedUrgent, replayCommitments, replayEvents, RETURN_MINUTE } from "./focusReplay.ts";
import "../styles/focus-period.css";

export function FocusPeriod({ step, board, people, cards, cardsKnown, rehearsal, onClose }: {
  step: BoardStep;
  board: Board;
  people: Persona[];
  cards: DecisionCard[];
  cardsKnown: boolean;
  rehearsal: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const proof = useRead("vision:focus-proof", (source) => rehearsal ? Promise.resolve(null) : source.vision?.() ?? Promise.resolve(null));
  const proved = proof.state === "ready" && !!proof.data?.evidence?.trace.m0?.provedAt;
  const [checking, setChecking] = useState(false);
  const others = board.projects.filter((project) => project.slug !== step.project);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  return <dialog ref={dialog} className="panel focus-period" aria-labelledby="focus-promise" onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <div className="stack">
      <header>
        <p className="t-label">{rehearsal ? "Simulated focus period" : proved ? "Protected board focus" : "M0 proof required"}</p>
        <h2 id="focus-promise">{step.title}</h2>
      </header>
      {rehearsal ? <Replay projects={others.map((project) => project.title)} /> : proved
        ? <p>Board badges are quiet. Background notifications follow your existing settings. Decision deadlines and delivery coverage are unknown here.</p>
        : <p>Live M1 waits for verified M0.6 proof.</p>}
      {(rehearsal || proved) && <>
        <button type="button" className="btn" aria-expanded={checking} onClick={() => setChecking(!checking)}>{checking ? "Hide status" : "Check status"}</button>
        {checking && <section aria-label="Other project commitments">
          {others.map((project, index) => <div key={project.slug}>
            <h3>{project.title}</h3>
            {rehearsal ? <p>{replayCommitments[index]?.title} · {replayCommitments[index]?.agent} · {replayCommitments[index]?.wake}</p> :
              <ul>{board.steps.filter((other) => other.project === project.slug && !isStepDone(other)).map((other) => {
              const id = other.task?.persona ?? other.persona;
              const agent = other.kind === "you" ? "You" : people.find((person) => person.id === id)?.name ?? id ?? "Unassigned";
              return <li key={other.code}>{other.title} · {agent} · {wakeSentence(other) || "No wake condition recorded"}</li>;
            })}</ul>}
          </div>)}
          {!rehearsal && <section aria-label="Open decisions">
            {!cardsKnown && <p>Current decisions could not be verified.</p>}
            {cardsKnown && cards.length === 0 && <p>No open decisions.</p>}
            {cards.map((card) => <p key={card.id}><a onClick={onClose} href={href({ name: "board", step: null, focus: { kind: "card", id: card.id } })}>{card.title}</a></p>)}
          </section>}
        </section>}
      </>}
      <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
      <a onClick={onClose} href={href({ name: "vision", landmark: rehearsal || proved ? "M1" : "M0" })}>{rehearsal || proved ? "M1 milestone proof" : "M0 milestone proof"}</a>
      {(rehearsal || proved) && <a onClick={onClose} href={href({ name: "vision", landmark: "M2" })}>Next demonstration · M2</a>}
    </div>
  </dialog>;
}

function Replay({ projects }: { projects: string[] }) {
  const events = replayEvents(projects);
  const [state, setState] = useState({ minute: 0, alerts: [] as number[] });
  const next = [15, 30, 45, 60, 75, RETURN_MINUTE].find((minute) => minute > state.minute);
  const urgent = events.find((event, index) => event.kind === "decision" && state.alerts.includes(index));
  return <>
    <p><strong>{state.minute} of {RETURN_MINUTE} minutes elapsed</strong></p>
    {urgent && urgent.kind === "decision" ? state.minute < urgent.due
      ? <p role="alert"><strong>Urgent · due at minute {urgent.due}</strong><br />{urgent.text}</p>
      : <p><strong>Urgent decision expired at minute {urgent.due}</strong><br />{urgent.text}</p>
      : <p>No active urgent decision in the replay.</p>}
    <p>{state.minute >= COVERAGE_GAP.from ? <><strong>Missing coverage</strong> · minutes {COVERAGE_GAP.from}–{COVERAGE_GAP.to}</> : "No coverage gap so far."}</p>
    <p>Replay alerts shown: {state.alerts.length} · known missed urgent decisions: {missedUrgent(state, events)}{state.minute >= COVERAGE_GAP.from && " · unknown during gap"}</p>
    {next !== undefined && <button type="button" className="btn" onClick={() => setState(advanceReplay(state, next, events))}>Replay to minute {next}</button>}
    <details>
      <summary>Replay tracks</summary>
      <div className="focus-tracks" tabIndex={0} role="region" aria-label="Aligned replay tracks">
        <table>
          <thead><tr><th scope="col">Track</th>{[15, 30, 45, 60, 75, 90].map((minute) => <th key={minute} scope="col">{minute} min</th>)}</tr></thead>
          <tbody>
            <tr><th scope="row">Project events</th>{events.map((event) => <td key={event.at}>{event.at <= state.minute && `${event.project} · ${event.text}`}</td>)}<td /><td /><td /></tr>
            <tr><th scope="row">Alerts shown</th>{events.map((event, index) => <td key={event.at}>{state.alerts.includes(index) && "Urgent decision"}</td>)}<td /><td /><td /></tr>
            <tr><th scope="row">Coverage</th><td /><td /><td /><td colSpan={2}>{state.minute >= COVERAGE_GAP.from && "Missing 60–75 min"}</td><td /></tr>
          </tbody>
        </table>
      </div>
    </details>
    <p className="t-small">Times and events are simulated. Elapsed time records no attention or acknowledgment.</p>
  </>;
}
