/**
 * Changing where the room filed a message (server/threadRoute.ts): Move it to
 * another thread, or start a New one for it. Its answer goes with it. Every
 * change hands back its undo. Shared by the room (views/RoutedPair.tsx) and
 * voice ("move", "new", "undo", "where did that go?").
 */
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";
import { topicTitle, type ThreadKey } from "../contract/threads.ts";

/** Shown for this long after the message is filed, then only on long-press. */
export const ROUTED_MORE_MS = 8_000;
/** The pair folds into its thread's row this long after the reply. */
export const ROUTED_FOLD_MS = 30_000;

/**
 * When the pair just sent folds into its thread's row: at once when the
 * operator leaves (the page hidden), ROUTED_FOLD_MS after the reply, and not
 * while its question or Move menu waits on them.
 */
export function routedFold(s: { replied: boolean; left: boolean; holding: boolean }): "now" | number | null {
  if (s.left) return "now";
  if (!s.replied || s.holding) return null;
  return ROUTED_FOLD_MS;
}

export const wordsOf =(m: ConversationMessage) => m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ").replace(/\s+/g, " ").trim();

/** The operator's message and what answered it in its thread, up to the operator's next message. */
export function pairIds(messages: ConversationMessage[], saidId: string): string[] {
  const i = messages.findIndex((m) => m.id === saidId);
  if (i < 0) return [saidId];
  const key = messages[i].thread?.key;
  const ids = [saidId];
  for (const m of messages.slice(i + 1)) {
    if (m.from.kind === "operator") break;
    if (m.from.kind === "persona" && (!key || !m.thread || m.thread.key === key)) ids.push(m.id);
  }
  return ids;
}

/** The newest message the operator sent from the room with no thread named (the one voice's move and new act on). */
export function lastRouted(messages: ConversationMessage[]): ConversationMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].from.kind === "operator") return messages[i].route ? messages[i] : null;
  return null;
}

/** What a screen reader hears when a message is filed: polite, once. */
export function routedSentence(threadName: string, words: string): string {
  const said = words.trim();
  return `You, in thread ${threadName}: ${said}${/[.!?…]$/.test(said) ? "" : "."} Say move or new to change it.`;
}

export interface Moved {
  to: ThreadKey;
  title: string;
  workerCorrection?: string;
  undo: () => Promise<void>;
}

/** Moves the pair to a thread; its undo puts it back where it was. */
export async function moveRouted(source: OperatorSource, slug: string, messages: ConversationMessage[], said: ConversationMessage, to: ThreadKey): Promise<Moved> {
  if (!source.addThread) throw new Error("Threads can't be changed on this host.");
  const from = said.thread?.key ?? null;
  const ids = pairIds(messages, said.id);
  const { title, workerCorrection } = await source.addThread(slug, { messageId: said.id, to });
  for (const id of ids.slice(1)) await source.addThread(slug, { messageId: id, to });
  return {
    to,
    title,
    workerCorrection,
    undo: async () => {
      if (from) for (const id of ids) await source.addThread!(slug, { messageId: id, to: from });
    }
  };
}

/** Starts a topic thread titled from the message (five words or fewer) and moves the pair into it. */
export async function newThreadFor(source: OperatorSource, slug: string, messages: ConversationMessage[], said: ConversationMessage): Promise<Moved> {
  if (!source.addThread) throw new Error("Threads can't be changed on this host.");
  const topic = await source.addThread(slug, { title: topicTitle(wordsOf(said)) });
  const moved = await moveRouted(source, slug, messages, said, topic.key);
  return { ...moved, title: topic.title };
}
