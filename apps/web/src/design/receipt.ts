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
 * - Handed to <worker>: a task started from it went to a worker (it has an
 *   attempt, or it is running). Started from it means created after it and
 *   either in its thread, or carrying its words as the task's ask when it is
 *   the latest operator message with those words before the task was made, so
 *   repeating the same words never claims a task twice.
 * - Answered: a crew member spoke in its thread after it and before the
 *   operator's next message there; a reply to a later message answers that
 *   one, not this. A system note (a failed turn, "the operator left") is not
 *   an answer.
 *
 * When the host's status lookup says the coordinator isn't running, a message
 * nothing has come of reads "Saved only: Rowan isn't running here" instead of
 * Sent, so a stored message never looks delivered.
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
  /**
   * The host's own status says the coordinator isn't running, and nothing has
   * come of the message yet: it is only stored. Its Sent reads "Saved only".
   */
  storedOnly?: true;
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
  /**
   * The host answered its coordinator status lookup with "not live". Unset
   * (not yet known, or live) claims nothing; it never comes from a guess.
   */
  coordinatorOff?: boolean;
}

const keyOf = (m: ConversationMessage): ThreadKey => m.thread?.key ?? (m.about ? threadKey(m.about) : GENERAL_KEY);
const wordsOf = (m: Pick<ConversationMessage, "parts">) =>
  m.parts
    .flatMap((p) => (p.kind === "text" ? [p.text] : []))
    .join("\n\n")
    .trim();

/** The task this message started and that went to a worker, if any. */
function handedTask(message: ConversationMessage, tasks: LoopTask[], messages: ConversationMessage[]): LoopTask | null {
  const key = keyOf(message);
  const words = wordsOf(message);
  for (const t of tasks) {
    const given = t.attempts.length > 0 || t.status === "running";
    // When it was made; older records without createdAt use their first attempt's start.
    const created = t.createdAt ?? t.attempts[0]?.startedAt;
    if (!given || t.withdrawn || !created || created < message.at) continue;
    if (key === `task:${t.id}`) return t;
    if (!words || !t.ask || t.ask.trim() !== words) continue;
    // The same words said again before the task was made: that later message asked for it, not this one.
    const repeated = messages.some((m) => m.id !== message.id && m.from.kind === "operator" && m.at > message.at && m.at <= created && wordsOf(m) === words);
    if (!repeated) return t;
  }
  return null;
}

/** The receipt under one operator message; null for anyone else's. */
export function receiptOf(message: ConversationMessage, ctx: ReceiptContext): Receipt | null {
  if (message.from.kind !== "operator") return null;
  const key = keyOf(message);
  const after = ctx.messages.filter((m) => m.id !== message.id && m.at > message.at && keyOf(m) === key);
  const turn = ctx.turn && ctx.turn.said?.id === message.id ? ctx.turn : null;
  // Only what came before the operator spoke again in this thread answers this message.
  const next = after.filter((m) => m.from.kind === "operator").reduce<string | null>((min, m) => (min === null || m.at < min ? m.at : min), null);
  const between = next === null ? after : after.filter((m) => m.at < next);

  const answered = between.some((m) => m.from.kind === "persona") || turn?.reply?.from.kind === "persona";
  const task = handedTask(message, ctx.tasks ?? [], ctx.messages);
  const seen = answered || !!task || (!!turn && (!!turn.text || !!turn.tool || !!turn.reply));

  const steps: ReceiptStep[] = ["sent"];
  if (seen) steps.push("seen");
  if (task) steps.push("handed");
  if (answered) steps.push("answered");
  const receipt: Receipt = { steps, worker: task?.persona ?? null };
  if (ctx.coordinatorOff && steps.length === 1) receipt.storedOnly = true;
  return receipt;
}

/** One step's words, the same on screen, in captions and in speech. */
export function stepWords(step: ReceiptStep, receipt: Receipt, nameOf: (id: PersonaId) => string, coordinator: PersonaId): string {
  switch (step) {
    case "sent":
      return receipt.storedOnly ? `Saved only: ${nameOf(coordinator)} isn't running here` : "Sent";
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
