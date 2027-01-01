/**
 * Pure operations on a LoopProject. Nothing here touches disk or launches
 * anything; the store and the tick call these.
 */
import { randomBytes } from "node:crypto";
import { checksFor, closePlan, reportedChecks } from "./closeout.js";
import { inferPersona } from "./personas.js";
import { DEFAULT_SETTINGS, assertSlug } from "./store.js";
import {
  LOOP_SCHEMA,
  PERSONA_IDS,
  TASK_SIZES,
  parseTaskSize,
  type LoopModule,
  type LoopPlan,
  type LoopProject,
  type LoopProjectSettings,
  type LoopProposal,
  type LoopTask,
  type PersonaId,
  type StepInstruction,
  type TaskOwner,
  type TaskSize,
  type WorkReport
} from "./types.js";
import { parseStepInstructions, prepareInstruction } from "./instructions.js";

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(5).toString("hex")}`;
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
}

export interface NewProjectInput {
  slug: string;
  title: string;
  repoPath: string;
  memoryIndex?: string;
  settings?: Partial<LoopProjectSettings>;
}

export function createProject(input: NewProjectInput, now: Date = new Date()): LoopProject {
  const stamp = now.toISOString();
  return {
    schema: LOOP_SCHEMA,
    slug: assertSlug(input.slug),
    title: input.title.trim() || input.slug,
    repoPath: input.repoPath,
    memoryIndex: input.memoryIndex ?? "docs/INDEX.md",
    settings: { ...DEFAULT_SETTINGS, ...input.settings },
    modules: [],
    proposals: [],
    plans: [],
    tasks: [],
    startsByDay: {},
    createdAt: stamp,
    updatedAt: stamp
  };
}

export function isPersona(value: string): value is PersonaId {
  return (PERSONA_IDS as readonly string[]).includes(value);
}

/** Finds a module by id or by case-insensitive title; creates it when `create` is set. */
export function resolveModule(project: LoopProject, ref: string | null | undefined, create = false): LoopModule | null {
  if (ref === null || ref === undefined || ref.trim() === "") return null;
  const wanted = ref.trim();
  const found = project.modules.find((module) => module.id === wanted || module.title.toLowerCase() === wanted.toLowerCase());
  if (found) return found;
  if (!create) throw new Error(`No module "${wanted}" in project ${project.slug}.`);
  const id = slugify(wanted);
  if (project.modules.some((module) => module.id === id)) throw new Error(`Module id "${id}" already exists.`);
  const module: LoopModule = { id, title: wanted };
  project.modules.push(module);
  return module;
}

export function addProposal(project: LoopProject, input: { title: string; body?: string; module?: string | null }, now: Date = new Date()): LoopProposal {
  const module = resolveModule(project, input.module, true);
  const stamp = now.toISOString();
  const proposal: LoopProposal = {
    id: newId("prop"),
    moduleId: module?.id ?? null,
    title: requireText(input.title, "Proposal title"),
    body: input.body ?? "",
    status: "exploring",
    planId: null,
    createdAt: stamp,
    updatedAt: stamp
  };
  project.proposals.push(proposal);
  return proposal;
}

export function addPlan(
  project: LoopProject,
  input: { title: string; outcome: string; module?: string | null; priority?: number; proposalId?: string | null },
  now: Date = new Date()
): LoopPlan {
  const module = resolveModule(project, input.module, true);
  const stamp = now.toISOString();
  const plan: LoopPlan = {
    id: newId("plan"),
    moduleId: module?.id ?? null,
    title: requireText(input.title, "Plan title"),
    outcome: requireText(input.outcome, "Plan outcome"),
    status: "draft",
    proposalId: input.proposalId ?? null,
    priority: input.priority ?? 100,
    approvedAt: null,
    createdAt: stamp,
    updatedAt: stamp
  };
  project.plans.push(plan);
  return plan;
}

export interface PlanDraftInput {
  title: string;
  outcome: string;
  /** The plan's "Done when", one check per line. */
  acceptance: string[];
  /** size: the planner's proposed T-shirt size (types.ts TASK_SIZES); absent leaves the step unsized. */
  steps: { title: string; acceptance: string[]; persona?: PersonaId | null; size?: TaskSize | null; owner?: TaskOwner; instructions?: unknown }[];
  /** Steps run one after another (each waits on the one before) unless false. */
  inOrder?: boolean;
  module?: string | null;
  /** What the operator asked for that this plan doesn't deliver, one per line (notBuilt.ts). */
  leavesOut?: string[];
}

export const MAX_PLAN_STEPS = 12;
/** One cap set for every caller (the verb, the route, the CLI): titles, outcome, lines and counts. */
export const PLAN_LIMITS = { title: 200, outcome: 500, line: 300, checks: 6, criteria: 8 } as const;

/**
 * A whole draft plan in one go, as the coordinator writes it in the Project
 * conversation: outcome, "Done when" and its steps with their criteria.
 * It is a draft: nothing starts until the operator presses Start.
 */
export function draftPlan(project: LoopProject, input: PlanDraftInput, now: Date = new Date()): LoopPlan {
  // Callers outside TypeScript (routes, tools) may send any shape: refuse it in words, not with a TypeError.
  const isLines = (v: unknown) => Array.isArray(v) && v.every((line) => typeof line === "string");
  if (typeof input.title !== "string" || typeof input.outcome !== "string") throw new Error("A plan needs a title and an outcome, as text.");
  if (!isLines(input.acceptance)) throw new Error("\"Done when\" must be a list of lines.");
  if (input.leavesOut !== undefined && !isLines(input.leavesOut)) throw new Error("What the plan leaves out must be a list of lines.");
  if (!Array.isArray(input.steps) || !input.steps.every((step) => step && typeof step.title === "string" && isLines(step.acceptance)))
    throw new Error("Each step needs a title and a list of criteria.");
  const title = requireText(input.title, "Plan title");
  const acceptance = input.acceptance.map((line) => line.trim()).filter(Boolean);
  const long = (text: string, max: number, what: string) => {
    if (text.trim().length > max) throw new Error(`${what} is longer than ${max} characters; say it shorter.`);
  };
  long(title, PLAN_LIMITS.title, "The plan's title");
  long(input.outcome, PLAN_LIMITS.outcome, "The outcome");
  if (acceptance.length === 0) throw new Error("A plan needs at least one \"Done when\" check.");
  if (acceptance.length > PLAN_LIMITS.checks) throw new Error(`A plan holds at most ${PLAN_LIMITS.checks} "Done when" checks.`);
  acceptance.forEach((line) => long(line, PLAN_LIMITS.line, "A \"Done when\" check"));
  const leavesOut = (input.leavesOut ?? []).map((line) => line.trim()).filter(Boolean);
  if (leavesOut.length > PLAN_LIMITS.checks) throw new Error(`Name at most ${PLAN_LIMITS.checks} things the plan leaves out.`);
  leavesOut.forEach((line) => long(line, PLAN_LIMITS.line, "Something the plan leaves out"));
  if (input.steps.length === 0) throw new Error("A plan needs at least one step.");
  if (input.steps.length > MAX_PLAN_STEPS) throw new Error(`A plan holds at most ${MAX_PLAN_STEPS} steps; split it into two plans.`);
  input.steps.forEach((step, i) => {
    requireText(step.title, `Step ${i + 1} title`);
    if (step.persona && !isPersona(step.persona)) throw new Error(`Unknown persona "${String(step.persona)}" for step ${i + 1}.`);
    taskSize(step.size, `Step ${i + 1}'s size`);
    if (!step.acceptance.some((line) => line.trim())) throw new Error(`Step ${i + 1} ("${step.title.trim()}") needs at least one acceptance criterion.`);
    long(step.title, PLAN_LIMITS.title, `Step ${i + 1}'s title`);
    const criteria = step.acceptance.filter((line) => line.trim());
    if (criteria.length > PLAN_LIMITS.criteria) throw new Error(`Step ${i + 1} has more than ${PLAN_LIMITS.criteria} criteria; split it.`);
    criteria.forEach((line) => long(line, PLAN_LIMITS.line, `A criterion of step ${i + 1}`));
  });
  const open = project.plans.find((plan) => plan.status !== "done" && plan.title.trim().toLowerCase() === title.toLowerCase());
  // A draft with no steps yet (an idea just promoted) is filled in, not twinned: that is how a promoted plan gets its steps.
  const empty = open && open.status === "draft" && !project.tasks.some((task) => task.planId === open.id) ? open : null;
  if (open && !empty) throw new Error(`A plan called "${open.title}" is already here (${open.status}); change that one instead of making a second.`);
  const plan = empty ?? addPlan(project, { title, outcome: input.outcome, module: input.module ?? null }, now);
  if (empty) {
    if (!empty.outcome.trim()) empty.outcome = input.outcome;
    if (input.module && !empty.moduleId) empty.moduleId = resolveModule(project, input.module, true)?.id ?? null;
    empty.updatedAt = now.toISOString();
  }
  plan.acceptance = acceptance;
  // Left unsaid, an earlier save's gaps stay: only an explicit empty list clears them.
  if (leavesOut.length > 0) plan.leavesOut = leavesOut;
  else if (input.leavesOut) delete plan.leavesOut;
  plan.source ??= { kind: "coordinator" };
  let previous: LoopTask | null = null;
  for (const step of input.steps) {
    const task: LoopTask = addTask(project, {
      planId: plan.id,
      title: step.title,
      acceptance: step.acceptance,
      persona: step.persona ?? undefined,
      size: taskSize(step.size),
      dependsOn: input.inOrder === false || !previous ? [] : [previous.id],
      // An operator's step (savePlan.ts): no worker starts for it; it carries its instructions.
      ...(step.owner !== undefined ? { owner: step.owner } : {}),
      ...(step.instructions !== undefined ? { instructions: step.instructions } : {})
    }, now);
    previous = task;
  }
  return plan;
}

