/**
 * Carries out recovery.ts inside a tick, under its lock:
 *
 *   settleStuck    sets aside stuck work that no longer matters (its pull request merged or closed, a newer fix took over,
 *                  the operator already accepted it), puts a deploy that never started back to waiting, and lets a task the operator chose to leave for now wait quietly
 *   takeOver       closes the card of each failure Arcadia can clear itself, before anyone is pinged
 *   startRecovery  starts one fresh worker on the oldest of them that can start, inside every rail a loop start holds
 *   handBack       reopens the card when Arcadia can't go on (the loop was turned off, the project paused, the plan parked)
 *
 * A failure is never dropped: it is running again, waiting for its start with
 * `recovering` set, settled with a reason, or on the operator's card.
 */
import { holdChoice } from "./hold.js";
import { planInTheWay, samePlanBarrier, settlePlanIfComplete, waitsForVisionProof } from "./model.js";
import { notYours } from "./notYours.js";
import { loopGate, projectCap } from "./rails.js";
import { fixTarget, recoveryFor, recoveryOn, RECOVERING_NOTE, situationOf } from "./recovery.js";
import type { LoopStore } from "./store.js";
import { applyOutcome, chooseAgent, failureKey, startTask, type MergeState, type ProjectTickReport, type TickDeps } from "./tick.js";
import type { DecisionCard, LoopProject, LoopTask, WorkerOutcome } from "./types.js";

/** The newest failed card for a task's last attempt, open or closed. */
function failedCards(store: LoopStore, slug: string): (task: LoopTask) => DecisionCard | null {
  const byKey = new Map(store.readCards().cards.filter((card) => card.project === slug && card.kind === "failed").map((card) => [card.questionKey, card]));
  return (task) => byKey.get(failureKey(task)) ?? null;
}

/** Files an open card as answered by Arcadia. False when it is gone or was already answered. */
export function closeCard(store: LoopStore, cardId: string, note: string, at: Date): boolean {
  return store.updateCards((file) => {
    const card = file.cards.find((item) => item.id === cardId);
    if (!card || card.answer) return false;
    card.answer = { optionId: null, note, answeredAt: at.toISOString(), by: "arcadia" };
    return true;
  });
}

const stuck = (task: LoopTask) => !task.withdrawn && (task.status === "needs-you" || task.status === "failed");

export async function takeOver(deps: TickDeps, slug: string, now: () => Date): Promise<void> {
  if (!recoveryOn(deps.env)) return handBack(deps, slug, now(), true);
  const project = deps.store.requireProject(slug);
  handBack(deps, slug, now(), project.settings.paused);
  if (project.settings.paused) return;
  const cardOf = failedCards(deps.store, slug);
  for (const task of project.tasks.filter((item) => item.status === "needs-you" && item.openCardId)) {
    const card = cardOf(task);
    if (!card || card.answer || card.id !== task.openCardId || !recoveryFor(project, task, card, deps.env)) continue;
    const attempt = task.attempts.at(-1)!;
    const at = now();
    // Its last words may be readable now (a newer parser, a pull request that opened a moment later): then nothing failed.
    if (situationOf(task, attempt) === "no-outcome" && await reread(deps, slug, task, card, at)) continue;
    if (!closeCard(deps.store, card.id, RECOVERING_NOTE, at)) continue;
    deps.store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      const last = target?.attempts.at(-1);
      if (!target || target.openCardId !== card.id || last?.id !== attempt.id) return;
      target.status = "failed";
      target.openCardId = null;
      last.recovering = true;
      target.updatedAt = at.toISOString();
    }, at);
  }
}

