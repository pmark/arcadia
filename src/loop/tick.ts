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
import { artifactsEnabled, importArtifacts } from "./artifacts.js";
import { answersForTask, batchPending, raiseCard } from "./cards.js";
import { newId, nextReadyTask, requirePlan, settlePlanIfComplete } from "./model.js";
import { buildPersonaBrief } from "./personas.js";
import { defaultSpendCheck, localDay, loopGate, projectCap, type SpendCheck } from "./rails.js";
import type { LoopStore } from "./store.js";
import type { CardBatch, DecisionCard, LoopProject, LoopTask, TaskAttempt, WorkerLauncher, WorkerOutcome } from "./types.js";

export interface TickDeps {
  store: LoopStore;
  launcher: WorkerLauncher;
  /** Provider id the launcher spends against, for the spend guard. */
  provider: string;
  model?: string;
  spendCheck?: SpendCheck;
  /** Called with each digest of new cards. Keep it short: a line and links. */
  notify?: (batch: CardBatch, cards: DecisionCard[]) => Promise<void> | void;
  /**
   * Reports a pull request's state. Without it, PRs a worker opened stay
   * pending: dependents never start on an unmerged change.
   */
  mergeCheck?: MergeCheck;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export type MergeState = "merged" | "open" | "closed" | "unknown";
export type MergeCheck = (url: string) => Promise<MergeState>;

/** GitHub pull request URLs in a worker's links. */
export function pullRequestLinks(links: readonly string[]): string[] {
  return [...new Set(links.filter((link) => /^https:\/\/github\.com\/(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/pull\/\d+\/?$/.test(link)).map((link) => link.replace(/\/$/, "")))];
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
        await resolveMerges(deps, slug, report, now);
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
    const window = deps.store.readConfig().digestEveryMinutes;
    batch = deps.store.updateCards((file) => {
      const last = file.batches.at(-1);
      if (last && window > 0 && now().getTime() - Date.parse(last.createdAt) < window * 60_000) return null;
      return batchPending(file, now());
    });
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
  // A hand launch is watched: its first failure goes straight to the operator.
  const byOperator = task.attempts.at(-1)?.launchedBy === "operator";
  // Pictures the worker saved go on the card it raises, and only on a new one.
  const showArtifacts = (cardId: string): void => {
    if (!outcome.artifacts || outcome.artifacts.length === 0) return;
    let imported: ReturnType<typeof importArtifacts>;
    try {
      imported = importArtifacts(store.stateDir, cardId, outcome.artifacts, outcome.artifactsDir ?? null);
    } catch (error) {
      // Pictures never cost the card: it stands, and says what went wrong.
      imported = { artifacts: [], problems: [`pictures couldn't be saved: ${(error as Error).message}`] };
    }
    store.updateCards((file) => {
      const card = file.cards.find((item) => item.id === cardId);
      if (!card) return;
      if (imported.artifacts.length > 0) card.artifacts = imported.artifacts;
      if (imported.problems.length > 0) card.body = `${card.body}\n(Not shown: ${imported.problems.join("; ")}.)`;
    });
  };
  const raiseFailed = (summary: string, recommended: "retry" | "skip") => store.updateCards((file) => raiseCard(file, {
    project: slug, taskId, kind: "failed", questionKey: `task:${taskId}:failed:${task.attempts.at(-1)?.id ?? "none"}`,
    title: `Failed: ${task.title}`, body: summary, links,
    options: [
      byOperator
        ? { id: "retry", label: "Try again", consequence: "It's ready to launch again; press Launch when you want a fresh worker on it." }
        : { id: "retry", label: "Try again", consequence: "The task goes back in the queue for a fresh worker." },
      { id: "skip", label: "Skip it", consequence: "The task is set aside and the plan moves on without it." }
    ],
    recommended
  }, at)).card.id;
  const raiseFailedShowing = (summary: string, recommended: "retry" | "skip"): string => {
    const id = raiseFailed(summary, recommended);
    showArtifacts(id);
    return id;
  };

  const prs = outcome.kind === "done" ? pullRequestLinks(links) : [];
  if (outcome.kind === "done") {
    nextStatus = "done";
    const done = store.updateCards((file) => raiseCard(file, {
      project: slug, taskId, kind: "done", questionKey: `task:${taskId}:done`,
      title: prs.length > 0 ? `Ready to merge: ${task.title}` : `Done: ${task.title}`,
      body: prs.length > 0 ? `${outcome.summary}\nTasks that depend on this wait until it merges.` : outcome.summary,
      links
    }, at));
    if (done.kind === "raised") showArtifacts(done.card.id);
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
      if (raised.kind === "raised") showArtifacts(cardId);
    }
  } else {
    const giveUp = outcome.retryable === false || byOperator || failedSince >= project.settings.maxAttempts || capReached;
    if (giveUp) {
      nextStatus = "needs-you";
      cardId = raiseFailedShowing(outcome.summary, outcome.retryable === false ? "skip" : "retry");
    } else {
      nextStatus = "ready";
    }
  }

  store.updateProject(slug, (fresh) => {
    const target = fresh.tasks.find((item) => item.id === taskId);
    if (!target) return;
    const attempt = target.attempts.at(-1);
    if (attempt) closeAttempt(attempt, outcome, at);
    // A task withdrawn from its plan document is never re-queued automatically.
    target.status = target.withdrawn && nextStatus === "ready" ? "skipped" : nextStatus;
    target.openCardId = target.status === "skipped" ? null : cardId;
    if (outcome.kind === "needs-you") target.askedKeys = [...new Set([...(target.askedKeys ?? []), outcome.questionKey])];
    target.updatedAt = at.toISOString();
    if (nextStatus === "done") {
      target.pendingMerges = prs;
      settlePlanIfComplete(fresh, target.planId, at);
    }
  }, at);
}

/**
 * Clears merged pull requests from done tasks. A PR closed without merging
 * puts the task back in front of the operator with a failed card.
 */
async function resolveMerges(deps: TickDeps, slug: string, report: ProjectTickReport, now: () => Date): Promise<void> {
  if (!deps.mergeCheck) return;
  const project = deps.store.requireProject(slug);
  for (const task of project.tasks.filter((item) => item.status === "done" && (item.pendingMerges ?? []).length > 0)) {
    const states = new Map<string, MergeState>();
    for (const url of task.pendingMerges ?? []) {
      try {
        states.set(url, await deps.mergeCheck(url));
      } catch {
        states.set(url, "unknown");
      }
    }
    const closed = [...states].filter(([, state]) => state === "closed").map(([url]) => url);
    const at = now();
    let cardId: string | null = null;
    if (closed.length > 0) {
      cardId = deps.store.updateCards((file) => raiseCard(file, {
        project: slug, taskId: task.id, kind: "failed", questionKey: `task:${task.id}:closed:${closed.join(",")}`,
        title: `Closed without merging: ${task.title}`, body: "The pull request was closed, so tasks that depend on this cannot start.", links: closed,
        options: [
          { id: "retry", label: "Try again", consequence: "A fresh worker redoes the task and opens a new pull request." },
          { id: "skip", label: "Skip it", consequence: "The task is set aside and the plan moves on without it." }
        ],
        recommended: "retry"
      }, at)).card.id;
    }
    deps.store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      if (!target) return;
      target.pendingMerges = (target.pendingMerges ?? []).filter((url) => states.get(url) !== "merged" && states.get(url) !== "closed");
      if (cardId) {
        target.status = "needs-you";
        target.openCardId = cardId;
      }
      target.updatedAt = at.toISOString();
      settlePlanIfComplete(fresh, target.planId, at);
    }, at);
    if (closed.length > 0) report.polled.push({ taskId: task.id, outcome: "failed" });
  }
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
  report.started = await startTask(deps, slug, next.plan.id, next.task.id, "loop", at, report);
}