/**
 * The operator's revision of a draft plan, whole: its new "Done when" and its
 * steps in their new order, each with its title and criteria. A step left out
 * is withdrawn. Steps are named by id; no step is added here.
 */
export interface PlanRevisionInput {
  acceptance: string[];
  steps: { id: string; title: string; acceptance: string[] }[];
}

/**
 * Revises a draft plan in place: edits, reorders and withdraws its steps and
 * rewrites its "Done when", so a draft is corrected instead of closed and
 * drafted again. Only a draft: a started plan's steps may already be running.
 * A plan imported from a governed document is changed in that document.
 * Checks everything before changing anything. A plan whose steps ran one
 * after another still does, in the new order; otherwise each step keeps what
 * it waits on, and the new order may not put it before one of those.
 */
export function revisePlan(project: LoopProject, planId: string, input: PlanRevisionInput, now: Date = new Date()): LoopPlan {
  const plan = requirePlan(project, planId);
  if (plan.status !== "draft") throw new Error(`"${plan.title}" is ${plan.status}; only a draft plan's steps can be revised.`);
  if (plan.source?.kind === "governed-plan") throw new Error(`"${plan.title}" comes from ${plan.source.path}; change that document and import it again.`);
  const isLines = (v: unknown): v is string[] => Array.isArray(v) && v.every((line) => typeof line === "string");
  if (!isLines(input.acceptance)) throw new Error("\"Done when\" must be a list of lines.");
  if (!Array.isArray(input.steps) || !input.steps.every((step) => step && typeof step.id === "string" && typeof step.title === "string" && isLines(step.acceptance)))
    throw new Error("Each step needs its id, a title and a list of criteria.");
  const long = (text: string, max: number, what: string) => {
    if (text.length > max) throw new Error(`${what} is longer than ${max} characters; say it shorter.`);
  };
  const acceptance = input.acceptance.map((line) => line.trim()).filter(Boolean);
  if (acceptance.length === 0) throw new Error("A plan needs at least one \"Done when\" check.");
  if (acceptance.length > PLAN_LIMITS.checks) throw new Error(`A plan holds at most ${PLAN_LIMITS.checks} "Done when" checks.`);
  acceptance.forEach((line) => long(line, PLAN_LIMITS.line, "A \"Done when\" check"));

  const live = project.tasks.filter((task) => task.planId === plan.id && !task.withdrawn).sort((a, b) => a.order - b.order);
  if (input.steps.length === 0) throw new Error("A plan needs at least one step; to drop the whole plan, close it instead.");
  if (input.steps.length > MAX_PLAN_STEPS) throw new Error(`A plan holds at most ${MAX_PLAN_STEPS} steps; split it into two plans.`);
  const seen = new Set<string>();
  const kept = input.steps.map((step, i) => {
    const task = live.find((item) => item.id === step.id);
    if (!task) throw new Error(`Step ${step.id} isn't in "${plan.title}" any more; look again and revise it.`);
    if (seen.has(task.id)) throw new Error(`Step "${task.title}" is listed twice.`);
    seen.add(task.id);
    const title = requireText(step.title, `Step ${i + 1} title`);
    long(title, PLAN_LIMITS.title, `Step ${i + 1}'s title`);
    const criteria = step.acceptance.map((line) => line.trim()).filter(Boolean);
    if (criteria.length === 0) throw new Error(`Step ${i + 1} ("${title}") needs at least one acceptance criterion.`);
    if (criteria.length > PLAN_LIMITS.criteria) throw new Error(`Step ${i + 1} has more than ${PLAN_LIMITS.criteria} criteria; split it.`);
    criteria.forEach((line) => long(line, PLAN_LIMITS.line, `A criterion of step ${i + 1}`));
    const changed = title !== task.title || criteria.join("\n") !== task.acceptance.join("\n");
    if (changed && busy(task)) throw new Error(`Step "${task.title}" is ${task.status}; change it after its worker finishes.`);
    return { task, title, criteria, changed };
  });
  const dropped = live.filter((task) => !seen.has(task.id));
  const working = dropped.find(busy);
  if (working) throw new Error(`Step "${working.title}" is ${working.status}; it can't be withdrawn while its worker is on it.`);

  // One after another: each live step waits on exactly the one before. Such a plan is re-chained in the new order.
  const chained = live.every((task, i) => (i === 0 ? task.dependsOn.length === 0 : task.dependsOn.length === 1 && task.dependsOn[0] === live[i - 1].id));
  const order = kept.map(({ task }) => task.id);
  const waitsOn = new Map<string, string[]>();
  kept.forEach(({ task }, i) => {
    const deps = chained ? (i === 0 ? [] : [order[i - 1]]) : task.dependsOn.filter((dep) => !dropped.some((gone) => gone.id === dep));
    if (!chained) {
      const later = deps.find((dep) => order.indexOf(dep) > i);
      if (later) throw new Error(`Step "${task.title}" waits on "${kept[order.indexOf(later)].title}"; put it after that step.`);
    }
    waitsOn.set(task.id, deps);
  });

  const stamp = now.toISOString();
  plan.acceptance = acceptance;
  kept.forEach(({ task, title, criteria, changed }, i) => {
    const deps = waitsOn.get(task.id) ?? [];
    const moved = task.order !== i + 1 || deps.join(",") !== task.dependsOn.join(",");
    task.title = title;
    task.acceptance = criteria;
    task.order = i + 1;
    task.dependsOn = deps;
    if (changed || moved) task.updatedAt = stamp;
  });
  dropped.forEach((task, i) => {
    // Withdrawn like a step a governed document dropped: it never runs, and it no longer holds anything up.
    task.withdrawn = true;
    if (task.status === "ready" || task.status === "failed") task.status = "skipped";
    task.order = kept.length + i + 1;
    task.updatedAt = stamp;
  });
  plan.updatedAt = stamp;
  return plan;
}