/** Reads a finished worker's result once more; when it reads as an outcome now, that outcome replaces the failure. */
async function reread(deps: TickDeps, slug: string, task: LoopTask, card: DecisionCard, at: Date): Promise<boolean> {
  const attempt = task.attempts.at(-1)!;
  if (!attempt.workerId) return false;
  let outcome: WorkerOutcome | null;
  try {
    outcome = await deps.launcher.poll({ id: attempt.workerId });
  } catch {
    return false;
  }
  if (!outcome || (outcome.kind === "failed" && !outcome.cause)) return false;
  if (!closeCard(deps.store, card.id, "Arcadia read the worker's last message again, and it had a result.", at)) return false;
  const reopened = deps.store.updateProject(slug, (fresh) => {
    const target = fresh.tasks.find((item) => item.id === task.id);
    const last = target?.attempts.at(-1);
    if (!target || last?.id !== attempt.id) return false;
    target.status = "running";
    target.openCardId = null;
    last.endedAt = null;
    last.outcome = null;
    return true;
  }, at);
  if (reopened) applyOutcome(deps.store, slug, task.id, outcome, at, deps.env);
  return true;
}

/** When a stuck fix last couldn't start, so its pull request isn't read again on every watch. */
const refused = new Map<string, number>();

export async function startRecovery(deps: TickDeps, slug: string, report: ProjectTickReport, now: () => Date): Promise<ProjectTickReport["started"]> {
  if (!recoveryOn(deps.env)) return null;
  const project = deps.store.requireProject(slug);
  const at = now();
  if (!projectCap(project, at).ok) return null;
  const cardOf = failedCards(deps.store, slug);
  const waiting = project.tasks
    .filter((task) => task.status === "failed" || task.status === "ready")
    .map((task) => ({ task, plan: project.plans.find((plan) => plan.id === task.planId)!, recovery: recoveryFor(project, task, cardOf(task), deps.env) }))
    .filter(({ task, plan, recovery }) => recovery && recovery.notBefore <= at && !samePlanBarrier(project, task) && !waitsForVisionProof(project, task) && !(plan.status === "approved" && planInTheWay(project, plan)))
    .sort((a, b) => (a.task.attempts.at(-1)?.endedAt ?? "").localeCompare(b.task.attempts.at(-1)?.endedAt ?? ""));
  // Reading a pull request takes a while, and the loop may be turned off or the project paused meanwhile.
  const allowed = (fresh: LoopProject) => loopGate(deps.store, deps.env).state === "on" && projectCap(fresh, now()).ok;
  const turn: ProjectTickReport & { claimedAttemptId?: string } = report;
  const said = report.skipped;
  for (const next of waiting) {
    const recovery = next.recovery!;
    const key = `${deps.store.stateDir}:${next.task.id}`;
    if (at.getTime() - (refused.get(key) ?? -Infinity) < ASK_AGAIN_MS) continue;
    if (!allowed(deps.store.requireProject(slug))) return null;
    const last = next.task.attempts.at(-1);
    const ranOn = last?.workerId ? deps.launcher.agentOf?.({ id: last.workerId }) ?? undefined : undefined;
    const pick = chooseAgent(deps, at, undefined, recovery.otherAgent ? ranOn : undefined, next.task.modelChoice);
    if (!pick.ok) {
      report.skipped = pick.reason;
      return null;
    }
    const started = await startTask(deps, slug, next.plan.id, next.task.id, "loop", at, turn, pick.agent, undefined, (fresh) => {
      // The previous worker was polled since the choice: start only what is still Arcadia's to start.
      const task = fresh.tasks.find((item) => item.id === next.task.id);
      if (!task || !recoveryFor(fresh, task, failedCards(deps.store, slug)(task), deps.env)) throw new Error(`"${next.task.title}" changed meanwhile.`);
      if (!allowed(fresh)) throw new Error("The loop or the project stopped starting work meanwhile.");
    }, undefined, recovery);
    if (started) {
      report.skipped = said;
      return started;
    }
    // A claimed start that failed has used this turn. One that can't start yet
    // (its pull request moved on, say) leaves the turn to the next in line.
    if (turn.claimedAttemptId) return null;
    if (fixTarget(next.task)) refused.set(key, at.getTime());
  }
  return null;
}

