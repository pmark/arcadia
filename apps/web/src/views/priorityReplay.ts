/**
 * M4 · I am working on what matters (F03 explain priority, F04 welcome side
 * work without losing the commitment, F14 protect aspirations, creative
 * exploration and autonomy), rehearsed on the sample projects. Deterministic
 * and simulated: no Plan, priority, schedule or vision changes. The only kept
 * state is the operator's own choice, in this browser, so it survives a restart.
 */

import { fitsCapacity } from "../design/focusCapacity.ts";

export type Level = "high" | "medium" | "low";
const RANK: Record<Level, number> = { high: 3, medium: 2, low: 1 };

/** The factors, in the order the sample portfolio vision puts them. Capacity filters; human-only names who must act. */
export const FACTORS = ["customerHarm", "costOfDelay", "leverage", "capacity", "humanOnly"] as const;
export type Factor = (typeof FACTORS)[number];
export const FACTOR_LABEL: Record<Factor, string> = {
  customerHarm: "Customer harm", costOfDelay: "Cost of delay", leverage: "Leverage", capacity: "Capacity", humanOnly: "Human-only judgment"
};

export type Candidate = {
  id: "repair" | "beta";
  project: string;
  work: string;
  minutes: number;
  customerHarm: { level: Level; why: string };
  costOfDelay: { level: Level; why: string };
  leverage: { level: Level; why: string };
  humanOnly: { needsYou: boolean; why: string };
  /** The Project's declared (sample) vision and how this work serves or strains it. */
  projectVision: { text: string; reading: string };
  /** How the work bears on the portfolio vision. */
  portfolioReading: string;
  returnsAt: string;
};

/** The sample portfolio vision, as the operator declared it. */
export const PORTFOLIO_VISION = "Customers can trust every release: repair harm to current customers before starting a new launch, and keep room every week for creative exploration.";

/** Today's capacity in the next planning block. */
export const CAPACITY = { minutes: 60, energy: "medium" as Level };

/** The current commitment and the locally attractive side work. */
export function candidates(assumption: Assumption = "as-recorded"): Candidate[] {
  const fallback = assumption === "clinics-have-fallback";
  return [
    { id: "repair", project: "Private Practice Now", work: "Approve the intake repair release", minutes: 30,
      customerHarm: fallback
        ? { level: "low", why: "Clinics take new clients by phone while the form is fixed, so no one is turned away today." }
        : { level: "high", why: "Two clinics lost new-client intake forms this week." },
      costOfDelay: fallback
        ? { level: "low", why: "The phone fallback holds, so waiting a day costs little." }
        : { level: "high", why: "Each day of delay loses more intake forms." },
      leverage: { level: "medium", why: "The repair release unblocks this week’s customer release." },
      humanOnly: { needsYou: true, why: "Only you can approve the release wording to clinics." },
      projectVision: { text: "Clinics never lose a client between the first click and the first session.",
        reading: "The repair restores exactly this promise." },
      portfolioReading: fallback
        ? "With the fallback holding, no current customer is harmed today, so the repair-first rule doesn’t decide."
        : "Repairing harm to current customers comes first in the portfolio vision.",
      returnsAt: "At the next planning block, before any new launch" },
    { id: "beta", project: "MIDI Opener", work: "Ship the beta milestone this week", minutes: 60,
      customerHarm: { level: "low", why: "No current customer is harmed by waiting; the beta is new." },
      costOfDelay: { level: "medium", why: "Twelve beta testers are waiting; they can wait a week." },
      leverage: { level: "high", why: "A visible launch, and it reuses the release checklist." },
      humanOnly: { needsYou: false, why: "An agent can prepare the build; you sign it off later." },
      projectVision: { text: "Musicians open any MIDI file in one tap.",
        reading: "The beta serves this vision directly, which is why the milestone is attractive." },
      portfolioReading: fallback
        ? "With no current harm, a new launch fits the portfolio vision."
        : "Shipping it this week takes the one release review slot the repair needs, so it undermines “repair harm before starting a new launch”.",
      returnsAt: "When the intake repair release ships" },
  ];
}

export type Assumption = "as-recorded" | "clinics-have-fallback";
export const ASSUMPTION_LABEL: Record<Assumption, string> = {
  "as-recorded": "As recorded: clinics are losing intake forms",
  "clinics-have-fallback": "Change one assumption: clinics have a working phone fallback",
};

export type Recommendation = {
  pick: Candidate;
  other: Candidate;
  decidedBy: Factor;
  reasons: { factor: Factor; text: string }[];
  /** The work fits today's capacity; work that doesn't fit isn't recommended. */
  fits: Record<Candidate["id"], boolean>;
};

/**
 * Factors are compared in order, never summed: the first factor that differs decides,
 * and every factor is still explained. Work that doesn't fit today's capacity isn't recommended.
 */
