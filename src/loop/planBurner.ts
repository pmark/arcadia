/**
 * A whole plan on the back burner, beside the Focus Board's steps
 * (backBurner.ts). A draft, queued (approved) or paused plan is parked with
 * one of the board's four ways back: a date (with a time of day, if given),
 * after another plan is done, when its Project has room, or someday.
 *
 * Parking changes nothing else about the plan: its status and its place in
 * the queue (priority, approval time) stay as they were. While parked it is
 * out of the queue (model.ts planQueue), the loop starts none of its steps
 * (model.ts nextReadyTask) and its operator steps don't come to Focus
 * (model.ts operatorStepsDue). When it comes back it is in the state it was
 * parked in, and one ping says so (returns.ts).
 *
 * Pure: no files, no Node. The loop's store calls these under its lock.
 */
import { MAX_PARK_WHY, type BoardCameBack } from "./backBurner.js";
import type { LoopPlan, LoopProject } from "./types.js";

/** How a parked plan comes back. The board's four ways; "after" names another plan of the same Project. */
export type PlanWake =
  /** At an instant (ISO 8601, UTC). A bare day means the start of that day in the Project's time zone. */
  | { kind: "date"; on: string }
  /** After another plan of the same Project is done (or removed). */
  | { kind: "after"; plan: string }
  /** When the Project is quiet: nothing running or waiting on the operator, and no other started plan with steps left. */
  | { kind: "room" }
  /** Never by itself. */
  | { kind: "someday" };

export interface PlanParked {
  at: string;
  by: "operator" | "arcadia";
  wake: PlanWake;
  why?: string;
}

/** Sources whose plans aren't in the queue (model.ts ONE_STEP_SOURCES): nothing to park. */
const ONE_STEP = new Set(["board", "pr-flow", "conversation"]);

const WAYS = "Choose how it comes back: on a date (and time), after another plan, when there's room, or someday.";

/**
 * Reads a way back from a request body or the command line. A date may be a
 * full ISO instant, a day (YYYY-MM-DD: the start of that day) or a day and a
 * time of day (YYYY-MM-DDTHH:MM): those two are read in `timeZone`.
 * Returns the wake with its date made exact, or the reason it's wrong.
 */
export function readPlanWake(wake: unknown, timeZone: string): { wake: PlanWake } | { refusal: string } {
  if (typeof wake !== "object" || wake === null) return { refusal: WAYS };
  const w = wake as Record<string, unknown>;
  switch (w.kind) {
    case "date": {
      const on = typeof w.on === "string" && w.on.length <= 40 ? zonedInstant(w.on.trim(), timeZone) : null;
      return on ? { wake: { kind: "date", on: on.toISOString() } } : { refusal: "The date to bring it back on isn't a date. Use 2026-12-20, 2026-12-20T09:30 or a full ISO time." };
    }
    case "after":
      return typeof w.plan === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(w.plan) ? { wake: { kind: "after", plan: w.plan } } : { refusal: "Name the plan it waits for." };
    case "room":
    case "someday":
      return { wake: { kind: w.kind } };
    default:
      return { refusal: WAYS };
  }
}

/** The command line's way back: date:<when>, after:<planId>, room or someday. */
export function parsePlanWakeArg(text: string): unknown {
  const value = text.trim();
  const at = value.indexOf(":");
  const kind = (at < 0 ? value : value.slice(0, at)).toLowerCase();
  const rest = at < 0 ? "" : value.slice(at + 1);
  if (kind === "date") return { kind, on: rest };
  if (kind === "after") return { kind, plan: rest };
  return { kind };
}

/**
 * The instant a written time names. With a zone offset (Z, +01:00) it is
 * taken as written; a bare day or a day and time of day is read as the wall
 * clock in `timeZone`. Null when it isn't a time.
 */