/**
 * Claims a ready task and starts its worker. Returns what started, or null
 * (with report.skipped saying why) when the claim or the start failed.
 */
async function startTask(
  deps: TickDeps,
  slug: string,
  planId: string,
  taskId: string,
  launchedBy: "loop" | "operator",
  at: Date,
  report: { skipped: string | null }
): Promise<ProjectTickReport["started"]> {
  const project = deps.store.requireProject(slug);
  const plan = requirePlan(project, planId);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) {
    report.skipped = `Task ${taskId} is gone.`;
    return null;
  }
  const attemptId = newId("att");
  const history = [
    ...task.attempts.filter((attempt) => attempt.summary).map((attempt) => `Attempt by ${attempt.persona} ended ${attempt.outcome}: ${attempt.summary}`),
    ...answersForTask(deps.store.readCards(), slug, task.id, task.askedKeys)
  ];
  const brief = buildPersonaBrief({ project, plan, task, attemptId, history, artifacts: artifactsEnabled(deps.env) });

  // Claim before launching, so a crash between the two leaves a visible running task, not a double start.
  try {
    deps.store.updateProject(slug, (fresh) => claim(fresh, task.id, attemptId, at, launchedBy), at);
  } catch (error) {
    report.skipped = (error as Error).message;
    return null;
  }
  let workerId: string;
  try {
    workerId = (await deps.launcher.start({ project, plan, task, attemptId, brief })).id;
  } catch (error) {
    applyOutcome(deps.store, slug, task.id, { kind: "failed", summary: `The worker did not start: ${(error as Error).message}`, retryable: true }, at);
    report.skipped = launchedBy === "loop" ? "worker failed to start" : `The worker did not start: ${(error as Error).message}`;
    return null;
  }
  deps.store.updateProject(slug, (fresh) => {
    const attempt = fresh.tasks.find((item) => item.id === task.id)?.attempts.find((item) => item.id === attemptId);
    if (attempt) attempt.workerId = workerId;
  }, at);
  return { taskId: task.id, attemptId, persona: task.persona };
}

