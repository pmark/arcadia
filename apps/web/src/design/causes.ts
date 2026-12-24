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

/**
 * GitHub refusing to start jobs over the bill, in the words GitHub's own note
 * and the workers' closing reports use. Both halves are needed: that jobs are
 * refused now, and that the bill is why. Work that merely mentions billing,
 * or a bill already dealt with, matches nothing.
 */
const REFUSED_OVER_BILL: readonly RegExp[] = [
  // GitHub's own note on a refused job.
  /\bjobs? (?:was|were) not started because (?:recent account payments have failed|your spending limit)\b/i,
  /(?<!\bnot |\bnever |n['’]t |\bno longer )\bblocked by GitHub Actions billing\b(?![-_ ]\w)/i,
  /\bGitHub(?: Actions)? (?:won['’]t|will not|refuses to) (?:start|run)\b[^.\n]{0,160}\b(?:because of billing|payments? (?:have )?failed|failed payments?|spending[ -]limit)\b/i,
  /\bGitHub Actions blocked\b[^.\n]{0,120}\.\s[^.\n]{0,80}\bbilling or spending[ -]limit error\b/i
];
const BILL = /\b(?:billing|bill|payments?|spending[ -]limit)\b/i;
/** The refusal itself is said with a "not" ("won't start", "was not started"); that one is no denial. */
const REFUSAL = /\b(?:(?:wo|would|did|do|does|ca|could|was|were|is|are)n['’]t|(?:will|would|did|do|does|could|was|were|is|are) not|cannot)\s+(?:be\s+)?(?:start|run|begin)\w*/gi;
const DENIAL = /\b(?:not|no|never|nothing|neither|nor|without|unrelated|unlikely|rather than|instead of|ruled out|rules out)\b|n['’]t\b/i;
/** A sentence that names the bill and denies anything at all may be ruling it out, so the request asks for itself. */
const deniesBill = (text: string) =>
  text
    .replace(REFUSAL, "")
    .split(/[.;!?\n]/)
    .some((sentence) => BILL.test(sentence) && DENIAL.test(sentence));
const refusedOverBill = (text: string) => !deniesBill(text) && REFUSED_OVER_BILL.some((words) => words.test(text));

/** Arcadia's own card for the same refusal (src/loop/fixIt.ts, check "github-jobs"). */
const isGitHubBill = (card: DecisionCard) => (card.fixIt?.check as string | undefined) === "github-jobs";

const KNOWN: readonly KnownCause[] = [
  {
    id: "github-bill",
    title: "GitHub needs a payment sorted out.",
    body: "It has stopped running checks, so finished work can't go out.",
    link: { label: "Open GitHub billing", url: "https://github.com/settings/billing" },
    // A stopped task is titled by its work, so only its report counts; a question is asked in its title.
    matches: (card) => (card.kind === "fix-it" ? isGitHubBill(card) : refusedOverBill(card.kind === "failed" ? card.body : card.title))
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
    const says = refusedOverBill(card.title) ? card.options.filter((option) => DEALS_WITH_IT.test(option.label.trim())) : [];
    return says.length === 1 ? says[0].id : null;
  }
  // A fix-it card lists no options; the host takes "fixed" for every one and checks again at once.
  if (card.kind === "fix-it") return "fixed";
  // Only a task stopped by something outside it ("Try again: you confirm the blocker is fixed"), never an ordinary failure's retry.
  return card.kind === "failed" && card.options.some((option) => option.id === "unblocked") ? "unblocked" : null;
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
