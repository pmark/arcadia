/**
 * Saves a plan from any chat and puts it where the operator said, in one
 * write: as a draft, queued, first in the queue, or on the back burner with
 * its way back (planBurner.ts). The plan may mix agents' steps with the
 * operator's own steps (types.ts LoopTask.owner).
 *
 * - One write: the store applies the whole change under its lock and writes
 *   only when nothing threw (store.ts updateProject), so a refusal anywhere
 *   saves nothing. Each refusal says what is missing.
 * - Queueing is the operator's act: it needs the operator's own words,
 *   quoted with the request. Without them the plan is saved as a draft and
 *   the reply says why. The words are kept on the plan (operatorWords).
 * - One plan per title: saving a title that exists fills in that draft
 *   (its steps replaced, if none of them ran), or is refused when the plan
 *   is queued, paused, done, or comes from somewhere else.
 *
 * Pure: no files, no Node. The loop's store calls it under its lock.
 */
import { bringBackPlan, parkPlan, readPlanWake } from "./planBurner.js";
import { draftPlan, movePlan, resolveModule, setPlanStatus, type PlanDraftInput } from "./model.js";
import { planGapLines } from "./notBuilt.js";
import { missingDetails } from "./instructions.js";
import type { LoopPlan, LoopProject, LoopTask } from "./types.js";

/** The operator's zone: replies give every time in Pacific. */
export const REPLY_TIME_ZONE = "America/Los_Angeles";

export const PLACEMENTS = ["draft", "queued", "first", "back-burner"] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** Longest quote of the operator's words kept on a plan. */
export const MAX_OPERATOR_WORDS = 1000;

export interface SavePlanInput {
  /** The plan as JSON: {title, outcome, acceptance (or doneWhen), steps: [{title, acceptance, owner?, persona?, size?, instructions?}], inOrder?, module?, leavesOut?}. */
  plan: unknown;
  /** Where it goes: {to: draft | queued | first | back-burner, wake? (back burner), comesBackAs?: draft | queued, why?}. */
  place: unknown;
  /** The operator's own words asking for it, quoted with the request. Needed to queue it. */
  operatorWords?: string | null;
}

export interface SavedStep {
  missing?: string[];
  id: string;
  order: number;
  title: string;
  owner: "agent" | "operator";
  /** The agent's persona; null on the operator's own step. */
  persona: string | null;
}

export interface SavePlanResult {
  plan: LoopPlan;
  /** A new plan, or the existing draft of that title filled in. */
  created: boolean;
  placement: Placement;
  /** Why it was saved as a draft instead of queued; null when it went where asked. */
  heldAsDraft: string | null;
  steps: { agent: SavedStep[]; operator: SavedStep[] };
  savedAt: string;
}

const HAND_LAUNCHED = new Set(["board", "pr-flow", "conversation"]);

const WHERE = `Say where it goes: ${PLACEMENTS.join(", ")}.`;

const STATUS_WORDS: Record<LoopPlan["status"], string> = { draft: "a draft", approved: "queued", paused: "paused", done: "done" };

function readPlace(place: unknown, timeZone: string): { to: Placement; wake?: unknown; comesBackAs: "draft" | "queued"; why?: string } {
  if (typeof place === "string") place = { to: place };
  if (typeof place !== "object" || place === null) throw new Error(WHERE);
  const p = place as Record<string, unknown>;
  const to = typeof p.to === "string" ? p.to.trim().toLowerCase() : "";
  if (!(PLACEMENTS as readonly string[]).includes(to)) throw new Error(WHERE);
  if (p.comesBackAs !== undefined && p.comesBackAs !== "draft" && p.comesBackAs !== "queued") throw new Error("A plan on the back burner comes back as draft or queued.");
  if (to !== "back-burner" && (p.wake !== undefined || p.comesBackAs !== undefined)) throw new Error("A way back and comesBackAs are for the back burner only.");
  if (to === "back-burner") {
    if (p.wake === undefined) throw new Error("The back burner needs its way back. Choose how it comes back: on a date (and time), after another plan, when there's room, or someday.");
    const read = readPlanWake(p.wake, timeZone);
    if ("refusal" in read) throw new Error(read.refusal);
  }
  if (p.why !== undefined && typeof p.why !== "string") throw new Error("Why it's on the back burner is one line of text.");
  return { to: to as Placement, wake: p.wake, comesBackAs: p.comesBackAs === "queued" ? "queued" : "draft", why: p.why };
}

