/**
 * Decision cards: raised only for needs-you, done and failed. Cards are
 * batched so the operator gets one short ping per tick, not one per event.
 * Answers persist by questionKey: a question answered once is never asked
 * again; the stored answer is fed to the next worker instead.
 */
import { createHash } from "node:crypto";
import { newId } from "./model.js";
import type { CardsFile } from "./store.js";
import type { PlainAsk } from "./plain.js";
import type { CardAnswer, CardBatch, CardKind, CardOption, DecisionCard, FixIt } from "./types.js";

export function questionScope(project: string, questionKey: string): string {
  return `${project}:${questionKey.trim().toLowerCase()}`;
}

/** The stored answer for a question in this project, if it was ever answered. */
export function findAnswer(file: CardsFile, project: string, questionKey: string): { card: DecisionCard; answer: CardAnswer } | null {
  const scope = questionScope(project, questionKey);
  for (let index = file.cards.length - 1; index >= 0; index -= 1) {
    const card = file.cards[index];
    if (card.answer && questionScope(card.project, card.questionKey) === scope) return { card, answer: card.answer };
  }
  return null;
}

/** An unanswered card already open for this question, if any. */
export function findOpen(file: CardsFile, project: string, questionKey: string): DecisionCard | null {
  const scope = questionScope(project, questionKey);
  return file.cards.find((card) => card.answer === null && card.options.length > 0 && questionScope(card.project, card.questionKey) === scope) ?? null;
}

export interface RaiseCardInput {
  project: string;
  taskId: string | null;
  kind: CardKind;
  questionKey: string;
  title: string;
  body: string;
  links?: string[];
  options?: CardOption[];
  recommended?: string | null;
  /** The ask in everyday words (plain.ts); words only. */
  plain?: PlainAsk;
  permissionRequestedAt?: string;
  standingCandidate?: DecisionCard["standingCandidate"];
  /** Only on a fix-it card (fixIt.ts raises them). */
  fixIt?: FixIt;
  outageSince?: string;
}

export type RaiseResult =
  | { kind: "raised"; card: DecisionCard }
  | { kind: "reused-open"; card: DecisionCard }
  | { kind: "already-answered"; card: DecisionCard; answer: CardAnswer };

export function raiseCard(file: CardsFile, input: RaiseCardInput, now: Date = new Date()): RaiseResult {
  const options = input.options ?? [];
  if (input.kind === "needs-you") {
    if (options.length < 2) throw new Error("A needs-you card needs at least two options.");
    const answered = findAnswer(file, input.project, input.questionKey);
    if (answered) return { kind: "already-answered", ...answered };
    const open = findOpen(file, input.project, input.questionKey);
    if (open) return { kind: "reused-open", card: open };
  }
  const recommended = input.recommended ?? null;
  if (recommended !== null && !options.some((option) => option.id === recommended)) throw new Error(`Recommended option ${recommended} is not one of the options.`);
  const card: DecisionCard = {
    id: newId("card"),
    project: input.project,
    taskId: input.taskId,
    kind: input.kind,
    questionKey: input.questionKey,
    title: input.title,
    body: input.body,
    links: input.links ?? [],
    options,
    recommended,
    ...(input.plain ? { plain: input.plain } : {}),
    ...(input.permissionRequestedAt ? { permissionRequestedAt: input.permissionRequestedAt } : {}),
    ...(input.standingCandidate ? { standingCandidate: input.standingCandidate } : {}),
    ...(input.fixIt ? { fixIt: input.fixIt } : {}),
    ...(input.outageSince ? { outageSince: input.outageSince } : {}),
    ...(input.kind === "product-outage" ? {} : { observeWait: true as const }),
    createdAt: now.toISOString(),
    batchId: null,
    answer: null
  };
  file.cards.push(card);
  return { kind: "raised", card };
}

/** The operator's two answers on a fix-it card: "it's fixed" (check again now) and "this check is wrong". */
export const FIX_IT_FIXED = "fixed";
export const FIX_IT_CHECK_WRONG = "check-wrong";

export function cardSelectionRevision(card: DecisionCard): string {
  const fix = card.fixIt;
  // Rechecks update diagnostics and timestamps while the request itself stays the same.
  const fixScope = fix && [fix.check, fix.cause, fix.blocks, fix.action, fix.closesWhen, fix.command];
  return createHash("sha256").update(JSON.stringify([
    card.id, card.project, card.taskId, card.questionKey, card.kind, card.title, card.body,
    card.options, card.recommended, card.plain, fixScope, card.links, card.artifacts, card.waitScopeRevision,
    ...(card.standingCandidate ? [card.standingCandidate] : [])
  ])).digest("hex");
}

