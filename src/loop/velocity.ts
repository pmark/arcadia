/**
 * Velocity: how fast work is planned and merged, per Project and across the
 * portfolio, in rough T-shirt points (docs/design/velocity/README.md).
 *
 * Read-only and deterministic: computed from the loop's project files with no
 * model call. Days are calendar days in one time zone (the operator's,
 * Pacific by default), never UTC. "This week" is the last 7 days, today
 * included; "last week" is the 7 days before that.
 *
 * - Planned: a task counts on the day it was planned, the later of its
 *   createdAt and its plan's approvedAt. A plan never approved plans nothing.
 * - Merged: a done task with no pending pull request counts on its mergedAt
 *   day; an older task without mergedAt falls back to its last attempt's end.
 * - Unsized: a task without a size adds no points. It is counted apart, never
 *   guessed, and every day also carries plain task counts so a view can fall
 *   back to counting tasks when nothing has a size.
 * - Withdrawn tasks count for nothing.
 *
 * Delivery (this week only) measures how work got done, never against a
 * target: there is no utilization, capacity or goal anywhere in it.
 * - Completed work: each task merged this week (the same rule as Merged),
 *   newest first, with its own numbers, so a view can link each to its record.
 * - Queue change: planned minus merged this week, in tasks and in points.
 * - Request to completion: from the task's createdAt (when it was asked for)
 *   to its merge. The median and the longest over this week's completions.
 * - Wait: each completion's request-to-completion time split three ways.
 *   Operator: a card with options about the task was open (created until
 *   answered), or the whole time for an operator's own step; it wins over
 *   agent time, since a worker asking is waiting. Agent: one of its attempts
 *   was running. Other: neither (queued, waiting on dependencies or a merge).
 * - Retries: attempts started this week that weren't their task's first.
 *   Failures: attempts that ended failed this week; running out of usage is
 *   not a failure of the task (types.ts TaskAttempt.usageLimited).
 * - Usage per completion: the mean of measured tokens over completions whose
 *   every attempt was measured (TaskAttempt.usage). It says how many of how
 *   many were measured; with none it is null (unavailable), never zero.
 */
import { localDay } from "./rails.js";
import type { DecisionCard, LoopProject, LoopTask, TaskSize } from "./types.js";

/** The one points table. The gaps widen with size because a big estimate is less certain. */
export const SIZE_POINTS: Readonly<Record<TaskSize, number>> = Object.freeze({ XS: 1, S: 2, M: 3, L: 5, XL: 8 });

export const VELOCITY_DAYS = 7;
export const VELOCITY_TIME_ZONE = "America/Los_Angeles";

/** A task's points, or null when it is unsized. */
export function sizePoints(size: TaskSize | null | undefined): number | null {
  return size ? SIZE_POINTS[size] : null;
}

export interface VelocityDay {
  /** YYYY-MM-DD in the view's time zone. */
  day: string;
  planned: number;
  merged: number;
  /** Every task planned or merged that day, sized or not. */
  plannedTasks: number;
  mergedTasks: number;
  /** Of those, the ones with no size (adding no points). */
  unsizedPlanned: number;
  unsizedMerged: number;
}

export interface VelocityWeek {
  planned: number;
  merged: number;
  plannedTasks: number;
  mergedTasks: number;
  /** Distinct unsized tasks planned or merged in the week. */
  unsized: number;
}

export interface UnsizedTask {
  project: string;
  taskId: string;
  title: string;
}

/** One task whose work landed this week, with its own delivery numbers. */
export interface CompletedWork {
  project: string;
  taskId: string;
  title: string;
  /** Its points, or null when unsized. */
  points: number | null;
  /** When it was asked for (the task's createdAt) and when its work merged. */
  requestedAt: string;
  completedAt: string;
  /** Request to completion, in milliseconds. */
  leadMs: number;
  /** That time split: an agent working, the operator waited on, and neither. */
  agentMs: number;
  operatorMs: number;
  otherMs: number;
  /** Worker attempts it took (0 for an operator's own step). */
  attempts: number;
  /** Measured tokens across its attempts; null when any attempt (or every one) went unmeasured. */
  tokens: number | null;
}