/** The plan JSON, made into a draft input: the operator's steps get a criterion from their title when they have none. */
function readPlan(raw: unknown): PlanDraftInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("The plan must be a JSON object with a title, an outcome, \"Done when\" checks and steps.");
  const r = raw as Record<string, unknown>;
  if (typeof r.title !== "string" || !r.title.trim()) throw new Error("The plan needs a title.");
  if (typeof r.outcome !== "string" || !r.outcome.trim()) throw new Error("The plan needs an outcome: what it is for, in a line.");
  const acceptance = r.acceptance ?? r.doneWhen;
  if (acceptance === undefined) throw new Error("The plan needs its \"Done when\" checks (acceptance), one line each.");
  if (!Array.isArray(r.steps) || r.steps.length === 0) throw new Error("The plan needs at least one step.");
  const steps = r.steps.map((step: unknown, i) => {
    if (typeof step !== "object" || step === null) throw new Error(`Step ${i + 1} must be an object with a title.`);
    const s = step as Record<string, unknown>;
    if (typeof s.title !== "string" || !s.title.trim()) throw new Error(`Step ${i + 1} needs a title.`);
    const owner = s.owner ?? "agent";
    if (owner !== "agent" && owner !== "operator") throw new Error(`Step ${i + 1} ("${s.title.trim()}") is owned by agent or operator, not ${String(owner)}.`);
    if (owner === "agent" && s.instructions !== undefined) throw new Error(`Step ${i + 1} ("${s.title.trim()}") is an agent's step; it takes acceptance criteria, not instructions. Mark it owner "operator" if it is the operator's.`);
    let criteria = s.acceptance ?? [];
    if (owner === "operator" && Array.isArray(criteria) && !criteria.some((line) => typeof line === "string" && line.trim())) criteria = [`Done: ${s.title.trim()}`];
    return {
      title: s.title,
      acceptance: criteria as string[],
      persona: (s.persona ?? null) as PlanDraftInput["steps"][number]["persona"],
      size: (s.size ?? null) as PlanDraftInput["steps"][number]["size"],
      ...(owner === "operator" ? { owner: "operator" as const, instructions: s.instructions } : {})
    };
  });
  if (r.inOrder !== undefined && typeof r.inOrder !== "boolean") throw new Error("inOrder is true or false.");
  if (r.module !== undefined && r.module !== null && typeof r.module !== "string") throw new Error("module is the name of a part of the project.");
  return { title: r.title, outcome: r.outcome, acceptance: acceptance as string[], steps, inOrder: r.inOrder, module: r.module ?? null, ...(r.leavesOut === undefined ? {} : { leavesOut: r.leavesOut as string[] }) };
}

/**
 * The existing plan of this title, made ready to fill in again (its steps
 * removed), or null when there is none. Throws when it can't be updated.
 */
function clearSameTitle(project: LoopProject, title: string): LoopPlan | null {
  const wanted = title.trim().toLowerCase();
  const same = project.plans.filter((plan) => plan.title.trim().toLowerCase() === wanted);
  if (same.length === 0) return null;
  const open = same.find((plan) => plan.status !== "done") ?? same[0];
  if (open.status !== "draft") throw new Error(`A plan called "${open.title}" is already here (${STATUS_WORDS[open.status]}); only a draft is updated by saving it again. Change that one in Operator, or give this plan a new title.`);
  if (open.source?.kind === "governed-plan") throw new Error(`"${open.title}" comes from ${open.source.path}; change that document and import it again, or give this plan a new title.`);
  if (HAND_LAUNCHED.has(open.source?.kind ?? "")) throw new Error(`"${open.title}" holds work started one step at a time; give this plan a new title.`);
  const steps = project.tasks.filter((task) => task.planId === open.id);
  const ran = steps.find((task) => task.attempts.length > 0 || task.status !== "ready");
  if (ran) throw new Error(`The draft "${open.title}" has a step that already ran or was marked done ("${ran.title}"); change it in Operator, or give this plan a new title.`);
  project.tasks = project.tasks.filter((task) => task.planId !== open.id);
  return open;
}

/** A blank opening can still carry a real destination or estimate. Keep it.
 * Non-text values and malformed lists still go through normal validation. */
function missingAction(line: unknown): boolean {
  const action = typeof line === "object" && line !== null ? (line as { text?: unknown }).text : line;
  return action == null || (typeof action === "string" && !action.trim());
}

/** Prepare before any step becomes due, inside the same save. Missing details
 * are feedback to the author, never new acceptance checks or a new card. */
function savedStep(task: LoopTask, later: boolean, supplied: boolean): SavedStep {
  const { id, order, title } = task;
  if (task.owner !== "operator") return { id, order, title, owner: "agent", persona: task.persona };
  const missing = missingDetails(task.instructions ?? [], later, supplied);
  return { id, order, title, owner: "operator", persona: null, ...(missing.length ? { missing } : {}) };
}

/**
 * Saves the plan and places it. Mutates the project; throws (in words) on
 * anything missing or wrong, leaving the caller to write nothing.
 */
