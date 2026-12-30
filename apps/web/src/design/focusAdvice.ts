import type { RankedWork, WorkPriority } from "../contract/operator.ts";
import type { FitEnergy } from "../../../../src/loop/dayFit.ts";
import { fitsCapacity } from "./focusCapacity.ts";
import { effortWords } from "./sharedNext.ts";
import { withoutCode } from "./titles.ts";

const name = (work: RankedWork) => `“${withoutCode(work.title)}”`;
const time = (at: string | null) => at === null ? Infinity : Date.parse(at);
const date = (at: string | null) => at === null ? null : at.replace("T", " ").replace(/(?:\.000)?Z$/, " UTC");
const estimate = (work: RankedWork) => work.effortMinutes === null ? null : work.effortMinutes === 0 ? "under a minute" :
  `${work.effortMinutes} ${work.effortMinutes === 1 ? "minute" : "minutes"}`;
const compare = (label: string, first: RankedWork, next: RankedWork, value: (work: RankedWork) => string | number | null | undefined) =>
  `${label} put ${name(first)} ahead (${value(first) ?? "no record"}), with ${name(next)} next (${value(next) ?? "no record"}).`;

function hostReason(first: RankedWork, next: RankedWork) {
  // Match the keys and missing-value order in rankReadyWork, including triage's unrecorded level.
  if ((first.level ?? 3.5) !== (next.level ?? 3.5)) return compare("Triage levels", first, next, (work) => work.level);
  if ((first.impact ?? 0) !== (next.impact ?? 0)) return compare("Counts of dependent work", first, next, (work) => work.impact);
  if (time(first.consequenceAt) !== time(next.consequenceAt)) return compare("Consequence dates", first, next, (work) => date(work.consequenceAt));
  if (time(first.actionableAt) !== time(next.actionableAt)) return compare("Ready-since times", first, next, (work) => date(work.actionableAt));
  if (first.effortMinutes !== next.effortMinutes) return compare("Effort estimates", first, next, estimate);
  return `${name(next)} is next. ${tiedOn(first)} ${tieBreak(first, next)}`;
}

/** The recorded facts two tied steps share, so a tie is never just asserted. */
function tiedOn(work: RankedWork) {
  const shared = [
    work.level ? `triage level ${work.level}` : null,
    work.impact ? `${work.impact} ${work.impact === 1 ? "task" : "tasks"} waiting on it` : null,
    work.consequenceAt && `a consequence date of ${date(work.consequenceAt)}`,
    work.actionableAt && `ready since ${date(work.actionableAt)}`,
    work.effortMinutes !== null && `an estimate of ${estimate(work)}`
  ].filter(Boolean);
  return shared.length ? `Both have the same facts on record: ${shared.join(", ")}.` : "Neither has a recorded fact that sets it apart.";
}

/** The rule that settled a tie, in rankReadyWork's order. */
function tieBreak(first: RankedWork, next: RankedWork) {
  if (!first.launchUnchecked !== !next.launchUnchecked) return `${name(first)} can start now, and the other's launch must be checked first.`;
  if (first.project !== next.project && first.lastTurnAt !== undefined && next.lastTurnAt !== undefined && first.lastTurnAt !== next.lastTurnAt) {
    const turn = (work: RankedWork) => work.lastTurnAt ? `last turn ${date(work.lastTurnAt)}` : "no turn on record";
    return `Projects take turns, and ${name(first)} belongs to the one that waited longer (${turn(first)}, against ${turn(next)}).`;
  }
  return "Nothing on record decides between them, so Arcadia keeps one fixed order and they don't swap places.";
}

