/**
 * Things coming back from the back burner by themselves: parked plans
 * (planBurner.ts) and parked Focus Board steps (backBurner.ts). Each tick
 * (and the app's worker watch) wakes whatever's time came, then takes one
 * ping for each return.
 *
 * One ping per return, never a second: a return's ping is claimed
 * (cameBack.pingedAt) in the same write that hands it out, under the tick
 * lock, before it is sent, so no other tick sends it too. A ping that didn't
 * reach the operator (the project's pings are off, or every send failed) is
 * released after the send (releaseReturnPings), so a later tick tries again.
 * Parking it again clears cameBack, so the next return is a new one with its
 * own ping. A return nobody could be told about within RETURN_PING_HOURS is
 * left unpinged rather than pinged late.
 */
import { wakeParked, type BoardCameBack } from "./backBurner.js";
import { readBoard, writeBoard, type BoardStep } from "./board.js";
import { wakeParkedPlans } from "./planBurner.js";
import type { LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

/** A return older than this is never pinged: it would be news from the past. */
export const RETURN_PING_HOURS = 24;

/** A date this close pings, once, while the step is still the operator's to do. */
export const DUE_PING_HOURS = 24;

export interface ReturnPing {
  project: string;
  message: string;
  /** The plan's sheet or the step on the Focus Board, in the operator app; null without an app URL. */
  link: string | null;
  kind: "attention";
  /** What came back, and when its ping was claimed: lets an undelivered ping be released. */
  ref: { plan: string; claimedAt: string } | { step: string; claimedAt: string } | { due: string; date: string; claimedAt: string };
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

/** The operator's own open step whose date comes within a day, not pinged about that date yet. */
function dueSoon(step: BoardStep, now: Date): boolean {
  if (step.kind !== "you" || step.doneAt || step.letGo || step.parked || !step.consequenceAt || step.duePinged === step.consequenceAt) return false;
  const left = Date.parse(step.consequenceAt) - now.getTime();
  return left > 0 && left <= DUE_PING_HOURS * 3_600_000;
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
          kind: "attention",
          ref: { plan: plan.id, claimedAt: at }
        });
      }
    }, now);
  }
  const board = readBoard(store.stateDir);
  const steps = board?.steps.filter((step) => due(step.cameBack, now)) ?? [];
  const dated = board?.steps.filter((step) => dueSoon(step, now) && !steps.includes(step)) ?? [];
  if (board && (steps.length || dated.length)) {
    for (const step of steps) {
      step.cameBack!.pingedAt = at;
      const title = board.projects.find((entry) => entry.slug === step.project)?.title ?? step.project;
      pings.push({
        project: step.project,
        message: `Back from the back burner in ${title}: "${clip(step.title)}". ${step.cameBack!.why} (${clock(step.cameBack!.at, zoneOf(step.project))})`,
        link: stepLink(appUrl, step.code),
        kind: "attention",
        ref: { step: step.code, claimedAt: at }
      });
    }
    for (const step of dated) {
      step.duePinged = step.consequenceAt;
      const title = board.projects.find((entry) => entry.slug === step.project)?.title ?? step.project;
      const day = new Date(step.consequenceAt!).toLocaleDateString("en-US", { timeZone: zoneOf(step.project), weekday: "long" });
      pings.push({
        project: step.project,
        message: `Due ${day}, ${clock(step.consequenceAt!, zoneOf(step.project))}, in ${title}: "${clip(step.title)}".${step.waitingCost ? ` ${clip(step.waitingCost)}` : ""}`,
        link: stepLink(appUrl, step.code),
        kind: "attention",
        ref: { due: step.code, date: step.consequenceAt!, claimedAt: at }
      });
    }
    board.updatedAt = at;
    writeBoard(store.stateDir, board);
  }
  return pings;
}

/**
 * Releases the claim of each ping that never reached the operator, so the
 * next tick takes it again. Only a claim still as taken is released: a return
 * parked again (or claimed anew) since is left alone.
 */
export function releaseReturnPings(store: LoopStore, pings: ReturnPing[], now: Date): void {
  const plans = new Map<string, ReturnPing[]>();
  for (const ping of pings) if ("plan" in ping.ref) plans.set(ping.project, [...(plans.get(ping.project) ?? []), ping]);
  for (const [slug, mine] of plans) {
    if (!store.readProject(slug)) continue;
    store.updateProject(slug, (project: LoopProject) => {
      for (const ping of mine) {
        const ref = ping.ref as { plan: string; claimedAt: string };
        const back = project.plans.find((plan) => plan.id === ref.plan)?.cameBack;
        if (back?.pingedAt === ref.claimedAt) delete back.pingedAt;
      }
    }, now);
  }
  const steps = pings.flatMap((ping) => ("step" in ping.ref ? [ping.ref] : []));
  const dated = new Map(pings.flatMap((ping) => ("due" in ping.ref ? [[ping.ref.due, ping.ref.date] as const] : [])));
  if (!steps.length && !dated.size) return;
  const board = readBoard(store.stateDir);
  if (!board) return;
  let changed = false;
  for (const step of board.steps) {
    if (!step.duePinged || dated.get(step.code) !== step.duePinged) continue;
    delete step.duePinged;
    changed = true;
  }
  for (const ref of steps) {
    const back = board.steps.find((step) => step.code === ref.step)?.cameBack;
    if (back?.pingedAt === ref.claimedAt) {
      delete back.pingedAt;
      changed = true;
    }
  }
  if (changed) {
    board.updatedAt = now.toISOString();
    writeBoard(store.stateDir, board);
  }
}

/** One line, at most 120 characters. */
function clip(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
}
