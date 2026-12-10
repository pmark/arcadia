import type { ConversationMessage, DecisionCard } from "./operator.ts";

/**
 * A card raised for a Project appears in its conversation at the moment it
 * was raised, from Rowan, unless a stored message already shows it.
 */
export function withCards(messages: ConversationMessage[], cards: DecisionCard[], slug: string): ConversationMessage[] {
  const shown = new Set(messages.flatMap((m) => m.parts.flatMap((p) => (p.kind === "card" ? [p.cardId] : []))));
  const raised: ConversationMessage[] = cards
    .filter((c) => !shown.has(c.id))
    .map((c) => ({
      id: `card-msg-${c.id}`,
      project: slug,
      at: c.createdAt,
      from: { kind: "persona", persona: "rowan" },
      parts: [{ kind: "card", cardId: c.id }]
    }));
  return [...messages, ...raised].sort((a, b) => a.at.localeCompare(b.at));
}
