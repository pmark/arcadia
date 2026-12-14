/**
 * Receipts under the operator's own messages (plan "Replies that feel
 * answered"): Sent, Seen by Rowan, Handed to <worker>, Answered, each shown
 * once it has happened, so the operator never wonders whether he was heard.
 *
 * Every step is read from records the app already has, never guessed:
 * - Sent: the host stored the message (it is in the log, or the live turn's
 *   `said` event carried it back).
 * - Seen by <coordinator>: the coordinator's turn on it has begun writing or
 *   using a tool, or anything below (a reply, a task) came of it.
 * - Handed to <worker>: a task started from it (in its thread and created
 *   after it, or carrying its words as the task's ask) went to a worker: it
 *   has an attempt, or it is running.
 * - Answered: a crew member spoke in its thread after it. A system note (a
 *   failed turn, "the operator left") is not an answer.
 *
 * Pure, so each state is tested without a browser.
 */
import type { ConversationMessage, LoopTask, PersonaId } from "../contract/operator.ts";
import { GENERAL_KEY, threadKey, type ThreadKey } from "../contract/threads.ts";

export type ReceiptStep = "sent" | "seen" | "handed" | "answered";
export const RECEIPT_STEPS: ReceiptStep[] = ["sent", "seen", "handed", "answered"];

export interface Receipt {
  /** The steps reached, in order. Handed is absent when no work came of the message. */
  steps: ReceiptStep[];
  /** Who it was handed to, when it was. */
  worker: PersonaId | null;
}

/** The live turn, as client/talk.tsx holds it (only what a receipt reads). */
export interface TurnLike {
  said: Pick<ConversationMessage, "id"> | null;
  text: string;
  tool: string | null;
  reply: Pick<ConversationMessage, "from"> | null;
}

export interface ReceiptContext {
  /** The messages around it: a whole Project's log, or one thread's. */
  messages: ConversationMessage[];
  tasks?: LoopTask[];
  turn?: TurnLike | null;
}

const keyOf = (m: ConversationMessage): ThreadKey => m.thread?.key ?? (m.about ? threadKey(m.about) : GENERAL_KEY);
const wordsOf = (m: Pick<ConversationMessage, "parts">) =>
  m.parts
    .flatMap((p) => (p.kind === "text" ? [p.text] : []))
    .join("\n\n")
    .trim();

/** The task this message started and that went to a worker, if any. */
function handedTask(message: ConversationMessage, tasks: LoopTask[]): LoopTask | null {
  const key = keyOf(message);
  const words = wordsOf(message);
  for (const t of tasks) {
    const given = t.attempts.length > 0 || t.status === "running";
    if (!given || t.withdrawn) continue;
    const startedHere = key === `task:${t.id}` && !!t.createdAt && t.createdAt >= message.at;
    const askedHere = !!words && !!t.ask && t.ask.trim() === words;
    if (startedHere || askedHere) return t;
  }
  return null;
}

/** The receipt under one operator message; null for anyone else's. */
export function receiptOf(message: ConversationMessage, ctx: ReceiptContext): Receipt | null {
  if (message.from.kind !== "operator") return null;
  const key = keyOf(message);
  const after = ctx.messages.filter((m) => m.id !== message.id && m.at > message.at && keyOf(m) === key);
  const turn = ctx.turn && ctx.turn.said?.id === message.id ? ctx.turn : null;

  const answered = after.some((m) => m.from.kind === "persona") || turn?.reply?.from.kind === "persona";
  const task = handedTask(message, ctx.tasks ?? []);
  const seen = answered || !!task || (!!turn && (!!turn.text || !!turn.tool || !!turn.reply));

  const steps: ReceiptStep[] = ["sent"];
  if (seen) steps.push("seen");
  if (task) steps.push("handed");
  if (answered) steps.push("answered");
  return { steps, worker: task?.persona ?? null };
}

/** One step's words, the same on screen, in captions and in speech. */
export function stepWords(step: ReceiptStep, receipt: Receipt, nameOf: (id: PersonaId) => string, coordinator: PersonaId): string {
  switch (step) {
    case "sent":
      return "Sent";
    case "seen":
      return `Seen by ${nameOf(coordinator)}`;
    case "handed":
      return `Handed to ${receipt.worker ? nameOf(receipt.worker) : "a worker"}`;
    case "answered":
      return "Answered";
  }
}

/**
 * Speaks each receipt step once, as it happens (voice/VoiceProvider say).
 * The first look at a Project only learns what is already there, so opening a
 * room never reads out old receipts; after that, a step not spoken before is
 * news. Shared by every view that draws receipts, so two views on screen never
 * say a step twice.
 */
export class ReceiptHerald {
  private primed = new Set<string>();
  private spoken = new Map<string, Set<ReceiptStep>>();

  /** Steps something else already said aloud (the voice send path says "Sent" and reads the answer): never said again. */
  mark(id: string, ...steps: ReceiptStep[]): void {
    const said = this.spoken.get(id) ?? new Set<ReceiptStep>();
    for (const s of steps) said.add(s);
    this.spoken.set(id, said);
  }

  /** The sentences to say now, one per message with news, oldest first. */
  news(project: string, receipts: { id: string; receipt: Receipt }[], words: (step: ReceiptStep, receipt: Receipt) => string): string[] {
    const first = !this.primed.has(project);
    this.primed.add(project);
    const out: string[] = [];
    for (const { id, receipt } of receipts) {
      const said = this.spoken.get(id) ?? new Set<ReceiptStep>();
      this.spoken.set(id, said);
      const fresh = receipt.steps.filter((s) => !said.has(s));
      for (const s of fresh) said.add(s);
      if (first || fresh.length === 0) continue;
      out.push(`${fresh.map((s) => words(s, receipt)).join(". ")}.`);
    }
    return out;
  }
}

export const receiptHerald = new ReceiptHerald();
