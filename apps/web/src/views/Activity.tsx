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
 * Layout follows DESIGN.md §5a: every word sits on a panel; each list is one
 * panel of one-line rows that open in place, one at a time; History is a feed
 * grouped by day; counts are glyph and number, zeros left out.
 *
 * Accessible: one h1, the summary sentence first, counts as a labelled list of
 * full phrases, each row an article with its own heading and links that say
 * where they go. One column on a phone; nothing depends on hover or colour.
 */
import { withoutCode } from "../design/titles.ts";
import { plainTitle } from "./one.ts";
import { useEffect, useState } from "react";
import type { ActiveTask, ActivityEvent, ActivityHistory, ActivityQuery, Persona, ProjectSummary, RecentTask, Status } from "../contract/operator.ts";
import { useRead, type Read } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { Clamp } from "../components/Clamp.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { ActivityItem, ProjectMark } from "../components/ActivityItem.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { WORK_HEADING, WORK_STATUS } from "../design/work.ts";
import { ActivityHistoryChart, historyBuckets } from "./ActivityHistoryChart.tsx";
import { ActivitySessions } from "./ActivitySessions.tsx";
import { HandledByItself, useHandled } from "../components/HandledByItself.tsx";
import { lastLooked } from "../client/zen.ts";
import { OUTCOME_WORDS, activityAttention, activityCounts, activitySentence, countPhrases, elapsedWords, freshnessWords, progressWords, pullRequests, spanWords, glanceSpan, type ActivityCounts } from "../design/activity.ts";
import { withNames } from "../contract/personaNames.ts";

// The Work list's one vocabulary (design/work.ts): amber stays for a task that needs the operator.
const OUTCOME_STATUS: Record<RecentTask["outcome"], Status> = { done: WORK_STATUS.done, "needs-you": WORK_STATUS["needs-you"], failed: WORK_STATUS.failed };