const busy = (task: LoopTask) => task.status === "running" || task.status === "needs-you";

export function activeAgentTasks(project: LoopProject, planId: string): LoopTask[] {
  return project.tasks.filter((task) => task.planId === planId && !task.withdrawn && !isOperatorTask(task)
    && (task.status === "ready" || task.status === "running"));
}

/** Turns an exploring proposal into a draft plan. The plan still needs approval. */
export function promoteProposal(project: LoopProject, proposalId: string, input: { outcome?: string } = {}, now: Date = new Date()): LoopPlan {
  const proposal = project.proposals.find((item) => item.id === proposalId);
  if (!proposal) throw new Error(`No proposal ${proposalId}.`);
  if (proposal.status !== "exploring") throw new Error(`Proposal ${proposalId} is ${proposal.status}; only an exploring proposal can be promoted.`);
  const plan = addPlan(project, {
    title: proposal.title,
    outcome: input.outcome ?? (firstLine(proposal.body) || proposal.title),
    module: proposal.moduleId,
    proposalId: proposal.id
  }, now);
  proposal.status = "promoted";
  proposal.planId = plan.id;
  proposal.updatedAt = now.toISOString();
  return plan;
}

export function setPlanStatus(project: LoopProject, planId: string, status: LoopPlan["status"], now: Date = new Date()): LoopPlan {
  const plan = requirePlan(project, planId);
  // A parked plan keeps the state it was parked in until it comes back (planBurner.ts).
  if (plan.parked && status !== "done" && status !== plan.status) throw new Error(`"${plan.title}" is on the back burner. Bring it back first to change it.`);
  if (status === "done") {
    const active = activeAgentTasks(project, planId);
    if (active.length) {
      throw new Error(`Cannot mark "${plan.title}" done while these agent tasks are ready or running: ${active.map((task) => task.title).join(", ")}.`);
    }
  }
  if (status === "approved") {
    const tasks = project.tasks.filter((task) => task.planId === plan.id);
    if (tasks.length === 0) throw new Error(`Plan ${plan.id} has no tasks; add at least one before approving.`);
    const bare = tasks.find((task) => task.acceptance.length === 0);
    if (bare) throw new Error(`Task "${bare.title}" has no acceptance criteria; every task needs at least one before approval.`);
    // Resuming a paused plan keeps its first approval, so it keeps its place among equal priorities.
    plan.approvedAt = plan.status === "paused" && plan.approvedAt ? plan.approvedAt : now.toISOString();
  }
  plan.status = status;
  plan.updatedAt = now.toISOString();
  return plan;
}

