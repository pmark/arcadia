import { useState } from "react";
import type { DecisionCard, LoopProject, Persona } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { useTalk } from "../client/talk.tsx";
import { go } from "../client/router.ts";
import { projectCompass, type CompassAction, type CompassMove } from "../design/compass.ts";
import { Failed } from "./Reading.tsx";

/**
 * The Project page's compass (design/compass.ts): where the project is
 * heading, Arcadia's read, what it wonders when progress stalls, and a menu
 * of next moves, each with what it does. A move is always the operator's
 * tap; asking Rowan puts the question in the room, where the answer arrives.
 */
export function Compass({ project, cards, people }: { project: LoopProject; cards: readonly DecisionCard[]; people: readonly Persona[] }) {
  const compass = projectCompass({ project, cards, people });
  const { run, busy, error } = useWrite();
  const talk = useTalk();
  const [asked, setAsked] = useState<string | null>(null);
  const slug = project.slug;
  const { heading } = compass;
  const pct = heading && heading.total > 0 ? Math.round((heading.done / heading.total) * 100) : 0;

  const act = (move: CompassMove) => {
    const a: CompassAction = move.action;
    switch (a.kind) {
      case "answer":
        return void run((s) => s.answerCard(a.cardId, { optionId: a.optionId }));
      case "open-card":
        return go({ name: "project", slug, tab: "map", sheet: { kind: "card", id: a.cardId } });
      case "open-task":
        return go({ name: "project", slug, tab: "map", sheet: { kind: "task", id: a.taskId } });
      case "open-plans":
        return go({ name: "project", slug, tab: "map", sheet: heading ? { kind: "plan", id: heading.planId } : null });
      case "resume":
        return void run((s) => s.setPaused(slug, false));
      case "restart":
        return void run((s) => s.restartTask(slug, a.taskId));
      case "approve":
        return void run((s) => s.approvePlan(slug, a.planId));
      case "start-plan":
        return void run((s) => s.startPlan(slug, a.planId));
      case "promote":
        return void run((s) => s.promoteProposal(slug, a.proposalId));
      case "ask":
        setAsked(move.id);
        return void talk.send(slug, a.text);
      case "open-link":
        return;
    }
  };

  return (
    <section className="compass panel stack" aria-labelledby={`compass-read-${slug}`} data-state={compass.state} data-you={compass.operatorHolds ? "" : undefined}>
      {heading && (
        <div className="compass-heading stack">
          <p className="t-label compass-kicker">Heading toward</p>
          <p className="compass-plan">{heading.title}</p>
          {heading.outcome && <p className="t-small compass-outcome">{heading.outcome.length > 240 ? `${heading.outcome.slice(0, 237).trimEnd()}…` : heading.outcome}</p>}
          <div className="row compass-progress">
            <span className="compass-bar grow" role="progressbar" aria-label="Steps finished" aria-valuemin={0} aria-valuemax={heading.total} aria-valuenow={heading.done}>
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className="t-small">
              {heading.done} of {heading.total} steps
            </span>
          </div>
        </div>
      )}
      <div className="compass-read stack">
        <p className="t-label compass-kicker">{compass.operatorHolds ? "Arcadia's read · you can move this" : "Arcadia's read"}</p>
        <h2 id={`compass-read-${slug}`} className="t-heading compass-sentence">
          {compass.read}
        </h2>
        {compass.why.length > 0 && (
          <ul className="compass-why t-small">
            {compass.why.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {compass.wonder && <p className="compass-wonder">{compass.wonder}</p>}
        {compass.also.length > 0 && (
          <ul className="compass-also t-small">
            {compass.also.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
      {compass.moves.length > 0 && (
        <div className="options compass-moves" role="group" aria-label="Next moves">
          {compass.moves.map((m) =>
            m.action.kind === "open-link" ? (
              <a key={m.id} className="option option-tap" href={m.action.url} target="_blank" rel="noreferrer" data-quiet="">
                <span className="option-label">{m.label}</span>
                <span className="option-consequence">{m.consequence}</span>
              </a>
            ) : (
              <button
                key={m.id}
                type="button"
                className="option option-tap"
                data-recommended={m.recommended ? "" : undefined}
                disabled={busy || (m.action.kind === "ask" && asked === m.id)}
                onClick={() => act(m)}
              >
                <span className="row">
                  <span className="option-label grow">{m.label}</span>
                  {m.recommended && (
                    <span className="t-label recommend">
                      <span aria-hidden="true">★ </span>Best next move
                    </span>
                  )}
                </span>
                <span className="option-consequence">{m.action.kind === "ask" && asked === m.id ? "Asked. Rowan's answer arrives below in the conversation." : m.consequence}</span>
              </button>
            ),
          )}
        </div>
      )}
      {error && <Failed error={error} />}
    </section>
  );
}
