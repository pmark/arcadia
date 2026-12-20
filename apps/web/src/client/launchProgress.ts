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
  /** This press's key: the host records it on the attempt it claims, so asking again with it can't start a second worker. */
  requestKey?: string;
  /** The step revision the operator reviewed when pressing; asking again sends the same one. */
  revision?: string;
  /** The project of the step pressed: a board import that gives its code to another project's step leaves this press behind. */
  project?: string;
  /** The host's own receipt for this press (BoardStep.launchReceipt): the only attempt it may be matched to. */
  receipt?: { taskId: string; attemptId: string };
}

/**
 * Is this the step the press was made on? Same project and, once it had a
 * task, the same linked task. A record without a project (saved before
 * projects were kept) is taken as it is.
 */
export function sameStep(step: BoardStep, entry: PendingLaunch): boolean {
  if (entry.project === undefined) return true;
  const linked = step.task?.id ?? step.taskId ?? null;
  return entry.project === step.project && (entry.baseline.taskId === null || entry.baseline.taskId === linked);
}

/** A fresh key for one deliberate press. */
export function newRequestKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `press-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * May this device ask the host again about a press whose answer it never got?
 * Only a deliberate tap, only while the result is unknown and no matching
 * attempt shows, and only with the press's own key: the host then returns
 * the attempt it already has, or, having none, runs every rail as for a new press.
 */
export function mayAskAgain(step: BoardStep, entry: PendingLaunch | null): entry is PendingLaunch & { requestKey: string } {
  return Boolean(entry && entry.phase === "unknown" && entry.requestKey && sameStep(step, entry) && !launchedAttempt(step, entry));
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

/**
 * The attempt a press made, only on positive matching evidence: the linked
 * task, a newer attempt than the baseline and, for a keyed press, the same
 * request key. Another device's attempt is never this press's receipt.
 */
export function launchedAttempt(step: BoardStep, entry: Pick<PendingLaunch, "baseline" | "requestKey" | "receipt">): TaskAttempt | null {
  const { baseline } = entry;
  const task = step.task;
  const last = task?.last;
  if (!task || !last) return null;
  if (baseline.taskId !== null && task.id !== baseline.taskId) return null;
  if (last.id === baseline.attemptId || task.attempts <= baseline.attempts) return null;
  if (entry.receipt) return task.id === entry.receipt.taskId && last.id === entry.receipt.attemptId ? last : null;
  if (entry.requestKey && last.requestKey !== entry.requestKey) return null;
  // Help over time's own attempt is never this press's receipt, even with a coinciding key.
  if (last.launchedBy === "help") return null;
  return last;
}

/**
 * The host answered this keyed press, yet a newer attempt with another key is
 * now the latest: the press is settled (its own attempt is older), so the step
 * reads as it is, not as this press.
 */
function superseded(step: BoardStep, entry: PendingLaunch): boolean {
  const last = step.task?.last;
  if (entry.phase !== "answered" || !last) return false;
  // Only a read newer than the press's baseline can show a later attempt; a stale read never settles the press.
  if ((step.task?.attempts ?? 0) <= entry.baseline.attempts || last.id === entry.baseline.attemptId) return false;
  // With the host's receipt, a different latest attempt means this press is behind it.
  if (entry.receipt) return last.id !== entry.receipt.attemptId;
  return Boolean(entry.requestKey) && last.requestKey !== entry.requestKey;
}

/** This step's pending press, unless the host's records show it settled behind a later attempt. */
export function livePending(step: BoardStep, entry: PendingLaunch | null): PendingLaunch | null {
  return entry && sameStep(step, entry) && !superseded(step, entry) ? entry : null;
}

/**
 * A refusal the host itself answered (a rail, a busy step, a changed step):
 * nothing started. Anything else, including a lost connection, leaves the
 * result unknown.
 */
export function hostRefused(error: unknown): boolean {
  // A claimed attempt or a held lock is no plain refusal: see Focus's dispatch.
  return error instanceof OperatorError && error.hostAnswered && !error.launch;
}

/** Where this step's launch stands, or null when there is nothing to tell. */
export function launchProgress(step: BoardStep, entry: PendingLaunch | null): LaunchProgress | null {
  if (step.kind === "you") return null;
  const pending = livePending(step, entry);
  const task = step.task;
  const attempt = pending ? launchedAttempt(step, pending) : task?.last ?? null;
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

/**
 * Unresolved launches survive a normal reload in the same browser session
 * (#3732): this tab's sessionStorage, read when the page first asks, written
 * only when a deliberate press is sent or answered. Reading writes nothing.
 */
export const PENDING_LAUNCHES_KEY = "arcadia:pending-launches";
let hydrated = false;

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  let raw: string | null;
  try {
    raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(PENDING_LAUNCHES_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    // Unreadable: nothing is restored. Reading changes nothing; the next deliberate press rewrites the record.
    return;
  }
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return;
  for (const [code, value] of Object.entries(stored)) {
    // Each row on its own: a malformed one is skipped and the others still come back.
    const entry = parsePending(value);
    // The page that was waiting for the answer is gone: an in-flight request is now unknown.
    if (entry) pending.set(code, entry.phase === "requested" ? { ...entry, phase: "unknown" } : entry);
  }
}

function receiptOf(value: unknown): { taskId: string; attemptId: string } | null {
  const r = value as { taskId?: unknown; attemptId?: unknown } | null;
  return r && typeof r === "object" && typeof r.taskId === "string" && typeof r.attemptId === "string" ? { taskId: r.taskId, attemptId: r.attemptId } : null;
}

function parsePending(value: unknown): PendingLaunch | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { baseline?: unknown; phase?: unknown; requestKey?: unknown; revision?: unknown; project?: unknown; receipt?: unknown };
  if (!v.baseline || typeof v.baseline !== "object") return null;
  const b = v.baseline as Partial<Record<keyof LaunchBaseline, unknown>>;
  if (v.phase !== "requested" && v.phase !== "answered" && v.phase !== "unknown") return null;
  const id = (x: unknown): x is string | null => x === null || typeof x === "string";
  if (!id(b.taskId) || !id(b.attemptId) || typeof b.attempts !== "number" || !Number.isFinite(b.attempts)) return null;
  return {
    baseline: { taskId: b.taskId, attemptId: b.attemptId, attempts: b.attempts },
    phase: v.phase,
    ...(typeof v.requestKey === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(v.requestKey) ? { requestKey: v.requestKey } : {}),
    ...(typeof v.revision === "string" ? { revision: v.revision } : {}),
    ...(typeof v.project === "string" ? { project: v.project } : {}),
    ...(receiptOf(v.receipt) ? { receipt: receiptOf(v.receipt)! } : {})
  };
}

function persist(): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (pending.size === 0) sessionStorage.removeItem(PENDING_LAUNCHES_KEY);
    else sessionStorage.setItem(PENDING_LAUNCHES_KEY, JSON.stringify(Object.fromEntries(pending)));
  } catch {
    // Storage full or blocked: this page still holds the record in memory.
  }
}

export function pendingLaunch(code: string): PendingLaunch | null {
  hydrate();
  return pending.get(code) ?? null;
}

/**
 * A press's later outcome (answered, refused, lost), written only while the
 * slot still holds that same press: a late answer never overwrites another
 * press made since, on this step or on another step given its code.
 */
export function settlePendingLaunch(code: string, requestKey: string | undefined, value: PendingLaunch | null): boolean {
  if (pendingLaunch(code)?.requestKey !== requestKey) return false;
  setPendingLaunch(code, value);
  return true;
}

/** Called only from a deliberate press: when it is sent, answered, refused or its answer is lost. */
export function setPendingLaunch(code: string, value: PendingLaunch | null): void {
  hydrate();
  if (value) pending.set(code, value);
  else pending.delete(code);
  persist();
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
  const stored = pendingLaunch(step.code);
  if (stored?.phase === "requested" && sameStep(step, stored)) return false;
  const current = livePending(step, stored);
  if (!current) return true;
  return Boolean(launchedAttempt(step, current)?.endedAt);
}

/** For tests. */
export function resetPendingLaunchesForTests(): void {
  pending.clear();
  refusals.clear();
  // The next read hydrates from this tab's storage again, as a reloaded page would.
  hydrated = false;
  for (const listener of [...listeners]) listener();
}