export interface NewTaskInput {
  planId: string;
  title: string;
  acceptance: string[];
  persona?: PersonaId;
  dependsOn?: string[];
  sourceId?: string | null;
  /** The proposed T-shirt size; null or absent leaves the task unsized. */
  size?: TaskSize | null;
  /** "operator" makes it the operator's own step (types.ts LoopTask.owner); absent or "agent" is an agent's. */
  owner?: TaskOwner;
  /** An operator step's instructions (instructions.ts); required for one, refused on an agent's. */
  instructions?: unknown;
}

/** An operator step's checked instructions; at least one. */
export function operatorInstructions(value: unknown, title: string): StepInstruction[] {
  const instructions = parseStepInstructions(value, `"${title}"`);
  if (instructions.length === 0) throw new Error(`"${title}" is the operator's step; give it at least one instruction.`);
  return instructions.map(prepareInstruction);
}

/** The operator's own step: no worker ever starts for it. */
export function isOperatorTask(task: LoopTask | undefined): boolean {
  return task?.owner === "operator";
}

/** A size given as text (any case), or null for "unsized" (absent, empty, "none"); anything else is refused in words. */
export function taskSize(value: unknown, what = "Size"): TaskSize | null {
  if (value === null || value === undefined || (typeof value === "string" && /^(|none|unsized)$/i.test(value.trim()))) return null;
  const size = parseTaskSize(value);
  if (!size) throw new Error(`${what} must be one of ${TASK_SIZES.join(", ")}, or none.`);
  return size;
}

