import type { CardsFile } from "./store.js";
import type { DecisionCard } from "./types.js";
import type { RankedWork } from "./workPriority.js";

export interface FocusTarget {
  kind: "step" | "task";
  id: string;
  project: string;
  title: string;
}

export interface CreativeFocusRequest {
  kind: "creative";
  project: string;
  title: string;
  startsAt?: string;
}

export type FocusRequest = (FocusTarget | CreativeFocusRequest) & { minutes: number };

export type FocusSubject = FocusTarget | (Omit<CreativeFocusRequest, "startsAt"> & {
  id: string;
  vision?: { scope: "project" | "portfolio"; revision: number };
});

export type FocusPeriod = FocusSubject & {
  since: string;
  returnAt: string;
};

export interface FocusInterruptionChange {
  since: string;
  id: string;
  cardId: string;
  /** null holds the interruption. Text corrects the recorded explanation for this block. */
  reason: string | null;
}

export interface FocusAlert {
  cardId: string;
  title: string;
  why: string;
  dueAt: string | null;
  waitingCost: string;
}

export interface CoverageGap {
  from: string;
  to: string;
}

export type FocusRecord = FocusPeriod & {
  lastWatch: string | null;
  gaps: CoverageGap[];
  interrupted: string[];
  held: string[];
  notices?: FocusRecap["held"];
  interruptionChoices?: Record<string, { reason: string | null }>;
};

/** An open decision dated before the return with no recorded cost or harm: a date alone never interrupts. */
export interface FocusHeldDate {
  cardId: string;
  title: string;
  dueAt: string;
}

export interface FocusView {
  period: FocusPeriod;
  scheduled?: true;
  vision?: string;
  alert: FocusAlert | null;
  /** The other alerts that can't wait either, when there is more than one. */
  more?: FocusAlert[];
  /** Date-only decisions due before the return, kept back with their dates. */
  held?: FocusHeldDate[];
  dismissed?: string[];
}

export function activeFocus(focus: FocusRecord | undefined, at: Date): FocusRecord | undefined {
  return focus?.kind === "creative" && at.getTime() < Date.parse(focus.since) ? undefined : focus;
}

export interface FocusRecap {
  held: { id: string; title: string; project: string; dueAt?: string }[];
  gaps: CoverageGap[];
  unanswered?: FocusAlert[];
  recordsUnknown?: boolean;
}

function openDecisions(cards: readonly DecisionCard[]) {
  return new Map(cards.filter((card) => card.kind === "needs-you" && card.answer === null && card.options.length > 0)
    .map((card) => [card.id, card]));
}

function dueBeforeReturn(focus: FocusPeriod, work: RankedWork): boolean {
  const due = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
  return Number.isFinite(due) && due < Date.parse(focus.returnAt);
}

/**
 * A confirmed outage of a live product is customer harm now, though its request
 * has nothing to answer: it closes when the product recovers. It is read from
 * the cards, so an unreadable order can't hide it.
 */
function outageAlerts(cards: readonly DecisionCard[]): FocusAlert[] {
  return cards.filter((card) => card.kind === "product-outage" && card.answer === null).map((card): FocusAlert => ({
    cardId: card.id, title: card.title, dueAt: null, why: "Customers are being harmed now.",
    // Two sites of one Project can fail alike: the address keeps their pings apart.
    waitingCost: card.links[0] ? `${card.links[0]} · ${card.body}` : card.body
  }));
}

/**
 * The horizon is a promise to stay quiet, never an answer or automatic end.
 * Only customer harm now, or a recorded cost of waiting that lands before the
 * return, interrupts. A date alone is held (focusHeldDates). The view
 * shows every alert, because an outage can't be answered out of the way.
 */
export function focusAlerts(focus: FocusPeriod & Pick<FocusRecord, "interruptionChoices">, order: readonly RankedWork[], cards: readonly DecisionCard[]): FocusAlert[] {
  const open = openDecisions(cards);
  const decisions = order.flatMap((work): FocusAlert[] => {
    if (work.target.kind !== "card" || !open.has(work.target.id)) return [];
    if (work.customerHarm) {
      return [{ cardId: work.target.id, title: work.title, dueAt: null, why: "Customers are being harmed now.", waitingCost: work.customerHarm }];
    }
    if (!work.waitingCost || !dueBeforeReturn(focus, work)) return [];
    return [{
      cardId: work.target.id, title: work.title, dueAt: work.consequenceAt,
      why: "Its cost of waiting lands before your planned return.", waitingCost: work.waitingCost
    }];
  });
  return [...outageAlerts(cards), ...decisions].flatMap((alert) => {
    const reason = interruptionChoice(focus, alert.cardId)?.reason;
    if (reason === null) return [];
    return [reason === undefined ? alert : { ...alert, waitingCost: reason }];
  });
}

export function interruptionChoice(focus: Pick<FocusRecord, "interruptionChoices">, cardId: string) {
  return focus.interruptionChoices?.[cardId];
}

/** Open decisions with only a date before the return: held, and shown as held with that date. */
export function focusHeldDates(focus: FocusPeriod, order: readonly RankedWork[], cards: readonly DecisionCard[]): FocusHeldDate[] {
  const open = openDecisions(cards);
  return order.flatMap((work) => work.target.kind === "card" && open.has(work.target.id) && !work.customerHarm && !work.waitingCost &&
    dueBeforeReturn(focus, work) ? [{ cardId: work.target.id, title: work.title, dueAt: work.consequenceAt! }] : []);
}

/** Count the cards kept back, even if one closed quietly before the operator returned. */
export function holdFocusCards(file: CardsFile, at: Date, excluded: string | null = null): void {
  const focus = activeFocus(file.focus, at);
  if (!focus) return;
  const known = new Set([...focus.held, ...focus.interrupted]);
  for (const card of file.cards) {
    if (card.id === excluded || known.has(card.id)) continue;
    if (card.createdAt >= focus.since || (card.batchId === null && card.answer === null)) focus.held.push(card.id);
  }
}

export function focusRecap(file: CardsFile, focus: FocusRecord, at: string, gapMs: number, processStartedAt: number): FocusRecap {
  const last = focus.lastWatch ?? focus.since;
  const gaps = [...focus.gaps];
  const watched = Date.parse(last);
  const end = Date.parse(at);
  const restarted = watched < processStartedAt && processStartedAt <= end;
  if (at > last && (!focus.lastWatch || restarted || end - watched > gapMs)) gaps.push({ from: last, to: at });
  const ids = new Set(focus.held);
  return { gaps, held: [
    ...file.cards.filter((card) => ids.has(card.id)).map(({ id, title, project }) => ({ id, title, project })),
    ...(focus.notices ?? [])
  ] };
}
