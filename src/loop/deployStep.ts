/**
 * Merged is not deployed. A worker whose change only takes effect once it is
 * deployed ends its summary with "Merging doesn't deploy this; to ship it:
 * <command and environment>" (personas.ts asks for that line). This turns the
 * line into what the operator acts on: the "Ready to merge" card says it up
 * front, and the Focus Board gets an agent step for the deploy, so the
 * operator launches it (and Allows the exact command on its card) instead of
 * finding out later that nothing shipped.
 */
import { BOARD_SCHEMA, readBoard, writeBoard, type BoardStep } from "./board.js";
import type { LoopProject, LoopTask } from "./types.js";

const DEPLOY_NOTE = /merging (?:doesn['’]t|does not) deploy (?:this|it)[^:\n]*?;?\s*to ship it:\s*([^\n]+)/i;

/** What the worker said ships the change (command and environment), or null when its summary names no deploy. */
export function deployNote(summary: string): string | null {
  const match = DEPLOY_NOTE.exec(summary);
  if (!match) return null;
  const ship = match[1].replace(/`/g, "").trim().replace(/^["“]+|["”.]+$/g, "").trim();
  return ship ? ship.slice(0, 500) : null;
}

/** The board code for a task's deploy step: stable, so a second outcome for the same task adds nothing. */
export function deployStepCode(taskId: string): string {
  return `DEPLOY-${taskId.replace(/^task_/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16).toUpperCase()}`;
}

/** The line the "Ready to merge" or "Done" card carries above the worker's summary. */
export function deployCardLine(ship: string, merged: boolean, code: string): string {
  return merged
    ? `Merging doesn't deploy this. Deploy step ${code} is on the Focus Board: launch it once this merges, and the worker runs only after you press Allow on the exact command (${ship}).`
    : `This isn't deployed yet. Deploy step ${code} is on the Focus Board: launch it, and the worker runs only after you press Allow on the exact command (${ship}).`;
}

/**
 * Puts the deploy step for a finished task on the Focus Board, making the
 * board (or the Project's place on it) if needed. Returns the step, or null
 * when the board already has it. Never launches anything.
 */
export function addDeployStep(stateDir: string, project: LoopProject, task: LoopTask, ship: string, prs: string[], now: Date): BoardStep | null {
  const at = now.toISOString();
  const board = readBoard(stateDir) ?? { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: at };
  const code = deployStepCode(task.id);
  if (board.steps.some((step) => step.code.toUpperCase() === code)) return null;
  if (!board.projects.some((entry) => entry.slug === project.slug)) {
    board.projects.push({ slug: project.slug, title: project.title.slice(0, 120), goal: "", stand: [] });
  }
  const after = prs.length > 0 ? `once ${prs.join(", ")} merges` : "when you're ready";
  const step: BoardStep = {
    code,
    project: project.slug,
    group: "Deploys waiting",
    kind: "agent",
    title: `Deploy: ${task.title}`.slice(0, 200),
    detail: `“${task.title}” only takes effect once it is deployed, and merging doesn't deploy it. Launch this ${after}. The worker asks you on a card showing the exact command (${ship}) and runs it only when you press Allow.`,
    acceptance: [
      `Ran ${ship} from the merged main branch, after the operator's Allow on the card showing that exact command.`,
      "The command's output shows the deploy succeeded; the outcome quotes its version or deployment id."
    ],
    persona: "ellis",
    taskId: null
  };
  board.steps.push(step);
  board.updatedAt = at;
  writeBoard(stateDir, board);
  return step;
}