/** How this week's work got done (see the header). Nulls are measurements that are unavailable, never zeros. */
export interface VelocityDelivery {
  /** Newest first. */
  completed: CompletedWork[];
  /** Planned minus merged this week: positive, the queue grew. */
  queueChange: { tasks: number; points: number };
  /** Request to completion over this week's completions; null when nothing completed. */
  leadMs: { median: number; longest: number } | null;
  /** The completions' wait, summed; null when nothing completed. */
  wait: { agentMs: number; operatorMs: number; otherMs: number } | null;
  retries: number;
  failures: number;
  /** measured of `of` agent completions had every attempt measured; tokensPerCompletion is null when none were. */
  usage: { measured: number; of: number; tokensPerCompletion: number | null };
}

export interface VelocityView {
  /** The Project's slug, or null for the portfolio. */
  project: string | null;
  title: string;
  timeZone: string;
  /** Today, YYYY-MM-DD in timeZone. */
  today: string;
  /** The last 7 days, oldest first, ending today. */
  days: VelocityDay[];
  thisWeek: VelocityWeek;
  lastWeek: VelocityWeek;
  /** This week minus last week, in points. */
  change: { planned: number; merged: number };
  /** False when no task planned or merged this week has a size: a view then counts tasks instead. */
  sized: boolean;
  /** The unsized tasks this week leaves out, so they can be sized. */
  unsizedTasks: UnsizedTask[];
  /** How this week's work got done: completions, queue change, time to completion, wait, retries, failures, usage. */
  delivery: VelocityDelivery;
}

export interface PortfolioVelocity extends VelocityView {
  /** One view per Project, busiest first (merged points this week, then slug). */
  projects: VelocityView[];
}

export interface VelocityOptions {
  timeZone?: string;
  title?: string;
  /** The loop's cards, for the operator's share of the wait. None given: no card was ever open. */
  cards?: DecisionCard[];
}

/** The calendar day n days before a YYYY-MM-DD day (calendar arithmetic, so DST never shifts it). */
function daysBefore(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

function plannedAt(project: LoopProject, task: LoopTask): string | null {
  const approvedAt = project.plans.find((plan) => plan.id === task.planId)?.approvedAt ?? null;
  if (!approvedAt) return null;
  return Date.parse(approvedAt) > Date.parse(task.createdAt) ? approvedAt : task.createdAt;
}

function mergedAt(task: LoopTask): string | null {
  if (task.status !== "done" || (task.pendingMerges ?? []).length > 0) return null;
  return task.mergedAt ?? task.attempts.at(-1)?.endedAt ?? null;
}

function emptyDay(day: string): VelocityDay {
  return { day, planned: 0, merged: 0, plannedTasks: 0, mergedTasks: 0, unsizedPlanned: 0, unsizedMerged: 0 };
}

function week(days: VelocityDay[], unsized: number): VelocityWeek {
  const sum = (key: "planned" | "merged" | "plannedTasks" | "mergedTasks") => days.reduce((total, day) => total + day[key], 0);
  return { planned: sum("planned"), merged: sum("merged"), plannedTasks: sum("plannedTasks"), mergedTasks: sum("mergedTasks"), unsized };
}

function finish(project: string | null, title: string, timeZone: string, today: string, window: VelocityDay[], unsizedThis: UnsizedTask[], unsizedLast: number, sized: boolean, events: DeliveryEvents): VelocityView {
  const lastDays = window.slice(0, VELOCITY_DAYS);
  const days = window.slice(VELOCITY_DAYS);
  const thisWeek = week(days, unsizedThis.length);
  const lastWeek = week(lastDays, unsizedLast);
  return {
    project, title, timeZone, today, days, thisWeek, lastWeek,
    change: { planned: thisWeek.planned - lastWeek.planned, merged: thisWeek.merged - lastWeek.merged },
    sized,
    unsizedTasks: unsizedThis,
    delivery: delivery(events, thisWeek)
  };
}

/** What delivery is summed from: the week's completions and its attempt events. */
interface DeliveryEvents {
  completed: CompletedWork[];
  retries: number;
  failures: number;
}

const median = (sorted: number[]): number => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

function delivery(events: DeliveryEvents, thisWeek: VelocityWeek): VelocityDelivery {
  const completed = [...events.completed].sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || a.taskId.localeCompare(b.taskId));
  const leads = completed.map((c) => c.leadMs).sort((a, b) => a - b);
  const sum = (key: "agentMs" | "operatorMs" | "otherMs") => completed.reduce((total, c) => total + c[key], 0);
  const agentWork = completed.filter((c) => c.attempts > 0);
  const measured = agentWork.filter((c) => c.tokens !== null);
  return {
    completed,
    queueChange: { tasks: thisWeek.plannedTasks - thisWeek.mergedTasks, points: thisWeek.planned - thisWeek.merged },
    leadMs: leads.length ? { median: median(leads), longest: leads.at(-1)! } : null,
    wait: completed.length ? { agentMs: sum("agentMs"), operatorMs: sum("operatorMs"), otherMs: sum("otherMs") } : null,
    retries: events.retries,
    failures: events.failures,
    usage: {
      measured: measured.length,
      of: agentWork.length,
      tokensPerCompletion: measured.length ? Math.round(measured.reduce((total, c) => total + c.tokens!, 0) / measured.length) : null
    }
  };
}

