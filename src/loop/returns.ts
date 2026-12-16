/**
 * Things coming back from the back burner by themselves: parked plans
 * (planBurner.ts) and parked Focus Board steps (backBurner.ts). Each tick
 * (and the app's worker watch) wakes whatever's time came, then takes one
 * ping for each return.
 *
 * One ping per return, never a second: a return's ping is marked taken
 * (cameBack.pingedAt) in the same write that hands it out, under the tick
 * lock, before it is sent. Parking it again clears cameBack, so the next
 * return is a new one with its own ping. A return nobody could be told about
 * within RETURN_PING_HOURS (every channel off) is left unpinged rather than
 * pinged late.
 */
import { wakeParked, type BoardCameBack } from "./backBurner.js";
import { readBoard, writeBoard, type BoardStep } from "./board.js";
import { wakeParkedPlans } from "./planBurner.js";
import type { LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

/** A return older than this is never pinged: it would be news from the past. */
export const RETURN_PING_HOURS = 24;

export interface ReturnPing {
  project: string;
  message: string;
  /** The plan's sheet or the step on the Focus Board, in the operator app; null without an app URL. */
  link: string | null;
  kind: "attention";
}

/** Whether a board step counts as done for the back burner, and whether its task is at work or waiting on the operator. */
export function boardStepFacts(store: LoopStore): { done: (step: BoardStep) => boolean; busy: (step: BoardStep) => boolean } {
  const taskOf = (step: BoardStep) => (step.taskId ? store.readProject(step.project)?.tasks.find((task) => task.id === step.taskId) : undefined);
  return {
    done: (step) => {
      if (step.doneAt) return true;
      const task = taskOf(step);
      return task?.status === "done" && (task.pendingMerges ?? []).length === 0;
    },
    busy: (step) => {
      const status = taskOf(step)?.status;
      return status === "running" || status === "needs-you";
    }
  };
}

/** Brings back each Project's parked plans whose time came. Writes a Project only when it has one parked. Returns "slug/planId" for each. */
export function wakePlans(store: LoopStore, now: Date): string[] {
  return store.listProjectSlugs().flatMap((slug) => wakeProjectPlans(store, slug, now).map((id) => `${slug}/${id}`));
}

/** The same for one Project; returns the plan ids that came back. */
export function wakeProjectPlans(store: LoopStore, slug: string, now: Date): string[] {
  if (!store.readProject(slug)?.plans.some((plan) => plan.parked)) return [];
  return store.updateProject(slug, (project) => wakeParkedPlans(project, now).map((plan) => plan.id), now);
}

/** Brings back parked Focus Board steps whose time came. Writes the board only when something changed. Returns their codes. */
export function wakeBoardSteps(store: LoopStore, now: Date): string[] {
  const board = readBoard(store.stateDir);
  if (!board || !board.steps.some((step) => step.parked)) return [];
  const parkedBefore = board.steps.filter((step) => step.parked).length;
  const facts = boardStepFacts(store);
  const woke = wakeParked(board.steps, now, facts.done, facts.busy);
  if (board.steps.filter((step) => step.parked).length !== parkedBefore) {
    board.updatedAt = now.toISOString();
    writeBoard(store.stateDir, board);
  }
  return woke;
}

function due(back: BoardCameBack | null | undefined, now: Date): back is BoardCameBack {
  return !!back && !back.pingedAt && now.getTime() - Date.parse(back.at) < RETURN_PING_HOURS * 3_600_000;
}

/** "9:30 AM PST" in the zone. */
function clock(at: string, timeZone: string): string {
  return new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

function appBase(appUrl: string | null | undefined): string | null {
  return appUrl?.trim().replace(/\/+$/, "") || null;
}

/** The plan's sheet in the operator app. */
export function planLink(appUrl: string | null | undefined, slug: string, planId: string): string | null {
  const base = appBase(appUrl);
  return base ? `${base}/#/p/${encodeURIComponent(slug)}/plan/${encodeURIComponent(planId)}` : null;
}

/** The step opened over the Focus Board. */
export function stepLink(appUrl: string | null | undefined, code: string): string | null {
  const base = appBase(appUrl);
  return base ? `${base}/#/board/${encodeURIComponent(code)}` : null;
}

/**
 * Takes one ping for every return not yet pinged: marks each taken and
 * returns the pings to send. Call under the tick lock, then send after it.
 */
export function takeReturnPings(store: LoopStore, now: Date, appUrl: string | null | undefined): ReturnPing[] {
  const pings: ReturnPing[] = [];
  const at = now.toISOString();
  const zones = new Map<string, string>();
  const zoneOf = (slug: string) => {
    if (!zones.has(slug)) zones.set(slug, store.readProject(slug)?.settings.timeZone ?? "America/Los_Angeles");
    return zones.get(slug)!;
  };
  for (const slug of store.listProjectSlugs()) {
    if (!store.readProject(slug)?.plans.some((plan) => due(plan.cameBack, now))) continue;
    store.updateProject(slug, (project: LoopProject) => {
      for (const plan of project.plans) {
        if (!due(plan.cameBack, now)) continue;
        plan.cameBack.pingedAt = at;
        pings.push({
          project: slug,
          message: `Back from the back burner in ${project.title}: "${clip(plan.title)}". ${plan.cameBack.why} (${clock(plan.cameBack.at, project.settings.timeZone)})`,
          link: planLink(appUrl, slug, plan.id),
          kind: "attention"
        });
      }
    }, now);
  }
  const board = readBoard(store.stateDir);
  const steps = board?.steps.filter((step) => due(step.cameBack, now)) ?? [];
  if (board && steps.length) {
    for (const step of steps) {
      step.cameBack!.pingedAt = at;
      const title = board.projects.find((entry) => entry.slug === step.project)?.title ?? step.project;
      pings.push({
        project: step.project,
        message: `Back from the back burner in ${title}: "${clip(step.title)}". ${step.cameBack!.why} (${clock(step.cameBack!.at, zoneOf(step.project))})`,
        link: stepLink(appUrl, step.code),
        kind: "attention"
      });
    }
    board.updatedAt = at;
    writeBoard(store.stateDir, board);
  }
  return pings;
}

/** One line, at most 120 characters. */
function clip(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
}
