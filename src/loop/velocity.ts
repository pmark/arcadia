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
 */
import { localDay } from "./rails.js";
import type { LoopProject, LoopTask, TaskSize } from "./types.js";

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
}

export interface PortfolioVelocity extends VelocityView {
  /** One view per Project, busiest first (merged points this week, then slug). */
  projects: VelocityView[];
}

export interface VelocityOptions {
  timeZone?: string;
  title?: string;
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

function finish(project: string | null, title: string, timeZone: string, today: string, window: VelocityDay[], unsizedThis: UnsizedTask[], unsizedLast: number, sized: boolean): VelocityView {
  const lastDays = window.slice(0, VELOCITY_DAYS);
  const days = window.slice(VELOCITY_DAYS);
  const thisWeek = week(days, unsizedThis.length);
  const lastWeek = week(lastDays, unsizedLast);
  return {
    project, title, timeZone, today, days, thisWeek, lastWeek,
    change: { planned: thisWeek.planned - lastWeek.planned, merged: thisWeek.merged - lastWeek.merged },
    sized,
    unsizedTasks: unsizedThis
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
}

/** One Project's velocity over the last 7 days against the 7 before, at `now`. */
export function projectVelocity(project: LoopProject, now: Date, options: VelocityOptions = {}): VelocityView {
  const timeZone = options.timeZone ?? VELOCITY_TIME_ZONE;
  const c = count(project, now, timeZone);
  return finish(project.slug, options.title ?? project.title, timeZone, c.today, c.window, c.unsizedThis, c.unsizedLast, c.sized);
}

function count(project: LoopProject, now: Date, timeZone: string): Count {
  const today = localDay(now, timeZone);
  const window = windowFor(today);
  const index = new Map(window.map((day, i) => [day.day, i]));
  const unsizedThis: UnsizedTask[] = [];
  const unsizedLast = new Set<string>();
  let sized = false;

  for (const task of project.tasks) {
    if (task.withdrawn) continue;
    const points = sizePoints(task.size);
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
    place(mergedAt(task), "merged");
    if (points === null) {
      if (thisWeek) unsizedThis.push({ project: project.slug, taskId: task.id, title: task.title });
      if (lastWeek) unsizedLast.add(task.id);
    } else if (thisWeek) {
      sized = true;
    }
  }
  return { today, window, unsizedThis, unsizedLast: unsizedLast.size, sized };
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
  for (const project of projects) {
    const c = count(project, now, timeZone);
    unsizedThis.push(...c.unsizedThis);
    unsizedLast += c.unsizedLast;
    sized ||= c.sized;
    views.push(finish(project.slug, project.title, timeZone, c.today, c.window, c.unsizedThis, c.unsizedLast, c.sized));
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
  const view = finish(null, options.title ?? "Portfolio", timeZone, today, window, unsizedThis, unsizedLast, sized);
  const ranked = views.sort((a, b) => b.thisWeek.merged - a.thisWeek.merged || (a.project ?? "").localeCompare(b.project ?? ""));
  return { ...view, projects: ranked };
}
