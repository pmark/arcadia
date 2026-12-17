/**
 * Activity (#/activity), a place in the main navigation beside Focus and
 * Projects: who is working on what across every Project now, and what moved
 * in the last day, readable in five seconds on a phone. Each row names the
 * Project, task, persona and role, coding agent, elapsed time, evidence of
 * progress and the worker's last output, and links to the task, its thread,
 * its session and its pull requests when they exist.
 *
 * It only watches: no Start, no answers (Focus holds what needs the operator)
 * and no rates (Velocity measures delivery). Everything comes from the one
 * portfolio read the chrome already polls; what the host doesn't know is
 * said plainly ("Progress unknown"), never drawn as progress.
 *
 * Accessible: one h1, the summary sentence first, counts as a labelled list of
 * full phrases, each row an article with its own heading and links that say
 * where they go. One column on a phone; nothing depends on hover or colour.
 */
import { useEffect, useState } from "react";
import type { ActiveTask, Persona, ProjectSummary, RecentTask, Status } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { WORK_HEADING, WORK_STATUS } from "../design/work.ts";
import { OUTCOME_WORDS, activityCounts, activitySentence, countPhrases, elapsedWords, freshnessWords, progressWords, pullRequests, spanWords } from "../design/activity.ts";

// The Work list's one vocabulary (design/work.ts): amber stays for a task that needs the operator.
const OUTCOME_STATUS: Record<RecentTask["outcome"], Status> = { done: WORK_STATUS.done, "needs-you": WORK_STATUS["needs-you"], failed: WORK_STATUS.failed };

/** The clock rows measure elapsed time against; ticks each half minute so "Running 4 min" stays true between polls. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function ActivityPage() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const people = useRead("personas", (s) => s.personas());
  const now = useNow();
  return (
    <div className="activity-page stack">
      <header className="row panel">
        <h1 className="t-title grow">Activity</h1>
      </header>
      {!portfolio.data ? (
        portfolio.state === "error" ? <Failed error={portfolio.error} /> : <Reading what="activity" />
      ) : (
        <>
          <Stale read={portfolio} />
          <ActivityBody projects={portfolio.data.projects} people={people.data ?? []} now={now} />
        </>
      )}
    </div>
  );
}

export function ActivityBody({ projects, people, now }: { projects: ProjectSummary[]; people: Persona[]; now: number }) {
  const counts = activityCounts(projects);
  const current = projects.flatMap((p) => (p.activeTasks ?? []).map((task) => ({ p, task })));
  const recent = projects
    .flatMap((p) => (p.recentTasks ?? []).map((task) => ({ p, task })))
    .sort((a, b) => b.task.endedAt.localeCompare(a.task.endedAt));
  // An older host sends no recent list: say so, rather than claim nothing moved.
  const recentKnown = projects.some((p) => p.recentTasks !== undefined);
  return (
    <>
      <section className="panel stack activity-summary" aria-labelledby="activity-counts">
        <h2 id="activity-counts" className="t-heading">
          Across {projects.length} {projects.length === 1 ? "Project" : "Projects"}
        </h2>
        <p className="t-body activity-sentence">{activitySentence(counts)}</p>
        <ul className="activity-counts" aria-label="Portfolio counts">
          {countPhrases(counts).map((c) => (
            <li key={c.key} data-zero={c.value === 0 ? "" : undefined}>
              <span className="t-title" aria-hidden="true">
                {c.value}
              </span>
              <span className="t-small" aria-hidden="true">
                {c.phrase.replace(/^\d+ /, "")}
              </span>
              <span className="sr-only">{c.phrase}</span>
            </li>
          ))}
        </ul>
        <p className="t-small muted">
          What needs your answer is on <a href={href({ name: "board", step: null })}>Focus</a>. Delivery over time is on <a href={href({ name: "velocity" })}>Velocity</a>.
        </p>
      </section>

      <section className="stack" aria-labelledby="activity-now">
        <h2 id="activity-now" className="t-heading">
          Now
        </h2>
        {current.length === 0 ? (
          <p className="panel t-small">No worker is running and nothing waits to merge.</p>
        ) : (
          <ul className="activity-rows">
            {current.map(({ p, task }) => (
              <li key={`${p.slug}/${task.id}`}>
                <NowRow project={p} task={task} people={people} now={now} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="stack" aria-labelledby="activity-recent">
        <h2 id="activity-recent" className="t-heading">
          Last 24 hours
        </h2>
        {!recentKnown ? (
          <p className="panel t-small">Recent work unknown: this host doesn't report it yet. Update the Arcadia checkout.</p>
        ) : recent.length === 0 ? (
          <p className="panel t-small">No task finished or stopped in the last 24 hours.</p>
        ) : (
          <ul className="activity-rows">
            {recent.map(({ p, task }) => (
              <li key={`${p.slug}/${task.id}`}>
                <RecentRow project={p} task={task} people={people} now={now} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function who(people: Persona[], id: string): string {
  const person = people.find((x) => x.id === id);
  return person ? `${person.name}, ${person.title}` : `${id}, role unknown`;
}

/** Work, thread, session and pull requests: each only when it exists, each named for its task. */
function Links({ slug, task, session, prs }: { slug: string; task: { id: string; title: string }; session: boolean; prs: string[] }) {
  return (
    <p className="activity-links t-small">
      <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } })} aria-label={`Work: ${task.title}`}>
        Work
      </a>
      <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: `task:${task.id}` } })} aria-label={`Thread: ${task.title}`}>
        Thread
      </a>
      {session && (
        <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id, session: true } })} aria-label={`Session: ${task.title}`}>
          Session
        </a>
      )}
      {prs.map((url) => (
        <ExtLink key={url} url={url} />
      ))}
    </p>
  );
}

