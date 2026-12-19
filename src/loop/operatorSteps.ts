/**
 * A plan's operator steps on the Focus Board.
 *
 * A plan step the operator owns (LoopTask.owner "operator") never gets a
 * worker. When its turn comes (model.ts operatorStepsDue) the loop writes a
 * "you" step for it on the Focus Board, carrying its instructions, so it shows
 * there as the operator's. Only the operator marks it done: marking the board
 * step done marks the plan step done (api.ts markBoardStep), and the agent
 * steps after it start. Nothing here launches anything.
 */
import { BOARD_SCHEMA, readBoard, writeBoard, type BoardFile, type BoardStep } from "./board.js";
import { instructionMinutes } from "./instructions.js";
import { operatorStepsDue } from "./model.js";
import type { LoopPlan, LoopProject, LoopTask } from "./types.js";

/** The group plan operator steps sit under on the Focus Board. */
export const OPERATOR_GROUP = "Your steps in plans";

/** The board code for a plan's operator step: stable, so a second sync adds nothing. */
export function operatorStepCode(taskId: string): string {
  return `YOU-${taskId.replace(/^task_/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16).toUpperCase()}`;
}

/** The board step for one operator step whose turn came. */
export function operatorBoardStep(project: LoopProject, plan: LoopPlan, task: LoopTask): BoardStep {
  const instructions = task.instructions && task.instructions.length > 0 ? task.instructions : [{ text: task.title }];
  const minutes = instructionMinutes(instructions);
  const step: BoardStep = {
    code: operatorStepCode(task.id),
    project: project.slug,
    group: OPERATOR_GROUP,
    kind: "you",
    title: task.title,
    detail: `Your step in the plan "${plan.title}". The agents' steps after it wait until you mark it done. Done when: ${task.acceptance.join("; ")}`.slice(0, 2000),
    instructions,
    planTask: task.id
  };
  if (minutes !== undefined) step.minutes = minutes;
  return step;
}

export interface OperatorSync {
  /** Board codes added because their turn came. */
  added: string[];
  /** Board codes marked done because their plan step was done another way. */
  closed: string[];
}

/**
 * Puts every due operator step on the board once, and marks a board step done
 * when its plan step was marked done another way. Mutates `board`; returns
 * what changed so the caller writes only when something did.
 */
export function applyOperatorSteps(
  board: BoardFile, projects: LoopProject[], now: Date,
  reserved?: { codes: ReadonlySet<string>; tasks: ReadonlySet<string> }
): OperatorSync {
  const out: OperatorSync = { added: [], closed: [] };
  const at = now.toISOString();
  const byTask = new Map(board.steps.filter((step) => step.planTask).map((step) => [step.planTask as string, step]));
  for (const project of projects) {
    for (const { plan, task } of operatorStepsDue(project)) {
      if (byTask.has(task.id) || reserved?.tasks.has(task.id)) continue;
      const step = operatorBoardStep(project, plan, task);
      if (reserved?.codes.has(step.code) || board.steps.some((other) => other.code.toUpperCase() === step.code)) continue;
      if (!board.projects.some((entry) => entry.slug === project.slug)) board.projects.push({ slug: project.slug, title: project.title.slice(0, 120), goal: "", stand: [] });
      board.steps.push(step);
      byTask.set(task.id, step);
      out.added.push(step.code);
    }
    for (const task of project.tasks) {
      const step = byTask.get(task.id);
      if (step && step.project === project.slug && task.status === "done" && !step.doneAt) {
        step.doneAt = task.updatedAt || at;
        step.doneBy = "operator";
        out.closed.push(step.code);
      }
    }
  }
  if (out.added.length > 0 || out.closed.length > 0) board.updatedAt = at;
  return out;
}

/** Reads the board, applies the sync and writes it back only when something changed. */
export function syncOperatorSteps(stateDir: string, projects: LoopProject[], now: Date): OperatorSync {
  const existing = readBoard(stateDir);
  if (!existing && !projects.some((project) => operatorStepsDue(project).length > 0)) return { added: [], closed: [] };
  const board = existing ?? { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: now.toISOString() };
  const sync = applyOperatorSteps(board, projects, now);
  if (sync.added.length > 0 || sync.closed.length > 0) writeBoard(stateDir, board);
  return sync;
}
