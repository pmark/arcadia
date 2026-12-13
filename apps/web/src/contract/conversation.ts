import type { ConversationMessage, DecisionCard } from "./operator.ts";

/**
 * The log is append-only, so a message is amended by appending it again with
 * the same id (the operator's words moved into the thread of the task they
 * started). The newest copy counts; it keeps its first place.
 */
export function latest(messages: ConversationMessage[]): ConversationMessage[] {
  const last = new Map<string, ConversationMessage>();
  for (const m of messages) last.set(m.id, m);
  if (last.size === messages.length) return messages;
  const out: ConversationMessage[] = [];
  for (const m of messages) {
    const newest = last.get(m.id);
    if (!newest) continue;
    out.push(newest);
    last.delete(m.id);
  }
  return out;
}

/**
 * A card raised for a Project appears in its conversation at the moment it
 * was raised, from Rowan, unless a stored message already shows it.
 */
export function withCards(stored: ConversationMessage[], cards: DecisionCard[], slug: string): ConversationMessage[] {
  const messages = latest(stored);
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
