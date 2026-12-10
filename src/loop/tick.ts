/**
 * One pass of the simplified production loop:
 *
 *   for each registered project:
 *     poll its running workers and record their results
 *     if the rails allow, start the next ready task with a fresh worker
 *   batch any new cards and send one short notification
 *
 * No heartbeats, generations or host-load gating: a tick is idempotent and
 * stateless between runs; every fact lives in the store.
 */
import { answersForTask, batchPending, raiseCard } from "./cards.js";
import { newId, nextReadyTask, requirePlan, settlePlanIfComplete } from "./model.js";
import { buildPersonaBrief } from "./personas.js";
import { defaultSpendCheck, loopGate, projectCap, utcDay, type SpendCheck } from "./rails.js";
import type { LoopStore } from "./store.js";
import type { CardBatch, DecisionCard, LoopProject, LoopTask, TaskAttempt, WorkerLauncher, WorkerOutcome } from "./types.js";

export interface TickDeps {
  store: LoopStore;
  launcher: WorkerLauncher;
  /** Provider id the launcher spends against, for the spend guard. */
  provider: string;
  model?: string;
  spendCheck?: SpendCheck;
  /** Called once per tick with any new batch. Keep it short: a line and links. */
  notify?: (batch: CardBatch, cards: DecisionCard[]) => Promise<void> | void;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export interface ProjectTickReport {
  project: string;
  polled: { taskId: string; outcome: WorkerOutcome["kind"] | "running" }[];
  started: { taskId: string; attemptId: string; persona: string } | null;
  skipped: string | null;
}

export interface TickReport {
  gate: "disabled" | "killed" | "on";
  reason: string | null;
  projects: ProjectTickReport[];
  batch: CardBatch | null;
}

export async function runTick(deps: TickDeps): Promise<TickReport> {
  const now = deps.now ?? (() => new Date());
  const gate = loopGate(deps.store, deps.env);
  if (gate.state === "disabled") return { gate: "disabled", reason: gate.reason, projects: [], batch: null };
  const spendCheck = deps.spendCheck ?? defaultSpendCheck;
  const reports: ProjectTickReport[] = [];
  const release = deps.store.acquireTickLock(now());
  if (!release) return { gate: gate.state, reason: "Another tick is still running.", projects: [], batch: null };
  let batch: CardBatch | null;
  try {
    for (const slug of deps.store.listProjectSlugs()) {
      const report: ProjectTickReport = { project: slug, polled: [], started: null, skipped: null };
      reports.push(report);
      try {
        await pollRunning(deps, slug, report, now);
        if (gate.state === "killed") {
          report.skipped = gate.reason;
          continue;
        }
        await maybeStart(deps, slug, report, spendCheck, now);
      } catch (error) {
        // One project's problem never stops the others or the card batch.
        report.skipped = `error: ${(error as Error).message}`;
      }
    }
    batch = deps.store.updateCards((file) => batchPending(file, now()));
  } finally {
    release();
  }

  if (batch && deps.notify) {
    const delivered = batch;
    const cards = deps.store.readCards().cards.filter((card) => delivered.cardIds.includes(card.id));
    await deps.notify(delivered, cards);
  }
  return { gate: gate.state, reason: gate.state === "killed" ? gate.reason : null, projects: reports, batch };
}

async function pollRunning(deps: TickDeps, slug: string, report: ProjectTickReport, now: () => Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  for (const task of project.tasks.filter((item) => item.status === "running")) {
    const attempt = task.attempts.at(-1);
    let outcome: WorkerOutcome | null;
    if (!attempt || attempt.workerId === null) {
      outcome = { kind: "failed", summary: "The running task had no worker handle.", retryable: true };
    } else {
      try {
        outcome = await deps.launcher.poll({ id: attempt.workerId });
      } catch (error) {
        outcome = { kind: "failed", summary: `Polling the worker failed: ${(error as Error).message}`, retryable: true };
      }
    }
    if (outcome === null && attempt && minutesSince(attempt.startedAt, now()) > project.settings.maxRunMinutes) {
      // Stop it first: a retry must never run beside a worker that is still spending.
      let stopped: boolean;
      try {
        stopped = attempt.workerId !== null && deps.launcher.stop !== undefined && await deps.launcher.stop({ id: attempt.workerId });
      } catch {
        stopped = false;
      }
      if (!stopped) {
        report.polled.push({ taskId: task.id, outcome: "running" });
        report.skipped = `worker for ${task.id} is past its deadline and could not be stopped; it stays running`;
        continue;
      }
      outcome = { kind: "failed", summary: `The worker ran past ${project.settings.maxRunMinutes} minutes and was stopped.`, retryable: true };
    }
    report.polled.push({ taskId: task.id, outcome: outcome?.kind ?? "running" });
    if (outcome) applyOutcome(deps.store, slug, task.id, outcome, now());
  }
}

/** Records a worker's result on its task and raises the matching card. Exported for the API and tests. */
export function applyOutcome(store: LoopStore, slug: string, taskId: string, outcome: WorkerOutcome, at: Date): void {
  // Raise the card first, so the task can point at it.
  const project = store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task || task.status !== "running") return;
  const plan = requirePlan(project, task.planId);
  const links = outcome.links ?? [];
  const failedSince = failuresSinceLastRetry(store, slug, task) + (outcome.kind === "failed" ? 1 : 0);
  const totalCap = project.settings.maxAttempts * 3;

