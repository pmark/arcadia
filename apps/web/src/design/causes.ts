/**
 * Requests that share one outside cause, so the operator is asked about the
 * cause once. A single unpaid GitHub bill stops every project's checks, and
 * each stopped task raises its own request; paying the bill answers them all.
 *
 * Only a cause Arcadia can name for certain is grouped, and only requests
 * whose own options can say "it's fixed" (or "try again"): anything else
 * stays a request of its own. Missing a match costs one more question; a wrong
 * match would answer a question the operator never saw, so the words are strict.
 */
import type { DecisionCard } from "../contract/operator.ts";
import { needsYouNow } from "./attention.ts";

export interface CauseMember {
  card: DecisionCard;
  /** The card's own option that says the cause is gone. */
  optionId: string;
}

export interface Cause {
  id: string;
  title: string;
  body: string;
  /** Where the operator deals with it. */
  link: { label: string; url: string };
  members: CauseMember[];
}

interface KnownCause extends Omit<Cause, "members"> {
  matches: (card: DecisionCard) => boolean;
}

const GITHUB_BILL =
  /\bGitHub Actions billing\b(?![-_])|\bGitHub Billing\b(?![-_])|\bGitHub Actions\b[^.\n]{0,160}(?:\bbecause of (?:a |its |your )?billing\b(?![-_])|\bbilling (?:or|issue|error|problem)\b|\bspending[ -]limit\b|\bpayments? (?:have )?failed\b|\bfailed payments?\b)/i;

const KNOWN: readonly KnownCause[] = [
  {
    id: "github-bill",
    title: "GitHub needs a payment sorted out.",
    body: "It has stopped running checks, so finished work can't go out.",
    link: { label: "Open GitHub billing", url: "https://github.com/settings/billing" },
    matches: (card) => (card.kind === "fix-it" ? (card.fixIt?.check as string | undefined) === "github-jobs" : GITHUB_BILL.test(`${card.title}\n${card.body}`))
  }
];

/** "I'll fix billing, then re-run the checks": a question's own way to say the operator deals with the bill. */
const DEALS_WITH_IT = /^(?:I['’]ll fix|I['’]ve fixed|I fixed|I have fixed) (?:the )?(?:GitHub )?(?:billing|bill|payment)\b/i;

/**
 * What "It's fixed" means on one card: its own option for it, or null when it
 * has none. A question counts only when it asks about the bill itself and
 * exactly one of its options says the operator fixes it.
 */
export function fixedOption(card: DecisionCard): string | null {
  if (card.kind === "needs-you") {
    const says = GITHUB_BILL.test(card.title) ? card.options.filter((option) => DEALS_WITH_IT.test(option.label.trim())) : [];
    return says.length === 1 ? says[0].id : null;
  }
  const wanted = card.kind === "fix-it" ? ["fixed"] : card.kind === "failed" ? ["unblocked", "retry"] : [];
  return wanted.find((id) => card.options.some((option) => option.id === id)) ?? null;
}

/** Splits the open requests into shared causes and the rest, both in the order given. */
export function groupByCause(cards: readonly DecisionCard[]): { causes: Cause[]; rest: DecisionCard[] } {
  const causes = new Map<string, Cause>();
  const rest: DecisionCard[] = [];
  for (const card of cards.filter(needsYouNow)) {
    const optionId = fixedOption(card);
    const known = optionId === null ? undefined : KNOWN.find((cause) => cause.matches(card));
    if (!known || optionId === null) {
      rest.push(card);
      continue;
    }
    const { matches: _matches, ...words } = known;
    const cause = causes.get(known.id) ?? { ...words, members: [] };
    cause.members.push({ card, optionId });
    causes.set(known.id, cause);
  }
  return { causes: [...causes.values()], rest };
}