export function savePlan(project: LoopProject, input: SavePlanInput, now: Date): SavePlanResult {
  const place = readPlace(input.place, project.settings.timeZone);
  const draft = readPlan(input.plan);
  if (input.operatorWords !== undefined && input.operatorWords !== null && typeof input.operatorWords !== "string") throw new Error("The operator's words are text, quoted as they said them.");
  const words = input.operatorWords?.replace(/\s+/g, " ").trim() ?? "";
  if (words.length > MAX_OPERATOR_WORDS) throw new Error(`Quote at most ${MAX_OPERATOR_WORDS} characters of the operator's words: the part that asks for this plan.`);

  const existing = clearSameTitle(project, draft.title);
  const missingActions = new Set<number>();
  const steps = draft.steps.map((step, i) => {
    if (step.owner !== "operator") return step;
    const parts = step.instructions ?? [];
    if (!Array.isArray(parts) || !missingAction(parts[0])) return step;
    missingActions.add(i);
    const first = typeof parts[0] === "object" ? { ...parts[0], text: step.title } : step.title;
    return { ...step, instructions: [first, ...parts.slice(1)] };
  });
  const plan = draftPlan(project, { ...draft, steps }, now);
  if (existing) {
    // draftPlan keeps a filled-in draft's outcome and part; this save replaces them.
    plan.outcome = draft.outcome.trim();
    if (draft.module) plan.moduleId = resolveModule(project, draft.module, true)?.id ?? null;
  }

  const wantsQueue = place.to === "queued" || place.to === "first" || (place.to === "back-burner" && place.comesBackAs === "queued");
  const heldAsDraft = wantsQueue && !words ? "Queueing needs the operator's own words, quoted with the request; it was saved as a draft." : null;
  if (plan.parked) bringBackPlan(plan, now);
  if (wantsQueue && words) {
    setPlanStatus(project, plan.id, "approved", now);
    plan.operatorWords = { text: words, at: now.toISOString() };
    if (place.to === "first") movePlan(project, plan.id, "top", now);
  }
  if (place.to === "back-burner") parkPlan(project, plan, place.wake, place.why, "operator", now);

  const tasks = project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn).sort((a, b) => a.order - b.order)
    .map((task, i) => savedStep(task, i + 1 < steps.length, !missingActions.has(i)));
  return {
    plan,
    created: !existing,
    placement: place.to,
    heldAsDraft,
    steps: { agent: tasks.filter((step) => step.owner === "agent"), operator: tasks.filter((step) => step.owner === "operator") },
    savedAt: now.toISOString()
  };
}

/** "Wed, Dec 16, 2026, 3:05 PM PST": an exact time in Pacific. */
export function pacificTime(at: string | Date): string {
  return new Date(at).toLocaleString("en-US", { timeZone: REPLY_TIME_ZONE, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

/** How a parked plan comes back, with a date given exactly in Pacific. */
function wayBack(project: LoopProject, plan: LoopPlan): string {
  const wake = plan.parked!.wake;
  switch (wake.kind) {
    case "date":
      return `at ${pacificTime(wake.on)}`;
    case "after":
      return `after "${project.plans.find((other) => other.id === wake.plan)?.title ?? wake.plan}" is done`;
    case "room":
      return "when the project is quiet";
    case "someday":
      return "someday";
  }
}

/**
 * The reply read back to the chat: what was saved, where it went, its link,
 * its steps by owner, and its exact time in Pacific.
 */
export function savePlanReply(project: LoopProject, result: SavePlanResult, link: string | null): string[] {
  const { plan } = result;
  const where = plan.parked
    ? `on the back burner (${STATUS_WORDS[plan.status]})`
    : plan.status === "approved"
      ? result.placement === "first" ? "as queued, first in line" : "as queued"
      : "as a draft";
  const back = !plan.parked
    ? []
    : plan.parked.wake.kind === "someday"
      ? [`It stays there until it is brought back by hand (someday), as ${STATUS_WORDS[plan.status]}.`]
      : [`It comes back ${wayBack(project, plan)}, as ${STATUS_WORDS[plan.status]}, and pings once when it does.`];
  const list = (steps: SavedStep[]) => steps.map((step) => `  ${step.order}. ${step.title}${step.persona ? ` (${step.persona})` : ""}`);
  return [
    `${result.created ? "Saved" : "Updated"} "${plan.title}" in ${project.title} ${where}.`,
    `Link: ${link ?? `#/p/${encodeURIComponent(project.slug)}/plan/${encodeURIComponent(plan.id)} (no app address is set, so this is the path in Operator)`}`,
    `Agents' steps (${result.steps.agent.length}):`,
    ...(result.steps.agent.length ? list(result.steps.agent) : ["  none"]),
    `Your steps (${result.steps.operator.length}):`,
    ...(result.steps.operator.length ? list(result.steps.operator) : ["  none"]),
    ...result.steps.operator.flatMap((step) => step.missing ? [`  “${step.title}” is missing ${step.missing.join(", ")}.`] : []),
    ...planGapLines(plan, project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn)).filter(Boolean),
    `Saved at ${pacificTime(result.savedAt)}.`,
    ...back,
    ...(result.heldAsDraft ? [result.heldAsDraft] : [])
  ];
}
