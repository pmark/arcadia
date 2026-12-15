/**
 * Merged is not deployed. A worker whose change only takes effect once it is
 * deployed ends its summary with "Merging doesn't deploy this; to ship it:
 * <command and environment>" (personas.ts asks for that line). This turns the
 * line into what the operator acts on: the "Ready to merge" card says it up
 * front, and the Focus Board gets an agent step for the deploy, so the
 * operator launches it (and Allows the exact command on its card) instead of
 * finding out later that nothing shipped.
 */
import { BOARD_SCHEMA, readBoard, writeBoard, type BoardDeploy, type BoardFile, type BoardStep } from "./board.js";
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
export function deployCardLine(ship: string, merged: boolean): string {
  // No step code in the words: the board shows "Deploys waiting", not ids, and a later fold may retire the code.
  return merged
    ? `Merging doesn't deploy this. It's in the project's "${DEPLOY_GROUP}" step on the Focus Board: launch that once this merges, and the worker runs only after you press Allow on the exact command (${ship}).`
    : `This isn't deployed yet. It's in the project's "${DEPLOY_GROUP}" step on the Focus Board: launch it, and the worker runs only after you press Allow on the exact command (${ship}).`;
}

/** The board group deploy steps sit under. */
export const DEPLOY_GROUP = "Deploys waiting";

/**
 * A deploy step nobody has launched, finished or reworded yet: new deploys
 * for its project join it. One the coordinator revised, or the operator
 * reopened, keeps its own words and stays on its own.
 */
export function isWaitingDeploy(step: BoardStep): boolean {
  return step.code.toUpperCase().startsWith("DEPLOY-") && step.group === DEPLOY_GROUP && !step.taskId && !step.doneAt && !step.keepOpen && !(step.revisions?.length);
}

/** The changes a deploy step ships. Steps written before `deploys` existed are read back from their own words. */
export function stepDeploys(step: BoardStep): BoardDeploy[] {
  if (step.deploys && step.deploys.length > 0) return step.deploys;
  const ship = /exact command \((.*)\) and runs it only/s.exec(step.detail)?.[1] ?? /^Ran (.*) from the merged main branch/s.exec(step.acceptance?.[0] ?? "")?.[1] ?? "";
  const prs = /Launch this once (.*) merges\./.exec(step.detail)?.[1]?.split(", ").filter((url) => url.startsWith("https://")) ?? [];
  return [{ taskId: step.code, title: step.title.replace(/^Deploy: /, ""), ship, prs }];
}

/** A deploy step's words for the changes it ships: one change reads as before; several read as one deploy of all of them. */
export function deployWords(deploys: BoardDeploy[]): Pick<BoardStep, "title" | "detail" | "acceptance"> {
  if (deploys.length === 1) {
    const [only] = deploys;
    const after = only.prs.length > 0 ? `once ${only.prs.join(", ")} merges` : "when you're ready";
    return {
      title: `Deploy: ${only.title}`.slice(0, 200),
      detail: `“${only.title}” only takes effect once it is deployed, and merging doesn't deploy it. Launch this ${after}. The worker asks you on a card showing the exact command (${only.ship}) and runs it only when you press Allow.`,
      acceptance: [
        `Ran ${only.ship} from the merged main branch, after the operator's Allow on the card showing that exact command.`,
        "The command's output shows the deploy succeeded; the outcome quotes its version or deployment id."
      ]
    };
  }
  const ships = [...new Set(deploys.map((deploy) => deploy.ship).filter((ship) => ship.length > 0))];
  const changes = deploys.map((deploy) => `“${deploy.title}”`).join(", ");
  const prs = [...new Set(deploys.flatMap((deploy) => deploy.prs))];
  const after = prs.length > 0 ? `Launch this once these merge: ${prs.join(", ")}.` : "Launch this when you're ready.";
  return {
    title: `Deploy ${deploys.length} merged changes`,
    detail: `${deploys.length} changes only take effect once deployed, and merging doesn't deploy them: ${changes}. ${after} One deploy ships them all: the worker runs the fewest of these commands that cover every change, each only after you press Allow on a card showing it: ${ships.join("; ")}.`.slice(0, 2000),
    acceptance: [
      `From the merged main branch, after the operator's Allow on a card showing each exact command, ran the fewest of these that ship every change: ${ships.join("; ")}.`.slice(0, 2000),
      "The output shows the deploy succeeded; the outcome quotes its version or deployment id.",
      `Every change listed is live: ${changes}.`.slice(0, 2000)
    ]
  };
}

/**
 * Folds a project's waiting deploy steps into one, the oldest, so the board
 * shows one "Deploy N merged changes" step instead of one per task. Launched
 * and finished deploy steps are left alone. Mutates the board; returns the
 * codes it removed.
 */
export function foldDeploySteps(board: BoardFile): string[] {
  const removed: string[] = [];
  for (const slug of new Set(board.steps.map((step) => step.project))) {
    const waiting = board.steps.filter((step) => step.project === slug && isWaitingDeploy(step));
    if (waiting.length < 2) continue;
    const [keep, ...rest] = waiting;
    // A change counts once, even when an import brought back a step a fold had retired.
    const seen = new Set<string>();
    const deploys = waiting.flatMap(stepDeploys).filter((deploy) => {
      const keys = [deploy.taskId.toUpperCase(), deployStepCode(deploy.taskId)];
      if (keys.some((key) => seen.has(key))) return false;
      keys.forEach((key) => seen.add(key));
      return true;
    });
    Object.assign(keep, deployWords(deploys), { deploys });
    const gone = new Set(rest);
    board.steps = board.steps.filter((step) => !gone.has(step));
    removed.push(...rest.map((step) => step.code));
  }
  return removed;
}

/**
 * Puts a finished task's deploy on the Focus Board, making the board (or the
 * Project's place on it) if needed. A Project has at most one waiting deploy
 * step: a new change joins it rather than adding a row. Returns the step that
 * carries it, and whether this call added it. Never launches anything.
 */
export function addDeployStep(stateDir: string, project: LoopProject, task: LoopTask, ship: string, prs: string[], now: Date): { step: BoardStep; added: boolean } {
  const at = now.toISOString();
  const board = readBoard(stateDir) ?? { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: at };
  const code = deployStepCode(task.id);
  const already = board.steps.find((step) => step.code.toUpperCase() === code || (step.deploys ?? []).some((deploy) => deploy.taskId === task.id || deploy.taskId.toUpperCase() === code));
  if (already) return { step: already, added: false };
  if (!board.projects.some((entry) => entry.slug === project.slug)) {
    board.projects.push({ slug: project.slug, title: project.title.slice(0, 120), goal: "", stand: [] });
  }
  foldDeploySteps(board);
  const change: BoardDeploy = { taskId: task.id, title: task.title, ship, prs };
  const waiting = board.steps.find((step) => step.project === project.slug && isWaitingDeploy(step));
  let step: BoardStep;
  if (waiting) {
    const deploys = [...stepDeploys(waiting), change];
    Object.assign(waiting, deployWords(deploys), { deploys });
    step = waiting;
  } else {
    step = { code, project: project.slug, group: DEPLOY_GROUP, kind: "agent", ...deployWords([change]), persona: "ellis", taskId: null, deploys: [change] };
    board.steps.push(step);
  }
  board.updatedAt = at;
  writeBoard(stateDir, board);
  return { step, added: true };
}
