/**
 * Decisions at a natural break (F06). Open decisions that can wait, from every
 * Project, are offered together when a protected focus ends, today's goal is
 * met or the operator comes back, from off duty or to a protected step. It keeps no store of its own:
 * the record lives in the existing Cards journal beside the focus, goal and
 * off-duty window, and every answer goes through the card's own answer
 * (cards.ts), so one answer approves nothing else.
 *
 * Offering is quiet. A decision offered at a break is marked delivered, so no
 * digest pings it afterwards; a decision put off is marked the same way and
 * comes back at the first break after its return time. Urgent ones (customer
 * harm now) are never batched here: they follow the focus firewall.
 */
import { KEPT_IN_APP } from "./pingKinds.js";
import type { CardsFile, LoopStore } from "./store.js";
import { activeFocus, focusAlerts } from "./focusFirewall.js";
import type { DecisionCard } from "./types.js";
import type { RankedWork } from "./workPriority.js";

export type BreakReason = "focus-ended" | "goal-met" | "returned";
export const BREAK_REASONS: readonly BreakReason[] = ["focus-ended", "goal-met", "returned"];
/** The batch id a card gets when a break offers it, so no digest pings it again. */
export const BREAK_DELIVERY = "decision-break";
const MAX_PUT_OFF_MS = 7 * 86_400_000;

export interface DecisionBreakRecord {
  /** The break now open: its key names the moment (a focus start, a day, an off-duty window). */
  current?: { key: string; reason: BreakReason; at: string };
  offered: { cardId: string; key: string; at: string }[];
  putOff: { cardId: string; at: string; until: string }[];
}

export interface BreakDecision {
  cardId: string;
  project: string;
  title: string;
  /** The recommended option's label, or null when none is recorded. */
  recommendation: string | null;
  why: string | null;
  /** What happens with the recommended choice. */
  happens: string | null;
  dueAt: string | null;
  waitingCost: string | null;
  /** False when the work order couldn't be read, so a deadline or cost may be missing. */
  deadlineKnown: boolean;
  /** Put off earlier and back now. */
  backFrom?: string;
  /** When it was offered or pinged; absent on one no break has asked yet. */
  offeredAt?: string;
  /** While put off: when it returns. */
  returnsAt?: string;
}

export interface DecisionBreakView {
  current: DecisionBreakRecord["current"] | null;
  /** Asked at this break: never offered before, or back from being put off. */
  decisions: BreakDecision[];
  /** Offered at an earlier break, or already pinged, and left open: shown, never asked again. */
  stillOpen: BreakDecision[];
  putOff: BreakDecision[];
  /** Customer harm now: not batched, they follow the focus rules. */
  urgent: { cardId: string; project: string; title: string }[];
}

export type DecisionBreakChange =
  | { offer: BreakReason; key: string }
  | { putOff: string; until: string };

function latest<T extends { cardId: string; at: string }>(entries: readonly T[] | undefined): Map<string, T> {
  const map = new Map<string, T>();
  for (const entry of entries ?? []) if (!map.has(entry.cardId) || map.get(entry.cardId)!.at <= entry.at) map.set(entry.cardId, entry);
  return map;
}

export const openDecision = (card: DecisionCard) => card.kind === "needs-you" && card.answer === null && card.options.length > 0;

function describe(card: DecisionCard, work: RankedWork | undefined, known: boolean): BreakDecision {
  const recommended = card.options.find(({ id }) => id === (card.recommended ?? card.plain?.safe.optionId));
  const why = card.plain?.why ?? (card.body.trim() || null);
  return {
    cardId: card.id, project: card.project, title: card.plain?.sentence ?? card.title,
    recommendation: recommended?.label ?? null,
    why: why && why.length > 280 ? `${why.slice(0, 277)}…` : why,
    happens: recommended?.consequence ?? card.plain?.happens ?? null,
    dueAt: work?.consequenceAt ?? null,
    waitingCost: work?.waitingCost ?? null,
    deadlineKnown: known
  };
}

