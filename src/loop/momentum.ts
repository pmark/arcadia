/**
 * The momentum keeper (Flynn, deterministic part): when a Project runs dry,
 * ask the operator to start the plans that are already drafted.
 *
 * The loop starts only approved plans. On 2026-12-13 the Arcadia Project sat
 * idle for most of a day with 49 ready steps in drafted plans, and nothing
 * said so: status read "0 waiting for you". This module closes that gap. A
 * tick that finds nothing running and nothing it may start, while drafted
 * plans have ready steps, raises one needs-you card naming those plans in
 * queue order. The operator's answer is the approval; asking changes nothing.
 *
 * - One card per set of drafts. "Not now" is remembered for that set; a new
 *   or removed draft makes a new set, which is asked again.
 * - A card whose set went stale (a draft was approved, added or dropped by
 *   other means) is closed quietly by Arcadia, never left to mislead.
 * - Hand-launched plans (board, PR flow, conversation) are never in the set.
 * - ARCADIA_MOMENTUM=0 turns the card off.
 *
 * A draft the operator asked for (Zen Mode §5.3: "Start something") gets its
 * own "Start it?" card at once, not only when the Project runs dry: the same
 * question, the same answer handling, keyed by that one plan. It closes
 * quietly once the plan is no longer a draft by other means.
 */
import type { RaiseCardInput } from "./cards.js";
import { nextReadyTask, nextReadyTaskIn, planQueue, setPlanStatus } from "./model.js";
import { acceptLeftOut, planGapLines } from "./notBuilt.js";
import type { CardsFile } from "./store.js";
import type { DecisionCard, LoopPlan, LoopProject } from "./types.js";

export const MOMENTUM_KEY = "momentum:drafts:";
export const MOMENTUM_ENV = "ARCADIA_MOMENTUM";
/** The key of the "Start it?" card for one draft made at the operator's request. */
export const ASKED_KEY = "momentum:asked:";

/** Drafted plans with a step that could start once approved, in queue order. */
export function waitingDrafts(project: LoopProject): LoopPlan[] {
  return planQueue(project).filter((plan) => plan.status === "draft" && nextReadyTaskIn(project, plan.id) !== null && approvable(project, plan.id));
}

/** Approval refuses a plan with a task lacking criteria; such a draft is never offered, so Start never silently does nothing. */
function approvable(project: LoopProject, planId: string): boolean {
  return project.tasks.filter((task) => task.planId === planId).every((task) => task.acceptance.length > 0);
}

/** True when the Project has nothing running and nothing it may start. */
export function runDry(project: LoopProject): boolean {
  if (project.settings.paused) return false;
  if (project.tasks.some((task) => task.status === "running")) return false;
  // A parked plan's ready steps don't count: it is off the queue until it comes back.
  return nextReadyTask(project) === null && !project.plans.some((plan) => plan.status === "approved" && !plan.parked && nextReadyTaskIn(project, plan.id) !== null);
}

function stepCount(project: LoopProject, planId: string): number {
  return project.tasks.filter((task) => task.planId === planId && task.status === "ready" && !task.withdrawn).length;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The card to raise when the Project has run dry with drafts waiting, else null. Drafts in `skip` already have their own open card. */
export function momentumCard(project: LoopProject, skip: ReadonlySet<string> = new Set()): RaiseCardInput | null {
  if (!runDry(project)) return null;
  const drafts = waitingDrafts(project).filter((plan) => !skip.has(plan.id));
  if (drafts.length === 0) return null;
  const key = `${MOMENTUM_KEY}${drafts.map((plan) => plan.id).sort().join(",")}`;
  const first = drafts[0];
  const lines = drafts.map((plan, i) => `${i + 1}. ${plan.title} (${plural(stepCount(project, plan.id), "step")})`);
  const options = drafts.length === 1
    ? [
        { id: "start-all", label: "Start it", consequence: `"${first.title}" is approved and its first step starts on the next tick.` },
        { id: "later", label: "Not now", consequence: "Nothing starts. You'll be asked again when the drafts change." }
      ]
    : [
        { id: "start-all", label: `Start all ${drafts.length}, in this order`, consequence: "Every plan listed is approved; steps start on the next tick, one plan at a time where they touch the same part of the project." },
        { id: "start-first", label: "Start only the first", consequence: `"${first.title}" is approved; the others stay drafts.` },
        { id: "later", label: "Not now", consequence: "Nothing starts. You'll be asked again when the drafts change." }
      ];
  return {
    project: project.slug,
    taskId: null,
    kind: "needs-you",
    questionKey: key,
    title: drafts.length === 1 ? `Start "${first.title}"?` : `Start ${drafts.length} planned pieces of work in ${project.title}?`,
    body: [
      `Nothing is running in ${project.title} and nothing approved is left to start, so work has stopped. ${drafts.length === 1 ? "This plan is drafted and ready:" : "These plans are drafted and ready, in queue order:"}`,
      "",
      ...lines,
      ...drafts.flatMap((plan) => {
        const gaps = planGapLines(plan, project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn));
        return gaps.length > 0 && drafts.length > 1 ? ["", `${plan.title}:`, ...gaps.slice(1)] : gaps;
      })
    ].join("\n"),
    options,
    recommended: "start-all"
  };
}

