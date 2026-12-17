/**
 * Activity (#/activity), a place in the main navigation beside Focus and
 * Projects: who is working on what across every Project now, and what moved
 * in the last day, readable in five seconds on a phone. Each row names the
 * Project, task, persona and role, coding agent, elapsed time, evidence of
 * progress and the worker's last output, and links to the task, its thread,
 * its session and its pull requests when they exist.
 *
 * Sessions opened directly in Claude Code, Codex or OpenCode follow, with
 * what Arcadia can't see and the operator's watch and link
 * (ActivitySessions.tsx); neither lets a session run anything.
 *
 * It only watches: no Start, no answers (Focus holds what needs the operator)
 * and no rates (Velocity measures delivery). The portfolio supplies current
 * work. A separate bounded read replays history from the host's records.
 *
 * Accessible: one h1, the summary sentence first, counts as a labelled list of
 * full phrases, each row an article with its own heading and links that say
 * where they go. One column on a phone; nothing depends on hover or colour.
 */
import { useEffect, useState } from "react";
import type { ActiveTask, ActivityEvent, ActivityQuery, Persona, ProjectSummary, RecentTask, Status } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { WORK_HEADING, WORK_STATUS } from "../design/work.ts";
import { ActivitySessions } from "./ActivitySessions.tsx";
import { OUTCOME_WORDS, activityAttention, activityCounts, activitySentence, countPhrases, elapsedWords, freshnessWords, progressWords, pullRequests, spanWords } from "../design/activity.ts";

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
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const [query, setQuery] = useState<ActivityQuery>({ hours: 24 });
  const history = useRead(`activity:${JSON.stringify(query)}`, (s) => s.activity?.(query) ?? Promise.resolve(null));
  const now = useNow();
  const projects = portfolio.data?.projects ?? [];
  const { blockers, stalls } = activityAttention(projects, cards.data ?? []);
  const agents = new Set([
    ...(history.data?.agents ?? []),
    ...projects.flatMap((p) => (p.activeTasks ?? []).flatMap((t) => t.agent ? [t.agent] : [])),
    ...(query.agent && query.agent !== "unknown" ? [query.agent] : [])
  ]);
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
          <ActivityOverview projects={projects} />
          {!!(blockers.length || stalls.length) && (
            <section className="panel stack" aria-labelledby="activity-attention">
              <h2 id="activity-attention" className="t-heading">Needs attention</h2>
              <ul className="activity-rows">
                {blockers.map((card) => <li key={card.id}><a href={href({ name: "board", step: null, focus: { kind: "card", id: card.id } })}>{card.title}</a></li>)}
                {stalls.map(({ key, project, task }) => <li key={key}><a href={taskLink(project.slug, task.id)}>{project.title} · {task.title} is stalled</a></li>)}
              </ul>
            </section>
          )}
          <fieldset className="panel row activity-filters">
            <legend>Filter Activity</legend>
            <label>Project
              <select value={query.project ?? ""} onChange={(e) => setQuery({ ...query, project: e.target.value || undefined })}>
                <option value="">All Projects</option>
                {projects.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
              </select>
            </label>
            <label>Coding agent
              <select value={query.agent ?? ""} onChange={(e) => setQuery({ ...query, agent: e.target.value || undefined })}>
                <option value="">All agents</option>
                {[...agents].sort().map((agent) => <option key={agent}>{agent}</option>)}
                <option value="unknown">Unknown agent</option>
              </select>
            </label>
            <label>History period
              <select value={query.hours} onChange={(e) => {
                const value = Number(e.target.value);
                if (value === 1 || value === 24 || value === 168) setQuery({ ...query, hours: value });
              }}>
                <option value={1}>Last hour</option>
                <option value={24}>Last 24 hours</option>
                <option value={168}>Last 7 days</option>
              </select>
            </label>
          </fieldset>
          <ActivityBody projects={projects} people={people.data ?? []} now={now} query={query} showOverview={false} showRecent={history.data === null || (history.state === "error" && !history.data)} />
          <ActivitySessions projects={projects} query={query} now={now} />
          <section className="stack" aria-labelledby="activity-history">
            <h2 id="activity-history" className="t-heading">History</h2>
            <Stale read={history} />
            {history.data ? (
              <>
                <p className="t-small muted">Checked <time dateTime={history.data.asOf}>{new Date(history.data.asOf).toLocaleString()}</time></p>
                {history.data.truncated && <p className="t-small">Some history is outside this result. Narrow the filters to see more.</p>}
                {history.data.events.length ? (
                  <ol className="activity-rows">
                    {history.data.events.map((event) => (
                      <li key={event.id} className="panel activity-row"><HistoryRow event={event} project={projects.find((p) => p.slug === event.project)?.title ?? event.project} /></li>
                    ))}
                  </ol>
                ) : <p className="panel t-small">No recorded changes match these filters.</p>}
              </>
            ) : history.state === "error" ? <Failed error={history.error} /> : history.state === "ready" ? (
              <p className="panel t-small">This host doesn't report Activity history.</p>
            ) : <Reading what="history" />}
          </section>
        </>
      )}
    </div>
  );
}

