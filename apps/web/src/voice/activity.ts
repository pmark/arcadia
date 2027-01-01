/**
 * What changed between two readings of the portfolio, as events that each
 * carry their own plain sentence (docs/design/UX-VISION.md §8.3). Until the
 * host sends a portfolio event stream, the app derives these from the reads it
 * already polls. Pure, so it is tested without a browser.
 */
import { withoutCode } from "../design/titles.ts";
import type { DecisionCard, Portfolio, Status } from "../contract/operator.ts";
import { STATUS_WORD } from "../design/status.ts";

export interface ActivityEvent {
  id: string;
  at: string;
  /** Glyph for the event. `attention` only for a new open Card (DESIGN.md §3). */
  status: Status;
  /** One plain sentence, the same for screen, caption and speech. */
  text: string;
  project: string | null;
  cardId?: string;
}

export interface Snapshot {
  portfolio: Portfolio;
  open: DecisionCard[];
}

let n = 0;
const id = () => `act-${Date.now().toString(36)}-${(n++).toString(36)}`;

export function diffActivity(prev: Snapshot | null, next: Snapshot, at = new Date().toISOString()): ActivityEvent[] {
  if (!prev) return [];
  const out: ActivityEvent[] = [];
  const title = (slug: string) => next.portfolio.projects.find((p) => p.slug === slug)?.title ?? slug;

  const before = new Set(prev.open.map((c) => c.id));
  for (const card of next.open) {
    if (before.has(card.id)) continue;
    const status: Status = card.kind === "failed" ? "failed" : card.kind === "done" ? "done" : "attention";
    out.push({ id: id(), at, status, text: `${cardLead(card)} in ${title(card.project)}: ${withoutCode(card.title)}`, project: card.project, cardId: card.id });
  }
  const after = new Set(next.open.map((c) => c.id));
  const answered = prev.open.filter((c) => !after.has(c.id));
  if (answered.length === 1) out.push({ id: id(), at, status: "done", text: `Answered in ${title(answered[0].project)}: ${withoutCode(answered[0].title)}`, project: answered[0].project });
  else if (answered.length > 1) out.push({ id: id(), at, status: "done", text: `${answered.length} cards answered`, project: null });

  for (const p of next.portfolio.projects) {
    const was = prev.portfolio.projects.find((x) => x.slug === p.slug);
    if (!was) {
      out.push({ id: id(), at, status: p.health, text: `${p.title} joined the portfolio`, project: p.slug });
      continue;
    }
    if (was.paused !== p.paused) {
      out.push({ id: id(), at, status: p.paused ? "idle" : p.health, text: `${p.title} ${p.paused ? "paused" : "resumed"}`, project: p.slug });
      continue;
    }
    const doneMore = (p.counts.done ?? 0) - (was.counts.done ?? 0);
    const failedMore = (p.counts.failed ?? 0) - (was.counts.failed ?? 0);
    const startedMore = (p.counts.running ?? 0) - (was.counts.running ?? 0);
    if (doneMore > 0) out.push({ id: id(), at, status: "done", text: `${p.title}: ${doneMore === 1 ? "a task" : `${doneMore} tasks`} done`, project: p.slug });
    if (failedMore > 0) out.push({ id: id(), at, status: "failed", text: `${p.title}: ${failedMore === 1 ? "a task" : `${failedMore} tasks`} failed`, project: p.slug });
    if (startedMore > 0) out.push({ id: id(), at, status: "working", text: `${p.title}: work started on ${startedMore === 1 ? "a task" : `${startedMore} tasks`}`, project: p.slug });
    if (doneMore <= 0 && failedMore <= 0 && startedMore <= 0 && was.health !== p.health) {
      out.push({ id: id(), at, status: p.health, text: `${p.title} is now ${STATUS_WORD[p.health].toLowerCase()}`, project: p.slug });
    }
  }
  return out;
}

/** Ten updates become one sentence for a live region (UX-VISION.md §6). */
export function coalesce(events: ActivityEvent[]): string {
  if (events.length === 0) return "";
  if (events.length <= 2) return events.map((e) => e.text).join(". ") + ".";
  const cards = events.filter((e) => e.status === "attention").length;
  const lead = cards ? `${cards} new ${cards === 1 ? "card" : "cards"}. ` : "";
  return `${lead}${events.length} updates. Latest: ${events[events.length - 1].text}.`;
}

/** A card's lead word, the same on the activity list and in the live region. */
function cardLead(card: Pick<DecisionCard, "kind">): string {
  return card.kind === "failed" ? "Failed" : card.kind === "done" ? "Done" : "New card";
}

/**
 * New open cards as one sentence for the live region, newest last. Up to
 * three are each named; more are counted, with the newest named.
 */
export function newCardsSentence(cards: Pick<DecisionCard, "kind" | "title" | "project">[], titleOf: (slug: string) => string): string {
  if (cards.length === 0) return "";
  const one = (c: (typeof cards)[number]) => `${cardLead(c)} in ${titleOf(c.project)}: ${withoutCode(c.title)}`;
  if (cards.length <= 3) return cards.map(one).join(". ") + ".";
  return `${cards.length} new cards. Latest: ${one(cards[cards.length - 1])}.`;
}

/** Longest reply read out whole; the rest stays on screen (as the voice's own read-back does). */
export const REPLY_WORDS_MAX = 600;

/** A finished reply as the live region says it: who, where, and the words (already plain text). */
export function replySentence(who: string, project: string, words: string, limit = REPLY_WORDS_MAX): string {
  const w = words.trim();
  if (!w) return `${who} replied in ${project}.`;
  const short = w.length > limit ? `${w.slice(0, limit).replace(/\s\S*$/, "")}. The rest is on screen.` : w;
  return `${who} replied in ${project}: ${short}`;
}