/**
 * The "Start it?" card for one draft the operator asked for, raised as soon
 * as it is drafted. Null when the plan isn't a draft that Start could begin
 * (no ready step, a step without criteria, or hand-launched).
 */
export function askedCard(project: LoopProject, planId: string): RaiseCardInput | null {
  const plan = waitingDrafts(project).find((candidate) => candidate.id === planId);
  if (!plan) return null;
  const steps = project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn).sort((a, b) => a.order - b.order);
  const first = steps.find((task) => task.status === "ready") ?? steps[0];
  return {
    project: project.slug,
    taskId: null,
    kind: "needs-you",
    questionKey: `${ASKED_KEY}${plan.id}`,
    title: `Start "${plan.title}"?`,
    body: [`${plural(steps.length, "step")}. The first: ${first.title.replace(/[.]+$/, "")}.`, ...planGapLines(plan, steps)].join("\n"),
    options: [
      { id: "start-all", label: "Start it", consequence: `"${plan.title}" is approved and its first step starts on the next tick.` },
      { id: "later", label: "Not now", consequence: "Nothing starts. The plan waits as a draft in Plans." }
    ],
    recommended: "start-all"
  };
}

/** Open "Start it?" cards whose plan is no longer a draft (approved, dropped or finished by other means) or went on the back burner. */
export function staleAskedCards(file: CardsFile, project: LoopProject): DecisionCard[] {
  const drafts = new Set(project.plans.filter((plan) => plan.status === "draft" && !plan.parked).map((plan) => plan.id));
  return file.cards.filter((card) => card.project === project.slug && card.answer === null && card.questionKey.startsWith(ASKED_KEY) && !drafts.has(card.questionKey.slice(ASKED_KEY.length)));
}

/** Plans that have an open "Start it?" card of their own, so the run-dry card leaves them out. */
export function askedPlanIds(file: CardsFile, slug: string): Set<string> {
  return new Set(file.cards.filter((card) => card.project === slug && card.answer === null && card.questionKey.startsWith(ASKED_KEY)).map((card) => card.questionKey.slice(ASKED_KEY.length)));
}

/** Open momentum cards for this Project that no longer match its drafts. */
export function staleMomentumCards(file: CardsFile, project: LoopProject, currentKey: string | null): DecisionCard[] {
  return file.cards.filter((card) => card.project === project.slug && card.answer === null && card.questionKey.startsWith(MOMENTUM_KEY) && card.questionKey !== currentKey);
}

export function isMomentumCard(card: DecisionCard): boolean {
  return (card.questionKey.startsWith(MOMENTUM_KEY) || card.questionKey.startsWith(ASKED_KEY)) && !card.questionKey.includes(":closed:");
}

/** The plans a "Start it?" card would start, by id, as its key names them. Empty for any other card. */
export function momentumPlanIds(card: Pick<DecisionCard, "questionKey">): string[] {
  const prefix = card.questionKey.startsWith(ASKED_KEY) ? ASKED_KEY : card.questionKey.startsWith(MOMENTUM_KEY) ? MOMENTUM_KEY : null;
  return prefix ? [...new Set(card.questionKey.slice(prefix.length).split(",").filter(Boolean))] : [];
}

export interface MomentumApplied {
  approved: string[];
  /** Plans that couldn't be approved, with why (for example a step without criteria). */
  refused: { planId: string; reason: string }[];
}

/**
 * Carries out the operator's answer: approves the card's drafts that are
 * still drafts, in queue order. A plan approved, dropped or finished since
 * the card was raised is left as it is.
 */
export function applyMomentumAnswer(project: LoopProject, card: DecisionCard, now: Date): MomentumApplied {
  const result: MomentumApplied = { approved: [], refused: [] };
  const choice = card.answer?.optionId;
  if (choice !== "start-all" && choice !== "start-first") return result;
  const ids = new Set(momentumPlanIds(card));
  // A plan the card named that is gone can't start either; say so rather than leave the answer looking done.
  for (const id of ids) if (!project.plans.some((plan) => plan.id === id)) result.refused.push({ planId: id, reason: `Plan ${id} no longer exists.` });
  const listed = planQueue(project).filter((plan) => ids.has(plan.id) && plan.status === "draft");
  for (const plan of choice === "start-first" ? listed.slice(0, 1) : listed) {
    try {
      acceptLeftOut(setPlanStatus(project, plan.id, "approved", now), card.body);
      result.approved.push(plan.id);
    } catch (error) {
      result.refused.push({ planId: plan.id, reason: (error as Error).message });
    }
  }
  return result;
}