export function answerCard(file: CardsFile, cardId: string, input: { optionId?: string | null; note?: string | null; expectedRevision?: string }, now: Date = new Date()): DecisionCard {
  const card = file.cards.find((item) => item.id === cardId);
  if (!card) throw new Error(`No card ${cardId}.`);
  if (card.kind === "product-outage") throw new Error("This request closes when the product recovers.");
  if (input.expectedRevision !== undefined && input.expectedRevision !== cardSelectionRevision(card)) {
    throw new Error("This request changed. You can't submit until you review it again.");
  }
  if (card.answer) throw new Error(`Card ${cardId} was already answered at ${card.answer.answeredAt}.`);
  const optionId = input.optionId ?? null;
  if (card.kind === "fix-it") {
    // Arcadia closes it when its check passes. The operator may also say it's fixed (Arcadia checks again at once)
    // or that the check itself is wrong (it stays quiet for this cause until the check next passes).
    if (optionId !== FIX_IT_FIXED && optionId !== FIX_IT_CHECK_WRONG) {
      throw new Error(`Card ${cardId} closes itself when ${card.fixIt?.closesWhen ?? "its check passes"}; you can also answer ${FIX_IT_FIXED} or ${FIX_IT_CHECK_WRONG}.`);
    }
    card.answer = { optionId, note: input.note?.trim() || null, answeredAt: now.toISOString(), by: "operator" };
    return card;
  }
  if (card.options.length > 0) {
    if (optionId === null) throw new Error(`Card ${cardId} needs an option: ${card.options.map((option) => option.id).join(", ")}.`);
    if (!card.options.some((option) => option.id === optionId)) throw new Error(`Option ${optionId} is not on card ${cardId}.`);
  }
  card.answer = { optionId, note: input.note?.trim() || null, answeredAt: now.toISOString(), by: "operator" };
  return card;
}

/** Puts every undelivered card into one batch, or only those `only` picks. Returns null when there is nothing new. */
export function batchPending(file: CardsFile, now: Date = new Date(), only: (card: DecisionCard) => boolean = () => true): CardBatch | null {
  const waiting = file.cards.filter((card) => card.batchId === null && only(card));
  // A question already closed before it was delivered (a worker's that ended, say) needs no ping.
  // So does a fix-it card whose check passed again before anyone heard of it.
  // And a failure Arcadia took over (recovery.ts) or settled itself: it pings only if it comes back.
  const closed = waiting.filter((card) => card.answer !== null && (card.kind === "needs-you" || card.kind === "fix-it" || card.kind === "product-outage" || (card.kind === "failed" && card.answer.by === "arcadia")));
  const pending = waiting.filter((card) => !closed.includes(card));
  if (pending.length === 0) {
    for (const card of closed) card.batchId = "closed-before-delivery";
    return null;
  }
  const batch: CardBatch = { id: newId("batch"), createdAt: now.toISOString(), cardIds: pending.map((card) => card.id), headline: headline(pending) };
  for (const card of pending) card.batchId = batch.id;
  file.batches.push(batch);
  return batch;
}

function headline(cards: DecisionCard[]): string {
  const count = (kind: CardKind) => cards.filter((card) => card.kind === kind).length;
  const parts: string[] = [];
  // A question Arcadia already closed (a worker's that ended, say) needs nobody.
  const needs = cards.filter((card) => card.kind === "needs-you" && card.answer === null).length;
  const done = count("done");
  const failed = count("failed");
  const fix = cards.filter((card) => card.kind === "fix-it" && card.answer === null).length;
  const outages = count("product-outage");
  if (outages > 0) parts.push(`${outages} live product outage${outages === 1 ? "" : "s"}`);
  if (fix > 0) parts.push(`${fix} setup${fix === 1 ? "" : "s"} to fix`);
  if (needs > 0) parts.push(`${needs} need${needs === 1 ? "s" : ""} you`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (done > 0) parts.push(`${done} done`);
  return `Arcadia: ${parts.join(", ")}`;
}

/** Answered needs-you cards for a task, as brief history lines. */
export function answersForTask(file: CardsFile, project: string, taskId: string, askedKeys: readonly string[] = []): string[] {
  const asked = new Set(askedKeys.map((key) => questionScope(project, key)));
  return file.cards
    .filter((card) => card.project === project && card.kind === "needs-you" && card.answer?.by === "operator"
      // A worker's permission answers are for that run only; a later brief must not read them as standing permission.
      && !card.questionKey.startsWith("permit:")
      && !card.questionKey.startsWith("host-deploy:")
      && (card.taskId === taskId || asked.has(questionScope(card.project, card.questionKey))))
    .map((card) => {
      const option = card.options.find((item) => item.id === card.answer?.optionId);
      const note = card.answer?.note ? ` Note: ${card.answer.note}` : "";
      return `Operator answered "${card.title}": ${option ? option.label : "no option"}.${note}`;
    });
}

/** How long a report card (a "Done" or "Ready to merge" note with nothing to choose) stays unread before Arcadia files it. */
export const REPORT_CARD_DAYS = 7;

/**
 * Files report cards nobody read within REPORT_CARD_DAYS: Arcadia marks them
 * read, by time. They ask nothing (no options), so this answers no question
 * and changes no task; it only stops old reports piling up as unanswered
 * (273 on the operator's Mac, 2026-12-20). Cards that ask something, and
 * fix-it cards, are never touched. Mutates the file; returns how many it filed.
 */
export function fileOldReports(file: CardsFile, now: Date, days = REPORT_CARD_DAYS): number {
  const cutoff = now.getTime() - days * 86_400_000;
  let filed = 0;
  for (const card of file.cards) {
    if (card.answer !== null || card.options.length > 0 || card.kind !== "done") continue;
    const at = Date.parse(card.createdAt);
    if (!Number.isFinite(at) || at > cutoff) continue;
    card.answer = { optionId: null, note: `Filed after ${days} days unread.`, answeredAt: now.toISOString(), by: "arcadia" };
    filed += 1;
  }
  return filed;
}
