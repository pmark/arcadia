// Read boundaries for the shared evidence and Focus display. The stored records
// and the mutation paths keep their own contracts.
import { existsSync } from "node:fs";
import { BOARD_SCHEMA, boardFile, readBoard, type BoardFile } from "./board.js";
import type { LoopStore } from "./store.js";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const string = (value: unknown) => typeof value === "string";
const rows = (value: unknown, valid: (entry: unknown) => boolean) => Array.isArray(value) && value.every(valid);
const optional = (value: unknown, valid: (entry: unknown) => boolean) => value == null || valid(value);

function parked(value: unknown, after: "plan" | "step"): boolean {
  if (!record(value) || !string(value.at) || !record(value.wake)) return false;
  const wake = value.wake;
  return wake.kind === "room" || wake.kind === "someday" ||
    (wake.kind === "date" && string(wake.on)) || (wake.kind === "after" && string(wake[after]));
}

function instructions(value: unknown): boolean {
  return rows(value, (line) => record(line) && string(line.text) && optional(line.link, string));
}

function attempt(value: unknown): boolean {
  return record(value) && string(value.startedAt) && rows(value.links, string) && optional(value.summary, string) &&
    optional(value.report, (report) => record(report) &&
    optional(report.checks, (checks) => rows(checks, (check) =>
      record(check) && string(check.criterion) && string(check.evidence))));
}

export function readWorkProject(store: LoopStore, slug: string) {
  const project = store.readProject(slug);
  if (!project) return null;
  if (project.slug !== slug || !string(project.title) || !record(project.startsByDay) || !string(project.settings.timeZone) ||
    !rows(project.plans, (plan) => record(plan) && string(plan.id) && string(plan.title) && string(plan.status) && string(plan.outcome) &&
      optional(plan.parked, (value) => parked(value, "plan"))) ||
    !rows(project.tasks, (task) => record(task) && string(task.id) && string(task.planId) &&
      string(task.title) && string(task.status) && rows(task.dependsOn, string) && rows(task.acceptance, string) &&
      rows(task.attempts, attempt) && optional(task.pendingMerges, (links) => rows(links, string)) &&
      optional(task.instructions, instructions) && optional(task.waitRevision, string) &&
      optional(task.waitScopeRevision, string))) throw new Error("Invalid project evidence");
  return project;
}

function boardStep(step: unknown): boolean {
  return record(step) && string(step.project) && string(step.code) && string(step.title) && string(step.group) && string(step.detail) &&
    (step.kind === "you" || step.kind === "agent" || step.kind === "agent-mac") &&
    optional(step.parked, (value) => parked(value, "step")) && optional(step.instructions, instructions) &&
    optional(step.checked, (checks) => rows(checks, Number.isInteger)) &&
    optional(step.taskId, string) && optional(step.planTask, string) && optional(step.doneAt, string) &&
    optional(step.live, (live) => record(live) && rows(live.prs, (pr) => record(pr) && string(pr.url))) &&
    optional(step.prs, (links) => rows(links, string)) && optional(step.acceptance, (criteria) => rows(criteria, string)) &&
    optional(step.waitRevision, string) && optional(step.waitScopeRevision, string);
}

export function readWorkBoard(stateDir: string): { board: BoardFile | null; unknown: boolean; damagedProjects: Set<string> } {
  const damagedProjects = new Set<string>();
  let unknown = false;
  const reject = (row: unknown, key: string) => {
    const slug = record(row) ? row[key] : null;
    if (typeof slug === "string" && slug) damagedProjects.add(slug);
    else unknown = true;
    return false;
  };
  try {
    const board = readBoard(stateDir);
    if (!board) return { board, unknown: existsSync(boardFile(stateDir)), damagedProjects };
    if (board.schema !== BOARD_SCHEMA || !string(board.title) || !Array.isArray(board.projects) || !Array.isArray(board.steps)) {
      return { board: null, unknown: true, damagedProjects };
    }
    const projects = board.projects.filter((entry) => (record(entry) && string(entry.slug) && string(entry.title) &&
      rows(entry.stand, string)) || reject(entry, "slug"));
    const steps = board.steps.filter((step) => boardStep(step) || reject(step, "project"));
    return { board: { ...board, projects, steps }, unknown, damagedProjects };
  } catch {
    return { board: null, unknown: true, damagedProjects };
  }
}
