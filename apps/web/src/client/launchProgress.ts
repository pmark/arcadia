/**
 * A deliberate Launch, told only from evidence (Zen launchpad plan, step
 * zen-safe-handoff, REQ-05). Before the press the app keeps a baseline of the
 * step's linked task and latest attempt. Afterwards each stage shows as
 * reached only when its own evidence is there:
 *
 * - Requested: this device sent the request, or the host recorded an attempt.
 * - Accepted: the host recorded a new attempt on the linked task (positive
 *   match against the baseline: same task, a different and later attempt).
 * - Running: that attempt has a worker handle (or a host-driven release) and hasn't ended.
 * - Finished: that attempt ended, with its outcome.
 *
 * A request whose answer was lost (a dropped connection, an unreadable or
 * proxy reply) is "Checking start": the app re-reads the board, never sends a
 * second launch, and keeps checking until the matching attempt shows.
 */
import { useSyncExternalStore } from "react";
import { OperatorError, type BoardStep, type TaskAttempt } from "../contract/operator.ts";

export interface LaunchBaseline {
  taskId: string | null;
  attemptId: string | null;
  attempts: number;
}

/** requested: sent, no answer yet. answered: the host answered with a receipt. unknown: the answer was lost. */
export type LaunchPhase = "requested" | "answered" | "unknown";

export interface PendingLaunch {
  baseline: LaunchBaseline;
  phase: LaunchPhase;
}

export type LaunchWord = "Requested" | "Checking start" | "Running" | "Finished" | "Failed";
export type LaunchStage = "Requested" | "Accepted" | "Running" | "Finished";

export interface LaunchProgress {
  word: LaunchWord;
  line: string;
  /** Each stage, reached only on its evidence. */
  stages: { stage: LaunchStage; reached: boolean; evidence: string | null }[];
  /** The attempt this launch is about, once the host shows it. */
  attempt: TaskAttempt | null;
}

export function launchBaseline(step: BoardStep): LaunchBaseline {
  return { taskId: step.task?.id ?? step.taskId ?? null, attemptId: step.task?.last?.id ?? null, attempts: step.task?.attempts ?? 0 };
}

/** The attempt a press made, only on positive matching evidence: the linked task, a newer attempt than the baseline. */
export function launchedAttempt(step: BoardStep, baseline: LaunchBaseline): TaskAttempt | null {
  const task = step.task;
  const last = task?.last;
  if (!task || !last) return null;
  if (baseline.taskId !== null && task.id !== baseline.taskId) return null;
  if (last.id === baseline.attemptId || task.attempts <= baseline.attempts) return null;
  return last;
}

/**
 * A refusal the host itself answered (a rail, a busy step, a changed step):
 * nothing started. Anything else, including a lost connection, leaves the
 * result unknown.
 */
export function hostRefused(error: unknown): boolean {
  return error instanceof OperatorError && error.hostAnswered;
}

/** Where this step's launch stands, or null when there is nothing to tell. */
export function launchProgress(step: BoardStep, pending: PendingLaunch | null): LaunchProgress | null {
  if (step.kind === "you") return null;
  const task = step.task;
  const attempt = pending ? launchedAttempt(step, pending.baseline) : task?.last ?? null;
  if (!pending && !attempt) return null;
  const working = attempt && !attempt.endedAt && task?.status === "running" && (attempt.workerId || attempt.hostDeploy) ? attempt : null;
  const stages: LaunchProgress["stages"] = [
    { stage: "Requested", reached: Boolean(pending || attempt), evidence: pending ? "Sent from this device" : attempt ? `Attempt ${attempt.id}` : null },
    { stage: "Accepted", reached: Boolean(attempt), evidence: attempt ? `Attempt ${attempt.id} on task ${task!.id}` : null },
    { stage: "Running", reached: Boolean(attempt?.workerId || attempt?.hostDeploy), evidence: attempt?.workerId ? `Worker ${attempt.workerId}` : attempt?.hostDeploy ? "Host release" : null },
    { stage: "Finished", reached: Boolean(attempt?.endedAt), evidence: attempt?.endedAt ? `${attempt.outcome ?? "ended"} at ${attempt.endedAt}` : null }
  ];
  const result = (word: LaunchWord, line: string): LaunchProgress => ({ word, line, stages, attempt });
  if (!attempt) {
    if (pending!.phase === "requested") return result("Requested", "Requested. Waiting for the host to answer.");
    return result("Checking start", "Checking start. The host hasn't shown this launch yet; nothing else starts, and this checks again by itself.");
  }
  if (attempt.endedAt) {
    if (attempt.outcome === "failed" || task?.status === "failed") {
      return result("Failed", `The worker failed${attempt.summary ? `: ${attempt.summary}` : "."} Your request is kept as it was.`);
    }
    return result("Finished", attempt.summary ? `Finished: ${attempt.summary}` : "Finished.");
  }
  if (working) return result("Running", "Running.");
  return result("Checking start", `Checking start. The host accepted attempt ${attempt.id}; its worker isn't confirmed yet, and nothing else starts.`);
}

/**
 * This page's launches by step code, shared by every view of the step (a row,
 * the hero, the sheet) and kept while a step re-renders or reopens.
 */
const pending = new Map<string, PendingLaunch>();
const listeners = new Set<() => void>();

export function pendingLaunch(code: string): PendingLaunch | null {
  return pending.get(code) ?? null;
}

export function setPendingLaunch(code: string, value: PendingLaunch | null): void {
  if (value) pending.set(code, value);
  else pending.delete(code);
  for (const listener of [...listeners]) listener();
}

/** The host's last refusal of this page's launch of a step, kept so a view that re-renders still says why. */
const refusals = new Map<string, string>();

export function launchRefusal(code: string): string | null {
  return refusals.get(code) ?? null;
}

export function setLaunchRefusal(code: string, message: string | null): void {
  if (message) refusals.set(code, message);
  else refusals.delete(code);
  for (const listener of [...listeners]) listener();
}

export function useLaunchRefusal(code: string): string | null {
  return useSyncExternalStore(subscribe, () => launchRefusal(code), () => null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** This step's pending launch, kept current in every view that shows it. */
export function usePendingLaunch(code: string): PendingLaunch | null {
  // A server render has no launches of its own.
  return useSyncExternalStore(subscribe, () => pendingLaunch(code), () => null);
}

/**
 * May this device send a new launch for the step? Not while any view's
 * request is out or its answer is unknown: only once the host refused it
 * (the record is gone) or the matching attempt has ended.
 */
export function mayRequestLaunch(step: BoardStep): boolean {
  const current = pendingLaunch(step.code);
  if (!current) return true;
  if (current.phase === "requested") return false;
  return Boolean(launchedAttempt(step, current.baseline)?.endedAt);
}

/** For tests. */
export function resetPendingLaunchesForTests(): void {
  pending.clear();
  refusals.clear();
  for (const listener of [...listeners]) listener();
}