/**
 * Why a hand launch in this project would be refused right now, or null.
 * The same checks launchTask makes, so callers can refuse before changing anything.
 */
export function launchRefusal(deps: Pick<TickDeps, "store" | "provider" | "model" | "spendCheck">, project: LoopProject, at: Date): string | null {
  if (deps.store.isKilled()) return "The loop's OFF switch is set, so nothing new starts. Clear it with `arcadia loop on`, then launch again.";
  const cap = projectCap(project, at);
  if (!cap.ok) return `${project.title} can't start another worker: ${cap.reason}.`;
  const spend = (deps.spendCheck ?? defaultSpendCheck)(deps.provider, deps.model);
  return spend.ok ? null : spend.reason;
}

export interface LaunchResult {
  taskId: string;
  attemptId: string;
  persona: string;
}

/**
 * The operator's hand launch of one ready task, now, outside the tick's
 * queue order. It does not need the loop's flag or config switch (the press
 * is the operator's own act), but every other rail holds: the OFF switch,
 * the project's pause, concurrency and daily caps, and the spend guard. The
 * attempt is marked launchedBy "operator", so its first failure raises a card.
 * Throws with a plain reason when anything refuses.
 */
/**
 * Runs fn while holding the tick lock, waiting up to lockWaitMs for a tick or
 * another launch to finish. Every hand launch reads, checks, prepares and
 * starts inside one hold, so two presses can't both start the same step.
 */
export async function withLaunchLock<T>(deps: Pick<TickDeps, "store" | "now">, fn: () => Promise<T>, lockWaitMs = 5_000): Promise<T> {
  const now = deps.now ?? (() => new Date());
  let release = deps.store.acquireTickLock(now());
  for (let waited = 0; !release && waited < lockWaitMs; waited += 250) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    release = deps.store.acquireTickLock(now());
  }
  if (!release) throw new Error("A loop tick or another launch is running right now. Try again in a minute.");
  try {
    return await fn();
  } finally {
    release();
  }
}

/** launchTask's body, for a caller that already holds the lock. */
export async function launchTaskLocked(deps: TickDeps, slug: string, taskId: string): Promise<LaunchResult> {
  const now = deps.now ?? (() => new Date());
  const project = deps.store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
  if (task.withdrawn) throw new Error(`Task ${taskId} was withdrawn from its plan.`);
  if (task.status !== "ready") throw new Error(`"${task.title}" is ${task.status}, not ready to launch.`);
  if (task.acceptance.length === 0) throw new Error(`"${task.title}" has no acceptance criteria, so it can't start.`);
  const at = now();
  const refusal = launchRefusal(deps, project, at);
  if (refusal) throw new Error(refusal);
  const report = { skipped: null as string | null };
  const started = await startTask(deps, slug, task.planId, task.id, "operator", at, report);
  if (!started) throw new Error(report.skipped ?? "The worker did not start.");
  return started;
}

export async function launchTask(deps: TickDeps, slug: string, taskId: string, lockWaitMs = 5_000): Promise<LaunchResult> {
  const now = deps.now ?? (() => new Date());
  if (deps.store.isKilled()) throw new Error(launchRefusal(deps, deps.store.requireProject(slug), now()) ?? "The loop's OFF switch is set.");
  return withLaunchLock(deps, () => launchTaskLocked(deps, slug, taskId), lockWaitMs);
}

/**
 * Polls every running worker and settles merged pull requests, and starts
 * nothing. It records results only, so it runs whatever the loop's switches
 * say: a hand-launched worker is still watched while the loop is off. Takes
 * the tick lock; returns null when a tick holds it.
 */
export async function pollWorkers(deps: TickDeps): Promise<ProjectTickReport[] | null> {
  const now = deps.now ?? (() => new Date());
  const release = deps.store.acquireTickLock(now());
  if (!release) return null;
  const reports: ProjectTickReport[] = [];
  try {
    for (const slug of deps.store.listProjectSlugs()) {
      const report: ProjectTickReport = { project: slug, polled: [], started: null, skipped: null };
      reports.push(report);
      try {
        await pollRunning(deps, slug, report, now);
        await resolveMerges(deps, slug, report, now);
      } catch (error) {
        report.skipped = `error: ${(error as Error).message}`;
      }
    }
  } finally {
    release();
  }
  return reports;
}

function claim(project: LoopProject, taskId: string, attemptId: string, at: Date, launchedBy: "loop" | "operator" = "loop"): void {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task || task.status !== "ready") throw new Error(`Task ${taskId} is no longer ready.`);
  task.status = "running";
  task.attempts.push({ id: attemptId, persona: task.persona, workerId: null, startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [], ...(launchedBy === "operator" ? { launchedBy } : {}) });
  task.updatedAt = at.toISOString();
  const day = localDay(at, project.settings.timeZone);
  project.startsByDay = { [day]: (project.startsByDay[day] ?? 0) + 1 };
}

function minutesSince(iso: string, now: Date): number {
  return (now.getTime() - Date.parse(iso)) / 60_000;
}
