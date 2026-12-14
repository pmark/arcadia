/**
 * The one rule for amber (docs/design/calm/README.md §3.1, DESIGN.md §3):
 * a card needs the operator now when it is unanswered and has options. A
 * question, a permission, a given-up failure (Retry / Set aside) and a
 * "Start it?" card all qualify; a notice with nothing to answer does not.
 * A fix-it card (a broken setup) qualifies too while open: only the
 * operator can fix it, though Arcadia closes it once its check passes.
 *
 * Every amber surface counts with this predicate, so the Focus badge, the
 * weather, Zen, the Focus index and the Portfolio never show two numbers.
 * The amber-audit test (attention.test.ts) fails when `"attention"` appears
 * anywhere not listed in docs/design/calm/amber-audit.md.
 */
import { isOpenCard, type DecisionCard } from "../contract/operator.ts";

export const needsYouNow = (card: Pick<DecisionCard, "answer" | "options"> & { kind?: DecisionCard["kind"] }): boolean => isOpenCard(card);

/** The one number: cards that need the operator now. */
export const needsYouCount = (cards: readonly (Pick<DecisionCard, "answer" | "options"> & { kind?: DecisionCard["kind"] })[]): number => cards.filter(needsYouNow).length;