export function recommend(assumption: Assumption = "as-recorded"): Recommendation {
  const [repair, beta] = candidates(assumption);
  const fits = { repair: fitsCapacity(repair.minutes, CAPACITY.minutes), beta: fitsCapacity(beta.minutes, CAPACITY.minutes) };
  const order = ["customerHarm", "costOfDelay", "leverage"] as const;
  let decidedBy: Factor = "capacity";
  let pick = fits.repair || !fits.beta ? repair : beta;
  if (fits.repair && fits.beta) {
    const differs = order.find((f) => RANK[repair[f].level] !== RANK[beta[f].level]);
    decidedBy = differs ?? "humanOnly";
    if (differs) pick = RANK[repair[differs].level] > RANK[beta[differs].level] ? repair : beta;
    else pick = repair.humanOnly.needsYou ? repair : beta;
  }
  const other = pick === repair ? beta : repair;
  const level = (c: Candidate, f: "customerHarm" | "costOfDelay" | "leverage") => `${c.project} ${c[f].level}: ${c[f].why}`;
  const reasons = [
    { factor: "customerHarm" as const, text: `${level(repair, "customerHarm")} ${level(beta, "customerHarm")}` },
    { factor: "costOfDelay" as const, text: `${level(repair, "costOfDelay")} ${level(beta, "costOfDelay")}` },
    { factor: "leverage" as const, text: `${level(repair, "leverage")} ${level(beta, "leverage")}` },
    { factor: "capacity" as const, text: `${CAPACITY.minutes} minutes and ${CAPACITY.energy} energy in the next block. ${repair.project} needs ${repair.minutes} minutes; ${beta.project} needs ${beta.minutes}. ${fits.repair && fits.beta ? "Both fit." : "Only what fits is offered."}` },
    { factor: "humanOnly" as const, text: `${repair.project}: ${repair.humanOnly.why} ${beta.project}: ${beta.humanOnly.why}` },
  ];
  return { pick, other, decidedBy, reasons, fits };
}

/** What changing the assumption did, in one sentence. */
export function explainChange(from: Assumption, to: Assumption): string {
  const before = recommend(from), after = recommend(to);
  if (before.pick.id === after.pick.id) {
    return `The recommendation stays ${after.pick.project} · ${after.pick.work}. ${FACTOR_LABEL[after.decidedBy]} still decides.`;
  }
  return `The recommendation changes to ${after.pick.project} · ${after.pick.work}. ${FACTOR_LABEL[before.decidedBy]} no longer separates them, so ${FACTOR_LABEL[after.decidedBy].toLowerCase()} decides. ${after.other.project} · ${after.other.work} stays committed and returns ${after.other.returnsAt.toLowerCase()}.`;
}

export type Block = { at: string; project: string; work: string; kind: "planned" | "protected"; changedByYou?: boolean; displaced?: string };

/** The sample planned day. The creative block is protected: no recommendation, switch or capture moves it. */
export function plannedDay(): Block[] {
  return [
    { at: "10:00–10:30", project: "Private Practice Now", work: "Approve the intake repair release", kind: "planned" },
    { at: "10:30–11:30", project: "Arcadia", work: "Review the loop worker PRs", kind: "planned" },
    { at: "14:00–15:00", project: "NumberTrek", work: "Creative exploration: sketch puzzle ideas", kind: "protected" },
    { at: "15:30–16:30", project: "Arcadia", work: "Plan tomorrow", kind: "planned" },
  ];
}

export type Choice =
  | { kind: "capture"; cycle: number }
  | { kind: "switch"; cycle: number };

/**
 * Apply the operator's choice. Capture keeps the day and puts the side work on the back burner.
 * A deliberate switch puts the side work in the commitment's slot and keeps the displaced
 * commitment visible with its return. The protected block never changes.
 */
export function applyChoice(day: Block[], choice: Choice | null, assumption: Assumption = "as-recorded"): { day: Block[]; backBurner: { project: string; work: string; returnsAt: string }[] } {
  const [repair, beta] = candidates(assumption);
  if (!choice) return { day, backBurner: [] };
  if (choice.kind === "capture") return { day, backBurner: [{ project: beta.project, work: beta.work, returnsAt: beta.returnsAt }] };
  return {
    day: day.map((block) => block.kind === "planned" && block.project === repair.project && block.work === repair.work
      ? { at: "10:00–11:00", project: beta.project, work: beta.work, kind: "planned", changedByYou: true,
        displaced: `${repair.project} · ${repair.work} · moved by your choice · returns ${repair.returnsAt.toLowerCase()}` }
      : block.at === "10:30–11:30" ? { ...block, at: "11:00–12:00", changedByYou: true } : block),
    backBurner: [],
  };
}

/** A later planning cycle honours a kept switch; Arcadia's differing recommendation stays visible and isn't asked again. */
export function planCycle(cycle: number, choice: Choice | null, assumption: Assumption = "as-recorded") {
  const recommendation = recommend(assumption);
  const held = choice?.kind === "switch";
  const applied = applyChoice(plannedDay(), choice, assumption);
  return {
    cycle,
    first: held ? candidates(assumption)[1] : recommendation.pick,
    held,
    note: !held
      ? `Arcadia recommends ${recommendation.pick.project} · ${recommendation.pick.work} first.`
      : recommendation.pick.id === "beta"
        ? `Your switch from planning cycle ${choice.cycle} holds. It matches Arcadia’s recommendation.`
        : `Your switch from planning cycle ${choice.cycle} holds. Arcadia still recommends ${recommendation.pick.project} first and won’t ask again; release your choice to change it.`,
    ...applied,
  };
}

const KEY = "arcadia.rehearsal.m4.choice";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The operator's kept choice for this rehearsal, read back after a restart. Anything malformed reads as no choice. */
export function loadChoice(store: Store): Choice | null {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? "null") as unknown;
    if (raw && typeof raw === "object" && "kind" in raw && "cycle" in raw
      && (raw.kind === "capture" || raw.kind === "switch") && typeof raw.cycle === "number") return { kind: raw.kind, cycle: raw.cycle };
  } catch { /* malformed: no choice */ }
  return null;
}

export function saveChoice(store: Store, choice: Choice | null) {
  if (choice) store.setItem(KEY, JSON.stringify(choice));
  else store.removeItem(KEY);
}
