import type { DecisionCard } from "../contract/operator.ts";

/**
 * True when a card keeps pick-then-Answer instead of one tap: risky permission
 * asks (plain tier always-ask or never-routine) and permission asks without
 * everyday words. Shared by the card itself (components/DecisionCardView.tsx)
 * and the Project compass (design/compass.ts), which never answers such a card
 * in one tap.
 */
export function isDeliberate(card: Pick<DecisionCard, "questionKey" | "plain">): boolean {
  const plain = card.plain?.request ? card.plain : undefined;
  if (plain) return plain.tier === "always-ask" || plain.tier === "never-routine";
  return card.questionKey.startsWith("permit:");
}
