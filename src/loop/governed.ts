/**
 * The bridge from governed plan documents (docs/plans/<slug>.md, YAML front
 * matter with an `actions` list) into the loop.
 *
 * An import is idempotent and never approves anything. The plan arrives as a
 * loop draft, and the operator approves it in the loop. Re-importing updates
 * tasks that have not started and adds new Actions. Actions the operator owns
 * (responsibility: operator) are reported and left out, because the loop only
 * runs agent work.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { addPlan, addTask, requirePlan } from "./model.js";
import { inferPersona } from "./personas.js";
import type { LoopPlan, LoopProject, PersonaId, TaskStatus } from "./types.js";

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
}

export interface ImportReport {
  plan: LoopPlan;
  created: boolean;
  added: string[];
  updated: string[];
  /** Action ids left out, with why. */
  skipped: { id: string; reason: string }[];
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
  const report: Omit<ImportReport, "plan" | "created"> = { added: [], updated: [], skipped: [] };
  if (doc.status === "complete" || doc.status === "superseded") throw new Error(`Plan ${doc.slug} is ${doc.status}; there is nothing to run.`);

  let plan = project.plans.find((item) => item.source?.kind === "governed-plan" && item.source.slug === doc.slug);
  const created = plan === undefined;
  if (!plan) {
    plan = addPlan(project, { title: doc.title, outcome: doc.title, module: options.module ?? null }, now);
    plan.source = { kind: "governed-plan", path: relative, slug: doc.slug };
  }
  const planId = plan.id;

  // Pass 1: create or update tasks. Pass 2: wire dependencies, once every id has a task.
  const byAction = new Map<string, string>();
  for (const task of project.tasks.filter((item) => item.planId === planId && item.sourceId)) byAction.set(task.sourceId as string, task.id);

  for (const action of doc.actions) {
    const id = typeof action.id === "string" ? action.id : null;
    if (!id) continue;
    const title = typeof action.title === "string" ? action.title : id;
    const responsibility = typeof action.responsibility === "string" ? action.responsibility : "agent";
    if (responsibility === "operator") {
      report.skipped.push({ id, reason: "the operator owns it" });
      continue;
    }
    const status = taskStatus(typeof action.status === "string" ? action.status : "open");
    if (status === null) {
      report.skipped.push({ id, reason: `unknown status ${String(action.status)}` });
      continue;
    }
    const acceptance = strings(action.acceptance_criteria);
    if (acceptance.length === 0 && status === "ready") {
      report.skipped.push({ id, reason: "no acceptance criteria" });
      continue;
    }
    const persona = typeof action.role === "string" && ROLE_PERSONA[action.role] ? ROLE_PERSONA[action.role] : inferPersona(title, acceptance);
    const existingId = byAction.get(id);
    const existing = existingId ? project.tasks.find((task) => task.id === existingId) : undefined;
    if (existing) {
      if (existing.status === "running" || existing.status === "needs-you") continue;
      const changed = existing.title !== title || existing.acceptance.join("\n") !== acceptance.join("\n") || (status === "done" && existing.status !== "done");
      existing.title = title;
      existing.acceptance = acceptance.length > 0 ? acceptance : existing.acceptance;
      if (status !== "ready" || existing.status === "skipped") existing.status = status;
      existing.updatedAt = now.toISOString();
      if (changed) report.updated.push(id);
    } else {
      const task = addTask(project, { planId, title, acceptance: acceptance.length > 0 ? acceptance : [`Done as described: ${title}`], persona, sourceId: id }, now);
      task.status = status;
      byAction.set(id, task.id);
      report.added.push(id);
    }
  }

  for (const action of doc.actions) {
    const id = typeof action.id === "string" ? action.id : null;
    const taskId = id ? byAction.get(id) : undefined;
    const task = taskId ? project.tasks.find((item) => item.id === taskId) : undefined;
    if (!task || task.status === "running") continue;
    const deps = strings(action.depends_on);
    const resolved = deps.map((dep) => byAction.get(dep)).filter((dep): dep is string => dep !== undefined);
    const missing = deps.filter((dep) => !byAction.has(dep));
    task.dependsOn = resolved;
    // An Action whose dependency the loop cannot run waits for the operator rather than starting early.
    if (missing.length > 0 && task.status === "ready") {
      task.status = "skipped";
      report.skipped.push({ id: id as string, reason: `depends on ${missing.join(", ")}, which the loop does not run` });
    }
  }

  return { plan: requirePlan(project, planId), created, ...report };
}