type Span = [number, number];

/**
 * A completed task's request-to-completion time split three ways. Every
 * moment counts once: operator wait first, then agent work, then other.
 */
export function waitSplit(from: number, to: number, agent: Span[], operator: Span[]): { agentMs: number; operatorMs: number; otherMs: number } {
  const split = { agentMs: 0, operatorMs: 0, otherMs: 0 };
  if (!(to > from)) return split;
  const clip = (spans: Span[]) => spans.map(([a, b]): Span => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);
  const a = clip(agent);
  const o = clip(operator);
  const cuts = [...new Set([from, to, ...a.flat(), ...o.flat()])].sort((x, y) => x - y);
  const inside = (spans: Span[], at: number) => spans.some(([s, e]) => s <= at && at < e);
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const length = cuts[i + 1] - cuts[i];
    if (inside(o, cuts[i])) split.operatorMs += length;
    else if (inside(a, cuts[i])) split.agentMs += length;
    else split.otherMs += length;
  }
  return split;
}

function completedWork(project: LoopProject, task: LoopTask, completedAt: string, points: number | null, cards: DecisionCard[]): CompletedWork {
  const from = Date.parse(task.createdAt);
  const to = Date.parse(completedAt);
  const agent: Span[] = task.attempts.map((attempt) => [Date.parse(attempt.startedAt), attempt.endedAt ? Date.parse(attempt.endedAt) : to]);
  const operator: Span[] = task.owner === "operator"
    ? [[from, to]]
    : cards
      .filter((card) => card.project === project.slug && card.taskId === task.id && card.options.length > 0)
      .map((card) => [Date.parse(card.createdAt), card.answer ? Date.parse(card.answer.answeredAt) : to]);
  const measured = task.attempts.length > 0 && task.attempts.every((attempt) => attempt.usage !== undefined);
  return {
    project: project.slug,
    taskId: task.id,
    title: task.title,
    points,
    requestedAt: task.createdAt,
    completedAt,
    leadMs: Math.max(0, to - from),
    ...waitSplit(from, to, agent, operator),
    attempts: task.attempts.length,
    tokens: measured ? task.attempts.reduce((total, attempt) => total + attempt.usage!.tokens, 0) : null
  };
}

/** Fourteen days, oldest first: last week then this week, ending today. */
function windowFor(today: string): VelocityDay[] {
  return Array.from({ length: VELOCITY_DAYS * 2 }, (_, i) => emptyDay(daysBefore(today, VELOCITY_DAYS * 2 - 1 - i)));
}

interface Count {
  today: string;
  window: VelocityDay[];
  unsizedThis: UnsizedTask[];
  unsizedLast: number;
  sized: boolean;
  events: DeliveryEvents;
}

/** One Project's velocity over the last 7 days against the 7 before, at `now`. */
export function projectVelocity(project: LoopProject, now: Date, options: VelocityOptions = {}): VelocityView {
  const timeZone = options.timeZone ?? VELOCITY_TIME_ZONE;
  const c = count(project, now, timeZone, options.cards ?? []);
  return finish(project.slug, options.title ?? project.title, timeZone, c.today, c.window, c.unsizedThis, c.unsizedLast, c.sized, c.events);
}

