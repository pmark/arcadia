import type { CardsFile } from "./store.js";
import type { DecisionCard } from "./types.js";
import type { RankedWork } from "./workPriority.js";

export interface FocusTarget {
  kind: "step" | "task";
  id: string;
  project: string;
  title: string;
}

export interface FocusRequest extends FocusTarget {
  minutes: number;
}

export interface FocusPeriod extends FocusTarget {
  since: string;
  returnAt: string;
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

export interface FocusRecord extends FocusPeriod {
  lastWatch: string | null;
  gaps: CoverageGap[];
  interrupted: string[];
  held: string[];
  notices?: FocusRecap["held"];
}

/** An open decision dated before the return with no recorded cost or harm: a date alone never interrupts. */
export interface FocusHeldDate {
  cardId: string;
  title: string;
  dueAt: string;
}

export interface FocusView {
  period: FocusPeriod;
  alert: FocusAlert | null;
  /** Date-only decisions due before the return, kept back with their dates. */
  held?: FocusHeldDate[];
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
function outageAlerts(cards: readonly DecisionCard[]) {
  return cards.filter((card) => card.kind === "product-outage" && card.answer === null)
    .map((card) => ({ card, alert: { cardId: card.id, title: card.title, dueAt: null, why: "Customers are being harmed now.", waitingCost: card.body } }));
}

/**
 * The horizon is a promise to stay quiet, never an answer or automatic end.
 * Only customer harm now, or a recorded cost of waiting that lands before the
 * return, interrupts. A date alone is held (focusHeldDates). An outage the
 * operator had already heard of before this focus comes last: it is still
 * shown, but never hides anything newer.
 */
export function focusAlerts(focus: FocusPeriod, order: readonly RankedWork[], cards: readonly DecisionCard[]): FocusAlert[] {
  const open = openDecisions(cards);
  const outages = outageAlerts(cards);
  const known = (card: DecisionCard) => card.createdAt < focus.since && card.batchId !== null;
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
  return [
    ...outages.filter(({ card }) => !known(card)).map(({ alert }) => alert),
    ...decisions,
    ...outages.filter(({ card }) => known(card)).map(({ alert }) => alert)
  ];
}

/** Open decisions with only a date before the return: held, and shown as held with that date. */
export function focusHeldDates(focus: FocusPeriod, order: readonly RankedWork[], cards: readonly DecisionCard[]): FocusHeldDate[] {
  const open = openDecisions(cards);
  return order.flatMap((work) => work.target.kind === "card" && open.has(work.target.id) && !work.customerHarm && !work.waitingCost &&
    dueBeforeReturn(focus, work) ? [{ cardId: work.target.id, title: work.title, dueAt: work.consequenceAt! }] : []);
}

/** Count the cards kept back, even if one closed quietly before the operator returned. */
export function holdFocusCards(file: CardsFile, excluded: string | null = null): void {
  const focus = file.focus;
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
