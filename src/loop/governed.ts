/**
 * The bridge from governed plan documents (docs/plans/<slug>.md, YAML front
 * matter with an `actions` list) into the loop.
 *
 * An import is idempotent and never approves anything. The plan arrives as a
 * loop draft, and the operator approves it in the loop. Re-importing updates
 * tasks that have not started and adds new Actions. Actions the operator owns
 * (responsibility: operator) come in as operator steps: no worker starts for
 * them, they show on the Focus Board when their turn comes, and the agent
 * steps after them wait until the operator marks them done.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { addPlan, addTask, operatorInstructions, requirePlan } from "./model.js";
import { inferPersona } from "./personas.js";
import { parseTaskSize, type LoopPlan, type LoopProject, type PersonaId, type StepInstruction, type TaskStatus } from "./types.js";

/** Governed role ids (config/defaults/agent-roles.json) to personas. */
const ROLE_PERSONA: Record<string, PersonaId> = {
  lead: "rowan",
  planner: "ellis",
  "plan-critic": "nadia",
  implementer: "ellis",
  "code-reviewer": "sage",
  qa: "quinn",
  researcher: "mira"
};

interface GovernedAction {
  id?: unknown;
  title?: unknown;
  status?: unknown;
  responsibility?: unknown;
  role?: unknown;
  acceptance_criteria?: unknown;
  depends_on?: unknown;
  /** The planner's T-shirt size (XS, S, M, L, XL); optional. */
  size?: unknown;
  /** Operator Actions: what to do, each a line or { text, command?, link?, minutes?, check?, undo? } (instructions.ts). */
  instructions?: unknown;
  /** Operator Actions without instructions: the one thing to do next. */
  next_action?: unknown;
}

/**
 * An operator Action's instructions: its own list when it has one, else one
 * line from its next action (or title) that is checked against its criteria.
 */
function governedInstructions(action: GovernedAction, title: string, acceptance: string[]): StepInstruction[] {
  if (Array.isArray(action.instructions) && action.instructions.length > 0) return operatorInstructions(action.instructions, title);
  const text = typeof action.next_action === "string" && action.next_action.trim() !== "" ? action.next_action.trim() : title;
  const line: StepInstruction = { text };
  if (acceptance.length > 0) line.check = acceptance.join("; ").slice(0, 500);
  return [line];
}

export interface ImportReport {
  plan: LoopPlan;
  created: boolean;
  added: string[];
  updated: string[];
  /** Action ids left out, with why. */
  skipped: { id: string; reason: string }[];
  /** True when the import changed an approved or paused plan, which therefore went back to draft. */
  returnedToDraft: boolean;
}

export function readGovernedPlan(file: string): { slug: string; title: string; status: string; actions: GovernedAction[] } {
  const text = readFileSync(file, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) throw new Error(`${file} has no YAML front matter.`);
  const data = parse(match[1]) as Record<string, unknown> | null;
  if (!data || data.type !== "plan") throw new Error(`${file} is not a governed plan (type: plan).`);
  const slug = typeof data.slug === "string" ? data.slug : path.basename(file, ".md");
  const title = typeof data.milestone === "string" ? data.milestone : typeof data.title === "string" ? data.title : slug;
  const actions = Array.isArray(data.actions) ? (data.actions as GovernedAction[]) : [];
  return { slug, title, status: typeof data.status === "string" ? data.status : "draft", actions };
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim()) : [];
}

function taskStatus(status: string): TaskStatus | null {
  if (status === "done") return "done";
  if (status === "open") return "ready";
  if (status === "deferred" || status === "blocked") return "skipped";
  return null;
}

