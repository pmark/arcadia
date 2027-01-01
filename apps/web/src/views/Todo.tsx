import { useEffect, useRef, useState } from "react";
import { AddTodo } from "../components/AddTodo.tsx";
import { ProjectGroups, ProjectName } from "../components/ProjectGroups.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { SwipeCard, useLeaving, type Side } from "../components/SwipeCard.tsx";
import { TapRow } from "../components/TapRow.tsx";
import { PRIORITY_STALE, priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import { useAskAgain, useOverHttp, useRead, useSourceWithRefresh } from "../client/data.tsx";
import { useHomeReadRetry, useHomeReadsLive } from "../client/network.ts";
import { usePrFlow } from "../client/prFlow.ts";
import { useLong } from "../client/useLong.ts";
import { href } from "../client/router.ts";
import { useSitesWaiting } from "../client/siteWaiting.ts";
import { useKeptToday } from "../client/todoDay.ts";
import type { ProjectSummary } from "../contract/operator.ts";
import { minutesWords } from "../design/nextWords.ts";
import { dayIn, dayWords, halves, todosOf, type Todo } from "../design/todo.ts";
import { withoutCovered } from "./NextStep.tsx";
import { plainTitle } from "./one.ts";

const LONG_TITLE = 48;
const hrefOf = ({ target, project }: Todo) => priorityHref({ target, project } as Parameters<typeof priorityHref>[0]);

/**
 * The operator's to-do list (docs/design/next-step/README.md, "The to-do
 * list"). First it gets shorter, one card at a time: left puts a step off, and
 * the host's own rule says which day it returns; right keeps it for today. Then
 * only what was kept is shown. Nothing is deleted, and every press can be undone.
 */
export function TodoPage() {
  const priority = useWorkPriority();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const { sites } = useSitesWaiting();
  const { view: flow } = usePrFlow();
  const overHttp = useOverHttp();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useAskAgain());
  const live = !overHttp || (fresh && priority.state === "ready");
  const long = useLong(!live);
  // A step is always shown with whose it is, so the projects are waited for too.
  const opening = priority.state === "reading" || (!!priority.data?.next && portfolio.state === "reading");
  if (!priority.data?.next || (!portfolio.data && portfolio.state === "reading")) {
    return (
      <section className="zen next-step" aria-busy={opening}>
        <div className="panel zen-panel stack">
          <h1 className="t-title zen-sentence">{opening ? "One moment." : "Arcadia can't read your list right now."}</h1>
          {!opening && <a className="btn btn-large" href={href({ name: "board", step: null, home: "full" })}>See the whole list</a>}
        </div>
      </section>
    );
  }
  const todos = todosOf(withoutCovered(priority.data.next, new Set(sites.flatMap(({ steps }) => steps))));
  return (
    <section className="zen next-step" aria-label="Your to-do list">
      {(long || (!live && priority.state === "error")) && <p className="panel t-small" role="status">{priority.state === "error" ? PRIORITY_STALE : "Saved status. Refresh before acting on it."}</p>}
      <TodoView todos={todos} projects={portfolio.data?.projects ?? []} live={live} merges={flow.on ? flow.prs.filter(({ owner, stage }) => owner === "operator" && stage === "ready").length : 0} />
    </section>
  );
}

/** What the last swipe did, and how to take it back. */
interface Did { id: string; side: Side | "added"; line: string; code: string }

export function TodoView({ todos, projects, live, merges = 0 }: { todos: Todo[]; projects: ProjectSummary[]; live: boolean; /** Finished changes only the operator can merge. They can't be put off here. */ merges?: number }) {
  const { source, refresh } = useSourceWithRefresh();
  const [kept, setKept] = useKeptToday();
  /** Put off on this screen: gone at once, whatever the next read still says. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [did, setDid] = useState<Did | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Writes go one after another, in the order they were swiped. */
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const sorted = useRef(0);
  const projectOf = (slug: string) => projects.find((project) => project.slug === slug) ?? null;
  const { deck, today } = halves(todos, kept, gone);
  // Once the list no longer has it, it is the list's again: a step that comes back shows.
  useEffect(() => setGone((was) => [...was].every((id) => todos.some((todo) => todo.id === id)) ? was : new Set([...was].filter((id) => todos.some((todo) => todo.id === id)))), [todos]);
  const stays = (id: string) => setGone((was) => new Set([...was].filter((other) => other !== id)));
  const write = (id: string, fn: () => Promise<unknown>, failed: () => void) => {
    writes.current = writes.current.then(fn).then(refresh, (reason: unknown) => {
      failed();
      // A later swipe keeps its own Undo.
      setDid((was) => was?.id === id ? null : was);
      setError(reason instanceof Error ? reason.message : "That didn't go through. Try again.");
    });
  };
  const swipe = (todo: Todo, side: Side) => {
    const now = new Date();
    const title = plainTitle(todo.title);
    sorted.current++;
    setError(null);
    if (side === "right") {
      setKept((was) => [...was, todo.id]);
      return setDid({ id: todo.id, side, line: `“${title}” stays on today's list.`, code: todo.target.id });
    }
    const { days } = todo.back!;
    setGone((was) => new Set([...was, todo.id]));
    setDid({ id: todo.id, side, line: `“${title}” comes back ${dayWords(days, now)}.`, code: todo.target.id });
    write(todo.id, () => source.markStep(todo.target.id, { park: { wake: { kind: "date", on: dayIn(days, now).toISOString() } }, ...(todo.revision ? { expectedRevision: todo.revision } : {}) }), () => stays(todo.id));
  };
  const undo = (last: Did) => {
    if (last.side !== "added") sorted.current = Math.max(0, sorted.current - 1);
    setDid(null);
    if (last.side === "right") return setKept((was) => was.filter((id) => id !== last.id));
    if (last.side === "added") {
      setGone((was) => new Set([...was, last.id]));
      return write(last.id, () => source.markStep(last.code, { letGo: {} }), () => stays(last.id));
    }
    stays(last.id);
    write(last.id, () => source.markStep(last.code, { park: null }), () => setGone((was) => new Set([...was, last.id])));
  };
  // Keyed, so what is being typed stays when the last card is sorted.
  const add = <AddTodo key="add" projects={projects} live={live} onAdded={({ id, code, title }) => {
    setError(null);
    // Just written down, so there is nothing to sort: it stays for today.
    setKept((was) => [...was, id]);
    setDid({ id, side: "added", line: `“${title}” is on today's list.`, code });
  }} />;
  const after = did && (
    <div className="panel next-left">
      <p className="row t-small" role="status">
        <span className="grow">{did.line}</span>
        <button type="button" className="btn" disabled={!live} onClick={() => undo(did)}>Undo</button>
      </p>
    </div>
  );
  const failed = error && <p className="panel t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error}</p>;
  if (deck.length) {
    return (
      <>
        <header className="panel stack todo-head">
          <h1 className="t-title zen-sentence">What can wait?</h1>
          <p className="t-small">{deck.length === 1 ? "One left to sort" : `${deck.length} left to sort`}. Nothing is lost: what you put off comes back by itself.</p>
        </header>
        <Sort key={deck[0].id} todo={deck[0]} under={deck.length > 1} project={projectOf(deck[0].project)} live={live} arrive={sorted.current > 0} onSwipe={(side) => swipe(deck[0], side)} />
        {failed}
        {after}
        {add}
      </>
    );
  }
  return (
    <>
      <Today today={today} merges={merges} projectOf={projectOf} arrive={sorted.current > 0} onSort={today.some(({ back }) => back) ? () => {
        setDid(null);
        setKept(() => []);
      } : null} />
      {failed}
      {after}
      {add}
    </>
  );
}