function ActivityOverview({ projects }: { projects: ProjectSummary[] }) {
  const counts = activityCounts(projects);
  return (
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
  );
}

export function ActivityBody({ projects, people, now, query, showOverview = true, showRecent = true }: {
  projects: ProjectSummary[];
  people: Persona[];
  now: number;
  query?: ActivityQuery;
  showOverview?: boolean;
  showRecent?: boolean;
}) {
  const selected = projects.filter((p) => !query?.project || p.slug === query.project);
  const matches = (task: ActiveTask | RecentTask) => !query?.agent || (task.agent ?? "unknown") === query.agent;
  const current = selected.flatMap((p) => (p.activeTasks ?? []).filter(matches).map((task) => ({ p, task })));
  const recent = selected
    .flatMap((p) => (p.recentTasks ?? []).filter(matches).map((task) => ({ p, task })))
    .sort((a, b) => b.task.endedAt.localeCompare(a.task.endedAt));
  // Older hosts may also lack the recent list.
  const recentKnown = projects.some((p) => p.recentTasks !== undefined);
  return (
    <>
      {showOverview && <ActivityOverview projects={projects} />}
      <section className="stack" aria-labelledby="activity-now">
        <h2 id="activity-now" className="t-heading">
          Now
        </h2>
        {current.length === 0 ? (
          <p className="panel t-small">{query?.project || query?.agent ? "No current work matches these filters." : "No worker is running and nothing waits to merge."}</p>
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

      {showRecent && <section className="stack" aria-labelledby="activity-recent">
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
      </section>}
    </>
  );
}

const HISTORY_WORDS: Record<ActivityEvent["kind"], string> = {
  started: "Started",
  progress: "Worker step recorded",
  asked: "Decision requested",
  answered: "Decision answered",
  closed: "Decision closed",
  failed: "Couldn't finish",
  finished: "Finished",
  waiting: "Needs you"
};

function taskLink(slug: string, id: string) {
  return href({ name: "project", slug, tab: "map", sheet: { kind: "task", id } });
}

function HistoryRow({ event, project }: { event: ActivityEvent; project: string }) {
  const target = event.cardId
    ? href({ name: "project", slug: event.project, tab: "map", sheet: { kind: "thread", id: `card:${event.cardId}` } })
    : event.taskId ? taskLink(event.project, event.taskId) : null;
  return (
    <>
      <h3 className="t-heading">{target ? <a href={target}>{event.title}</a> : event.title}</h3>
      <p className="t-small">
        {HISTORY_WORDS[event.kind]}
        {` · ${project} · ${event.agent ?? "Coding agent unknown"}`}
      </p>
      <time className="t-small muted" dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>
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