  let nextStatus: LoopTask["status"];
  let cardId: string | null = null;
  const capReached = task.attempts.length >= totalCap;
  const raiseFailed = (summary: string, recommended: "retry" | "skip") => store.updateCards((file) => raiseCard(file, {
    project: slug, taskId, kind: "failed", questionKey: `task:${taskId}:failed:${task.attempts.at(-1)?.id ?? "none"}`,
    title: `Failed: ${task.title}`, body: summary, links,
    options: [
      { id: "retry", label: "Try again", consequence: "The task goes back in the queue for a fresh worker." },
      { id: "skip", label: "Skip it", consequence: "The task is set aside and the plan moves on without it." }
    ],
    recommended
  }, at)).card.id;

  if (outcome.kind === "done") {
    nextStatus = "done";
    store.updateCards((file) => raiseCard(file, {
      project: slug, taskId, kind: "done", questionKey: `task:${taskId}:done`,
      title: `Done: ${task.title}`, body: outcome.summary, links
    }, at));
  } else if (outcome.kind === "needs-you") {
    const raised = store.updateCards((file) => raiseCard(file, {
      project: slug, taskId, kind: "needs-you", questionKey: outcome.questionKey,
      title: outcome.question, body: `${task.title} (${plan.title}): ${outcome.summary}`,
      links, options: outcome.options, recommended: outcome.recommended ?? null
    }, at));
    if (raised.kind === "already-answered") {
      // Answered before: hand the stored answer to the next worker instead of asking again.
      if (capReached) {
        nextStatus = "needs-you";
        cardId = raiseFailed(`${outcome.summary} (The worker kept asking "${outcome.question}", which was already answered.)`, "skip");
      } else {
        nextStatus = "ready";
      }
    } else {
      nextStatus = "needs-you";
      cardId = raised.card.id;
    }
  } else {
    const giveUp = outcome.retryable === false || failedSince >= project.settings.maxAttempts || capReached;
    if (giveUp) {
      nextStatus = "needs-you";
      cardId = raiseFailed(outcome.summary, outcome.retryable === false ? "skip" : "retry");
    } else {
      nextStatus = "ready";
    }
  }

  store.updateProject(slug, (fresh) => {
    const target = fresh.tasks.find((item) => item.id === taskId);
    if (!target) return;
    const attempt = target.attempts.at(-1);
    if (attempt) closeAttempt(attempt, outcome, at);
    target.status = nextStatus;
    target.openCardId = cardId;
    if (outcome.kind === "needs-you") target.askedKeys = [...new Set([...(target.askedKeys ?? []), outcome.questionKey])];
    target.updatedAt = at.toISOString();
    if (nextStatus === "done") settlePlanIfComplete(fresh, target.planId, at);
  }, at);
}

function closeAttempt(attempt: TaskAttempt, outcome: WorkerOutcome, at: Date): void {
  attempt.endedAt = at.toISOString();
  attempt.outcome = outcome.kind;
  attempt.summary = outcome.summary;
  attempt.links = outcome.links ?? [];
}

/** Failed attempts after the operator last pressed "Try again" on this task. */
function failuresSinceLastRetry(store: LoopStore, slug: string, task: LoopTask): number {
  const retries = store.readCards().cards
    .filter((card) => card.project === slug && card.taskId === task.id && card.kind === "failed" && card.answer?.optionId === "retry")
    .map((card) => card.answer?.answeredAt ?? "");
  const since = retries.sort().at(-1) ?? "";
  return task.attempts.filter((attempt) => attempt.outcome === "failed" && attempt.startedAt > since).length;
}

async function maybeStart(deps: TickDeps, slug: string, report: ProjectTickReport, spendCheck: SpendCheck, now: () => Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  const at = now();
  const cap = projectCap(project, at);
  if (!cap.ok) {
    report.skipped = cap.reason;
    return;
  }
  const next = nextReadyTask(project);
  if (!next) {
    report.skipped = "no ready task in an approved plan";
    return;
  }
  const spend = spendCheck(deps.provider, deps.model);
  if (!spend.ok) {
    report.skipped = spend.reason;
    return;
  }
  const attemptId = newId("att");
  const history = [
    ...next.task.attempts.filter((attempt) => attempt.summary).map((attempt) => `Attempt by ${attempt.persona} ended ${attempt.outcome}: ${attempt.summary}`),
    ...answersForTask(deps.store.readCards(), slug, next.task.id, next.task.askedKeys)
  ];
  const brief = buildPersonaBrief({ project, plan: next.plan, task: next.task, attemptId, history });

  // Claim before launching, so a crash between the two leaves a visible running task, not a double start.
  try {
    deps.store.updateProject(slug, (fresh) => claim(fresh, next.task.id, attemptId, at), at);
  } catch (error) {
    report.skipped = (error as Error).message;
    return;
  }
  let workerId: string;
  try {
    workerId = (await deps.launcher.start({ project, plan: next.plan, task: next.task, attemptId, brief })).id;
  } catch (error) {
    applyOutcome(deps.store, slug, next.task.id, { kind: "failed", summary: `The worker did not start: ${(error as Error).message}`, retryable: true }, at);
    report.skipped = "worker failed to start";
    return;
  }
  deps.store.updateProject(slug, (fresh) => {
    const attempt = fresh.tasks.find((item) => item.id === next.task.id)?.attempts.find((item) => item.id === attemptId);
    if (attempt) attempt.workerId = workerId;
  }, at);
  report.started = { taskId: next.task.id, attemptId, persona: next.task.persona };
}

function claim(project: LoopProject, taskId: string, attemptId: string, at: Date): void {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task || task.status !== "ready") throw new Error(`Task ${taskId} is no longer ready.`);
  task.status = "running";
  task.attempts.push({ id: attemptId, persona: task.persona, workerId: null, startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [] });
  task.updatedAt = at.toISOString();
  const day = utcDay(at);
  project.startsByDay = { [day]: (project.startsByDay[day] ?? 0) + 1 };
}

function minutesSince(iso: string, now: Date): number {
  return (now.getTime() - Date.parse(iso)) / 60_000;
}