function count(project: LoopProject, now: Date, timeZone: string, cards: DecisionCard[]): Count {
  const today = localDay(now, timeZone);
  const window = windowFor(today);
  const index = new Map(window.map((day, i) => [day.day, i]));
  const unsizedThis: UnsizedTask[] = [];
  const unsizedLast = new Set<string>();
  let sized = false;
  const events: DeliveryEvents = { completed: [], retries: 0, failures: 0 };
  const thisWeekAt = (at: string | null | undefined): boolean => {
    if (!at) return false;
    const i = index.get(localDay(new Date(at), timeZone));
    return i !== undefined && i >= VELOCITY_DAYS;
  };

  for (const task of project.tasks) {
    if (task.withdrawn) continue;
    const points = sizePoints(task.size);
    task.attempts.forEach((attempt, i) => {
      if (i > 0 && thisWeekAt(attempt.startedAt)) events.retries += 1;
      if (attempt.outcome === "failed" && !attempt.usageLimited && thisWeekAt(attempt.endedAt)) events.failures += 1;
    });
    const landed = mergedAt(task);
    if (landed && thisWeekAt(landed)) events.completed.push(completedWork(project, task, landed, points, cards));
    let thisWeek = false;
    let lastWeek = false;
    const place = (at: string | null, kind: "planned" | "merged") => {
      if (!at) return;
      const i = index.get(localDay(new Date(at), timeZone));
      if (i === undefined) return;
      const day = window[i];
      if (kind === "planned") {
        day.plannedTasks += 1;
        if (points === null) day.unsizedPlanned += 1;
        else day.planned += points;
      } else {
        day.mergedTasks += 1;
        if (points === null) day.unsizedMerged += 1;
        else day.merged += points;
      }
      if (i >= VELOCITY_DAYS) thisWeek = true;
      else lastWeek = true;
    };
    place(plannedAt(project, task), "planned");
    place(landed, "merged");
    if (points === null) {
      if (thisWeek) unsizedThis.push({ project: project.slug, taskId: task.id, title: task.title });
      if (lastWeek) unsizedLast.add(task.id);
    } else if (thisWeek) {
      sized = true;
    }
  }
  return { today, window, unsizedThis, unsizedLast: unsizedLast.size, sized, events };
}

/** Every Project's velocity, and their plain sum as the portfolio's (no stacking by Project). */
export function portfolioVelocity(projects: LoopProject[], now: Date, options: VelocityOptions = {}): PortfolioVelocity {
  const timeZone = options.timeZone ?? VELOCITY_TIME_ZONE;
  const today = localDay(now, timeZone);
  const window = windowFor(today);
  const views: VelocityView[] = [];
  const unsizedThis: UnsizedTask[] = [];
  let unsizedLast = 0;
  let sized = false;
  const events: DeliveryEvents = { completed: [], retries: 0, failures: 0 };
  for (const project of projects) {
    const c = count(project, now, timeZone, options.cards ?? []);
    unsizedThis.push(...c.unsizedThis);
    unsizedLast += c.unsizedLast;
    sized ||= c.sized;
    events.completed.push(...c.events.completed);
    events.retries += c.events.retries;
    events.failures += c.events.failures;
    views.push(finish(project.slug, project.title, timeZone, c.today, c.window, c.unsizedThis, c.unsizedLast, c.sized, c.events));
    c.window.forEach((day, i) => {
      const into = window[i];
      into.planned += day.planned;
      into.merged += day.merged;
      into.plannedTasks += day.plannedTasks;
      into.mergedTasks += day.mergedTasks;
      into.unsizedPlanned += day.unsizedPlanned;
      into.unsizedMerged += day.unsizedMerged;
    });
  }
  const view = finish(null, options.title ?? "Portfolio", timeZone, today, window, unsizedThis, unsizedLast, sized, events);
  const ranked = views.sort((a, b) => b.thisWeek.merged - a.thisWeek.merged || (a.project ?? "").localeCompare(b.project ?? ""));
  return { ...view, projects: ranked };
}
