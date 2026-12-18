/**
 * Activity (#/activity): who is working on what across Projects now, and what
 * moved in the last day. Deterministic words from host facts only: no model,
 * no guessing. What isn't known is said to be unknown, never drawn as zero or
 * as progress. Focus says what needs the operator; Velocity measures delivery;
 * Activity only watches.
 */
import type { ActiveTask, DecisionCard, ProjectSummary, RecentTask } from "../contract/operator.ts";
import { needsYouNow } from "./attention.ts";
import { quietWords } from "./work.ts";

export interface ActivityCounts {
  working: number;
  stuck: number;
  review: number;
  next: number;
  needsYou: number;
  finished: number;
  projects: number;
}

/** The portfolio's counts: every Project, paused ones included, since their workers may still run. */
export function activityCounts(projects: ProjectSummary[]): ActivityCounts {
  const out: ActivityCounts = { working: 0, stuck: 0, review: 0, next: 0, needsYou: 0, finished: 0, projects: 0 };
  for (const p of projects) {
    const active = p.activeTasks ?? [];
    out.working += active.filter((t) => t.state === "working").length;
    out.stuck += active.filter((t) => t.state === "stuck").length;
    out.review += active.filter((t) => t.state === "review").length;
    out.next += p.counts.ready ?? 0;
    out.needsYou += p.counts["needs-you"] ?? 0;
    out.finished += (p.recentTasks ?? []).filter((t) => t.outcome === "done").length;
    if (active.some((t) => t.state !== "review")) out.projects += 1;
  }
  return out;
}

/** Each count as a full phrase, in reading order; the summary sentence and the tiles' names. */
export function countPhrases(c: ActivityCounts): { key: keyof ActivityCounts; value: number; phrase: string }[] {
  const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  return [
    { key: "working", value: c.working, phrase: n(c.working, "task working", "tasks working") },
    { key: "stuck", value: c.stuck, phrase: n(c.stuck, "task stuck", "tasks stuck") },
    { key: "review", value: c.review, phrase: n(c.review, "task waiting to merge", "tasks waiting to merge") },
    { key: "needsYou", value: c.needsYou, phrase: n(c.needsYou, "task needs you", "tasks need you") },
    { key: "next", value: c.next, phrase: n(c.next, "task up next", "tasks up next") },
    { key: "finished", value: c.finished, phrase: n(c.finished, "task finished in 24 hours", "tasks finished in 24 hours") }
  ];
}

/** "3 working on 2 Projects, 1 stuck." The page's first sentence, read first by a screen reader. */
export function activitySentence(c: ActivityCounts): string {
  if (c.working + c.stuck === 0) return c.review ? `No worker running; ${c.review} waiting to merge.` : "No worker running.";
  const on = `${c.working} working on ${c.projects} ${c.projects === 1 ? "Project" : "Projects"}`;
  return `${on}${c.stuck ? `, ${c.stuck} stuck` : ""}${c.review ? `, ${c.review} waiting to merge` : ""}.`;
}

/** A span in plain words: "4 min", "2 h 5 min", "3 days"; null when unknown. */
export function spanWords(fromIso: string | null | undefined, now: number): string | null {
  const from = fromIso ? Date.parse(fromIso) : Number.NaN;
  if (!Number.isFinite(from)) return null;
  const m = Math.max(0, Math.round((now - from) / 60_000));
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

/** A span for a row's glance, whole units only: "25 min", "38 h", "9 days"; null when unknown. */
export function glanceSpan(fromIso: string | null | undefined, now: number): string | null {
  const span = spanWords(fromIso, now);
  if (!span) return null;
  if (span === "under a minute") return "now";
  return span.replace(/^(\d+ h) \d+ min$/, "$1");
}

/** Elapsed time on a row: "Running 42 min", or honest unknown. */
export function elapsedWords(task: Pick<ActiveTask, "state" | "startedAt">, now: number): string {
  if (task.state === "review") return "Finished; waiting to merge";
  const span = spanWords(task.startedAt, now);
  return span ? `Running ${span}` : "Running time unknown";
}

/** Evidence of progress: the worker's own to-do count, else a plain unknown. */
export function progressWords(task: Pick<ActiveTask, "state" | "progress">): string {
  if (task.state === "review") return "Work done; a pull request waits to merge";
  const p = task.progress;
  if (p && p.total > 0) return `${p.done} of ${p.total} steps done${p.now ? `; now: ${p.now}` : ""}`;
  return "Progress unknown: this worker keeps no to-do list Arcadia can read";
}

/** Freshness: when the worker last did anything. Stuck says how long it has been quiet. */
export function freshnessWords(task: Pick<ActiveTask, "state" | "activeAt">, now: number): string | null {
  if (task.state === "review") return null;
  const span = spanWords(task.activeAt, now);
  if (!span) return "Last activity unknown";
  if (task.state === "stuck") {
    const m = (now - Date.parse(task.activeAt!)) / 60_000;
    return `Stuck: ${quietWords(m)}`;
  }
  return span === "under a minute" ? "Active under a minute ago" : `Active ${span} ago`;
}

export const OUTCOME_WORDS: Record<RecentTask["outcome"], string> = {
  done: "Finished",
  "needs-you": "Needs you",
  failed: "Couldn't finish"
};

/** Pull request links among a row's links (GitHub's /pull/ addresses). */
export const pullRequests = (links: string[]): string[] => links.filter((url) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url));

export function activityAttention(projects: ProjectSummary[], cards: DecisionCard[]) {
  const blockers = cards.filter(needsYouNow);
  const explained = new Set(blockers.filter((card) => card.taskId).map((card) => `${card.project}/${card.taskId}`));
  const stalls = projects.flatMap((project) => (project.activeTasks ?? [])
    .filter((task) => task.state === "stuck" && !explained.has(`${project.slug}/${task.id}`))
    .map((task) => ({
      key: `stall:${project.slug}/${task.id}/${task.attemptId ?? task.startedAt ?? ""}/${task.activeAt ?? ""}`,
      project,
      task
    })));
  return { blockers, stalls };
}
