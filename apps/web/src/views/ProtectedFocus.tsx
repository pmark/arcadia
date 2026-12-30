import { withoutCode } from "../design/titles.ts";
import { Fragment, useEffect, useRef, useState } from "react";
import { useBump, useRead, useWrite } from "../client/data.tsx";
import { endProtectedFocus } from "../client/protectedFocus.ts";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { Scope } from "../components/Scope.tsx";
import { PassingIdea } from "../components/PassingIdea.tsx";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import type { FocusRecap, FocusSubject, FocusView } from "../contract/operator.ts";
import { isStepDone } from "../design/status.ts";
import { otherCommitments, restFacts, restLine, servesOutcome, whenWords } from "./protectedFocus.ts";
import { DailyGoalPanel } from "./DailyGoal.tsx";
import type { DailyGoal } from "../../../../src/loop/dailyGoal.ts";
import { PickUp, WorkingRecordView, useWorkingRecord } from "./WorkingRecord.tsx";
import { DecisionBreak } from "./DecisionBreak.tsx";
import { BackAsYouAsked, SetAside, TurnAside } from "./SideWork.tsx";
import { CreativeInterruption } from "./CreativeBlock.tsx";
import "../styles/focus-period.css";

/**
 * The protected focus (F01): the whole app while it is set (App.tsx). One
 * solid view on the opaque canvas, with no sky, header, badge, merge button,
 * companion or announcement around it. It shows the step, the outcome its plan
 * serves and why the rest can wait, from the records; the rest shows only when
 * the operator asks. Only "End focus" ends it.
 */