/** Gives back what Arcadia took over and can't go on with: the same card opens again. `all`: nothing may start now. */
export function handBack(deps: Pick<TickDeps, "store" | "env">, slug: string, at: Date, all: boolean): void {
  const project = deps.store.requireProject(slug);
  // Arcadia closed the card but stopped before it moved the task on: ask again rather than wait on a closed card.
  const waitsOn = new Set(project.tasks.filter((task) => task.status === "needs-you").map((task) => task.openCardId));
  const cutShort = (card: DecisionCard) => card.kind === "failed" && card.answer?.by === "arcadia" && waitsOn.has(card.id);
  if (deps.store.readCards().cards.some(cutShort)) deps.store.updateCards((file) => file.cards.filter(cutShort).forEach((card) => { card.answer = null; }));
  const held = project.tasks.filter((task) => task.status === "failed" && task.attempts.at(-1)?.recovering);
  if (held.length === 0) return;
  const cardOf = failedCards(deps.store, slug);
  for (const task of held) {
    const card = cardOf(task);
    if (!all && recoveryFor(project, task, card, deps.env)) continue;
    if (card) {
      deps.store.updateCards((file) => {
        const stored = file.cards.find((item) => item.id === card.id);
        if (stored?.answer?.by !== "arcadia") return;
        stored.answer = null;
        stored.batchId = null;
      });
    }
    deps.store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      const last = target?.attempts.at(-1);
      if (!target || target.status !== "failed" || !last?.recovering) return;
      delete last.recovering;
      if (!card) return;
      target.status = "needs-you";
      target.openCardId = card.id;
      target.updatedAt = at.toISOString();
    }, at);
  }
}

/** GitHub is asked about one stuck fix at most this often: the app watches every 30 seconds. */
const ASK_AGAIN_MS = 10 * 60_000;
const asked = new Map<string, number>();

/** Why a stuck task no longer needs anyone, or null. */
async function overtaken(deps: TickDeps, project: LoopProject, task: LoopTask, at: Date): Promise<string | null> {
  const why = stuck(task) ? notYours(task.attempts.at(-1)) : null;
  if (why === "accepted") return "You had already accepted it as it is.";
  if (why === "stood-down") return "It was stood down on purpose.";
  const target = fixTarget(task);
  if (!target) return null;
  const newer = project.tasks.find((other) => {
    const its = fixTarget(other);
    return other.id !== task.id && !other.withdrawn && its?.repo === target.repo && its.number === target.number && other.createdAt > task.createdAt;
  });
  if (newer) return `A newer fix took over pull request #${target.number}.`;
  if (!deps.mergeCheck) return null;
  const key = `${deps.store.stateDir}:${target.url}`;
  if (at.getTime() - (asked.get(key) ?? -Infinity) < ASK_AGAIN_MS) return null;
  asked.set(key, at.getTime());
  let state: MergeState;
  try {
    state = await deps.mergeCheck(target.url);
  } catch {
    return null;
  }
  return state === "merged" || state === "closed" ? `Pull request #${target.number} is already ${state}, so there is nothing left to fix.` : null;
}

/**
 * Puts back a task the operator chose to leave for now and a worker ran anyway
 * (before hold.ts existed, or a start that raced the answer). Their latest
 * answer on it must be that choice, and no start or reset of theirs may follow it.
 */
function returnToHold(store: LoopStore, slug: string, at: Date): void {
  const cards = store.readCards().cards.filter((card) => card.project === slug && card.answer?.by === "operator");
  for (const task of store.requireProject(slug).tasks) {
    const last = task.attempts.at(-1);
    if (!stuck(task) || last?.outcome !== "failed" || last.cause !== "blocked") continue;
    const latest = cards.filter((card) => card.taskId === task.id || (card.kind === "needs-you" && task.askedKeys?.includes(card.questionKey))).sort((a, b) => a.answer!.answeredAt.localeCompare(b.answer!.answeredAt)).at(-1);
    const choice = latest ? holdChoice(latest) : null;
    if (!latest || !choice) continue;
    const since = latest.answer!.answeredAt;
    if ((task.holdEndedAt ?? "") >= since || task.attempts.some((attempt) => attempt.launchedBy === "operator" && attempt.startedAt > since)) continue;
    const cardId = task.openCardId;
    if (cardId && !closeCard(store, cardId, `You chose "${choice}", so this waits until you start it.`, at)) continue;
    store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      const attempt = target?.attempts.at(-1);
      if (!target || target.status !== task.status || target.openCardId !== cardId || attempt?.id !== last.id) return;
      target.status = "ready";
      target.openCardId = null;
      target.onHold = { at: since, choice };
      delete attempt.recovering;
      target.updatedAt = at.toISOString();
    }, at);
  }
}