export function addTask(project: LoopProject, input: NewTaskInput, now: Date = new Date()): LoopTask {
  const plan = requirePlan(project, input.planId);
  for (const dep of input.dependsOn ?? []) {
    if (!project.tasks.some((task) => task.id === dep && task.planId === plan.id)) throw new Error(`Dependency ${dep} is not a task in plan ${plan.id}.`);
  }
  const siblings = project.tasks.filter((task) => task.planId === plan.id);
  const stamp = now.toISOString();
  const size = taskSize(input.size);
  if (input.owner !== undefined && input.owner !== "agent" && input.owner !== "operator") throw new Error(`A task's owner is agent or operator, not ${String(input.owner)}.`);
  const operator = input.owner === "operator";
  if (!operator && input.instructions !== undefined) throw new Error("Only the operator's own steps carry instructions; an agent's step has acceptance criteria.");
  const instructions = operator ? operatorInstructions(input.instructions, input.title.trim() || "This step") : undefined;
  const task: LoopTask = {
    id: newId("task"),
    planId: plan.id,
    title: requireText(input.title, "Task title"),
    acceptance: input.acceptance.map((line) => line.trim()).filter(Boolean),
    persona: input.persona ?? inferPersona(input.title, input.acceptance),
    status: "ready",
    dependsOn: input.dependsOn ?? [],
    order: siblings.reduce((max, task) => Math.max(max, task.order), 0) + 1,
    attempts: [],
    openCardId: null,
    askedKeys: [],
    pendingMerges: [],
    sourceId: input.sourceId ?? null,
    // Absent when unsized, so older readers and saved tasks look the same.
    ...(size ? { size } : {}),
    // Absent on an agent's step, likewise.
    ...(instructions ? { owner: "operator" as const, instructions, observeWait: true as const } : {}),
    createdAt: stamp,
    updatedAt: stamp
  };
  project.tasks.push(task);
  return task;
}

export interface QuickTask {
  plan: string | null;
  module: string | null;
  title: string;
  acceptance: string[];
  persona: PersonaId | null;
}

/**
 * Parses the one-line task form:
 *
 *   [module/][plan:] Title -- criterion one; criterion two @persona
 *
 * Examples:
 *   "Fix the export button -- CSV downloads in Safari"
 *   "billing/Invoices: Add PDF export -- PDF opens; totals match @ellis"
 *
 * Without a plan, the task goes to the project's inbox plan (created on demand).
 */
export function parseQuickTask(line: string): QuickTask {
  let text = line.trim();
  if (text === "") throw new Error("A task needs a title.");
  let persona: PersonaId | null = null;
  const personaMatch = /\s@([a-z]+)\s*$/i.exec(text);
  if (personaMatch) {
    const name = personaMatch[1].toLowerCase();
    if (!isPersona(name)) throw new Error(`Unknown persona @${name}. Use one of: ${PERSONA_IDS.join(", ")}.`);
    persona = name;
    text = text.slice(0, personaMatch.index).trim();
  }
  let acceptance: string[] = [];
  const split = text.indexOf(" -- ");
  if (split >= 0) {
    acceptance = text.slice(split + 4).split(";").map((item) => item.trim()).filter(Boolean);
    text = text.slice(0, split).trim();
  }
  let module: string | null = null;
  let plan: string | null = null;
  const prefix = /^([^:]{1,80}):\s+(.+)$/.exec(text);
  if (prefix) {
    const scope = prefix[1].trim();
    text = prefix[2].trim();
    const slash = scope.indexOf("/");
    if (slash >= 0) {
      module = scope.slice(0, slash).trim() || null;
      plan = scope.slice(slash + 1).trim() || null;
    } else {
      plan = scope;
    }
  }
  return { plan, module, title: text, acceptance, persona };
}

export const INBOX_PLAN_TITLE = "Inbox";

/**
 * Adds a one-line task. A named plan is found by id or title (created as a
 * draft if missing); otherwise the task goes to the Inbox plan. A task with no
 * acceptance criteria gets one derived from its title so it is never bare, and
 * the plan still needs approval before the loop picks it up.
 */
export function addQuickTask(project: LoopProject, line: string, now: Date = new Date()): { task: LoopTask; plan: LoopPlan; createdPlan: boolean } {
  const parsed = parseQuickTask(line);
  const planTitle = parsed.plan ?? INBOX_PLAN_TITLE;
  let plan = project.plans.find((item) => item.id === planTitle || item.title.toLowerCase() === planTitle.toLowerCase());
  let createdPlan = false;
  if (!plan) {
    plan = addPlan(project, {
      title: planTitle,
      outcome: planTitle === INBOX_PLAN_TITLE ? "Small one-off tasks added in one line." : planTitle,
      module: parsed.module
    }, now);
    createdPlan = true;
  }
  const acceptance = parsed.acceptance.length > 0 ? parsed.acceptance : [`Done as described: ${parsed.title}`];
  const task = addTask(project, { planId: plan.id, title: parsed.title, acceptance, persona: parsed.persona ?? undefined }, now);
  return { task, plan, createdPlan };
}

/** Work the operator starts one step at a time where it lives; never part of the plan queue. */
const ONE_STEP_SOURCES = new Set(["board", "pr-flow", "conversation"]);

/**
 * The project's plan queue, in the order Autopilot takes it: every plan not
 * done and not hand-launched, by priority, then when it was approved, then
 * when it was made. Drafts and paused plans hold their place but start nothing.
 * A parked plan (planBurner.ts) is out of the queue until it comes back.
 */
