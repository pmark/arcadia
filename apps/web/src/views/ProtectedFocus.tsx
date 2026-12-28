import { useEffect, useRef, useState } from "react";
import { useRead } from "../client/data.tsx";
import { endProtectedFocus, type ProtectedFocus as Focus } from "../client/protectedFocus.ts";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { Scope } from "../components/Scope.tsx";
import { PassingIdea } from "../components/PassingIdea.tsx";
import { isStepDone } from "../design/status.ts";
import { otherCommitments, restFacts, restLine, servesOutcome, whenWords } from "./protectedFocus.ts";
import { PickUp, WorkingRecordView, useWorkingRecord } from "./WorkingRecord.tsx";
import "../styles/focus-period.css";

/**
 * The protected focus (F01): the whole app while it is set (App.tsx). One
 * solid view on the opaque canvas, with no sky, header, badge, merge button,
 * companion or announcement around it. It shows the step, the outcome its plan
 * serves and why the rest can wait, from the records; the rest shows only when
 * the operator asks. Only "End focus" ends it.
 */
export function ProtectedFocus({ focus }: { focus: Focus }) {
  const board = useRead("board", (s) => s.board());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const project = useRead(`project:${focus.project}`, (s) => s.project(focus.project));
  const priority = useWorkPriority();
  const [asked, setAsked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const working = useWorkingRecord(focus, { board, project, cards, people });
  // Coming back after a while opens on the exact next action (views/WorkingRecord.tsx); otherwise on the step.
  useEffect(() => { if (!working.returning) heading.current?.focus(); }, []);

  const step = focus.kind === "step" ? board.data?.steps.find((entry) => entry.code === focus.id) ?? null : null;
  const task = focus.kind === "task" ? project.data?.tasks.find((entry) => entry.id === focus.id) ?? null : null;
  const summary = portfolio.data?.projects.find((entry) => entry.slug === focus.project) ?? null;
  const projectTitle = summary?.title ?? board.data?.projects.find((entry) => entry.slug === focus.project)?.title ?? focus.project;
  const read = (r: { state: string; data?: unknown }) => r.data !== undefined && r.data !== null;
  const boardRead = read(board);
  const gone = focus.kind === "step" ? boardRead && !step : read(project) && !task;
  const done = step ? isStepDone(step) : task ? task.status === "done" : false;
  const serves = servesOutcome(focus, step, project.data ?? null);
  const cardsRead = cards.state !== "error" && read(cards) ? cards.data! : null;
  const ranked = priority.data ? priority.data.ranked : null;
  const commitments = asked ? otherCommitments(focus, board.data ?? null, portfolio.data ?? null, priority.data?.statuses ?? [], people.data ?? [], priority.state === "error") : [];
  // Only the first read is waited for; a refresh keeps the last line.
  const rest = (board.state === "reading" && !boardRead) || (cards.state === "reading" && !read(cards)) ? null : restLine(restFacts(focus, board.data ?? null, cardsRead, ranked), boardRead);

  return (
    <Scope kind="project" brand={summary?.brand ?? null} className="protected-focus">
      <main className="protected-focus-body stack" aria-labelledby="protected-focus-title">
        <PickUp working={working} />
        <p className="t-label">Protected focus · {projectTitle} · since {whenWords(focus.since)}</p>
        <h1 id="protected-focus-title" ref={heading} tabIndex={-1} className="t-title">{step?.title ?? task?.title ?? focus.title}</h1>
        {gone && <p>This {focus.kind === "step" ? "step" : "task"} is no longer in the records. Its focus holds until you end it.</p>}
        {done && <p>It is marked done. Its focus holds until you end it.</p>}
        {step?.detail && <Markdown text={step.detail} compact />}
        <WorkingRecordView working={working} />
        <section className="stack" aria-label="Why this one">
          <h2 className="t-label">The outcome it serves</h2>
          {project.state === "reading" && !project.data ? <p>Reading the plan…</p>
            : serves.kind === "plan" ? <p><strong>{serves.plan}</strong>: {serves.outcome}</p> : <p>{serves.why}</p>}
          <h2 className="t-label">Why the rest can wait</h2>
          <p>{rest ?? "Reading the rest of the work…"}</p>
        </section>
        {step?.prs && step.prs.length > 0 && <ul className="protected-focus-links">{step.prs.map((url) => <li key={url}><ExtLink url={url} /></li>)}</ul>}
        <div className="row">
          <button type="button" className="btn" aria-expanded={asked} onClick={() => setAsked(!asked)}>{asked ? "Hide status" : "Check status"}</button>
          <PassingIdea project={{ slug: focus.project, title: projectTitle, beside: working.beside ?? undefined }} />
          <button type="button" className="btn" onClick={endProtectedFocus}>End focus</button>
        </div>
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
              const due = ranked?.find((work) => work.target.kind === "card" && work.target.id === card.id)?.consequenceAt;
              return <li key={card.id}>{card.plain?.sentence ?? card.title} · {due ? `cost of waiting from ${whenWords(due)}` : ranked ? "no deadline recorded" : "deadline unknown"}</li>;
            })}</ul>}
          <p className="t-small">End focus to answer or change any of these.</p>
        </section>}
      </main>
    </Scope>
  );
}
