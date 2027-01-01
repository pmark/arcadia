/**
 * Agents' steps that start by themselves (docs/design/next-step/README.md).
 *
 * pmark, 2027-01-01: Arcadia may start agents' steps without a press, except
 * deploys. A step written for an agent on the Focus Board starts once nothing
 * before it in its group is open. These still wait for a press:
 *
 * - a deploy, or a step whose words say it puts something live or in a store;
 * - a step whose words say it deletes, sends, pays for or migrates something, or handles a secret;
 * - a step that gives its worker extra permissions: the press is the yes to them;
 * - a step the operator left for now, parked, stopped, or that failed
 *   (recovery.ts has its own rules for trying again).
 *
 * The worker's own permission cards still guard every outward command, so the
 * words below are a second net, not the only one. Every rail of a hand launch
 * holds, and the loop must be on. Settings has the switch.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEPLOY_GROUP, isDeployStep } from "./deployStep.js";
import type { BoardStep } from "./board.js";
import { writeJsonAtomic, type LoopStore } from "./store.js";
import type { LoopProject, LoopTask } from "./types.js";

/** Absent means on. */
export const selfStartOn = (store: Pick<LoopStore, "readConfig">): boolean => store.readConfig().startSteps !== false;

/** Words that may mean something is deleted, sent, paid for or moved, or that a secret is handled. */
const HARD_TO_UNDO = /\b(?:delet|eras|wip|purg|migrat)(?:e[sd]?|ing|ion)\b|\bsend(?:s|ing)?\b|\be-?mail(?:s|ing)? (?:the|them|it|every\w*|all|to)\b|\b(?:buy|purchas|refund)\w*|\bpay(?:s|ing)? (?:for|the)\b|\b(?:passwords?|credentials?|secrets?|api keys?|access tokens?)\b/i;

/** Words that may mean customers see or get it. Reading one into a harmless step only costs a press. */
const GOES_LIVE = /\b(?:re-?)?deploy\w*|\b(?:un)?publish\w*|\b(?:go(?:es|ing)?|went|make|put|switch\w*|turn\w*|push\w*|set)\b[^.;]{0,40}\blive\b|\blive\b[^.;]{0,20}\b(?:payments?|keys?|mode)\b|\bproduction\b|\bprod\b|\brelease[sd]?\b|\breleasing\b|\btest ?flight\b|\bapp store\b|\bfastlane\b|\bwrangler\b|\broll\w* ?(?:out|back)\b|\bship(?:s|ped|ping)?\b/i;

/** Why this agent's step waits for the operator's press, or null when it may start by itself. `task`: its loop task, once it has one. */
export function pressReason(step: BoardStep, task: LoopTask | undefined): string | null {
  if (step.kind === "you") return "It is the operator's own step.";
  if (step.deploys?.length || step.group === DEPLOY_GROUP || isDeployStep(step)) return "It is a deploy.";
  if (step.parked || step.doneAt || step.letGo) return "It isn't open.";
  if (step.allowTools?.length || task?.allowTools?.length) return "It gives its worker extra permissions.";
  const words = [step.title, step.detail, ...(step.acceptance ?? [])].join("\n");
  if (GOES_LIVE.test(words)) return "Its words say it may put something live.";
  if (HARD_TO_UNDO.test(words)) return "Its words say it may do something hard to undo.";
  if (!task) return null;
  if (task.status !== "ready" || task.withdrawn || task.onHold) return "Its task isn't ready to start.";
  const last = task.attempts.at(-1);
  // Out of usage, or its question was answered: it was under way and only needs a worker again. Anything else that ended is not started over here.
  return !last || (last.endedAt && (last.usageLimited || last.outcome === "needs-you")) ? null : "It was started before.";
}

/** Whether the project itself lets work start: registered and not paused. */
export const mayStartIn = (project: LoopProject | null | undefined): boolean => !!project && !project.settings.paused;

const DAY_MS = 86_400_000;
const PASS_FILE = "self-start.json";
/** Three of the timer's usual ten minutes: one slow or missed pass keeps the promise, a stopped timer soon gives the press back. */
const PASS_FRESH_MS = 30 * 60_000;

/** Records that a process able to start agents' steps just looked, so the app knows one exists. */
export function notePass(stateDir: string, now: Date): void {
  writeJsonAtomic(path.join(stateDir, PASS_FILE), { lastPassAt: now.toISOString() });
}

/** Whether a process able to start agents' steps looked lately. Without one, a step still offers its press. */
export function passedLately(stateDir: string, now: Date): boolean {
  try {
    const file = path.join(stateDir, PASS_FILE);
    if (!existsSync(file)) return false;
    const age = now.getTime() - Date.parse((JSON.parse(readFileSync(file, "utf8")) as { lastPassAt: string }).lastPassAt);
    return age >= 0 && age < PASS_FRESH_MS;
  } catch {
    return false;
  }
}

/** Whether Arcadia, not a press, first started this step within the last day. */
export function startedByItself(task: LoopTask | undefined, now: Date): boolean {
  const first = task?.attempts[0];
  if (!first || (first.launchedBy ?? "loop") !== "loop") return false;
  const age = now.getTime() - Date.parse(first.startedAt);
  return age >= 0 && age < DAY_MS;
}