export function planQueue(project: LoopProject): LoopPlan[] {
  const made = new Map(project.plans.map((plan, i) => [plan, i]));
  return project.plans
    .filter((plan) => plan.status !== "done" && !plan.parked && !ONE_STEP_SOURCES.has(plan.source?.kind ?? ""))
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        // Same tie-break as nextReadyTask, so the queue shown is the order Autopilot takes.
        (a.approvedAt ?? "").localeCompare(b.approvedAt ?? "") ||
        a.createdAt.localeCompare(b.createdAt) ||
        (made.get(a) ?? 0) - (made.get(b) ?? 0)
    );
}

/**
 * Moves a plan one place up or down the queue (or past a named plan), or to the top. Priorities are
 * renumbered 1..n in the new order, so the order is exact and stable after.
 */
export function movePlan(project: LoopProject, planId: string, to: "up" | "down" | "top", now: Date = new Date(), past: string | null = null): LoopPlan[] {
  const plan = requirePlan(project, planId);
  if (plan.status === "done") throw new Error(`"${plan.title}" is done; only plans still to do are in the queue.`);
  if (ONE_STEP_SOURCES.has(plan.source?.kind ?? "")) throw new Error(`"${plan.title}" holds work you start one step at a time; it isn't in the queue.`);
  if (plan.parked) throw new Error(`"${plan.title}" is on the back burner, out of the queue. Bring it back first to move it.`);
  const queue = planQueue(project);
  const at = queue.indexOf(plan);
  queue.splice(at, 1);
  // "past": move just before (up) or just after (down) that plan, as a view showing part of the queue sees its neighbour.
  const other = past ? queue.findIndex((p) => p.id === past) : -1;
  if (past && other < 0) throw new Error(`Plan ${past} isn't in the queue.`);
  // A view that was behind would move the plan the wrong way: refuse, so it reads the queue again.
  if (other >= 0 && (to === "up" ? other >= at : other < at)) throw new Error("The queue changed since you looked; look again and move it.");
  const target = to === "top" ? 0 : other >= 0 ? (to === "up" ? other : other + 1) : to === "up" ? Math.max(0, at - 1) : Math.min(queue.length, at + 1);
  queue.splice(target, 0, plan);
  const stamp = now.toISOString();
  queue.forEach((p, i) => {
    if (p.priority !== i + 1) {
      p.priority = i + 1;
      p.updatedAt = stamp;
    }
  });
  return queue;
}

/** Pause: Autopilot starts no next step of this plan; a running step finishes. Start (Resume) undoes it. */
export function pausePlan(project: LoopProject, planId: string, now: Date = new Date()): LoopPlan {
  const plan = requirePlan(project, planId);
  if (ONE_STEP_SOURCES.has(plan.source?.kind ?? "")) throw new Error(`"${plan.title}" holds work you start one step at a time; there is nothing to pause.`);
  if (plan.status !== "approved") throw new Error(`"${plan.title}" is ${plan.status}; only a started plan can be paused.`);
  return setPlanStatus(project, planId, "paused", now);
}

/**
 * Another plan whose running step works the same part of the project, or null.
 * Two plans can run side by side only when each names a different module; a
 * plan with no module may touch anything, so it waits for every other plan
 * and every other plan waits for it. Steps within one plan, and work launched
 * by hand (board, PR flow, conversation), are never held back by this.
 * Without it, pressing Start on every plan sets several workers editing the
 * same files at once, and their pull requests collide.
 */
export function planInTheWay(project: LoopProject, plan: LoopPlan): LoopPlan | null {
  if (ONE_STEP_SOURCES.has(plan.source?.kind ?? "")) return null;
  for (const other of project.plans) {
    if (other.id === plan.id || ONE_STEP_SOURCES.has(other.source?.kind ?? "")) continue;
    if (plan.moduleId !== null && other.moduleId !== null && plan.moduleId !== other.moduleId) continue;
    if (project.tasks.some((task) => task.planId === other.id && task.status === "running")) return other;
  }
  return null;
}

/** The Project whose checkout this loop and its operator app run from. */
export function isSelfProject(project: Pick<LoopProject, "slug">, env = process.env): boolean {
  return project.slug === (env.ARCADIA_SELF_PROJECT?.trim() || "arcadia");
}

/** Only the loop host's own deploy steps require a hand launch. */
export function isHostDeployTask(project: LoopProject, task: LoopTask, env = process.env): boolean {
  return isSelfProject(project, env) && task.boardCode?.startsWith("DEPLOY-") === true;
}

/**
 * The next task the loop may start for this project: in an approved plan, in
 * plan priority then task order, status ready, all dependencies done.
 */
export function nextReadyTask(project: LoopProject, env = process.env): { plan: LoopPlan; task: LoopTask } | null {
  const plans = project.plans
    .filter((plan) => plan.status === "approved" && !plan.parked && !planInTheWay(project, plan))
    .sort((a, b) => a.priority - b.priority || (a.approvedAt ?? "").localeCompare(b.approvedAt ?? ""));
  for (const plan of plans) {
    const task = nextReadyTaskIn(project, plan.id, (item) => !item.scheduleId && !isHostDeployTask(project, item, env));
    if (task) return { plan, task };
  }
  return null;
}