export function focusAdvice(ranked: readonly RankedWork[], available: number | null, energy: FitEnergy | null = null) {
  const harm = ranked.find((work) => work.outage) ?? ranked.find((work) => work.customerHarm);
  const eligible = ranked.filter((work) => fitsCapacity(work.effortMinutes, available));
  const usual = harm ?? eligible[0];
  const lighter = eligible.reduce<RankedWork | undefined>((best, work) =>
    (work.effortMinutes ?? Infinity) < (best?.effortMinutes ?? Infinity) ? work : best, undefined);
  const low = harm ?? lighter ?? usual;
  const pick = energy === "low" ? low : usual;
  if (!pick) return {
    pick, reason: ranked.length ? `The recommendation clears. Every recorded estimate exceeds ${available} minutes.` : "No verified work is ready.",
    energyReason: "Energy leaves the recommendation unchanged. No verified work fits."
  };
  const next = ranked.find((work) => work !== pick);
  let reason = `${name(pick)} is the only verified step ready.`;
  if (next) {
    if (harm && (harm.outage ? !next.outage : !next.customerHarm)) {
      reason = harm.outage ? compare("Live outage records", pick, next, (work) => work.outage) :
        compare("Customer harm records", pick, next, (work) => work.customerHarm);
    } else if (!harm && !fitsCapacity(next.effortMinutes, available)) {
      reason = `The recommendation changes to ${name(pick)}. ${name(next)} needs more than ${available} minutes. ${compare("Effort estimates", pick, next, estimate)}`;
    } else if (!harm && energy === "low" && pick.effortMinutes !== next.effortMinutes) {
      reason = compare("Effort estimates at low energy", pick, next, estimate);
    } else {
      reason = hostReason(pick, next);
    }
  }
  if (available !== null && pick === ranked[0] && !harm) {
    reason += pick.effortMinutes === null ? " It stays first because its effort is unrecorded and the time budget can't rule it out." :
      ` It stays first with ${available} minutes available.`;
  }
  let energyReason: string;
  if (low && usual && low !== usual) {
    energyReason = energy === "low"
      ? `Low energy changes the recommendation to ${name(low)}, the shortest recorded effort that fits.`
      : `Low energy would change the recommendation to ${name(low)}, the shortest recorded effort that fits.`;
    if (energy !== "low" || next !== usual) {
      energyReason += ` Its estimate is ${estimate(low)}. At usual energy, ${name(usual)} comes first (${estimate(usual) ?? "no estimate recorded"}).`;
    }
  } else {
    const why = harm ? "Work with recorded customer harm comes first." : !lighter ? "There's no recorded estimate to prefer." : "The first step already has the shortest recorded effort that fits.";
    energyReason = `The recommendation holds at low or usual energy. ${why}`;
  }
  return { pick, reason, energyReason };
}

export function focusFacts(work: RankedWork) {
  const impact = work.impactAt ? Date.parse(work.impactAt) : NaN;
  return [
    ["Customer harm", work.outage || work.customerHarm],
    ["Commitments", work.commitments?.join(" · ")],
    ["Cost of waiting", work.waitingCost],
    ["When it lands", Number.isFinite(impact) ? new Date(impact).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : null],
    ["What it unlocks", work.waitsOn?.join(" · ")],
    ["Only you can do it", work.humanOnly === undefined ? null : work.humanOnly ? "Yes" : "No"],
    ["Effort", effortWords(work)],
  ] as const;
}

/** One order for the Focus card, keyboard navigation and the suggested goal. */
export function focusOrder(data: WorkPriority, available: number | null, energy: FitEnergy | null = null) {
  const choice = data.focusChoice;
  if (choice === undefined) return null;
  const advice = focusAdvice(data.ranked, available, energy);
  const chosen = choice ? data.ranked.find(({ id }) => id === choice.id) : undefined;
  const first = chosen ?? advice.pick;
  const ranked = first ? [first, ...data.ranked.filter(({ id }) => id !== first.id)] : [];
  const choiceExceedsBudget = chosen !== undefined && !fitsCapacity(chosen.effortMinutes, available);
  return { advice, choice, chosen, ranked, choiceExceedsBudget };
}
