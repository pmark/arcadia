import type { ActivityEvent, ActivityHistory, ActivityQuery, DecisionCard, LoopProject, LoopTask, TaskAttempt } from "../contract/operator.ts";

const EVENT_LIMIT = 200;
const PROGRESS_ATTEMPT_LIMIT = 64;

/** Rebuild the window on every read. No browser cursor or extra source of truth is needed. */
export function activityHistory(
  projects: LoopProject[],
  cards: DecisionCard[],
  query: ActivityQuery,
  asOf: Date,
  agentOf: (task: LoopTask, attempt: TaskAttempt) => string | null,
  progressOf?: (attempt: TaskAttempt) => { stamps: string[]; truncated: boolean } | null
): ActivityHistory {
  const now = asOf.getTime();
  const asOfIso = asOf.toISOString();
  const since = now - query.hours * 3_600_000;
  const inWindow = (at: string) => Date.parse(at) >= since && Date.parse(at) <= now;
  const events = new Map<string, ActivityEvent>();
  const agents = new Set<string>();
  const add = (event: ActivityEvent) => {
    if (!inWindow(event.at)) return;
    agents.add(event.agent ?? "");
    if (query.agent && (event.agent ?? "unknown") !== query.agent) return;
    events.set(event.id, event);
  };
  const selected = new Map(projects.filter((p) => !query.project || p.slug === query.project).map((p) => [p.slug, p]));
  const providers = new Map<TaskAttempt, string | null>();
  const agent = (task: LoopTask, attempt: TaskAttempt) => {
    if (!providers.has(attempt)) providers.set(attempt, agentOf(task, attempt));
    return providers.get(attempt) ?? null;
  };
  const sessions: { attempt: TaskAttempt; event: ActivityEvent }[] = [];
  const tasks = new Map<string, Map<string, LoopProject["tasks"][number]>>();
  for (const p of selected.values()) {
    tasks.set(p.slug, new Map(p.tasks.map((task) => [task.id, task])));
    for (const task of p.tasks) {
      for (const attempt of task.attempts) {
        if ((attempt.endedAt && Date.parse(attempt.endedAt) < since) || Date.parse(attempt.startedAt) > now) continue;
        const id = `${p.slug}/${task.id}/${attempt.id}`;
        const event = { id: `${id}/start`, at: attempt.startedAt, project: p.slug, taskId: task.id, title: task.title, agent: agent(task, attempt), kind: "started" } satisfies ActivityEvent;
        add(event);
        if (attempt.endedAt && attempt.outcome) {
          const kind = { done: "finished", failed: "failed", "needs-you": "waiting" } as const;
          add({ ...event, id: `${id}/end`, at: attempt.endedAt, kind: kind[attempt.outcome] });
        }
        if (progressOf && attempt.workerId) sessions.push({ attempt, event });
      }
    }
  }
  for (const card of cards) {
    if (!selected.has(card.project) || !card.options.length) continue;
    if (!inWindow(card.createdAt) && (!card.answer || !inWindow(card.answer.answeredAt))) continue;
    const task = card.taskId ? tasks.get(card.project)?.get(card.taskId) : undefined;
    const attempt = task?.attempts.filter((a) => Date.parse(a.startedAt) <= Date.parse(card.createdAt)).at(-1);
    const id = `${card.project}/card/${card.id}`;
    const event = { id: `${id}/open`, at: card.createdAt, project: card.project, taskId: card.taskId, cardId: card.id, title: card.title, agent: task && attempt ? agent(task, attempt) : null, kind: "asked" } satisfies ActivityEvent;
    add(event);
    if (card.answer) {
      add({ ...event, id: `${id}/answer`, at: card.answer.answeredAt, kind: card.answer.by === "operator" && !card.answer.refused?.length ? "answered" : "closed" });
    }
  }
  const matchingSessions = sessions.filter(({ event }) => !query.agent || (event.agent ?? "unknown") === query.agent);
  matchingSessions.sort((a, b) => Date.parse(b.attempt.endedAt ?? asOfIso) - Date.parse(a.attempt.endedAt ?? asOfIso) || a.event.id.localeCompare(b.event.id));
  let truncated = matchingSessions.length > PROGRESS_ATTEMPT_LIMIT;
  for (const { attempt, event } of matchingSessions.slice(0, PROGRESS_ATTEMPT_LIMIT)) {
    const progress = progressOf?.(attempt);
    if (!progress) continue;
    truncated ||= progress.truncated;
    // Many tool calls can land in one burst. A single row per minute keeps the
    // useful evidence visible without letting a build flood the history.
    const byMinute = new Map<number, string>();
    for (const at of progress.stamps) {
      const when = Date.parse(at);
      if (!inWindow(at) || when < Date.parse(attempt.startedAt) || (attempt.endedAt && when > Date.parse(attempt.endedAt))) continue;
      const minute = Math.floor(when / 60_000);
      const previous = byMinute.get(minute);
      if (!previous || when > Date.parse(previous)) byMinute.set(minute, at);
    }
    for (const [minute, at] of byMinute) {
      add({ ...event, id: `${event.id}/progress/${minute}`, at, kind: "progress" });
    }
  }
  return {
    asOf: asOfIso,
    events: [...events.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)).slice(0, EVENT_LIMIT),
    agents: [...agents].filter(Boolean).sort(),
    truncated: events.size > EVENT_LIMIT || truncated
  };
}
