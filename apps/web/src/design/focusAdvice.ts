import type { RankedWork, WorkPriority } from "../contract/operator.ts";
import { fitsCapacity } from "./focusCapacity.ts";
import { effortWords } from "./sharedNext.ts";

const UNKNOWN = "Unknown";

function hostReason(first: RankedWork, next: RankedWork | undefined) {
  if (!next) return "It's the only verified step ready.";
  const other = `“${next.title}”`;
  if ((first.level ?? 3.5) !== (next.level ?? 3.5)) return "Its recorded triage level leads.";
  if ((first.impact ?? 0) > (next.impact ?? 0)) return "The records name more dependent work waiting on it.";
  if (first.consequenceAt !== next.consequenceAt) return next.consequenceAt
    ? `Its consequence is due sooner than ${other}’s.`
    : `Its consequence has a recorded date. ${other} has no recorded consequence date.`;
  if (first.actionableAt !== next.actionableAt) return "Its recorded time ready puts it first.";
  if (first.effortMinutes !== next.effortMinutes) return "Its recorded estimate puts it first.";
  return "The host's readiness and project order break the tie.";
}

export function focusAdvice(ranked: readonly RankedWork[], available: number | null) {
  const harm = ranked.find((work) => work.outage) ?? ranked.find((work) => work.customerHarm);
  const baseline = harm ?? ranked[0];
  const pick = harm ?? ranked.find((work) => fitsCapacity(work.effortMinutes, available));
  if (!baseline) return { pick, reason: "No verified work is ready." };
  if (harm) {
    const evidence = harm.outage ? "The host recorded a live product outage." : "Its record shows harm reaching customers now.";
    return { pick, reason: `“${harm.title}” ${available === null ? "comes first" : "stays first"}. ${evidence}` };
  }
  if (!pick) return { pick, reason: `The recommendation clears. Every recorded estimate exceeds ${available} minutes.` };
  if (pick !== baseline) return {
    pick,
    reason: `The recommendation changes to “${pick.title}”. “${baseline.title}” needs more than ${available} minutes by its recorded estimate.`
  };
  const fit = available === null ? "" : pick.effortMinutes === null
    ? " Its effort is unknown, so this time budget cannot rule it out."
    : ` Its estimate fits in ${available} minutes.`;
  return { pick, reason: `“${pick.title}” ${available === null ? "comes first" : "stays first"}. ${hostReason(pick, ranked[1])}${fit}` };
}

export function focusFacts(work: RankedWork) {
  const impact = work.impactAt ? Date.parse(work.impactAt) : NaN;
  return [
    ["Customer harm", work.outage || work.customerHarm || UNKNOWN],
    ["Commitments", work.commitments?.join(" · ") || UNKNOWN],
    ["Cost of waiting", work.waitingCost || UNKNOWN],
    ["When it lands", Number.isFinite(impact) ? new Date(impact).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : UNKNOWN],
    ["What it unlocks", work.waitsOn?.join(" · ") || UNKNOWN],
    ["Only you can do it", work.humanOnly === undefined ? UNKNOWN : work.humanOnly ? "Yes" : "No"],
    ["Effort", effortWords(work) || UNKNOWN],
  ];
}

/** One order for the Focus card, keyboard navigation and the suggested goal. */
export function focusOrder(data: WorkPriority, available: number | null) {
  const choice = data.focusChoice;
  if (choice === undefined) return null;
  const advice = focusAdvice(data.ranked, available);
  const chosen = choice ? data.ranked.find(({ id }) => id === choice.id) : undefined;
  const first = chosen ?? advice.pick;
  const ranked = first ? [first, ...data.ranked.filter(({ id }) => id !== first.id)] : [];
  const choiceExceedsBudget = chosen !== undefined && !fitsCapacity(chosen.effortMinutes, available);
  return { advice, choice, chosen, ranked, choiceExceedsBudget };
}