export function ProtectedFocus({ focus, returnAt, alert, stale, more, held, vision, dismissed, onEnd, goal, onOffDuty, returnedAt }: {
  focus: FocusSubject & { since: string };
  returnAt?: string;
  vision?: string;
  dismissed?: string[];
  alert?: FocusView["alert"];
  /** The last refresh failed: the alerts shown are the last ones read. */
  stale?: boolean;
  /** Anything else that can't wait, shown below the first. */
  more?: FocusView["more"];
  /** The date-only decisions the host held (FocusView.held). */
  held?: FocusView["held"];
  onEnd?: (recap: FocusRecap) => void;
  goal?: DailyGoal | null;
  onOffDuty?: () => void;
  returnedAt?: string;
}) {
  const board = useRead("board", (s) => s.board());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const project = useRead(`project:${focus.project}`, (s) => s.project(focus.project));
  const priority = useWorkPriority();
  const [asked, setAsked] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const { run, busy, error } = useWrite();
  const bump = useBump();
  const heading = useRef<HTMLHeadingElement>(null);
  const working = useWorkingRecord(focus, { board, project, cards, people }, { returnedAt });
  const backAfterAbsence = working.lastHere && working.lastHere >= focus.since && (!returnedAt || working.lastHere > returnedAt);
  // Coming back after a while opens on the exact next action (views/WorkingRecord.tsx); otherwise on the step.
  useEffect(() => { if (!working.returning) heading.current?.focus(); }, []);

  const step = focus.kind === "step" ? board.data?.steps.find((entry) => entry.code === focus.id) ?? null : null;
  const task = focus.kind === "task" ? project.data?.tasks.find((entry) => entry.id === focus.id) ?? null : null;
  const summary = portfolio.data?.projects.find((entry) => entry.slug === focus.project) ?? null;
  const projectTitle = summary?.title ?? board.data?.projects.find((entry) => entry.slug === focus.project)?.title ?? focus.project;
  const read = (r: { state: string; data?: unknown }) => r.data !== undefined && r.data !== null;
  const boardRead = read(board);
  const gone = focus.kind === "step" ? boardRead && !step : focus.kind === "task" && read(project) && !task;
  const done = step ? isStepDone(step) : task ? task.status === "done" : false;
  const serves = servesOutcome(focus, step, project.data ?? null);
  const cardsRead = cards.state !== "error" && read(cards) ? cards.data! : null;
  const ranked = priority.data ? priority.data.ranked : null;
  const commitments = asked ? otherCommitments(focus, board.data ?? null, portfolio.data ?? null, priority.data?.statuses ?? [], people.data ?? [], priority.state === "error") : [];
  // The host keeps this focus: once its view is read, its own firewall says why the rest waits.
  const host = onEnd && !stale && alert !== undefined ? { alert, held: held ?? [] } : undefined;
  const heldDates = new Map((held ?? []).map((entry) => [entry.cardId, entry.dueAt]));
  // Only the first read is waited for; a refresh keeps the last line.
  const rest = (board.state === "reading" && !boardRead) || (cards.state === "reading" && !read(cards)) ? null : restLine(restFacts(focus, board.data ?? null, cardsRead, ranked, host), boardRead);

  return (
    <Scope kind="project" brand={summary?.brand ?? null} className="protected-focus">
      <main className="protected-focus-body stack" aria-labelledby="protected-focus-title">
        <PickUp working={working} />
        <p className="t-label">{focus.kind === "creative" ? "Protected creative block" : "Protected focus"} · {projectTitle} · since {whenWords(focus.since)}</p>
        {returnAt && <p>Planned return <time dateTime={returnAt}>{whenWords(returnAt)}</time></p>}
        <h1 id="protected-focus-title" ref={heading} tabIndex={-1} className="t-title">{withoutCode(step?.title ?? task?.title ?? focus.title)}</h1>
        {alert && stale && <p role="status">This couldn't be refreshed, so it may have changed.</p>}
        {alert && [alert, ...(more ?? [])].map((entry) => {
          const card = cardsRead?.find(({ id }) => id === entry.cardId);
          return <Fragment key={entry.cardId}>
            <section role="alert" className="stack" aria-label="Urgent">
              <h2>{entry.dueAt ? "Decision before you return" : "Needs you now"}</h2>
              <p><strong>{entry.title}</strong></p>
              <p>{entry.why} {entry.dueAt ? <>By <time dateTime={entry.dueAt}>{whenWords(entry.dueAt)}</time>.</> : "Action is needed now."}</p>
              <p>Cost of waiting · {entry.waitingCost}</p>
            </section>
            {focus.kind === "creative" && !stale && <CreativeInterruption since={focus.since} id={focus.id} alert={entry} />}
            {card && <button type="button" className="btn" aria-expanded={reviewing === card.id}
              onClick={() => setReviewing(reviewing === card.id ? null : card.id)}>
              {reviewing === card.id ? "Hide" : "Review"} {card.kind === "product-outage" ? "problem" : "decision"}
            </button>}
            {card && reviewing === card.id && <DecisionCardView card={card} people={people.data} ask={false} showRecoveryLink={false} />}
          </Fragment>;
        })}
        {gone && <p>This {focus.kind === "step" ? "step" : "task"} is no longer in the records. Its focus holds until you end it.</p>}
        {done && <p>It is marked done. Its focus holds until you end it.</p>}
        {step?.detail && <Markdown text={step.detail} compact />}
        <WorkingRecordView working={working} />
        {/* A return is a natural break (F06): what waited is offered folded, under the step. */}
        {backAfterAbsence && onEnd && !stale && <DecisionBreak reason="returned" breakKey={`returned-focus:${focus.since}:${working.lastHere}`} focused />}
        <section className="stack" aria-label="Why this one">
          {focus.kind === "creative" ? <>
            <h2 className="t-label">Declared vision</h2>
            <p>{vision ?? (focus.vision ? "The linked vision isn't available." : "No vision was declared for this block.")}</p>
          </> : <>
            <h2 className="t-label">The outcome it serves</h2>
            {project.state === "reading" && !project.data ? <p>Reading the plan…</p>
              : serves.kind === "plan" ? <p><strong>{serves.plan}</strong>: {serves.outcome}</p> : <p>{serves.why}</p>}
          </>}
          <h2 className="t-label">Why the rest can wait</h2>
          <p>{rest ?? "Reading the rest of the work…"}</p>
        </section>
        {step?.prs && step.prs.length > 0 && <ul className="protected-focus-links">{step.prs.map((url) => <li key={url}><ExtLink url={url} /></li>)}</ul>}
        {onEnd && !stale && <SetAside since={focus.since} />}
        {goal?.state === "set" && <DailyGoalPanel key={goal.day} goal={goal} />}
        <div className="row row-wrap">
          <button type="button" className="btn" aria-expanded={asked} onClick={() => setAsked(!asked)}>{asked ? "Hide status" : "Check status"}</button>
          <PassingIdea project={{ slug: focus.project, title: projectTitle, beside: working.beside }} onKept={working.readIdeas} />
          {onEnd && !stale && focus.kind !== "creative" && <TurnAside focus={focus} title={step?.title ?? task?.title ?? focus.title} projectTitle={projectTitle} returnAt={returnAt} onEnd={onEnd} />}
          {onOffDuty && <button type="button" className="btn" onClick={onOffDuty}>Off duty</button>}
          <button type="button" className="btn" disabled={busy} onClick={() => {
            if (!onEnd) return endProtectedFocus();
            void run(async (source) => {
              const end = source.endFocus?.bind(source);
              if (!end) throw new Error("The host couldn't end focus.");
              const endCurrent = () => focus.kind === "creative" ? end(focus.since, focus.id) : end(focus.since);
              const recap = await endCurrent().catch((error: unknown) => {
                // A lost HTTP response can follow a successful End focus.
                if (error instanceof TypeError) return endCurrent();
                throw error;
              });
              endProtectedFocus();
              onEnd(recap);
              return true;
            }).then((finished) => { if (!finished) bump(); });
          }}>End focus</button>
        </div>
        {error && <p role="alert">{error.message}</p>}
        {asked && <section className="stack" aria-label="Everything else">
          {priority.state === "reading" && <p>Reading project status…</p>}
          {commitments.length > 0 ? <ul aria-label="Other project commitments">
            {commitments.map((entry) => (
              <li key={entry.slug}>
                <strong>{entry.title}</strong> · {entry.commitment} · {entry.who} · {entry.change
                  ? <>Last verified change: {entry.change.description}, <time dateTime={entry.change.at}>{new Date(entry.change.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</time></>
                  : "Last verified change unknown"} · {entry.checkpoint}
              </li>
            ))}
          </ul> : priority.state !== "reading" && <p>{priority.data?.statuses && !priority.data.unread && priority.state === "ready"
            ? "No other projects recorded." : "The list of other projects couldn't be verified."}</p>}
          {commitments.length > 0 && priority.data?.unread && <p>Some project records couldn't be verified.</p>}
          <h3>Open decisions</h3>
          {!cardsRead ? <p>Open decisions couldn't be read, so whether one is waiting is unknown.</p>
            : cardsRead.length === 0 ? <p>No open decisions.</p>
            : <ul>{cardsRead.map((card) => {
              const work = ranked?.find((entry) => entry.target.kind === "card" && entry.target.id === card.id);
              const heldAt = heldDates.get(card.id);
              const due = heldAt ?? work?.consequenceAt;
              return <li key={card.id}>{card.plain?.sentence ?? card.title} · {dismissed?.includes(card.id) ? "Held for this block by your choice" : heldAt ? <>Held · dated <time dateTime={heldAt}>{whenWords(heldAt)}</time>, no cost of waiting recorded</>
                : due ? (work?.waitingCost || work?.customerHarm ? `cost of waiting from ${whenWords(due)}` : `dated ${whenWords(due)}, no cost of waiting recorded`)
                : ranked ? "no deadline recorded" : "deadline unknown"}</li>;
            })}</ul>}
          <p className="t-small">End focus to work on held items.</p>
        </section>}
      </main>
    </Scope>
  );
}

/** Keep a shared room screen quiet without revealing the focus or the decision. */
export function PassiveFocus({ urgent, stale }: { urgent: boolean; stale?: boolean }) {
  return <Scope kind="portfolio" brand={null} className="protected-focus">
    <main className="protected-focus-body stack">
      <h1>Protected focus</h1>
      {urgent && <p>Check Operator. Something needs you now.{stale && " This couldn't be refreshed, so it may have changed."}</p>}
    </main>
  </Scope>;
}

export function FocusReturn({ recap, close, since }: { recap: FocusRecap; close: () => void; since?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <Scope kind="portfolio" brand={null} className="protected-focus">
    <main className="protected-focus-body stack" aria-labelledby="focus-return-title">
      <h1 id="focus-return-title" ref={heading} tabIndex={-1}>Back from focus</h1>
      <h2>{recap.held.length} held {recap.held.length === 1 ? "update" : "updates"}</h2>
      {recap.recordsUnknown && <p>Some project records couldn't be verified. More updates may have waited.</p>}
      {recap.held.length > 0 && <ul>{recap.held.map(({ id, title, project, dueAt }) => <li key={id}>{title} · {project}{dueAt && <> · held, dated <time dateTime={dueAt}>{whenWords(dueAt)}</time></>}</li>)}</ul>}
      {!!recap.unanswered?.length && <section className="stack" aria-label="Urgent, still open">
        <h2>Urgent, still open</h2>
        <ul>{recap.unanswered.map(({ cardId, title, dueAt, waitingCost }) => <li key={cardId}>
          {title} · {dueAt ? <time dateTime={dueAt}>{whenWords(dueAt)}</time> : "Now"} · {waitingCost}
        </li>)}</ul>
      </section>}
      {recap.gaps.length > 0 && <section className="stack" aria-label="Unknown coverage">
        <h2>Unknown coverage</h2>
        <p>Arcadia has no worker watch recorded for these intervals. The list of updates may be incomplete.</p>
        <ul>{recap.gaps.map(({ from, to }) => <li key={from}><time dateTime={from}>{whenWords(from)}</time> to <time dateTime={to}>{whenWords(to)}</time></li>)}</ul>
      </section>}
      <BackAsYouAsked />
      {since && <DecisionBreak reason="focus-ended" breakKey={`focus-ended:${since}`} />}
      <button type="button" className="btn" onClick={close}>Done</button>
    </main>
  </Scope>;
}