/** The decisions a break offers, from the cards and the host's work order (null when it couldn't be read). */
export function decisionBreakView(file: CardsFile, order: readonly RankedWork[] | null, now: Date): DecisionBreakView {
  const record = file.decisionBreak;
  const current = record?.current ?? null;
  const work = new Map((order ?? []).flatMap((entry) => entry.target.kind === "card" ? [[entry.target.id, entry] as const] : []));
  const at = now.toISOString();
  const offered = latest(record?.offered);
  const putOff = latest(record?.putOff);
  const focus = activeFocus(file.focus, now);
  const focusAlertsById = new Set(focus ? focusAlerts(focus, order ?? [], file.cards).map(({ cardId }) => cardId) : []);
  const view: DecisionBreakView = { current, decisions: [], stillOpen: [], putOff: [], urgent: [] };
  for (const card of file.cards) {
    if (!openDecision(card)) continue;
    const entry = work.get(card.id);
    if (focus?.interruptionChoices?.[card.id]?.reason === null) continue;
    if (entry?.customerHarm || focusAlertsById.has(card.id)) {
      view.urgent.push({ cardId: card.id, project: card.project, title: card.title });
      continue;
    }
    const item = describe(card, entry, order !== null);
    const off = putOff.get(card.id);
    const offer = offered.get(card.id);
    if (off && off.until > at) {
      view.putOff.push({ ...item, returnsAt: off.until });
    } else if (offer && (!off || offer.at >= off.until)) {
      // Offered at this break: still asked here. Offered at an earlier one and left open: never asked twice.
      if (offer.key === current?.key) view.decisions.push({ ...item, offeredAt: offer.at, ...(off ? { backFrom: off.at } : {}) });
      else view.stillOpen.push({ ...item, offeredAt: offer.at });
    } else if (!off && card.batchId !== null && card.batchId !== BREAK_DELIVERY && card.batchId !== KEPT_IN_APP) {
      // Already asked by a ping (a focus alert, or a digest before the focus): listed, never asked twice.
      const batch = file.batches.find(({ id }) => id === card.batchId);
      view.stillOpen.push(batch ? { ...item, offeredAt: batch.createdAt } : item);
    } else {
      view.decisions.push(off ? { ...item, backFrom: off.at } : item);
    }
  }
  return view;
}

/**
 * Open a break and offer every decision not offered yet. A return is one
 * moment, so reloading it keeps its original offer. Mutates under the cards lock.
 */
export function offerDecisionBreak(file: CardsFile, reason: BreakReason, key: string, order: readonly RankedWork[] | null, now: Date): DecisionBreakView {
  const record: DecisionBreakRecord = file.decisionBreak ??= { offered: [], putOff: [] };
  if (reason === "returned" && (record.current?.key === key || record.offered.some((offer) => offer.key === key))) {
    return decisionBreakView(file, order, now);
  }
  const at = now.toISOString();
  if (record.current?.key !== key) record.current = { key, reason, at };
  const offered = latest(record.offered);
  const putOff = latest(record.putOff);
  for (const { cardId } of decisionBreakView(file, order, now).decisions) {
    const offer = offered.get(cardId);
    const off = putOff.get(cardId);
    if (offer?.key === key && (!off || offer.at >= off.until)) continue;
    record.offered.push({ cardId, key, at });
    // Without the work order, customer harm can't be ruled out, so the ordinary ping stays possible.
    if (order) quietDelivery(file, cardId);
  }
  prune(file);
  return decisionBreakView(file, order, now);
}

export function putOffDecision(file: CardsFile, cardId: string, until: string, order: readonly RankedWork[] | null, now: Date): DecisionBreakView {
  const card = file.cards.find(({ id }) => id === cardId);
  if (!card || !openDecision(card)) throw new Error("This decision is no longer open.");
  const end = Date.parse(until);
  if (!Number.isFinite(end) || end <= now.getTime() || end - now.getTime() > MAX_PUT_OFF_MS) throw new Error("Choose a return within a week.");
  const record: DecisionBreakRecord = file.decisionBreak ??= { offered: [], putOff: [] };
  const at = now.toISOString();
  const active = record.putOff.find((entry) => entry.cardId === cardId && entry.until > at);
  // A repeated press, here or on another device, keeps the first return.
  if (!active) record.putOff.push({ cardId, at, until: new Date(end).toISOString() });
  quietDelivery(file, cardId);
  prune(file);
  return decisionBreakView(file, order, now);
}

/** Shown at a break means delivered: no digest asks it again. */
function quietDelivery(file: CardsFile, cardId: string) {
  const card = file.cards.find(({ id }) => id === cardId);
  if (card && card.batchId === null) card.batchId = BREAK_DELIVERY;
}

/** Keep only entries for decisions still open. */
function prune(file: CardsFile) {
  const record = file.decisionBreak;
  if (!record) return;
  const open = new Set(file.cards.filter(openDecision).map(({ id }) => id));
  record.offered = record.offered.filter(({ cardId }) => open.has(cardId));
  record.putOff = record.putOff.filter(({ cardId }) => open.has(cardId));
}

export function changeDecisionBreak(store: LoopStore, change: DecisionBreakChange, order: readonly RankedWork[] | null, now: Date): DecisionBreakView {
  return store.updateCards((file) => "offer" in change
    ? offerDecisionBreak(file, change.offer, change.key, order, now)
    : putOffDecision(file, change.putOff, change.until, order, now));
}
