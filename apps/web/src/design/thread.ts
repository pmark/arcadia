/**
 * The thread view and the thread mark, as plain rules (views/ThreadView.tsx
 * and components/ThreadMark.tsx draw them).
 *
 * A thread opens over the room: a sheet on a phone, a pane at a desk's right
 * edge. Its head is one summary line; then the card still open in it, the
 * first message, a '⌃ N' fold over the middle, and the newest five.
 *
 * The thread mark names the thread a message lives in, where messages of
 * many threads run together (History, the room). It is drawn once per run:
 * a new thread, a day divider or a time pill starts a new mark.
 */
import type { ConversationMessage, PersonaId } from "../contract/operator.ts";
import type { ThreadKey, ThreadSummary } from "../contract/threads.ts";

/** Voice ("earlier") asks the open thread to unfold. */
export const EARLIER_EVENT = "arcadia:thread-earlier";

/** The newest messages a thread shows before its fold. */
export const THREAD_NEWEST = 5;

/** The first message, the fold's count, and the newest five; everything when the fold is open or hides nothing. */
export function threadFold<T>(messages: T[], earlier: boolean, newest = THREAD_NEWEST): { first: T | null; folded: number; rest: T[] } {
  if (messages.length === 0) return { first: null, folded: 0, rest: [] };
  const [first, ...after] = messages;
  if (earlier || after.length <= newest) return { first, folded: 0, rest: after };
  return { first, folded: after.length - newest, rest: after.slice(-newest) };
}

/**
 * Who speaks, and how they are drawn: the operator in a solid bubble; the
 * coordinator on its plate with no name line; workers in a dashed bubble
 * under their own name (never "worker"); Arcadia itself in a pill.
 */
export type SpeakerStyle = { kind: "operator" } | { kind: "coordinator"; persona: PersonaId } | { kind: "worker"; persona: PersonaId } | { kind: "arcadia" };

export function speakerOf(message: Pick<ConversationMessage, "from">, coordinator: PersonaId = "rowan"): SpeakerStyle {
  const from = message.from;
  if (from.kind === "operator") return { kind: "operator" };
  if (from.kind === "system") return { kind: "arcadia" };
  return from.persona === coordinator ? { kind: "coordinator", persona: from.persona } : { kind: "worker", persona: from.persona };
}

/** A line of a mixed list: a message in its thread, a day divider, or a time pill. */
export type MarkEntry = { kind: "message"; id: string; thread: ThreadKey | null } | { kind: "day" } | { kind: "time" };

/** The ids of the messages that carry a thread mark: the first of each consecutive run in one thread. */
export function markedMessages(entries: MarkEntry[]): Set<string> {
  const out = new Set<string>();
  let run: ThreadKey | null = null;
  for (const e of entries) {
    if (e.kind !== "message") {
      run = null;
      continue;
    }
    if (e.thread && e.thread !== run) out.add(e.id);
    run = e.thread;
  }
  return out;
}

/** The thread a card's sheet opens: the one it waits in, the one of its task, or its own. */
export function threadOfCard(cardId: string, threads: ThreadSummary[], taskId?: string | null): ThreadKey {
  const waiting = threads.find((t) => t.openCardId === cardId);
  if (waiting) return waiting.key;
  if (threads.some((t) => t.key === `card:${cardId}`)) return `card:${cardId}`;
  if (taskId && threads.some((t) => t.key === `task:${taskId}`)) return `task:${taskId}`;
  return `card:${cardId}`;
}

/** The summary line's glyph: ▲ where a question waits, else done, waiting or going on. */
export function threadGlyph(t: Pick<ThreadSummary, "openCardId" | "done" | "waiting">): "attention" | "done" | "waiting" | "working" {
  return t.openCardId ? "attention" : t.done ? "done" : t.waiting ? "waiting" : "working";
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The thread a spoken name means: its title exactly, then the one title that starts with or holds the words. Null when none or several. */
export function matchThread(name: string, threads: Pick<ThreadSummary, "key" | "title">[]): ThreadKey | null {
  const want = norm(name).replace(/^the /, "");
  if (!want) return null;
  const titled = threads.map((t) => ({ key: t.key, title: norm(t.title) }));
  for (const test of [(x: string) => x === want, (x: string) => x.startsWith(want), (x: string) => x.includes(want), (x: string) => want.split(" ").every((w) => x.includes(w))]) {
    const hits = titled.filter((t) => test(t.title));
    if (hits.length === 1) return hits[0].key;
    if (hits.length > 1) return null;
  }
  return null;
}