export function importGovernedPlan(project: LoopProject, file: string, options: { module?: string | null } = {}, now: Date = new Date()): ImportReport {
  const doc = readGovernedPlan(file);
  const relative = path.relative(project.repoPath, file) || file;
  const report: Omit<ImportReport, "plan" | "created" | "returnedToDraft"> = { added: [], updated: [], skipped: [] };
  if (doc.status === "complete" || doc.status === "superseded") throw new Error(`Plan ${doc.slug} is ${doc.status}; there is nothing to run.`);

  let plan = project.plans.find((item) => item.source?.kind === "governed-plan" && item.source.slug === doc.slug);
  const created = plan === undefined;
  if (!plan) {
    plan = addPlan(project, { title: doc.title, outcome: doc.title, module: options.module ?? null }, now);
    plan.source = { kind: "governed-plan", path: relative, slug: doc.slug };
  }
  const planId = plan.id;
  const before = snapshot(project, planId);
  const leftOut = new Set<string>();
  const seen = new Set<string>();

  // Pass 1: create or update tasks. Pass 2: wire dependencies, once every id has a task.
  const byAction = new Map<string, string>();
  for (const task of project.tasks.filter((item) => item.planId === planId && item.sourceId)) byAction.set(task.sourceId as string, task.id);

  for (const action of doc.actions) {
    const id = typeof action.id === "string" ? action.id : null;
    if (!id) continue;
    seen.add(id);
    const title = typeof action.title === "string" ? action.title : id;
    const responsibility = typeof action.responsibility === "string" ? action.responsibility : "agent";
    const operator = responsibility === "operator";
    const status = taskStatus(typeof action.status === "string" ? action.status : "open");
    if (status === null) {
      report.skipped.push({ id, reason: `unknown status ${String(action.status)}` });
      leftOut.add(id);
      continue;
    }
    let acceptance = strings(action.acceptance_criteria);
    // The operator's own step needs no worker's criteria to come in: "done" is their word.
    if (operator && acceptance.length === 0) acceptance = [`Done as described: ${title}`];
    let instructions: StepInstruction[] | undefined;
    try {
      instructions = operator ? governedInstructions(action, title, acceptance) : undefined;
    } catch (error) {
      throw new Error(`Action ${id}: ${(error as Error).message}`, { cause: error });
    }
    if (acceptance.length === 0 && status === "ready") {
      report.skipped.push({ id, reason: "no acceptance criteria" });
      leftOut.add(id);
      continue;
    }
    const persona = typeof action.role === "string" && ROLE_PERSONA[action.role] ? ROLE_PERSONA[action.role] : inferPersona(title, acceptance);
    // A size the document gets wrong is left out (the task stays unsized), never a reason to drop the Action.
    const size = parseTaskSize(action.size);
    const existingId = byAction.get(id);
    const existing = existingId ? project.tasks.find((task) => task.id === existingId) : undefined;
    if (existing) {
      existing.withdrawn = false;
      // The document proposes a size; one already set (the operator's change, say) is kept.
      if (size && !existing.size) existing.size = size;
      if (existing.status === "running" || existing.status === "needs-you") continue;
      const owned = (existing.owner === "operator") !== operator || JSON.stringify(existing.instructions ?? null) !== JSON.stringify(instructions ?? null);
      const changed = owned || existing.title !== title || existing.acceptance.join("\n") !== acceptance.join("\n") || (status === "done" && existing.status !== "done");
      existing.title = title;
      existing.acceptance = acceptance.length > 0 ? acceptance : existing.acceptance;
      // Who does it follows the document: an Action handed to the operator becomes their step, and back.
      if (operator && instructions) Object.assign(existing, { owner: "operator" as const, instructions });
      else {
        delete existing.owner;
        delete existing.instructions;
      }
      // A task the operator skipped stays skipped; only the document marking it done changes that.
      // A finished task stays finished.
      if (status !== "ready" && existing.status !== "done" && !(existing.status === "skipped" && status !== "done")) existing.status = status;
      existing.updatedAt = now.toISOString();
      if (changed) report.updated.push(id);
    } else {
      const task = addTask(project, { planId, title, acceptance: acceptance.length > 0 ? acceptance : [`Done as described: ${title}`], persona, sourceId: id, size, ...(operator ? { owner: "operator" as const, instructions } : {}) }, now);
      task.status = status;
      byAction.set(id, task.id);
      report.added.push(id);
    }
  }

  // A task whose Action is now left out, or gone from the document, must not run.
  for (const [actionId, taskId] of byAction) {
    if (seen.has(actionId) && !leftOut.has(actionId)) continue;
    const task = project.tasks.find((item) => item.id === taskId);
    if (task && task.status !== "done") {
      // Running or waiting tasks are marked too, so no retry or answer can re-queue them.
      task.withdrawn = true;
      if (task.status === "ready") task.status = "skipped";
      task.updatedAt = now.toISOString();
      if (!seen.has(actionId)) report.skipped.push({ id: actionId, reason: "no longer in the plan document" });
    }
    byAction.delete(actionId);
  }

  const depsOf = new Map<string, string[]>();
  for (const action of doc.actions) if (typeof action.id === "string") depsOf.set(action.id, strings(action.depends_on));
  for (const [actionId, taskId] of byAction) {
    const task = project.tasks.find((item) => item.id === taskId);
    if (task && (task.status === "ready" || task.status === "skipped")) task.dependsOn = (depsOf.get(actionId) ?? []).map((dep) => byAction.get(dep)).filter((dep): dep is string => dep !== undefined);
  }
  // An Action whose dependency the loop will not run is set aside rather than started early. Repeat until stable, so it cascades.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [actionId, taskId] of byAction) {
      const task = project.tasks.find((item) => item.id === taskId);
      if (!task || task.status !== "ready") continue;
      const blockers = (depsOf.get(actionId) ?? []).filter((dep) => {
        const depTaskId = byAction.get(dep);
        return depTaskId === undefined || project.tasks.find((item) => item.id === depTaskId)?.status === "skipped";
      });
      if (blockers.length > 0) {
        task.status = "skipped";
        report.skipped.push({ id: actionId, reason: `depends on ${blockers.join(", ")}, which the loop does not run` });
        changed = true;
      }
    }
  }

  // An import never approves: a plan it changed goes back to draft for the operator to approve again.
  const current = requirePlan(project, planId);
  const returnedToDraft = !created && current.status !== "draft" && current.status !== "done" && snapshot(project, planId) !== before;
  if (returnedToDraft) {
    current.status = "draft";
    current.updatedAt = now.toISOString();
  }

  return { plan: requirePlan(project, planId), created, returnedToDraft, ...report };
}

/** What the operator approved: every task's title, criteria, persona, status and dependencies. */
function snapshot(project: LoopProject, planId: string): string {
  return JSON.stringify(project.tasks.filter((task) => task.planId === planId).map((task) => [task.id, task.title, task.acceptance, task.persona, task.status, task.dependsOn, task.withdrawn === true, task.owner ?? "agent", task.instructions ?? null]));
}