function Head({ project, title, status, statusWord }: { project: ProjectSummary; title: string; status: Status; statusWord: string }) {
  return (
    <h3 className="t-heading activity-row-head">
      <StatusGlyph status={status} size="md" label={statusWord} />
      <span>
        <span className="activity-project t-small">{project.title}</span>
        <span className="activity-title">{title}</span>
      </span>
    </h3>
  );
}

function NowRow({ project, task, people, now }: { project: ProjectSummary; task: ActiveTask; people: Persona[]; now: number }) {
  const fresh = freshnessWords(task, now);
  return (
    <article className="panel activity-row" data-state={task.state}>
      <Head project={project} title={task.title} status={WORK_STATUS[task.state]} statusWord={WORK_HEADING[task.state]} />
      <p className="t-small">
        {who(people, task.persona)} · {task.agent ?? "Coding agent unknown"}
        {task.launchedBy === "operator" && " · Launched by you"}
      </p>
      <p className="t-small">
        {elapsedWords(task, now)}
        {fresh && ` · ${fresh}`}
      </p>
      <p className="t-small" data-unknown={task.state !== "review" && !(task.progress && task.progress.total > 0) ? "" : undefined}>
        {progressWords(task)}
      </p>
      {task.state !== "review" && (
        <p className="t-small activity-output">
          {task.lastOutput ? (
            <>
              <span className="muted">Last output: </span>
              <q>{task.lastOutput}</q>
            </>
          ) : (
            <span className="muted">Last output unknown</span>
          )}
        </p>
      )}
      <Links slug={project.slug} task={task} session={!!task.session} prs={task.pending} />
    </article>
  );
}

function RecentRow({ project, task, people, now }: { project: ProjectSummary; task: RecentTask; people: Persona[]; now: number }) {
  const ago = spanWords(task.endedAt, now);
  const took = spanWords(task.startedAt, Date.parse(task.endedAt));
  return (
    <article className="panel activity-row" data-outcome={task.outcome}>
      <Head project={project} title={task.title} status={OUTCOME_STATUS[task.outcome]} statusWord={OUTCOME_WORDS[task.outcome]} />
      <p className="t-small">
        {who(people, task.persona)} · {task.agent ?? "Coding agent unknown"}
        {task.launchedBy === "operator" && " · Launched by you"}
      </p>
      <p className="t-small">
        {OUTCOME_WORDS[task.outcome]}
        {ago && ` ${ago === "under a minute" ? "just now" : `${ago} ago`}`}
        {took && ` · took ${took}`}
      </p>
      <p className="t-small activity-output">
        {task.summary ? (
          <>
            <span className="muted">Last output: </span>
            <q>{task.summary}</q>
          </>
        ) : (
          <span className="muted">No closing summary</span>
        )}
      </p>
      <Links slug={project.slug} task={task} session={task.session} prs={pullRequests(task.links)} />
    </article>
  );
}
