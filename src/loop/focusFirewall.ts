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

export interface FocusView {
  period: FocusPeriod;
  alert: FocusAlert | null;
}

export interface FocusRecap {
  held: { id: string; title: string; project: string }[];
  gaps: CoverageGap[];
  unanswered?: FocusAlert[];
  recordsUnknown?: boolean;
}

/** The horizon is a promise to stay quiet, never an answer or automatic end. */
export function focusAlerts(focus: FocusPeriod, order: readonly RankedWork[], cards: readonly DecisionCard[]): FocusAlert[] {
  const open = new Map(cards.filter((card) => card.kind === "needs-you" && card.answer === null && card.options.length > 0)
    .map((card) => [card.id, card]));
  return order.flatMap((work) => {
    if (work.target.kind !== "card" || !open.has(work.target.id)) return [];
    const due = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
    const beforeReturn = Number.isFinite(due) && due < Date.parse(focus.returnAt);
    if (!work.customerHarm && !beforeReturn) return [];
    const cost = work.waitingCost ?? work.customerHarm ??
      (work.waitsOn?.length ? `Still waiting: ${work.waitsOn.join(", ")}.` : "The cost of waiting isn't recorded.");
    return [{
      cardId: work.target.id, title: work.title, dueAt: work.customerHarm ? null : work.consequenceAt,
      why: work.customerHarm ? "Customers are being harmed now." : "Its consequence is due before your planned return.",
      waitingCost: cost
    }];
  });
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
