/**
 * The room's thread list, as plain rules (views/Room.tsx draws them).
 *
 * The room holds what needs the operator and what is still going on: every
 * thread the operator hasn't cleared, less the finished ones. Finished work
 * gathers in one quiet ✓ N row (shippedThreads) the operator clears with one
 * press; what they did themselves (a card they answered, a permission they
 * granted) isn't shown at all. A result card ("Ready to merge", "Done") lives
 * in its task's thread and is never counted as unread.
 * A thread open on screen stays where it is until it is closed. Five rows
 * show at first; '⌄ N' adds ten at a time, up to 25; the rest live in All
 * threads, grouped by what they want.
 */
import type { About } from "../contract/operator.ts";
import type { ThreadSummary } from "../contract/threads.ts";

export const ROOM_FIRST = 5;
export const ROOM_STEP = 10;
export const ROOM_MAX = 25;

/**
 * The threads the room lists: questions first (the first opens as its card),
 * then the host's order (unseen first, then the latest). Cleared threads and
 * finished ones already seen are left out, unless open on screen (`keep`).
 *
 * A thread open on screen holds the row it was opened at (`at`): opening it
 * marks it seen, and the host's order would otherwise send it down the list,
 * past the rows shown, the moment it opened. Questions still come first: the
 * row is kept inside the thread's own block (questions, then the rest).
 */
export function roomThreads(all: ThreadSummary[], keep: string | null = null, at: number | null = null): ThreadSummary[] {
  const listed = all.filter((t) => t.key === keep || (!t.cleared && !finished(t)));
  const rows = [...listed.filter(asks), ...listed.filter((t) => !asks(t))];
  const i = keep === null || at === null ? -1 : rows.findIndex((t) => t.key === keep);
  if (i < 0) return rows;
  const [held] = rows.splice(i, 1);
  // Questions stay first: a held question stays among them, anything else after them.
  const questions = rows.filter(asks).length;
  const [lo, hi] = asks(held) ? [0, questions] : [questions, rows.length];
  rows.splice(Math.min(Math.max(at!, lo), hi), 0, held);
  return rows;
}

/** Its subject is finished and nothing waits in it: it leaves the rows for the ✓ N row. */
const finished = (t: ThreadSummary) => t.done && !t.openCardId;

/**
 * The ✓ N row: finished threads not put away yet, newest first, less what the
 * operator did themselves (`byYou`: a card they answered, a permission they
 * granted). One press clears them all; All threads keeps them under done.
 */
export function shippedThreads(all: ThreadSummary[], byYou: (t: ThreadSummary) => boolean = () => false): ThreadSummary[] {
  return all.filter((t) => finished(t) && !t.cleared && !byYou(t)).sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
}

/**
 * Not news: a card the operator answered (they know), or a worker's settled
 * permission ask ("permit:…"), whoever settled it: granted, denied, or closed
 * by Arcadia when the worker ended first. A permission is how work ran, not
 * what it produced; the work's own thread says what came of it.
 */
export const answeredByYou = (t: ThreadSummary, card: (id: string) => { answer: { by: string } | null; questionKey?: string } | undefined) => {
  if (t.about.kind !== "card") return false;
  const c = card(t.about.id);
  return !!c?.answer && (c.answer.by === "operator" || !!c.questionKey?.startsWith("permit:"));
};

/** How many rows show, and what '⌄ N' would add (0: no button). */
export function roomPage(count: number, limit: number): { shown: number; more: number } {
  const cap = Math.min(count, ROOM_MAX);
  const shown = Math.min(cap, limit);
  return { shown, more: Math.min(ROOM_STEP, cap - shown) };
}

/** What opening a thread records: seen, and a finished one put away too (it leaves the list once closed; undo takes both back). */
export function seenMark(t: Pick<ThreadSummary, "done">): { clear: boolean } {
  return { clear: t.done };
}

/** A question waits in it: the only thing drawn amber. */
export const asks = (t: Pick<ThreadSummary, "openCardId">) => !!t.openCardId;

export type GroupKey = "asks" | "today" | "earlier" | "waiting" | "done";
export interface ThreadGroup {
  key: GroupKey;
  /** What the group shows: "2" (after a ▲), "Today", "waiting 3". */
  word: string;
  /** Its accessible name. */
  name: string;
  threads: ThreadSummary[];
}

/** All threads, grouped: ▲ N, Today, Earlier, waiting N, done N. Empty groups are left out. */
export function threadGroups(all: ThreadSummary[], now = new Date()): ThreadGroup[] {
  const today = now.toDateString();
  const by: Record<GroupKey, ThreadSummary[]> = { asks: [], today: [], earlier: [], waiting: [], done: [] };
  for (const t of all) {
    if (asks(t)) by.asks.push(t);
    else if (t.done || t.cleared) by.done.push(t);
    else if (t.waiting) by.waiting.push(t);
    else if (t.lastAt && new Date(t.lastAt).toDateString() === today) by.today.push(t);
    else by.earlier.push(t);
  }
  const groups: ThreadGroup[] = [
    { key: "asks", word: `${by.asks.length}`, name: `Needs you, ${by.asks.length}`, threads: by.asks },
    { key: "today", word: "Today", name: `Today, ${by.today.length}`, threads: by.today },
    { key: "earlier", word: "Earlier", name: `Earlier, ${by.earlier.length}`, threads: by.earlier },
    { key: "waiting", word: `waiting ${by.waiting.length}`, name: `waiting ${by.waiting.length}`, threads: by.waiting },
    { key: "done", word: `done ${by.done.length}`, name: `done ${by.done.length}`, threads: by.done }
  ];
  return groups.filter((g) => g.threads.length > 0);
}

/** Threads whose title or last words hold every word searched for. */
export function findThreads(all: ThreadSummary[], query: string): ThreadSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return all;
  return all.filter((t) => {
    const hay = `${t.title} ${t.preview}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The kind of thing a thread is about, for its accessible name only (never shown). */
export function kindWord(about: About): string {
  return about.kind === "card" ? "Card" : about.kind === "task" ? "Task" : about.kind === "step" ? "Step" : "Topic";
}

/** "now", "4m", "3h", "2d", "5w": how long since the thread last moved. */
export function ageWords(at: string | null, now = Date.now()): string {
  if (!at) return "";
  const min = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return d < 14 ? `${d}d` : `${Math.floor(d / 7)}w`;
}
