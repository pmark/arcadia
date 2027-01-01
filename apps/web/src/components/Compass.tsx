import { withoutCode } from "../design/titles.ts";
import { useState, type ReactNode } from "react";
import type { DecisionCard, LoopProject, Persona } from "../contract/operator.ts";
import { notifyWrote, useBump, useSource, useWrite } from "../client/data.tsx";
import { answerSoon, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { useTalk } from "../client/talk.tsx";
import { go } from "../client/router.ts";
import { projectCompass, type CompassAction, type CompassMove } from "../design/compass.ts";
import { Failed } from "./Reading.tsx";
import { coordinatorName, withNames } from "../contract/personaNames.ts";
import { heldRequestsLine, priorityHref, priorityRequests, projectPriority, ROTATION_UNAVAILABLE, useWorkPriority } from "./WorkPriority.tsx";
import { SharedNext } from "./SharedNext.tsx";
import { TapFold } from "./TapRow.tsx";

/** What an ask says while it goes, with the coordinator's shown name. */
const askedWords = (state: "sending" | "sent" | "failed"): string => {
  const who = coordinatorName();
  return { sending: `Asking ${who}…`, sent: `Asked. ${who}'s answer arrives below in the conversation.`, failed: `Couldn't reach ${who}. Tap to ask again.` }[state];
};

/** The host's refusal when a request changed after the operator reviewed it (src/loop/cards.ts answerCard). */
const STALE = /review it again/;
const STALE_WORDS = "This request changed. You can't submit until you review it again.";

/**
 * The Project page's compass (design/compass.ts): where the project is
 * heading, Arcadia's read, what it wonders when progress stalls, and a menu
 * of next moves, each with what it does. A move is always the operator's
 * tap; asking Rowan puts the question in the room, where the answer arrives.
 */
export function Compass({ project, cards, people, rows }: { project: LoopProject; cards: readonly DecisionCard[]; people: readonly Persona[]; /** The page's own ways on, a row each. */ rows?: ReactNode }) {
  const compass = projectCompass({ project, cards, people });
  const priority = useWorkPriority();
  const currentPriority = priority.state === "ready" ? priority.data : null;
  const ranked = currentPriority ? projectPriority(currentPriority, project.slug) : null;
  // With the host's shared status, its milestone and primary control lead; the compass adds its read and menu.
  // A failed refresh keeps the last statuses, so the panel stays to say so and offer Check again.
  const shared = !!priority.data?.statuses;
  const heldLine = heldRequestsLine(priorityRequests(cards, currentPriority).held.length);
  const { run, busy, error } = useWrite();
  const talk = useTalk();
  const source = useSource();
  const bump = useBump();
  // What was asked, for this project only: the page keeps the compass mounted across projects.
  const [asked, setAsked] = useState<{ slug: string; id: string; state: "sending" | "sent" | "failed" } | null>(null);
  const askedHere = asked?.slug === project.slug ? asked : null;
  // An answer waits a few seconds with Undo, as on the card itself (client/answerSoon.ts).
  const answerCard = compass.moves.find((m) => m.action.kind === "answer")?.action;
  // The revision the operator reviewed rides with the answer, so a host change during Undo refuses it (#3724).
  // The pending status stays on the card they chose, even if an update moves another card into the first slot.
  const [reviewed, setReviewed] = useState<{ cardId: string; revision: string | undefined } | null>(null);
  const pending = usePendingAnswer(reviewed?.cardId ?? (answerCard?.kind === "answer" ? answerCard.cardId : ""));
  if (reviewed && !pending) setReviewed(null); // sent, undone or reviewed again: the action is over
  const pendingCard = pending ? cards.find((card) => card.id === pending.pending.cardId) : undefined;
  const stale = !!pending && ((pending.kind === "failed" && STALE.test(pending.error.message)) ||
    (pending.kind !== "sending" && reviewed?.cardId === pending.pending.cardId && !!pendingCard && !pendingCard.answer && pendingCard.selectionRevision !== reviewed.revision));
  const slug = project.slug;
  const { heading } = compass;
  const pct = heading && heading.total > 0 ? Math.round((heading.done / heading.total) * 100) : 0;

  const act = (move: CompassMove) => {
    const a: CompassAction = move.action;
    switch (a.kind) {
      case "answer": {
        const revision = cards.find((card) => card.id === a.cardId)?.selectionRevision;
        answerSoon({ cardId: a.cardId, optionId: a.optionId, label: move.label, consequence: move.consequence }, async () => {
          await source.answerCard(a.cardId, { optionId: a.optionId, note: "Answered from the Project compass", ...(revision ? { expectedRevision: revision } : {}) });
          bump();
          notifyWrote();
        });
        return setReviewed({ cardId: a.cardId, revision });
      }
      case "open-card":
        return go({ name: "project", slug, tab: "map", sheet: { kind: "card", id: a.cardId } });
      case "open-task":
        return go({ name: "project", slug, tab: "map", sheet: { kind: "task", id: a.taskId } });
      case "open-plans":
        return go({ name: "project", slug, tab: "map", sheet: heading ? { kind: "plan", id: heading.planId } : null });
      case "open-board":
        return go({ name: "board", step: a.code });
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
      case "ask": {
        const id = move.id;
        setAsked({ slug, id, state: "sending" });
        const done = (state: "sent" | "failed") => setAsked((now) => (now?.slug === slug && now.id === id ? { slug, id, state } : now));
        return void talk.send(slug, a.text).then((sent) => done(sent === false ? "failed" : "sent"), () => done("failed"));
      }
      case "open-link":
        return;
    }
  };

  const evidence = (
    <>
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
    </>
  );
  const answering = (
    <>
      {pending && stale && (
        <div className="row compass-pending" role="status">
          <span className="grow">{STALE_WORDS}</span>
          <button type="button" className="btn" onClick={() => {
            // Drops the stale answer without sending it; the current choices then show for a fresh tap.
            if (undoAnswer(pending.pending.cardId)) {
              setReviewed(null);
              bump();
            }
          }}>
            Review current choices
          </button>
        </div>
      )}
      {pending && !stale && (
        <div className="row compass-pending" role="status">
          <span className="grow">
            {pending.kind === "failed" ? `Couldn't send “${pending.pending.label}”.` : pending.kind === "sending" ? `Sending “${pending.pending.label}”…` : `Answering “${pending.pending.label}” in a few seconds.`}
          </span>
          {pending.kind === "failed" ? (
            <button type="button" className="btn" onClick={() => void sendNow(pending.pending.cardId)}>
              Try again
            </button>
          ) : (
            pending.kind === "waiting" && (
              <button type="button" className="btn" onClick={() => undoAnswer(pending.pending.cardId)}>
                Undo
              </button>
            )
          )}
        </div>
      )}
    </>
  );
  const moves = compass.moves.filter((move) => (!ranked && !shared) || (move.action.kind !== "answer" && move.action.kind !== "open-card"));
  const menu = moves.length > 0 && (
    <div className="options compass-moves" role="group" aria-label="Next moves">
      {moves.map((m) =>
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
            data-recommended={m.recommended && !ranked && !shared ? "" : undefined}
            disabled={busy || pending !== null || (m.action.kind === "ask" && askedHere?.id === m.id && askedHere.state !== "failed")}
            onClick={() => act(m)}
          >
            <span className="row">
              <span className="option-label grow">{m.label}</span>
              {m.recommended && !ranked && !shared && (
                <span className="t-label recommend">
                  <span aria-hidden="true">★ </span>Best next move
                </span>
              )}
            </span>
            <span className="option-consequence">{m.action.kind === "ask" && askedHere?.id === m.id ? askedWords(askedHere.state) : withNames(m.consequence)}</span>
          </button>
        ),
      )}
    </div>
  );

  // The order decides which page this is. Until it has answered once, say so: an older host's page would flash first.
  if (priority.state === "reading" && priority.data === undefined) {
    return (
      <section className="compass panel stack" aria-label="Where this project stands" aria-busy="true">
        <p className="t-title">One moment.</p>
      </section>
    );
  }

  // The host's shared status leads: one step, the goal, then Arcadia's read behind a row.
  if (shared) {
    return (
      <section className="compass project-top" aria-label="Where this project stands" data-state={compass.state} data-you={compass.operatorHolds ? "" : undefined}>
        {answering}
        <SharedNext project={slug} rows={rows}>
          <div className="panel tap-rows">
            <TapFold title="What Arcadia sees">
              <p className="t-heading compass-sentence">{compass.read}</p>
              {evidence}
              {heldLine && <p>{heldLine}</p>}
              {menu}
            </TapFold>
          </div>
        </SharedNext>
        {error && <Failed error={error} />}
      </section>
    );
  }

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
        {evidence}
      </div>
      {answering}
      {/* An older host sends the order without project status: its first item here, as before. */}
      {ranked && priority.data && (
        <div className="stack" data-work-revision={priority.data.revision}>
          {heldLine && <p className="t-small">{heldLine}</p>}
          {ranked.here && <>
            <a className="btn btn-wrap" href={priorityHref(ranked.here)}>{withoutCode(ranked.here.title)}</a>
            {ranked.here.explanation && <p className="t-small">{ranked.here.explanation}</p>}
          </>}
          {ranked.elsewhere && <p className="t-small">Unblock more work elsewhere · <a href={priorityHref(ranked.elsewhere)}>{withoutCode(ranked.elsewhere.title)}</a></p>}
          {!priority.data.rotationAvailable && <p className="t-small">{ROTATION_UNAVAILABLE}</p>}
        </div>
      )}
      {menu}
      {error && <Failed error={error} />}
    </section>
  );
}