/**
 * The first task of one plan a worker may start now: an agent's, ready, with
 * criteria, all dependencies done or skipped. An operator step is never one;
 * every step after an operator step still to do waits for it.
 */
export function nextReadyTaskIn(project: LoopProject, planId: string, eligible?: (task: LoopTask) => boolean): LoopTask | null {
  const plan = project.plans.find((item) => item.id === planId);
  const tasks = project.tasks.filter((task) => task.planId === planId).sort((a, b) => a.order - b.order);
  for (const task of tasks) {
    if (isOperatorTask(task)) {
      if (operatorStepOpen(task)) return null;
      continue;
    }
    if (task.status !== "ready" || task.onHold || task.acceptance.length === 0 || task.withdrawn) continue;
    if (eligible && !eligible(task)) continue;
    if (waitsForVisionProof(project, task, plan?.title)) continue;
    // A dependency the operator skipped no longer holds anything up: the plan moves on without it.
    const blocked = task.dependsOn.some((dep) => {
      const other = tasks.find((item) => item.id === dep);
      return !(isSettled(other) || other?.status === "skipped");
    });
    if (!blocked) return task;
  }
  return null;
}

/**
 * Why a hand launch can't start this task ahead of its own plan: the
 * dependencies in its plan that are not yet done (merged) or set aside,
 * explained, with a proposal to restructure. Null when nothing in its plan
 * holds it. A barrier is never skipped; work on other plans is unaffected.
 */
export function samePlanBarrier(project: LoopProject, task: LoopTask): string | null {
  const named = (dep: LoopTask) => dep.status === "done" ? `"${dep.title}" (its pull request isn't merged yet)` : `"${dep.title}"`;
  const waiting = task.dependsOn.flatMap((id) => {
    const dep = project.tasks.find((item) => item.id === id);
    if (isSettled(dep) || dep?.status === "skipped") return [];
    if (!dep) return [`a step that is no longer in the plan (${id})`];
    return [named(dep)];
  });
  // nextReadyTaskIn's order rule, inside an actual plan only: every step after an operator step still to do waits for it.
  const inPlan = Boolean(task.planId) && project.plans.some((plan) => plan.id === task.planId);
  for (const earlier of project.tasks.filter((item) => inPlan && item.planId === task.planId && item.id !== task.id && item.order < task.order && isOperatorTask(item) && operatorStepOpen(item))) {
    const words = named(earlier);
    if (!waiting.includes(words)) waiting.push(words);
  }
  if (waiting.length === 0) return null;
  const list = waiting.join(" and ");
  const them = waiting.length === 1 ? "it" : "them";
  return `"${task.title}" waits for ${list} in the same plan, so it doesn't start ahead of ${them}. ` +
    `Proposal: finish ${list} first, or restructure the plan so "${task.title}" no longer depends on ${them}. Work on other plans can still start.`;
}

/** An operator step still to do: not done, not set aside, not withdrawn. Steps after it wait. */
function operatorStepOpen(task: LoopTask): boolean {
  return task.status !== "done" && task.status !== "skipped" && !task.withdrawn;
}

/**
 * The operator steps whose turn has come: in an approved plan, still to do,
 * every dependency and every earlier step of the plan done (merged) or set
 * aside. These are the ones the Focus Board shows as the operator's.
 */
export function operatorStepsDue(project: LoopProject): { plan: LoopPlan; task: LoopTask }[] {
  const due: { plan: LoopPlan; task: LoopTask }[] = [];
  for (const plan of project.plans.filter((item) => item.status === "approved" && !item.parked)) {
    const tasks = project.tasks.filter((task) => task.planId === plan.id).sort((a, b) => a.order - b.order);
    const finished = (task: LoopTask | undefined) => isSettled(task) || task?.status === "skipped" || task?.withdrawn === true;
    tasks.forEach((task, index) => {
      if (!isOperatorTask(task) || task.status !== "ready" || task.withdrawn) return;
      if (!tasks.slice(0, index).every(finished)) return;
      if (!task.dependsOn.every((dep) => finished(tasks.find((item) => item.id === dep)))) return;
      due.push({ plan, task });
    });
  }
  return due;
}

/** What a task that holds others is going through, after its name. A ready one needs no more words. */
const HOLD_WORDS: Partial<Record<LoopTask["status"], string>> = {
  running: ", being worked on now",
  failed: ", which failed",
  "needs-you": ", which needs you",
  done: ", finished and waiting to be merged"
};

/** What a project with nothing it can start says instead. */
export const NOTHING_READY = "Nothing is ready to start.";