/** One card to sort: whose it is, what it is, and what each side does. */
function Sort({ todo, under, project, live, arrive, onSwipe }: { todo: Todo; /** More cards wait under this one. */ under: boolean; project: ProjectSummary | null; live: boolean; /** It took another one's place, so it is heard. */ arrive: boolean; onSwipe: (side: Side) => void }) {
  const [leaving, leave] = useLeaving(onSwipe);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (arrive) heading.current?.focus({ preventScroll: true });
  }, []);
  const title = plainTitle(todo.title);
  const off = !live || leaving !== null;
  return (
    <Scope kind="project" brand={project?.brand ?? null} className="todo-sort">
      <div className="todo-deck" data-more={under ? "" : undefined}>
        <SwipeCard label={title} left="Not now" right="Keep" off={!live} leaving={leaving} onSwipe={leave}>
          <ProjectName project={project} size="lg" />
          <h2 className={`${title.length > LONG_TITLE ? "t-title" : "t-display"} zen-sentence`} ref={heading} tabIndex={-1}>{title}</h2>
          <p className="zen-line">{todo.why}</p>
          {(todo.minutes !== null || todo.desk) && (
            <p className="row next-facts">
              {todo.minutes !== null && <span className="t-heading">{minutesWords(todo.minutes)}</span>}
              {todo.desk && <span>Needs your Mac</span>}
            </p>
          )}
          <p className="t-small todo-back">{`“Not now” brings it back ${dayWords(todo.back!.days, new Date())}. ${todo.back!.why}`}</p>
        </SwipeCard>
      </div>
      <div className="todo-sides">
        <button type="button" className="btn btn-large" disabled={off} onClick={() => leave("left")}>Not now</button>
        <button type="button" className="btn btn-large" disabled={off} onClick={() => leave("right")}>Keep for today</button>
      </div>
    </Scope>
  );
}

/** What is left for today, under each project's name, best first. */
function Today({ today, merges, projectOf, arrive, onSort }: { today: Todo[]; merges: number; projectOf: (slug: string) => ProjectSummary | null; arrive: boolean; onSort: (() => void) | null }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (arrive) heading.current?.focus({ preventScroll: true });
  }, []);
  const many = today.length;
  return (
    <>
      <header className="panel stack todo-head">
        <h1 className="t-display zen-sentence" ref={heading} tabIndex={-1}>{many === 0 ? "Nothing left for today." : many === 1 ? "One thing for today." : `${many} things for today.`}</h1>
        {many === 0 && <p className="zen-line">{merges ? "Only the finished work below waits for you." : "Enjoy it. What you put off comes back by itself."}</p>}
        {many > 0 && <a className="btn btn-primary btn-large" href={hrefOf(today[0])}>{many === 1 ? "Do it now" : "Start with the first"}</a>}
      </header>
      {many > 0 && (
        <section className="panel" aria-label="Today">
          <ProjectGroups items={today} projectOf={projectOf} keyOf={({ id }) => id}>
            {(todo) => <TapRow to={hrefOf(todo)}><span className="next-title">{plainTitle(todo.title)}</span>{todo.minutes !== null && <span className="t-small next-where">{minutesWords(todo.minutes)}</span>}</TapRow>}
          </ProjectGroups>
        </section>
      )}
      <nav className="panel tap-rows" aria-label="Also here">
        {merges > 0 && <TapRow to="#/merge">{merges === 1 ? "One finished change waits for your OK" : `${merges} finished changes wait for your OK`}</TapRow>}
        {many > 1 && <TapRow to={href({ name: "next" })}>Fit steps to the time I have</TapRow>}
        {onSort && <TapRow onPress={onSort}>Sort them again</TapRow>}
        <TapRow to={href({ name: "board", step: null, home: "full" })}>The Focus Board, and what you put off</TapRow>
      </nav>
    </>
  );
}
