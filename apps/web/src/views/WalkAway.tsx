import { useEffect, useRef, useState } from "react";
import { href } from "../client/router.ts";
import type { Board, BoardStep } from "../contract/operator.ts";
import { EnoughToday } from "./EnoughToday.tsx";
import {
  AGREED_EXCEPTIONS, capture, captureAttempts, eveningEvents, interveningChanges, offDuty, recheckM1, recheckM2, returnsLine,
  SAMPLE_CONSENT, STEP_ACTION, STEP_TIME, threadRecord, WALK_AWAY_STEPS, type Return
} from "./walkAwayReplay.ts";
import "../styles/focus-period.css";

/** The M2 rehearsal on the sample projects: capture, abrupt exit, quiet evening, next-day resume. */
export function WalkAway({ step, board, onClose, now = () => performance.now() }: {
  step: BoardStep;
  board: Board;
  onClose: () => void;
  now?: () => number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const others = board.projects.filter((project) => project.slug !== step.project).map((project) => project.title);
  const threadProject = board.projects.find((project) => project.slug === step.project)?.title ?? step.project;
  const before = recheckM1(others);
  const [at, setAt] = useState(0);
  const [returns, setReturns] = useState<Return[]>([]);
  const [shownAt, setShownAt] = useState<number | null>(null);
  const [rehearseTime, setRehearseTime] = useState(false);
  const phase = WALK_AWAY_STEPS[at];
  const reached = (name: (typeof WALK_AWAY_STEPS)[number]) => at >= WALK_AWAY_STEPS.indexOf(name);
  const next = WALK_AWAY_STEPS[at + 1];
  const [saved, refused] = captureAttempts(step.title).map((attempt) => capture(attempt, SAMPLE_CONSENT));
  const evening = offDuty(eveningEvents());
  const thread = threadRecord();
  const after = phase === "resume" ? recheckM1(others) : null;
  const answered = returns.length > 0 && shownAt === null;
  const resumed = phase === "resume" && answered && returns.at(-1)?.resumed === true;
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const advance = () => {
    if (next === "resume") setShownAt(now());
    setAt(at + 1);
  };
  const answer = (resumed: boolean) => {
    setReturns([...returns, { seconds: Math.max(0, Math.round((now() - (shownAt ?? now())) / 1000)), resumed }]);
    setShownAt(null);
  };

  return <dialog ref={dialog} className="panel focus-period" aria-labelledby="walk-away-promise" onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    {rehearseTime ? <EnoughToday onClose={onClose} checkEarlier={() => ({
      m1: recheckM1(others).passed,
      m2: resumed && recheckM2(step.title, threadProject),
    })} /> : <div className="stack">
      <header>
        <p className="t-label">Simulated walk away · {STEP_TIME[phase]}</p>
        <h2 id="walk-away-promise">{step.title}</h2>
      </header>
      <p>{before.passed ? `M1 proof rechecked · ${before.alerts} replay alert, ${before.missed} missed urgent decisions` : "M2 waits for M1 proof: the M1 replay check failed."}</p>
      {before.passed && <>
        {reached("capture") && saved.kind === "saved" && <section aria-label="Captured idea">
          <h3>Idea kept · {saved.at}</h3>
          <blockquote>{saved.text}</blockquote>
          <p>Destination · {saved.destination}</p>
          <p>Comes back · {saved.revival}</p>
          <p className="t-small">One utterance; nothing was launched or classified.</p>
        </section>}
        {reached("refused") && refused.kind === "refused" && <p role="status"><strong>Refused save · {refused.at}</strong><br />{refused.reason}</p>}
        {reached("exit") && <p><strong>Session closed abruptly · {STEP_TIME.exit}</strong><br />No handoff was written. The thread stays in its working record.</p>}
        {reached("evening") && <section aria-label="Quiet evening">
          <h3>Off duty · {STEP_TIME.evening}</h3>
          <p>Agreed exceptions · {AGREED_EXCEPTIONS.join(", ")}</p>
          {evening.alerts.map((event) => <p key={event.at} role={phase === "evening" ? "alert" : undefined}><strong>Exception · {event.exception} · {event.at}</strong><br />{event.project} · {event.text}</p>)}
          <p>Evening alerts: {evening.alerts.length} · held for morning: {evening.held.length}</p>
        </section>}
        {phase === "resume" && <section aria-label="Resume the thread">
          <h3>Pick up the thread · {threadProject}</h3>
          <dl className="vision-facts">
            <dt>Hypothesis</dt><dd>{thread.hypothesis}</dd>
            <dt>Ruled out</dt><dd><ul>{thread.ruledOut.map((path) => <li key={path}>{path}</li>)}</ul></dd>
            <dt>Evidence</dt><dd><ul>{thread.evidence.map((item) => <li key={item}>{item}</li>)}</ul></dd>
            <dt>Exact next action</dt><dd>{thread.nextAction}</dd>
          </dl>
          <h4>While you were away</h4>
          <ul>{interveningChanges(eveningEvents(), threadProject).map((change) => <li key={change.at}>{change.at} · {change.text}{change.touchesThread && " · touches this thread: rebase on the new main"}</li>)}</ul>
          <p>{after?.passed ? `M1 rechecked on return · ${after.alerts} replay alert, ${after.missed} missed urgent decisions` : "M1 recheck failed on return; M1 stays open."}</p>
          {shownAt !== null && <div className="row">
            <button type="button" className="btn" onClick={() => answer(true)}>I’m back on the thread</button>
            <button type="button" className="btn" onClick={() => answer(false)}>I lost the thread</button>
          </div>}
          {answered && <button type="button" className="btn" onClick={() => setAt(0)}>Walk away again</button>}
          {step.code === "AR-1" && after?.passed && resumed && recheckM2(step.title, threadProject) &&
            <button type="button" className="btn" onClick={() => setRehearseTime(true)}>Rehearse a shorter day</button>}
        </section>}
        <p>{returnsLine(returns)}</p>
        {next && next !== "focus" && <button type="button" className="btn" onClick={advance}>{STEP_ACTION[next]}</button>}
      </>}
      <p className="t-small">Times, ideas and events are simulated. Nothing is saved or sent; the return time is measured only in this open dialog.</p>
      <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
      <a onClick={onClose} href={href({ name: "vision", landmark: "M2" })}>M2 milestone proof</a>
      <a onClick={onClose} href={href({ name: "vision", landmark: "M1" })}>Recheck M1 milestone</a>
    </div>}
  </dialog>;
}
