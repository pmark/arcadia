/**
 * One-tap card answers with a short Undo window (the Claude Projects gap list,
 * gap 4). Tapping an option doesn't answer at once: the answer waits UNDO_MS,
 * so a wrong tap costs nothing, then it is sent. The wait lives here, outside
 * any component, so leaving the room or scrolling the card away neither drops
 * nor repeats an answer, and the same card drawn twice (room and Focus) shows
 * one pending answer.
 *
 * Leaving the page sends whatever is still waiting: an operator who tapped and
 * walked away meant it.
 */
import { useSyncExternalStore } from "react";

export const UNDO_MS = 5000;

export interface PendingAnswer {
  cardId: string;
  optionId: string;
  label: string;
  consequence: string;
  members?: readonly string[];
  /** Epoch ms the answer is sent at. */
  due: number;
}

export type AnswerState = { kind: "waiting"; pending: PendingAnswer } | { kind: "sending"; pending: PendingAnswer } | { kind: "failed"; pending: PendingAnswer; error: Error };

interface Entry {
  state: AnswerState;
  timer: ReturnType<typeof setTimeout> | null;
  send: () => Promise<unknown>;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** A batch owns its member cards until it sends, is undone, or fails. */
function answerKey(cardId: string): string {
  if (entries.has(cardId)) return cardId;
  for (const [key, entry] of entries) {
    if (entry.state.kind !== "failed" && entry.state.pending.members?.includes(cardId)) return key;
  }
  return cardId;
}

function set(cardId: string, entry: Entry | null) {
  if (entry) entries.set(cardId, entry);
  else entries.delete(cardId);
  emit();
}

/** Starts one Undo window. A waiting group must be undone before answering a member separately. */
export function answerSoon(pending: Omit<PendingAnswer, "due">, send: () => Promise<unknown>, now = Date.now()): boolean {
  if (answerKey(pending.cardId) !== pending.cardId) return false;
  const conflicts = new Set([pending.cardId, ...(pending.members ?? [])].map(answerKey));
  if ([...conflicts].some((key) => entries.get(key)?.state.kind === "sending")) return false;
  for (const key of conflicts) {
    const timer = entries.get(key)?.timer;
    if (timer) clearTimeout(timer);
    entries.delete(key);
  }
  const full: PendingAnswer = { ...pending, due: now + UNDO_MS };
  const entry: Entry = { state: { kind: "waiting", pending: full }, timer: null, send };
  entry.timer = setTimeout(() => void sendNow(pending.cardId), UNDO_MS);
  set(pending.cardId, entry);
  return true;
}

/** Undo: the answer is never sent. Returns false when it is already on its way. */
export function undoAnswer(cardId: string): boolean {
  cardId = answerKey(cardId);
  const entry = entries.get(cardId);
  if (!entry) return true;
  if (entry.state.kind === "sending") return false;
  if (entry.timer) clearTimeout(entry.timer);
  set(cardId, null);
  return true;
}

/** Sends a waiting (or failed) answer now. */
export async function sendNow(cardId: string): Promise<void> {
  cardId = answerKey(cardId);
  const entry = entries.get(cardId);
  if (!entry || entry.state.kind === "sending") return;
  if (entry.timer) clearTimeout(entry.timer);
  const pending = entry.state.pending;
  set(cardId, { ...entry, timer: null, state: { kind: "sending", pending } });
  try {
    await entry.send();
    // The card's own read now shows it sealed; nothing is left to say here.
    if (entries.get(cardId)?.state.pending === pending) set(cardId, null);
  } catch (e) {
    if (entries.get(cardId)?.state.pending === pending) {
      set(cardId, { ...entry, timer: null, state: { kind: "failed", pending, error: e instanceof Error ? e : new Error(String(e)) } });
    }
  }
}

/** Forgets failed answers whose request is gone, so they neither come back on a later one nor hold up an update. */
export function dropFailedAnswers(gone: (key: string) => boolean): void {
  for (const [key, entry] of [...entries]) if (entry.state.kind === "failed" && gone(key)) set(key, null);
}

/** The keys of answers that failed and still wait for another try, one per line. */
export function useFailedAnswers(): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => [...entries].flatMap(([key, entry]) => (entry.state.kind === "failed" ? [key] : [])).join("\n"),
    () => ""
  );
}

/**
 * The keys of answers not yet through, one per line: waiting out Undo, on
 * their way, or failed. A screen opened meanwhile (the rover world, back
 * from the calm screen) finds them here, so their Undo is never lost.
 */
export function usePendingKeys(): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => [...entries.keys()].join("\n"),
    () => ""
  );
}

/** Answers not yet through: waiting out Undo, on their way, or failed and kept for another try. */
export function pendingAnswers(): number {
  return entries.size;
}

export function answerStateOf(cardId: string): AnswerState | null {
  return entries.get(answerKey(cardId))?.state ?? null;
}

export function usePendingAnswer(cardId: string): AnswerState | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => answerStateOf(cardId),
    () => null
  );
}

/** Every waiting answer goes out now (the page is going away). */
export function flushAnswers(): void {
  for (const [cardId, entry] of entries) if (entry.state.kind === "waiting") void sendNow(cardId);
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushAnswers);
