// Read boundaries for the shared evidence and Focus display. The stored records
// and the mutation paths keep their own contracts.
import { existsSync } from "node:fs";
import { BOARD_SCHEMA, boardFile, readBoard, type BoardFile } from "./board.js";
import { withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";
import { trackBoardWaitContinuity } from "./waitContinuity.js";

export const PROJECT_UNAVAILABLE = "Project unavailable because saved work could not be read.";
export const FOCUS_UNAVAILABLE = "Focus is unavailable because its saved board could not be read.";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const string = (value: unknown) => typeof value === "string";
const rows = (value: unknown, valid: (entry: unknown) => boolean) => Array.isArray(value) && value.every(valid);
const optional = (value: unknown, valid: (entry: unknown) => boolean) => value == null || valid(value);
const projectSlug = (value: unknown) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value);
const planStatuses = new Set(["draft", "approved", "paused", "done"]);
const taskStatuses = new Set(["ready", "running", "needs-you", "done", "failed", "skipped"]);

const replyWait = (value: unknown) => optional(value, (waiting) => record(waiting) && string(waiting.who) && Number.isInteger(waiting.part));

function parked(value: unknown, after: "plan" | "step"): boolean {
  if (!record(value) || !string(value.at) || !optional(value.why, string) || !record(value.wake)) return false;
  if (!replyWait(value.waitingOn)) return false;
  const wake = value.wake;
  return wake.kind === "room" || wake.kind === "someday" ||
    (wake.kind === "date" && string(wake.on)) || (wake.kind === "after" && string(wake[after]));
}

function instructions(value: unknown): boolean {
  return rows(value, (line) => record(line) && string(line.text) && optional(line.link, string) &&
    optional(line.recommendation, string) && optional(line.reason, string) &&
    optional(line.command, string) && optional(line.check, string) && optional(line.undo, string) &&
    optional(line.minutes, Number.isFinite) &&
    optional(line.message, (message) => record(message) && string(message.to) && string(message.body)));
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
  // Older records can omit optional wait fields and counters.
  if (project.startsByDay === undefined) project.startsByDay = {};
  if (project.slug !== slug || !string(project.title) || !record(project.startsByDay) || !string(project.settings.timeZone) ||
    !rows(project.proposals, (proposal) => record(proposal) && string(proposal.status)) ||
    !rows(project.plans, (plan) => record(plan) && string(plan.id) && string(plan.title) && typeof plan.status === "string" &&
      planStatuses.has(plan.status) && string(plan.outcome) &&
      optional(plan.parked, (value) => parked(value, "plan"))) ||
    !rows(project.tasks, (task) => record(task) && string(task.id) && string(task.planId) &&
      string(task.title) && typeof task.status === "string" && taskStatuses.has(task.status) && Number.isFinite(task.order) &&
      rows(task.dependsOn, string) && rows(task.acceptance, string) &&
      rows(task.attempts, attempt) && optional(task.pendingMerges, (links) => rows(links, string)) &&
      optional(task.instructions, instructions) && optional(task.waitRevision, string) &&
      optional(task.waitScopeRevision, string))) throw new Error("Invalid project evidence");
  return project;
}

function boardStep(step: unknown): boolean {
  return record(step) && projectSlug(step.project) && string(step.code) && string(step.title) && string(step.group) && string(step.detail) &&
    (step.kind === "you" || step.kind === "agent" || step.kind === "agent-mac") &&
    optional(step.parked, (value) => parked(value, "step")) && optional(step.cameBack, (back) => record(back) && replyWait(back.waitingOn)) && optional(step.instructions, instructions) &&
    optional(step.checked, (checks) => rows(checks, Number.isInteger)) &&
    optional(step.taskId, string) && optional(step.planTask, string) && optional(step.doneAt, string) &&
    optional(step.own, (own) => own === true) &&
    optional(step.live, (live) => record(live) && rows(live.prs, (pr) => record(pr) && string(pr.url) && optional(pr.title, string))) &&
    optional(step.deploys, (deploys) => rows(deploys, (deploy) => record(deploy) && string(deploy.taskId) &&
      string(deploy.title) && string(deploy.ship) && rows(deploy.prs, string))) &&
    optional(step.prs, (links) => rows(links, string)) && optional(step.acceptance, (criteria) => rows(criteria, string)) &&
    optional(step.waitRevision, string) && optional(step.waitScopeRevision, string) &&
    optional(step.customerHarm, string) && optional(step.waitingCost, string) && optional(step.impactAt, string);
}