const NOT_STARTED = "Deployment did not start: ";

function unstartedDeploy(task: LoopTask): boolean {
  const last = task.attempts.at(-1);
  return stuck(task) && !!task.boardCode?.startsWith("DEPLOY-") && last?.outcome === "failed" && !last.workerId && !last.hostDeploy && !!last.summary?.startsWith(NOT_STARTED);
}

/**
 * A deploy the host refused before it began changed nothing, and the press was
 * told why. The step goes back to waiting, where the board keeps trimming what
 * is already live, instead of a card whose "Try again" meets the same refusal.
 */
export function returnUnstartedDeploy(store: LoopStore, slug: string, taskId: string, at: Date): void {
  const task = store.requireProject(slug).tasks.find((item) => item.id === taskId);
  const last = task?.attempts.at(-1);
  if (!task || !last || !unstartedDeploy(task)) return;
  const cardId = task.openCardId;
  if (cardId && !closeCard(store, cardId, "Nothing was deployed or changed, so this went back to the deploys waiting on the Focus Board.", at)) return;
  store.updateProject(slug, (fresh) => {
    const target = fresh.tasks.find((item) => item.id === taskId);
    if (!target || target.status !== task.status || target.openCardId !== cardId || target.attempts.at(-1)?.id !== last.id) return;
    target.status = "ready";
    target.openCardId = null;
    target.updatedAt = at.toISOString();
  }, at);
}

export async function settleStuck(deps: TickDeps, slug: string, now: () => Date): Promise<void> {
  if (!recoveryOn(deps.env)) return;
  returnToHold(deps.store, slug, now());
  // One read finds them. A fresh read for every task held the whole app up for seconds on a big project.
  for (const task of deps.store.requireProject(slug).tasks.filter(unstartedDeploy)) returnUnstartedDeploy(deps.store, slug, task.id, now());
  const project = deps.store.requireProject(slug);
  for (const task of project.tasks) {
    // A queued fix goes stale the same way; other queued work is the plan's.
    if (!stuck(task) && !(task.status === "ready" && fixTarget(task) && !task.withdrawn)) continue;
    const why = await overtaken(deps, project, task, now());
    if (!why) continue;
    const at = now();
    const cardId = task.openCardId;
    if (cardId && !closeCard(deps.store, cardId, why, at)) continue;
    deps.store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      if (!target || target.status !== task.status || target.openCardId !== cardId) return;
      target.status = "skipped";
      target.openCardId = null;
      target.clearedBecause = why;
      delete target.attempts.at(-1)?.recovering;
      target.updatedAt = at.toISOString();
      settlePlanIfComplete(fresh, target.planId, at);
    }, at);
  }
  dropAnsweredBlockers(deps.store, slug, now());
}

/** An "Unblock: …" proposal has done its job once the task it was about is done or set aside. */
function dropAnsweredBlockers(store: LoopStore, slug: string, at: Date): void {
  const over = (project: LoopProject) => {
    const settled = project.tasks.filter((task) => task.status === "done" || task.status === "skipped");
    return project.proposals.filter((item) => item.status === "exploring" && item.title.startsWith("Unblock: ") && settled.some((task) => item.body.split("\n")[0].endsWith(`(${task.id})`)));
  };
  if (over(store.requireProject(slug)).length === 0) return;
  store.updateProject(slug, (fresh) => {
    for (const item of over(fresh)) {
      item.status = "dropped";
      item.updatedAt = at.toISOString();
    }
  }, at);
}