export function zonedInstant(text: string, timeZone: string): Date | null {
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (!local) {
    // Only a full ISO time with its own offset; anything looser would be read in the host's zone.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) return null;
    const ms = Date.parse(text);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  const [y, mo, d, h, mi, s] = local.slice(1).map((part) => (part === undefined ? 0 : Number(part)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  if (new Date(wall).getUTCDate() !== d) return null;
  // The zone's offset at the guess, then again at the answer, so a day that changes clocks lands right.
  let ms = wall - offsetMs(new Date(wall), timeZone);
  ms = wall - offsetMs(new Date(ms), timeZone);
  return new Date(ms);
}

/** How far the zone's wall clock is ahead of UTC at an instant, in ms. */
function offsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** A step of the plan is at work or waiting on the operator. */
function busyTasks(project: LoopProject, planId: string) {
  return project.tasks.filter((task) => task.planId === planId && !task.withdrawn && (task.status === "running" || task.status === "needs-you"));
}

/** A plan counts as done: its status, or every live step done or skipped. */
function planFinished(project: LoopProject, plan: LoopPlan): boolean {
  if (plan.status === "done") return true;
  const tasks = project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn);
  return tasks.length > 0 && tasks.every((task) => (task.status === "done" && (task.pendingMerges ?? []).length === 0) || task.status === "skipped");
}

/**
 * The Project is quiet for `plan`: no step anywhere running or waiting on the
 * operator, and no other started, unparked plan with steps still to do.
 */
export function projectHasRoom(project: LoopProject, plan: LoopPlan): boolean {
  if (project.tasks.some((task) => !task.withdrawn && (task.status === "running" || task.status === "needs-you"))) return false;
  return !project.plans.some((other) => other.id !== plan.id && other.status === "approved" && !other.parked && !ONE_STEP.has(other.source?.kind ?? "") && !planFinished(project, other));
}

/**
 * Parks a plan. Refuses (throws) a done plan, a step-at-a-time plan, one with
 * a step at work or waiting on the operator, and a way back that would bring
 * it back at once or never (two plans waiting on each other). Parking a plan
 * already parked changes how it comes back. Mutates the plan.
 */
export function parkPlan(project: LoopProject, plan: LoopPlan, wakeInput: unknown, why: string | undefined, by: "operator" | "arcadia", now: Date): LoopPlan {
  if (planFinished(project, plan)) throw new Error(`"${plan.title}" is done; there's nothing to park.`);
  if (ONE_STEP.has(plan.source?.kind ?? "")) throw new Error(`"${plan.title}" holds work you start one step at a time; park its steps on the Focus Board instead.`);
  const busy = busyTasks(project, plan.id);
  if (busy.some((task) => task.status === "running")) throw new Error(`"${plan.title}" has a step running. Park it once its worker stops, or pause it.`);
  if (busy.length) throw new Error(`"${plan.title}" has a step waiting on your answer. Answer its card first.`);
  const read = readPlanWake(wakeInput, project.settings.timeZone);
  if ("refusal" in read) throw new Error(read.refusal);
  const wake = read.wake;
  if (wake.kind === "date" && Date.parse(wake.on) <= now.getTime()) throw new Error("That time has passed; choose a later one.");
  if (wake.kind === "after") {
    const target = project.plans.find((other) => other.id === wake.plan);
    if (!target) throw new Error(`There's no plan ${wake.plan} in ${project.slug} to wait for.`);
    if (target.id === plan.id) throw new Error("A plan can't wait on itself.");
    if (planFinished(project, target)) throw new Error(`"${target.title}" is already done; choose another way back.`);
    // Two parked plans waiting on each other would never come back.
    if (target.parked) throw new Error(`"${target.title}" is on the back burner itself; choose a plan that's moving.`);
  }
  if (wake.kind === "room" && projectHasRoom(project, plan)) throw new Error("Its project is already quiet, so it would come back at once. Choose another way back.");
  const line = why?.replace(/\s+/g, " ").trim().slice(0, MAX_PARK_WHY);
  const at = now.toISOString();
  plan.parked = { at, by, wake, ...(line ? { why: line } : {}) };
  plan.parkedTimes = (plan.parkedTimes ?? 0) + 1;
  delete plan.cameBack;
  plan.updatedAt = at;
  return plan;
}

/** Brings a parked plan back by hand: no ping, it's the operator's own act. Mutates the plan. */
export function bringBackPlan(plan: LoopPlan, now: Date): LoopPlan {
  if (!plan.parked) throw new Error(`"${plan.title}" isn't on the back burner.`);
  delete plan.parked;
  delete plan.cameBack;
  plan.updatedAt = now.toISOString();
  return plan;
}

/** Why a parked plan should come back now, or null while it waits. */
export function planWakeReason(project: LoopProject, plan: LoopPlan, now: Date): string | null {
  const wake = plan.parked?.wake;
  if (!wake) return null;
  switch (wake.kind) {
    case "date":
      return now.getTime() >= Date.parse(wake.on) ? "Its time came." : null;
    case "after": {
      const target = project.plans.find((other) => other.id === wake.plan);
      // An "after" never waits on nothing: a removed plan brings it back too.
      if (!target) return "The plan it waited for was removed.";
      return planFinished(project, target) ? `"${target.title}" is done.` : null;
    }
    case "room":
      return projectHasRoom(project, plan) ? "Its project went quiet." : null;
    case "someday":
      return null;
  }
}

/**
 * Brings back every parked plan of the Project whose time came, deciding from
 * one picture of the Project. A parked plan that got done meanwhile just
 * leaves the shelf, with no "came back". Mutates; returns the plans that came back.
 */
export function wakeParkedPlans(project: LoopProject, now: Date): LoopPlan[] {
  const at = now.toISOString();
  for (const plan of project.plans) {
    if (plan.parked && planFinished(project, plan)) {
      delete plan.parked;
      plan.updatedAt = at;
    }
  }
  const due = project.plans.map((plan) => [plan, planWakeReason(project, plan, now)] as const).filter(([, why]) => why !== null);
  for (const [plan, why] of due) {
    delete plan.parked;
    plan.cameBack = { at, why: why! } satisfies BoardCameBack;
    plan.updatedAt = at;
  }
  return due.map(([plan]) => plan);
}

/** The words for how a parked plan comes back, in the Project's zone: "Sat Dec 19, 9:30 AM PST", "after <plan>", "when quiet", "someday". */
export function planWakeWords(project: LoopProject, parked: PlanParked): string {
  const wake = parked.wake;
  switch (wake.kind) {
    case "date":
      return new Date(wake.on).toLocaleString("en-US", { timeZone: project.settings.timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    case "after":
      return `after "${project.plans.find((plan) => plan.id === wake.plan)?.title ?? wake.plan}"`;
    case "room":
      return "when the project is quiet";
    case "someday":
      return "someday";
  }
}
