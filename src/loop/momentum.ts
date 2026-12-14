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
 */
import type { RaiseCardInput } from "./cards.js";
import { nextReadyTask, nextReadyTaskIn, planQueue, setPlanStatus } from "./model.js";
import type { CardsFile } from "./store.js";
import type { DecisionCard, LoopPlan, LoopProject } from "./types.js";

export const MOMENTUM_KEY = "momentum:drafts:";
export const MOMENTUM_ENV = "ARCADIA_MOMENTUM";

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
  return nextReadyTask(project) === null && !project.plans.some((plan) => plan.status === "approved" && nextReadyTaskIn(project, plan.id) !== null);
}

function stepCount(project: LoopProject, planId: string): number {
  return project.tasks.filter((task) => task.planId === planId && task.status === "ready" && !task.withdrawn).length;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The card to raise when the Project has run dry with drafts waiting, else null. */
export function momentumCard(project: LoopProject): RaiseCardInput | null {
  if (!runDry(project)) return null;
  const drafts = waitingDrafts(project);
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
      ...lines
    ].join("\n"),
    options,
    recommended: "start-all"
  };
}

/** Open momentum cards for this Project that no longer match its drafts. */
export function staleMomentumCards(file: CardsFile, project: LoopProject, currentKey: string | null): DecisionCard[] {
  return file.cards.filter((card) => card.project === project.slug && card.answer === null && card.questionKey.startsWith(MOMENTUM_KEY) && card.questionKey !== currentKey);
}

export function isMomentumCard(card: DecisionCard): boolean {
  return card.questionKey.startsWith(MOMENTUM_KEY) && !card.questionKey.includes(":closed:");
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
  const ids = new Set(card.questionKey.slice(MOMENTUM_KEY.length).split(",").filter(Boolean));
  const listed = planQueue(project).filter((plan) => ids.has(plan.id) && plan.status === "draft");
  for (const plan of choice === "start-first" ? listed.slice(0, 1) : listed) {
    try {
      setPlanStatus(project, plan.id, "approved", now);
      result.approved.push(plan.id);
    } catch (error) {
      result.refused.push({ planId: plan.id, reason: (error as Error).message });
    }
  }
  return result;
}