/** Each waiting agent task appears once per root cause, even across a fork and join. */
export function taskHolds(project: LoopProject, env = process.env): Map<string, { label: string; taskIds: Set<string> }> {
  const holds = new Map<string, { label: string; taskIds: Set<string> }>();
  for (const plan of project.plans) {
    if (plan.status !== "approved" || plan.parked) continue;
    const tasks = project.tasks
      .filter((t) => t.planId === plan.id && !t.withdrawn && !isSettled(t) && t.status !== "skipped")
      .sort((a, b) => a.order - b.order);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const conflict = planInTheWay(project, plan);
    const waits = new Map<LoopTask, LoopTask[]>();
    let operator: LoopTask | undefined;
    for (const task of tasks) {
      const deps = task.dependsOn.map((id) => byId.get(id)).filter((t) => t !== undefined);
      // A later step waits for the first open operator step, which itself waits for every earlier step.
      if (operator) deps.push(operator);
      else if (isOperatorTask(task)) {
        deps.push(...waits.keys());
        operator = task;
      }
      waits.set(task, deps);
    }
    for (const target of waits.keys()) {
      if (target.status !== "ready" || target.onHold || isOperatorTask(target) || !target.acceptance.length || isHostDeployTask(project, target, env)) continue;
      const seen = new Set<string>();
      const pending = [target];
      while (pending.length) {
        const task = pending.pop()!;
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        const deps = waits.get(task);
        if (task.status === "ready" && deps?.length) {
          pending.push(...deps);
          continue;
        }
        let key = task.id;
        let label = `“${task.title}”${HOLD_WORDS[task.status] ?? ""}`;
        if (isOperatorTask(task)) label = `your step “${task.title}”`;
        else if (task.onHold) label = `“${task.title}”, left for now as you chose`;
        else if (task.status === "ready" && isHostDeployTask(project, task, env)) label = `“${task.title}”, a deploy that is yours to launch`;
        else if (task.status === "ready" && conflict) {
          key = plan.id;
          if (seen.has(key)) continue;
          seen.add(key);
          label = `“${conflict.title}”, which works the same part of the project as “${plan.title}”`;
        }
        const hold = holds.get(key) ?? { label, taskIds: new Set<string>() };
        hold.taskIds.add(target.id);
        holds.set(key, hold);
      }
    }
  }
  return holds;
}

export function heldReason(project: LoopProject, env = process.env): string | null {
  const holds = taskHolds(project, env);
  if (!holds.size) return null;
  return [...holds.values()].sort((a, b) => b.taskIds.size - a.taskIds.size)
    .map(({ label, taskIds }) => `${taskIds.size} ${taskIds.size === 1 ? "task waits" : "tasks wait"} for ${label}.`).join(" ");
}

/** A final operator step can still be due when no agent work is waiting. */
export function operatorWaitReason(project: LoopProject): string | null {
  const [first] = operatorStepsDue(project);
  return first ? `Waiting for your step “${first.task.title}”.` : null;
}

/** Marks a plan done once every task in it is done or skipped. */
export function settlePlanIfComplete(project: LoopProject, planId: string, now: Date = new Date()): boolean {
  const plan = requirePlan(project, planId);
  if (plan.status !== "approved") return false;
  const tasks = project.tasks.filter((task) => task.planId === planId);
  if (tasks.length === 0 || !tasks.every((task) => isSettled(task) || task.status === "skipped")) return false;
  plan.status = "done";
  plan.updatedAt = now.toISOString();
  // Planned against actual, from the workers' reports; deferred ideas become proposals.
  if (!tasks.every((task) => task.scheduleId)) closePlan(project, plan, now);
  return true;
}

/** Done and, if the worker opened pull requests, all of them merged. */
export function isSettled(task: LoopTask | undefined): boolean {
  return task !== undefined && task.status === "done" && (task.pendingMerges ?? []).length === 0;
}

export function isVisionBoardProof(slug: string, planTitle: string | undefined, task: LoopTask): boolean {
  return slug === "arcadia" && planTitle === "Arcadia Vision Board · Nothing is lost" && /^M0\.6\s*·/.test(task.title);
}

export function allTaskChecksPassed(task: LoopTask, report?: WorkReport): boolean {
  return task.acceptance.length > 0 && checksFor(task.acceptance, reportedChecks(report))
    .every((check) => check.met === "yes" && check.evidence.trim().length > 0);
}

export function verifiedVisionProofAt(task: LoopTask): string | null {
  const attempt = task.attempts.at(-1);
  const verified = !task.withdrawn && isSettled(task) && attempt?.outcome === "done"
    && attempt.endedAt && Number.isFinite(Date.parse(attempt.endedAt)) && allTaskChecksPassed(task, attempt.report);
  return verified ? attempt.endedAt : null;
}

export function waitsForVisionProof(project: LoopProject, task: LoopTask, planTitle?: string): boolean {
  if (project.slug !== "arcadia" || task.dependsOn.length === 0) return false;
  const title = planTitle ?? project.plans.find((plan) => plan.id === task.planId)?.title;
  return project.tasks.some((dependency) => dependency.planId === task.planId && task.dependsOn.includes(dependency.id)
    && isVisionBoardProof(project.slug, title, dependency) && !verifiedVisionProofAt(dependency));
}

export function requirePlan(project: LoopProject, planId: string): LoopPlan {
  const plan = project.plans.find((item) => item.id === planId);
  if (!plan) throw new Error(`No plan ${planId} in project ${project.slug}.`);
  return plan;
}

export function requireTask(project: LoopProject, taskId: string): LoopTask {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in project ${project.slug}.`);
  return task;
}

function requireText(value: string, label: string): string {
  const text = value.trim();
  if (text === "") throw new Error(`${label} is required.`);
  return text;
}

function firstLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}
