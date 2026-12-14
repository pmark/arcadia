/**
 * The plan sheet's Revise editor, as plain data: a draft plan's "Done when"
 * and its steps, edited, reordered and withdrawn on the page, then sent whole
 * to the loop (LoopApi.revisePlan). Nothing here writes; Save does.
 */
import type { LoopPlan, LoopTask, PlanRevision } from "../contract/operator.ts";

export interface StepEdit {
  id: string;
  title: string;
  /** One criterion per line. */
  criteria: string;
  /** Marked to come out of the plan on Save; Put back undoes it before then. */
  withdrawn: boolean;
}

export interface PlanEdit {
  /** One "Done when" check per line. */
  acceptance: string;
  steps: StepEdit[];
}

/** Whether the app offers Revise: only a draft, and not one whose words live in a governed document. */
export function canRevise(plan: LoopPlan): boolean {
  return plan.status === "draft" && plan.source?.kind !== "governed-plan";
}

/** The editor's starting point: the plan as it stands, its live steps in order. */
export function editOf(plan: LoopPlan, tasks: readonly LoopTask[]): PlanEdit {
  const steps = tasks.filter((t) => t.planId === plan.id && !t.withdrawn).sort((a, b) => a.order - b.order);
  return {
    acceptance: (plan.acceptance ?? []).join("\n"),
    steps: steps.map((t) => ({ id: t.id, title: t.title, criteria: t.acceptance.join("\n"), withdrawn: false }))
  };
}

/** Moves one step a place up or down; the ends stay put. */
export function moveStep(edit: PlanEdit, id: string, to: "up" | "down"): PlanEdit {
  const steps = [...edit.steps];
  const at = steps.findIndex((s) => s.id === id);
  const other = to === "up" ? at - 1 : at + 1;
  if (at < 0 || other < 0 || other >= steps.length) return edit;
  [steps[at], steps[other]] = [steps[other], steps[at]];
  return { ...edit, steps };
}

export function changeStep(edit: PlanEdit, id: string, patch: Partial<Omit<StepEdit, "id">>): PlanEdit {
  return { ...edit, steps: edit.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** What Save sends: the checks, and the steps kept, in their new order. */
export function revisionOf(edit: PlanEdit): PlanRevision {
  return {
    acceptance: lines(edit.acceptance),
    steps: edit.steps.filter((s) => !s.withdrawn).map((s) => ({ id: s.id, title: s.title.trim(), acceptance: lines(s.criteria) }))
  };
}

/** True when Save would change something. */
export function changed(edit: PlanEdit, plan: LoopPlan, tasks: readonly LoopTask[]): boolean {
  return JSON.stringify(revisionOf(edit)) !== JSON.stringify(revisionOf(editOf(plan, tasks)));
}

/** The first thing on the page the loop would refuse, in words, or null. The loop checks again on Save. */
export function editProblem(edit: PlanEdit): string | null {
  const revision = revisionOf(edit);
  if (revision.acceptance.length === 0) return 'Keep at least one "Done when" check.';
  if (revision.steps.length === 0) return "Keep at least one step; to drop the whole plan, close it instead.";
  const at = revision.steps.findIndex((s) => !s.title);
  if (at >= 0) return `Step ${at + 1} needs a title.`;
  const bare = revision.steps.findIndex((s) => s.acceptance.length === 0);
  if (bare >= 0) return `Step ${bare + 1} needs at least one criterion.`;
  return null;
}