/** History shows this many events before "Show N more" (DESIGN.md §5a Feeds). */
const HISTORY_FIRST = 20;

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
  const historyKey = `activity:${JSON.stringify(query)}`;
  const history = useRead(historyKey, (s) => s.activity?.(query) ?? Promise.resolve(null));
  const now = useNow();
  const projects = portfolio.data?.projects ?? [];
  const { blockers, stalls } = activityAttention(projects, cards.data ?? []);
  const agents = new Set([
    ...(history.data?.agents ?? []),
    ...projects.flatMap((p) => (p.activeTasks ?? []).flatMap((t) => t.agent ? [t.agent] : [])),
    ...(query.agent && query.agent !== "unknown" ? [query.agent] : [])
  ]);
  const projectOf = (slug: string) => projects.find((p) => p.slug === slug) ?? null;
  const attention = blockers.length + stalls.length;
  // What Arcadia finished without the operator since they last looked (the same mark as Zen's), from the triage record.
  const handled = useHandled(lastLooked(new Date(now)));
  return (
    <div className="activity-page stack-group">
      <header className="panel stack activity-head">
        <div className="row">
          <h1 className="t-title grow">Activity</h1>
          {portfolio.data && (
            <span className="t-label">
              {projects.length} {projects.length === 1 ? "Project" : "Projects"}
            </span>
          )}
        </div>
        {portfolio.data && (
          <>
            <ActivityOverview projects={projects} />
            <HandledByItself handled={handled} now={new Date(now)} className="t-small" />
            <fieldset className="activity-filters">
              <legend className="sr-only">Filter Activity</legend>
              <label className="activity-filter">
                <span className="t-label">Project</span>
                <select className="select" value={query.project ?? ""} onChange={(e) => setQuery({ ...query, project: e.target.value || undefined })}>
                  <option value="">All Projects</option>
                  {projects.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
                </select>
              </label>
              <label className="activity-filter">
                <span className="t-label">Coding agent</span>
                <select className="select" value={query.agent ?? ""} onChange={(e) => setQuery({ ...query, agent: e.target.value || undefined })}>
                  <option value="">All agents</option>
                  {[...agents].sort().map((agent) => <option key={agent}>{agent}</option>)}
                  <option value="unknown">Unknown agent</option>
                </select>
              </label>
              <label className="activity-filter">
                <span className="t-label">History period</span>
                <select className="select" value={query.hours} onChange={(e) => {
                  const value = Number(e.target.value);
                  if (value === 1 || value === 24 || value === 168) setQuery({ ...query, hours: value });
                }}>
                  <option value={1}>Last hour</option>
                  <option value={24}>Last 24 hours</option>
                  <option value={168}>Last 7 days</option>
                </select>
              </label>
            </fieldset>
          </>
        )}
      </header>
      {!portfolio.data ? (
        <div className="panel">{portfolio.state === "error" ? <Failed error={portfolio.error} /> : <Reading what="activity" />}</div>
      ) : (
        <>
          <Stale read={portfolio} />
          {attention > 0 && (
            <section className="panel stack activity-section" aria-labelledby="activity-attention">
              <SectionHead id="activity-attention" title="Needs attention" count={attention} />
              <ul className="steps">
                {blockers.map((card) => {
                  const proj = projectOf(card.project);
                  return (
                    <li key={card.id} className="step-row compact">
                      <StatusGlyph status={card.kind === "failed" || card.kind === "fix-it" ? WORK_STATUS.failed : WORK_STATUS["needs-you"]} size="md" />
                      <a className="step-main" href={href({ name: "board", step: null, focus: { kind: "card", id: card.id } })}>
                        <span className="step-line">
                          {proj && <ProjectMark project={proj} />}
                          <span className="step-title">{withNames(plainTitle(card.title))}</span>{" "}
                          {proj && <span className="t-small step-latest">{proj.title}</span>}
                        </span>
                      </a>
                      <span className="chevron" aria-hidden="true" />
                    </li>
                  );
                })}
                {stalls.map(({ key, project, task }) => (
                  <li key={key} className="step-row compact">
                    <StatusGlyph status={WORK_STATUS.stuck} size="md" label="Stalled" />
                    <a className="step-main" href={taskLink(project.slug, task.id)}>
                      <span className="step-line">
                        <ProjectMark project={project} />
                        <span className="step-title">{withoutCode(task.title)}</span>
                        <span className="sr-only"> is stalled, {project.title}</span>{" "}
                        <span className="t-small step-latest" aria-hidden="true">Stalled · {project.title}</span>
                      </span>
                    </a>
                    <span className="chevron" aria-hidden="true" />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ActivityBody projects={projects} people={people.data ?? []} now={now} query={query} showOverview={false} showRecent={history.data === null || (history.state === "error" && !history.data)} />
          <ActivitySessions projects={projects} query={query} now={now} />
          <History key={historyKey} read={history} projects={projects} now={now} hours={query.hours} />
          <a className="panel row needs-row" href={href({ name: "sessions", tab: "overview" })}>
            <span className="t-heading">Sessions</span>
            <span className="t-small muted grow row-note">Every agent session, its tokens and handoffs</span>
            <span className="chevron" aria-hidden="true" />
          </a>
          <a className="panel row needs-row" href={href({ name: "releases" })}>
            <span className="t-heading">Releases</span>
            <span className="t-small muted grow row-note">What reached customers, and what waits</span>
            <span className="chevron" aria-hidden="true" />
          </a>
          <a className="panel row needs-row" href={href({ name: "velocity" })}>
            <span className="t-heading">Velocity</span>
            <span className="t-small muted grow row-note">Delivery over time</span>
            <span className="chevron" aria-hidden="true" />
          </a>
        </>
      )}
    </div>
  );
}

/** A section's head inside its panel: the heading, and a quiet count when there is one. */
function SectionHead({ id, title, count, children }: { id: string; title: string; count?: number; children?: React.ReactNode }) {
  return (
    <div className="row activity-section-head">
      <h2 id={id} className="t-heading grow">{title}</h2>
      {children}
      {!!count && (
        <span className="count" data-tone="quiet" aria-hidden="true">
          {count}
        </span>
      )}
    </div>
  );
}

/** Each count's glyph and its short word beside the number; the full phrase is what a screen reader hears. */
const COUNT_LOOK: Record<Exclude<keyof ActivityCounts, "projects">, { status: Status; word: string }> = {
  working: { status: WORK_STATUS.working, word: "working" },
  stuck: { status: WORK_STATUS.stuck, word: "stuck" },
  review: { status: WORK_STATUS.review, word: "to merge" },
  needsYou: { status: WORK_STATUS["needs-you"], word: "need you" },
  next: { status: WORK_STATUS.next, word: "up next" },
  finished: { status: WORK_STATUS.done, word: "done in 24 h" }
};

function ActivityOverview({ projects }: { projects: ProjectSummary[] }) {
  const counts = activityCounts(projects);
  const shown = countPhrases(counts).filter((c) => c.value > 0 && c.key !== "projects");
  return (
    <div className="stack activity-summary">
      {/* Said once: the sentence for a screen reader, the counts for the eye. */}
      <p className={shown.length ? "sr-only activity-sentence" : "t-small muted activity-sentence"}>{activitySentence(counts)}</p>
      <ul className="t-small taskbar-key activity-counts" aria-label="Portfolio counts">
        {shown.map((c) => {
          const look = COUNT_LOOK[c.key as keyof typeof COUNT_LOOK];
          // The Focus link's name is its visible words (WCAG 2.5.3); the other counts say their full phrase.
          const link = c.key === "needsYou";
          const body = (
            <>
              <span aria-hidden="true" className="activity-count-glyph">
                <StatusGlyph status={look.status} size="sm" still />
              </span>
              <span aria-hidden={link ? undefined : "true"}>
                <strong>{c.value}</strong> {look.word}
              </span>
              {!link && <span className="sr-only">{c.phrase}</span>}
            </>
          );
          return (
            <li key={c.key} data-status={look.status}>
              {/* What needs the operator is answered on Focus. */}
              {link ? (
                <a className="activity-count-link" href={href({ name: "board", step: null, home: "full" })} title="Answer them on Focus">{body}</a>
              ) : body}
            </li>
          );
        })}
      </ul>
    </div>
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
  // What the operator should see first: stuck, then working, then waiting to merge.
  const order: Record<ActiveTask["state"], number> = { stuck: 0, working: 1, review: 2 };
  const current = selected
    .flatMap((p) => (p.activeTasks ?? []).filter(matches).map((task) => ({ p, task })))
    .sort((a, b) => (order[a.task.state] ?? 3) - (order[b.task.state] ?? 3));
  const recent = selected
    .flatMap((p) => (p.recentTasks ?? []).filter(matches).map((task) => ({ p, task })))
    .sort((a, b) => b.task.endedAt.localeCompare(a.task.endedAt));
  // Older hosts may also lack the recent list.
  const recentKnown = projects.some((p) => p.recentTasks !== undefined);
  return (
    <>
      {showOverview && (
        <section className="panel stack" aria-label="Across the portfolio">
          <ActivityOverview projects={projects} />
        </section>
      )}
      <section className="panel stack activity-section" aria-labelledby="activity-now">
        <SectionHead id="activity-now" title="Now" count={current.length} />
        {current.length === 0 ? (
          <p className="t-small muted">{query?.project || query?.agent ? "No current work matches these filters." : "No worker is running and nothing waits to merge."}</p>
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

      {showRecent && (
        <section className="panel stack activity-section" aria-labelledby="activity-recent">
          <SectionHead id="activity-recent" title="Last 24 hours" count={recent.length} />
          {!recentKnown ? (
            <p className="t-small muted">Recent work unknown: this host doesn't report it yet. Update the Arcadia checkout.</p>
          ) : recent.length === 0 ? (
            <p className="t-small muted">No task finished or stopped in the last 24 hours.</p>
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
      )}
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

/** The state each past event left behind. Never amber: Focus owns what needs the operator now. */
const HISTORY_STATUS: Record<ActivityEvent["kind"], Status> = {
  started: "working",
  progress: "working",
  asked: "waiting",
  answered: "done",
  closed: "done",
  failed: "failed",
  finished: "done",
  waiting: "waiting"
};

function taskLink(slug: string, id: string) {
  return href({ name: "project", slug, tab: "map", sheet: { kind: "task", id } });
}

/** "Today", "Yesterday", else a short weekday and date, by the operator's own clock. */
export function dayWords(iso: string, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "Unknown day";
  if (day(at) === day(now)) return "Today";
  // The previous calendar date, not 24 hours back, so a daylight-saving night still says Yesterday.
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(at) === yesterday.toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

const clockWords = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function History({ read, projects, now, hours }: {
  read: Read<ActivityHistory | null>;
  projects: ProjectSummary[];
  now: number;
  hours: ActivityQuery["hours"];
}) {
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const data = read.data;
  const buckets = data ? historyBuckets(data, hours) : [];
  const events = selected === null ? data?.events ?? [] : buckets[selected]?.events ?? [];
  const shown = all ? events : events.slice(0, HISTORY_FIRST);
  const days: { label: string; events: ActivityEvent[] }[] = [];
  for (const event of shown) {
    const label = dayWords(event.at, now);
    const last = days[days.length - 1];
    if (last?.label === label) last.events.push(event);
    else days.push({ label, events: [event] });
  }
  return (
    <section className="panel stack activity-section" aria-labelledby="activity-history">
      <SectionHead id="activity-history" title="History">
        {data && (
          <span className="t-small muted">
            Last updated{" "}
            <time dateTime={data.asOf}>
              {new Date(data.asOf).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
            </time>
          </span>
        )}
      </SectionHead>
      <Stale read={read} />
      {data ? (
        <>
          {data.truncated && <p className="t-small muted">This result covers part of the history. Counts include only returned events.</p>}
          <ActivityHistoryChart buckets={buckets} hours={hours} truncated={data.truncated} selected={selected} onSelect={(index) => { setSelected(index); setAll(false); }} />
          {events.length ? (
            <>
              {days.map((day, i) => (
                <div key={`${i}:${day.label}`} className="stack activity-day">
                  <h3 className="t-label">{day.label}</h3>
                  <ol className="steps">
                    {day.events.map((event) => (
                      <HistoryRow key={event.id} event={event} project={projects.find((p) => p.slug === event.project)} />
                    ))}
                  </ol>
                </div>
              ))}
              {events.length > HISTORY_FIRST && (
                <button type="button" className="btn btn-quiet activity-more" aria-expanded={all} onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show ${events.length - HISTORY_FIRST} more`}
                </button>
              )}
            </>
          ) : <p className="t-small muted">{data.truncated ? "No returned events match the selected time and filters." : "No recorded changes match the selected time and filters."}</p>}
        </>
      ) : read.state === "error" ? <Failed error={read.error} /> : read.state === "ready" ? (
        <p className="t-small muted">This host doesn't report Activity history.</p>
      ) : <Reading what="history" />}
    </section>
  );
}

function HistoryRow({ event, project }: { event: ActivityEvent; project: ProjectSummary | undefined }) {
  const target = event.cardId
    ? href({ name: "project", slug: event.project, tab: "map", sheet: { kind: "thread", id: `card:${event.cardId}` } })
    : event.taskId ? taskLink(event.project, event.taskId) : null;
  const where = project?.title ?? event.project;
  const line = (
    <span className="step-line">
      {project && <ProjectMark project={project} />}
      <span className="step-title">{withoutCode(event.title)}</span>{" "}
      <span className="t-small step-latest">
        {HISTORY_WORDS[event.kind]} · {where}{event.agent ? ` · ${event.agent}` : ""}
        <span className="sr-only">{event.agent ? "" : " · Coding agent unknown"}</span>
      </span>{" "}
      <time className="t-label activity-time" dateTime={event.at} title={new Date(event.at).toLocaleString()}>
        {clockWords(event.at)}
      </time>
    </span>
  );
  return (
    <li className="step-row compact">
      <StatusGlyph status={HISTORY_STATUS[event.kind]} size="md" label={HISTORY_WORDS[event.kind]} still />
      {target ? <a className="step-main" href={target}>{line}</a> : <span className="step-main">{line}</span>}
      {target ? <span className="chevron" aria-hidden="true" /> : <span aria-hidden="true" />}
    </li>
  );
}

function who(people: Persona[], id: string): string {
  const person = people.find((x) => x.id === id);
  return person ? `${person.name}, ${person.title}` : `${id}, role unknown`;
}

/** Work, thread, session and pull requests: each only when it exists, each named for its task. */
function Links({ slug, task, session, prs }: { slug: string; task: { id: string; title: string }; session: boolean; prs: string[] }) {
  return (
    <p className="activity-links">
      <a className="btn btn-quiet btn-sm" href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } })} aria-label={`Work: ${withoutCode(task.title)}`}>
        Work
      </a>
      <a className="btn btn-quiet btn-sm" href={href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: `task:${task.id}` } })} aria-label={`Thread: ${withoutCode(task.title)}`}>
        Thread
      </a>
      {session && (
        <a className="btn btn-quiet btn-sm" href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id, session: true } })} aria-label={`Session: ${withoutCode(task.title)}`}>
          Session
        </a>
      )}
      {prs.map((url) => (
        <ExtLink key={url} url={url} className="btn btn-quiet btn-sm" />
      ))}
    </p>
  );
}

/** Progress in the fewest true words: "Progress unknown" with the reason behind it on hover and to assistive technology. */
function Progress({ task }: { task: ActiveTask }) {
  const words = progressWords(task);
  const known = task.state === "review" || !!(task.progress && task.progress.total > 0);
  if (known) return <p>{words}</p>;
  return (
    <p className="muted" data-unknown="" title={words}>
      Progress unknown<span className="sr-only">{words.replace(/^Progress unknown/, "")}</span>
    </p>
  );
}

function Output({ label, text, none }: { label: string; text: string | null | undefined; none: string }) {
  if (!text) return <p className="muted">{none}</p>;
  return (
    <div className="activity-output">
      <span className="t-label">{label}</span>
      <Clamp lines={2}>
        <q>{text}</q>
      </Clamp>
    </div>
  );
}

function NowRow({ project, task, people, now }: { project: ProjectSummary; task: ActiveTask; people: Persona[]; now: number }) {
  const fresh = freshnessWords(task, now);
  const p = task.progress;
  const glance = task.state === "review"
    ? "To merge"
    : p && p.total > 0 ? `${p.done}/${p.total}` : glanceSpan(task.startedAt, now);
  return (
    <ActivityItem group="activity-now" state={task.state} status={WORK_STATUS[task.state]} statusWord={WORK_HEADING[task.state]} project={project} projectTitle={project.title} title={withoutCode(task.title)} glance={glance}>
      <p>
        {who(people, task.persona)} · {task.agent ?? "Coding agent unknown"}
        {task.ranOn && ` · ${task.ranOn}`}
        {task.launchedBy === "operator" && " · Launched by you"}
      </p>
      <p>
        {elapsedWords(task, now)}
        {fresh && ` · ${fresh}`}
      </p>
      <Progress task={task} />
      {task.state !== "review" && <Output label="Last output" text={task.lastOutput} none="Last output unknown" />}
      <Links slug={project.slug} task={task} session={!!task.session} prs={task.pending} />
    </ActivityItem>
  );
}

function RecentRow({ project, task, people, now }: { project: ProjectSummary; task: RecentTask; people: Persona[]; now: number }) {
  const ago = spanWords(task.endedAt, now);
  const took = spanWords(task.startedAt, Date.parse(task.endedAt));
  const when = ago ? (ago === "under a minute" ? "just now" : `${ago} ago`) : null;
  const short = glanceSpan(task.endedAt, now);
  const glance = short ? (short === "now" ? "just now" : `${short} ago`) : null;
  return (
    <ActivityItem group="activity-recent" state={task.outcome} status={OUTCOME_STATUS[task.outcome]} statusWord={OUTCOME_WORDS[task.outcome]} project={project} projectTitle={project.title} title={withoutCode(task.title)} glance={glance}>
      <p>
        {who(people, task.persona)} · {task.agent ?? "Coding agent unknown"}
        {task.ranOn && ` · ${task.ranOn}`}
        {task.launchedBy === "operator" && " · Launched by you"}
      </p>
      <p>
        {OUTCOME_WORDS[task.outcome]}
        {when && ` ${when}`}
        {took && ` · took ${took}`}
      </p>
      <Output label="Last output" text={task.summary} none="No closing summary" />
      <Links slug={project.slug} task={task} session={task.session} prs={pullRequests(task.links)} />
    </ActivityItem>
  );
}
