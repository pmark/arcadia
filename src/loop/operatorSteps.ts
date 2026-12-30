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
import { isSettled, operatorStepsDue } from "./model.js";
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

/**
 * A plan stopped at the operator: the plan step of theirs whose turn has come
 * (operatorStepsDue), with what waits on it. The operator app counts each with
 * the open cards by the one rule (apps/web/src/design/attention.ts), so the
 * Focus badge, the weather, Zen, Portfolio, the brief and the voice agree.
 */
export interface StoppedAtYou {
  project: string;
  taskId: string;
  /** Its Focus Board step, so it is one tap away. */
  code: string;
  title: string;
  plan: { id: string; title: string };
  /** The plan's other open steps, all waiting on this one, and the first of them. */
  waiting: { count: number; next: string | null };
  /** The operator's minutes, when every instruction says. */
  minutes?: number;
}

/**
 * The plans in a project stopped at the operator's own step. Not counted: a
 * paused project, a paused, draft or back-burner plan and later steps (all
 * left out by operatorStepsDue), a step held "for now", and a step whose
 * Focus Board row is parked or done. Board steps with no plan behind them
 * are never here. Pure: reads only what it is given.
 */
export function stoppedAtYou(project: LoopProject, board: readonly BoardStep[] = []): StoppedAtYou[] {
  if (project.settings.paused) return [];
  const finished = (task: LoopTask) => isSettled(task) || task.status === "skipped" || task.withdrawn === true;
  return operatorStepsDue(project).flatMap(({ plan, task }) => {
    if (task.onHold) return [];
    const row = board.find((step) => step.planTask === task.id && step.project === project.slug);
    if (row && (row.parked || row.doneAt)) return [];
    const later = project.tasks.filter((other) => other.planId === plan.id && other.id !== task.id && !finished(other)).sort((a, b) => a.order - b.order);
    const minutes = row?.minutes ?? (task.instructions?.length ? instructionMinutes(task.instructions) : undefined);
    const stop: StoppedAtYou = {
      project: project.slug, taskId: task.id, code: row?.code ?? operatorStepCode(task.id), title: task.title,
      plan: { id: plan.id, title: plan.title }, waiting: { count: later.length, next: later[0]?.title ?? null }
    };
    if (minutes !== undefined) stop.minutes = minutes;
    return [stop];
  });
}