function workBoard(stateDir: string, writing = false) {
  const damagedProjects = new Set<string>();
  let unknown = false;
  const reject = (row: unknown, key: string) => {
    const slug = record(row) ? row[key] : null;
    if (typeof slug === "string" && projectSlug(slug)) damagedProjects.add(slug);
    else unknown = true;
    return false;
  };
  try {
    const board = readBoard(stateDir);
    if (!board) return { stored: null, board, unknown: existsSync(boardFile(stateDir)), damagedProjects };
    if (board.schema !== BOARD_SCHEMA || !string(board.title) || !Array.isArray(board.projects) || !Array.isArray(board.steps)) {
      if (writing) throw new TypeError(FOCUS_UNAVAILABLE);
      return { stored: null, board: null, unknown: true, damagedProjects };
    }
    const projects = board.projects.filter((entry) => (record(entry) && projectSlug(entry.slug) && string(entry.title) &&
      optional(entry.goal, string) && optional(entry.repo, string) &&
      (entry.stand === undefined || rows(entry.stand, string))) || reject(entry, "slug"))
      
      // The same row, not a copy, so what a refresh writes on it is saved.
      .map((entry) => entry.stand === undefined ? Object.assign(entry, { stand: [] }) : entry);
    const steps = board.steps.filter((step) => boardStep(step) || reject(step, "project"));
    return { stored: board, board: { ...board, projects, steps }, unknown, damagedProjects };
  } catch (error) {
    if (writing) {
      if (error instanceof SyntaxError) throw new SyntaxError(FOCUS_UNAVAILABLE, { cause: error });
      throw error;
    }
    return { stored: null, board: null, unknown: true, damagedProjects };
  }
}

export function readWorkBoard(stateDir: string): Omit<ReturnType<typeof workBoard>, "stored"> {
  const { board, unknown, damagedProjects } = workBoard(stateDir);
  return { board, unknown, damagedProjects };
}

/** Whether a Project has this Focus Board step, for a draft kept beside it (drafts.ts). An unreadable board has none. */
export function boardStepKnown(stateDir: string): (slug: string, code: string) => boolean {
  return (slug, code) => readWorkBoard(stateDir).board?.steps.some((step) => step.code === code && step.project === slug) ?? false;
}

type BoardUpdate<T> = (board: BoardFile, excluded: ReadonlySet<string>, reserved: { codes: Set<string>; tasks: Set<string>; unknownCode: boolean }, exists: boolean) =>
  { changed: boolean; result: T };

/** The rows an update may touch, and the codes and tasks that unverified rows hold. */
function verifiedRows(read: ReturnType<typeof workBoard>, damaged: ReadonlySet<string>, now: Date) {
  const excluded = new Set([...damaged, ...read.damagedProjects]);
  const stored = read.stored ?? {
    schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: now.toISOString()
  };
  const board = {
    ...stored,
    projects: (read.board?.projects ?? []).filter((project) => !excluded.has(project.slug)),
    steps: (read.board?.steps ?? []).filter((step) => !excluded.has(step.project))
  };
  const reserved = { codes: new Set<string>(), tasks: new Set<string>(), unknownCode: false };
  const verified = new Set(board.steps);
  for (const step of stored.steps) {
    if (verified.has(step)) continue;
    if (typeof step.code === "string") reserved.codes.add(step.code.toUpperCase());
    else reserved.unknownCode = true;
    if (typeof step.planTask === "string") reserved.tasks.add(step.planTask);
  }
  return { excluded, stored, board, reserved, verified };
}

/** Whether updateWorkBoard would write, worked out on a throwaway copy. Takes no lock and writes nothing. */
export function workBoardWouldChange(stateDir: string, now: Date, damaged: ReadonlySet<string>, update: BoardUpdate<unknown>): boolean {
  const read = workBoard(stateDir);
  if (read.unknown) return false;
  const { board, excluded, reserved } = verifiedRows(read, damaged, now);
  return update(board, excluded, reserved, read.stored !== null).changed;
}

/** Mutate verified rows under the board lock. Existing rows in the projection
 * refer to their stored counterparts. Only verified rows can be removed.
 */
export function updateWorkBoard<T>(
  stateDir: string,
  now: Date,
  damaged: () => ReadonlySet<string>,
  update: BoardUpdate<T>,
  unavailable?: () => T
): T {
  const file = boardFile(stateDir);
  return withFileLock(file, () => {
    // A projection following an already committed plan change can wait for
    // a readable board. Direct board mutations still fail closed.
    const read = workBoard(stateDir, !unavailable);
    if (read.unknown && unavailable) return unavailable();
    if (read.unknown) throw new Error(FOCUS_UNAVAILABLE);
    const { excluded, stored, board, reserved, verified } = verifiedRows(read, damaged(), now);
    const projects = board.projects.length;
    const prior = structuredClone(board.steps);
    const { changed, result } = update(board, excluded, reserved, read.stored !== null);
    if (changed) {
      trackBoardWaitContinuity(prior, board.steps);
      const remaining = new Set(board.steps);
      stored.steps = stored.steps.filter((step) => !verified.has(step) || remaining.has(step));
      stored.steps.push(...board.steps.filter((step) => !verified.has(step)));
      stored.projects.push(...board.projects.slice(projects));
      stored.refreshedAt = board.refreshedAt;
      stored.refreshError = board.refreshError;
      if (board.asideAnswers) stored.asideAnswers = board.asideAnswers;
      stored.updatedAt = now.toISOString();
      writeJsonAtomic(file, stored);
    }
    return result;
  });
}
