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
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { blockedOptions, causeWords, concernLines, skillLines } from "./closeout.js";
import { artifactsEnabled, importArtifacts } from "./artifacts.js";
import { answerCard, answersForTask, batchPending, raiseCard } from "./cards.js";
import { syncFixIts, type FixItResult } from "./fixIt.js";
import { dailyGoalHolds } from "./dailyGoal.js";
import { activeOffDuty, offDutyAllows, type OffDutyRecord } from "./offDuty.js";
import { openDecision } from "./decisionBreak.js";
import { activeFocus, focusAlerts, holdFocusCards, interruptionChoice, type FocusAlert, type FocusRecord } from "./focusFirewall.js";
import { focusOrder } from "./focusPeriod.js";
import { deployHost, pollRelease, prepareRelease, sharedRelease, type DeployApp, type DeployHost } from "./hostDeploy.js";
import { addDeployStep, appOnlyShip, betaCardLine, betaOnlyShip, deployCardLine, deployNote, selfShipCardLine, selfUpdatingApp } from "./deployStep.js";
import { checkDetected, detectionWords, isDetectTask, mergeDetected, repoHostKnown, type AddressCheck } from "./detectServices.js";
import { cardGaps } from "./notBuilt.js";
import { askedPlanIds, momentumCard, MOMENTUM_ENV, MOMENTUM_KEY, runDry, staleAskedCards, staleMomentumCards } from "./momentum.js";
import { allTaskChecksPassed, heldReason, NOTHING_READY, isHostDeployTask, isOperatorTask, isSelfProject, isVisionBoardProof, newId, nextReadyTask, operatorWaitReason, requirePlan, samePlanBarrier, settlePlanIfComplete, waitsForVisionProof } from "./model.js";
import { syncOperatorSteps } from "./operatorSteps.js";
import { flagStrandedPlans } from "./strandedPlan.js";
import { originRepo } from "./setUpBoard.js";
import { releaseReturnPings, takeReturnPings, wakeBoardSteps, wakeProjectPlans, type ReturnPing } from "./returns.js";
import { editNote, listNotes, missedNotes, withdrawNote, writeNote, type NoteView } from "./notes.js";
import { STANDING_OPTION, addStanding, readStanding, standingMatch, standingShape, type StandingRule } from "./standing.js";
import { answerForOption, ASK_DETAIL_MAX, askOptions, describeAsk, readAsks, permitWaitMinutes, recordAskCard, sameAsk, sameRequest, workerAutoMode, writeAskAnswer, type PermitAsk } from "./permit.js";
import { parseFrontmatter } from "../timeline/collectors/governed.js";
import { neverAutoApproved, plainForPermit, worthAnotherWay, type PlainAsk } from "./plain.js";
import { chooseScope, LEAN_BRIEF_ENV, type BriefFallback, type BriefVariant } from "./briefScope.js";
import { sampleAttempt, sampleVariant } from "./startupSample.js";
import { buildPersonaBrief, personaName, readMemoryIndex } from "./personas.js";
import { listProjectSkills } from "./skills.js";
import { activePlugins } from "./plugins.js";
import { endHold, holdChoice } from "./hold.js";
import { fixTarget, recoveryNote, recoveryOn, type Recovery } from "./recovery.js";
import { FixAlreadyOver, fixLaunchWait, fixOver, fixReason, retainedFixWork, type FixPrReader } from "./prCustody.js";
import { handBack, returnUnstartedDeploy, settleStuck, startRecovery, takeOver } from "./recoverStuck.js";
import { recordTriagePass, triageOn } from "./triage.js";
import { defaultSpendCheck, localDay, loopGate, projectCap, type SpendCheck } from "./rails.js";
import { queueScheduled, reconcileScheduleQuestions } from "./recurring.js";
import { nextOccurrence } from "./recurringTime.js";
import { KEPT_IN_APP, pingChoices, pingsFor } from "./pingKinds.js";
import { quietNow } from "./quietNights.js";
import { operatorPort } from "./serveLock.js";
import type { CardsFile, LoopStore } from "./store.js";
import type { CardBatch, DecisionCard, LoopPlan, LoopProject, LoopTask, ModelChoice, StoppedHandoff, TaskAttempt, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "./types.js";
import type { VisionCheckpoints } from "./visionCheckpoint.js";
import { beginDispatch } from "./startupTelemetry.js";
import { harnessById } from "./harness/index.js";
import { resolveChoice } from "./harness/models.js";
import { agentSettings } from "./agents.js";

const CHECKPOINT_GRACE_MS = 120_000;

export interface TickDeps {
  /** Host-only inputs for one locked startup benchmark launch. */
  startupSample?: { taskId: string; requestKey: string; choice: ModelChoice; request: string };
  deployHost?: DeployHost;
  deployApp?: DeployApp | null;
  store: LoopStore;
  launcher: WorkerLauncher;
  /** Provider id the launcher spends against, for the spend guard. */
  provider: string;
  model?: string;
  spendCheck?: SpendCheck;
  /** Called with each digest of new cards. Keep it short: a line and links. */
  notify?: (batch: CardBatch, cards: DecisionCard[]) => Promise<boolean | void> | boolean | void;
  /** For the app's worker watch: whether a digest would go anywhere now. Absent means yes. */
  notifyOn?: () => boolean;
  /** Whether pings that can wait are held now (quietNights.ts). Absent means never. */
  quietNow?: (now: Date) => boolean;
  /**
   * Sends one ping for each plan or Focus Board step that came back from the
   * back burner by itself (returns.ts). Absent: returns aren't pinged (and
   * stay unpinged, so a later tick with a pinger can still send them).
   * Returns the pings that reached no one (nothing returned: all were sent);
   * those, and all of them when it throws, are tried again on a later tick.
   */
  returnPing?: (pings: ReturnPing[]) => Promise<ReturnPing[] | void> | ReturnPing[] | void;
  /**
   * Reports a pull request's state. Without it, PRs a worker opened stay
   * pending: dependents never start on an unmerged change.
   */
  mergeCheck?: MergeCheck;
  /** Live GitHub read for custody and settlement of PR repair workers. */
  readFixPr?: FixPrReader;
  /**
   * The host's setup checks (fixIt.ts hostFixItChecks). Each tick a failing
   * check raises or updates one fix-it card and a passing one closes it.
   * Absent: no setup is checked.
   */
  fixItChecks?: () => Promise<FixItResult[]>;
  /**
   * Checks one address a Detect services worker reported (detectServices.ts).
   * Absent: the loop's own GET (fetchAddressCheck). The worker never checks.
   */
  checkAddress?: AddressCheck;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  visionCheckpoints?: VisionCheckpoints;
  /**
   * How long a tick waits for another holder of the tick lock (default: not at
   * all). The timer sets it: the operator app's worker watch takes the same
   * lock every 30 seconds, and a timer that gave up at once lost its whole
   * ten-minute turn, so ready work didn't start.
   */
  tickLockWaitMs?: number;
  /** Aborted when the timer is stopped: a tick still waiting for the lock then starts nothing. */
  tickSignal?: AbortSignal;
}

/** The timer's wait for the tick lock: longer than one worker watch takes, far shorter than its interval. */
export const TIMER_LOCK_WAIT_MS = 3 * 60_000;

export type MergeState = "merged" | "open" | "closed" | "unknown";
/**
 * A pull request's state. With headPrefix, a PR whose head branch doesn't
 * start with it reads "unknown": the caller asked about its own branch's PR.
 */
export type MergeCheck = (url: string, options?: { headPrefix?: string }) => Promise<MergeState>;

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

/** Takes the tick lock, trying again every quarter second for up to waitMs; null when it stayed taken or the wait was aborted. */
async function waitForTickLock(store: Pick<LoopStore, "acquireTickLock">, now: () => Date, waitMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
  let release = store.acquireTickLock(now());
  for (let waited = 0; !release && waited < waitMs && !signal?.aborted; waited += 250) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    release = store.acquireTickLock(now());
  }
  return release;
}

export async function runTick(deps: TickDeps): Promise<TickReport> {
  const now = deps.now ?? (() => new Date());
  let gate = loopGate(deps.store, deps.env);
  if (gate.state === "disabled") return { gate: "disabled", reason: gate.reason, projects: [], batch: null };
  const spendCheck = deps.spendCheck ?? defaultSpendCheck;
  const reports: ProjectTickReport[] = [];
  // The checks run commands (seconds each), so they run before the lock; their results are applied under it.
  const checkedFrom = now();
  const setup = await setupChecks(deps);
  const release = await waitForTickLock(deps.store, now, deps.tickLockWaitMs ?? 0, deps.tickSignal);
  if (!release) return { gate: gate.state, reason: "Another tick is still running.", projects: [], batch: null };
  let batch: CardBatch | null;
  let returns: ReturnPing[];
  try {
    if (deps.tickSignal?.aborted) return { gate: gate.state, reason: "The timer was stopped.", projects: [], batch: null };
    // The operator may have turned the loop off while this tick waited.
    gate = loopGate(deps.store, deps.env);
    if (gate.state === "disabled") return { gate: "disabled", reason: gate.reason, projects: [], batch: null };
    const watchingSince = deps.store.observeWatch(now());
    for (const slug of deps.store.listProjectSlugs()) {
      const report: ProjectTickReport = { project: slug, polled: [], started: null, skipped: null };
      reports.push(report);
      try {
        await pollRunning(deps, slug, report, now, watchingSince);
        closeOrphanAsks(deps, slug, now());
        await resolveMerges(deps, slug, report, now);
        await resolveMergedFailures(deps, slug, now);
        flagStrandedPlans(deps.store, slug, now());
        // A parked plan whose time came is back before anything starts, so it can start this tick.
        wakeProjectPlans(deps.store, slug, now());
        await settleStuck(deps, slug, now);
        if (gate.state === "killed") {
          handBack(deps, slug, now(), true);
          report.skipped = gate.reason;
          continue;
        }
        // A stuck task is older than anything still in the queue, so it goes first; one start per project per tick either way.
        await recoverStuck({ ...deps, spendCheck }, slug, report, now);
        if (report.started) continue;
        await startScheduled(deps, slug, report, now());
        if (report.started) continue;
        await maybeStart(deps, slug, report, spendCheck, now);
        // A worker that didn't start just now is Arcadia's to try again before anyone hears of it.
        await takeOver(deps, slug, now);
      } catch (error) {
        // One project's problem never stops the others or the card batch.
        report.skipped = `error: ${(error as Error).message}`;
      }
    }
    try {
      // An operator step whose turn came shows on the Focus Board as theirs. Runs while the loop is off too: it starts nothing.
      syncOperatorSteps(deps.store.stateDir, deps.store.listProjectSlugs().map((slug) => deps.store.requireProject(slug)), now());
    } catch {
      // The board is a view; trouble writing it never stops the tick.
    }
    returns = takeReturns(deps, now);
    applySetupChecks(deps, setup, now(), checkedFrom);
    batch = takeDigest(deps, now);
  } finally {
    release();
  }

  await deliverReturns(deps, returns, now);
  await deliverDigest(deps, batch, now);
  try {
    if (triageOn(deps.store)) {
      recordTriagePass(deps.store, deps.env ?? process.env, now());
    }
  } catch (error) {
    // The record is a view of the tick's work; trouble writing it never fails the tick.
    console.error(`Triage record not written: ${(error as Error).message}`);
  }
  return { gate: gate.state, reason: gate.state === "killed" ? gate.reason : null, projects: reports, batch };
}

async function pollRunning(deps: TickDeps, slug: string, report: ProjectTickReport, now: () => Date, watchingSince: Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  recoverFailureCards(deps.store, project, now(), deps.env);
  reconcileScheduleQuestions(deps.store, project, now());
  for (const task of project.tasks.filter((item) => item.status === "running")) {
    let attempt = task.attempts.at(-1);
    let outcome: WorkerOutcome | null;
    if (task.scheduleId && project.schedules?.find((job) => job.id === task.scheduleId)?.reminder) {
      finishAttempt(deps, slug, task.id, { kind: "done", summary: task.title }, now());
      report.polled.push({ taskId: task.id, outcome: "done" });
      continue;
    }
    if (attempt?.hostDeploy) {
      outcome = await pollRelease(deps.store, project, task, attempt, deps.deployHost ?? deployHost, deps.deployApp, now(), deps.env);
      report.polled.push({ taskId: task.id, outcome: outcome?.kind ?? "running" });
      if (outcome) finishAttempt(deps, slug, task.id, outcome, now());
      continue;
    }
    if (attempt && attempt.workerId === null) {
      // The host stopped between starting a worker and saving its handle: adopt it rather than start another.
      const found = deps.launcher.findByAttempt?.(attempt.id) ?? null;
      if (found) {
        recordHandle(deps.store, slug, task.id, attempt.id, found, now());
        attempt = { ...attempt, workerId: found.id, sessionId: found.sessionId ?? attempt.sessionId };
      }
    }
    if (attempt && attempt.workerId !== null && !attempt.sessionId && deps.launcher.sessionOf) {
      // A harness that names its own session (Codex) reports it once it has started: save it so the session can be resumed.
      const sessionId = deps.launcher.sessionOf({ id: attempt.workerId });
      if (sessionId) {
        recordHandle(deps.store, slug, task.id, attempt.id, { id: attempt.workerId, sessionId }, now());
        attempt = { ...attempt, sessionId };
      }
    }
    const target = fixTarget(task);
    if (target && deps.readFixPr && attempt) {
      const live = await deps.readFixPr(target);
      const over = live && fixOver(live, fixReason(task));
      if (live && over) {
        const workerId = attempt.workerId;
        const stopped = !workerId || await (deps.launcher.stop
          ? deps.launcher.stop({ id: workerId })
          // Without a stop capability, settle only once the worker exits on its own.
          : deps.launcher.poll({ id: workerId }).then((outcome) => outcome !== null)
        ).catch(() => false);
        if (!stopped) {
          report.polled.push({ taskId: task.id, outcome: "running" });
          report.skipped = `PR #${target.number} is ${over}, but its fixer could not be stopped yet.`;
          continue;
        }
        if (workerId) serviceAsks(deps, slug, task, workerId, true, now());
        finishStoppedFix(deps, slug, task.id, workerId, target, live.head, over, now());
        report.polled.push({ taskId: task.id, outcome: "done" });
        continue;
      }
    }
    if (!attempt || attempt.workerId === null) {
      outcome = { kind: "failed", summary: attempt?.summary ?? "The running task had no worker handle.", retryable: true };
    } else {
      try {
        outcome = await deps.launcher.poll({ id: attempt.workerId });
      } catch (error) {
        outcome = { kind: "failed", summary: `Polling the worker failed: ${(error as Error).message}`, retryable: true };
      }
    }
    const handle = attempt?.workerId ? { id: attempt.workerId } : null;
    const request = handle && deps.launcher.contextRequest?.(handle);
    if (attempt && request && (!outcome || outcome.handoffStopped) && attempt.launchedBy !== "help" && !sampleAttempt(attempt)) {
      if (!attempt.contextHandoff) {
        deps.store.updateProject(slug, (fresh) => {
          const current = fresh.tasks.find((item) => item.id === task.id)?.attempts.at(-1);
          if (current?.id !== attempt?.id || !current) return;
          current.contextHandoff = { reason: request.reason };
          current.contextFailures = 0;
          current.handoffRequired = true;
        }, now());
      }
      if (!outcome && now().getTime() < Math.min(Date.parse(request.at) + CHECKPOINT_GRACE_MS, contextDeadline(project, task, attempt))) continue;
    }
    if (attempt && (attempt.contextHandoff || (request && (!outcome || outcome.handoffStopped) && attempt.launchedBy !== "help" && !sampleAttempt(attempt))) &&
        (!outcome || (outcome.kind === "failed" && (outcome.handoffStopped || outcome.retryable !== false)))) {
      // Even a poll error cannot prove the process is gone. A restarted host rechecks this fence.
      if (!handle || !(await deps.launcher.stop?.(handle).catch(() => false))) continue;
      serviceAsks(deps, slug, task, handle.id, true, now());
      await continueAtContextLine(deps, slug, task.id, attempt.id, outcome ?? {
        kind: "failed", summary: "The worker was stopped at the context line.", ...deps.launcher.handoffOutcome?.(handle)
      }, now());
      continue;
    }
    if (attempt?.contextFrom && outcome && (!handle || outcome.handoffUnconfirmed)) {
      await continueAtContextLine(deps, slug, task.id, attempt.id, outcome, now());
      continue;
    }
    let stalled = false;
    let stoppedByWatch = false;
    if (outcome === null && attempt && attempt.workerId !== null) {
      const { stallMinutes, maxRunMinutes } = project.settings;
      const lastSeen = deps.launcher.lastActivity?.({ id: attempt.workerId }) ?? null;
      // Quiet time counts from the newest of: its last output, its start, and the moment watching resumed after a sleep.
      const quietSince = Math.max(lastSeen?.getTime() ?? 0, Date.parse(attempt.startedAt), watchingSince.getTime());
      const quiet = lastSeen !== null && stallMinutes > 0 ? (now().getTime() - quietSince) / 60_000 : 0;
      // The backstop counts wall time, so it waits out the first stallMinutes after a sleep like the stall check does.
      const overdue = now().getTime() > contextDeadline(project, task, attempt) && minutesSince(watchingSince.toISOString(), now()) > stallMinutes;
      if (quiet > stallMinutes || overdue) {
        // Persist the intent first, so a host exit after stopping cannot turn a handoff into a clean retry.
        if (deps.launcher.saveHandoff) markHandoffRequired(deps.store, slug, task.id, attempt.id, now());
        // Stop it first: a retry must never run beside a worker that is still spending.
        let stopped: boolean;
        try {
          stopped = deps.launcher.stop !== undefined && await deps.launcher.stop({ id: attempt.workerId });
        } catch {
          stopped = false;
        }
        if (!stopped) {
          report.polled.push({ taskId: task.id, outcome: "running" });
          report.skipped = `worker for ${task.id} is ${overdue ? "past its deadline" : `quiet for ${Math.round(quiet)} minutes`} and could not be stopped; it stays running`;
          continue;
        }
        stoppedByWatch = true;
        stalled = !overdue;
        outcome = overdue
          ? { kind: "failed", summary: `The worker ran past ${maxRunMinutes} minutes and was stopped.`, retryable: true }
          : { kind: "failed", summary: `The worker went quiet (no output for ${stallMinutes} minutes) and was stopped.`, retryable: true };
      }
    }
    if (attempt?.workerId) serviceAsks(deps, slug, task, attempt.workerId, outcome !== null, now());
    if (outcome && attempt?.workerId) outcome = withMissedNotes(deps, task, attempt.workerId, outcome);
    report.polled.push({ taskId: task.id, outcome: outcome?.kind ?? "running" });
    if (!outcome) continue;
    let handoff: WorkerStartRequest["handoff"];
    if (attempt?.workerId && deps.launcher.saveHandoff && outcome.kind === "failed" && (stoppedByWatch || attempt.handoffRequired || outcome.usageLimited)) {
      if (!stoppedByWatch && !attempt.handoffRequired) markHandoffRequired(deps.store, slug, task.id, attempt.id, now());
      try {
        handoff = saveHandoff(deps, project, task, attempt, outcome.summary) ?? undefined;
      } catch (error) {
        if (stalled) markStalled(deps.store, slug, task.id, now());
        finishAttempt(deps, slug, task.id, { kind: "failed", summary: `${outcome.summary} Handoff blocked: ${(error as Error).message}`, retryable: false }, now());
        continue;
      }
    }
    if (stalled && attempt && !attempt.afterStall) {
      // The first stall restarts the task once, at once, whoever launched it.
      const restarted = await restartAttempt(deps, slug, task.id, attempt.id, outcome, now(), handoff);
      if (restarted.ok) continue;
      outcome = { kind: "failed", summary: `${outcome.summary} It could not be restarted: ${restarted.reason}`, retryable: false };
    } else if (stalled) {
      outcome = { kind: "failed", summary: `${outcome.summary} It had already been restarted once after going quiet, so it is yours to look at.`, retryable: false };
    }
    if (stalled) markStalled(deps.store, slug, task.id, now());
    if (outcome.kind === "failed" && outcome.usageLimited && attempt && deps.launcher.agents) {
      // Out of usage isn't the task's fault: set the agent aside and carry on with another that is on, at once.
      deps.launcher.agents.limited(outcome.usageLimited.agent, new Date(outcome.usageLimited.until));
      const moved = await restartAttempt(deps, slug, task.id, attempt.id, outcome, now(), handoff);
      if (moved.ok) continue;
      outcome = { ...outcome, summary: `${outcome.summary} No other coding agent could take over: ${moved.reason}` };
    }
    if (outcome.kind === "done" && isDetectTask(task) && outcome.services !== undefined) {
      // The loop checks each reported address itself; what the worker claimed about it is replaced.
      // Only origins, and only hosts the repo's tracked files name (or loopback): a worker can't send data out through the check.
      outcome = { ...outcome, services: (await checkDetected(outcome.services, { check: deps.checkAddress, hostKnown: repoHostKnown(project.repoPath) })) as unknown[] };
    }
    finishAttempt(deps, slug, task.id, outcome, now());
  }
}

/** A context transfer uses the same wall-clock allowance as the first session in its chain. */
function contextDeadline(project: LoopProject, task: LoopTask, attempt: TaskAttempt): number {
  let source = attempt;
  for (let hops = 0; source.contextFrom && hops < task.attempts.length; hops += 1) {
    const previous = task.attempts.find((item) => item.id === source.contextFrom);
    if (!previous) break;
    source = previous;
  }
  return Date.parse(source.startedAt) + project.settings.maxRunMinutes * 60_000;
}

/** What the stopped session's record says is safe and what isn't known. Saving again only refreshes that record. */
function stoppedHandoff(deps: TickDeps, project: LoopProject, task: LoopTask, source: TaskAttempt | undefined): StoppedHandoff {
  const unread: StoppedHandoff = { saved: [], uncertain: ["What was saved: the stopped session's working copy couldn't be read"] };
  if (!source?.workerId || !source.contextHandoff) return unread;
  try {
    return saveHandoff(deps, project, task, source, source.contextHandoff.reason)?.stopped ?? unread;
  } catch {
    return unread;
  }
}

function stoppedSummary(reason: string, { saved, uncertain }: StoppedHandoff): string {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
  return [
    `This work stopped partway, and Arcadia couldn't carry it on by itself. ${reason}`,
    ...(saved.length ? [`**Saved**\n${list(saved)}`] : []),
    `**Uncertain**\n${uncertain.length ? list(uncertain) : "- Nothing that Arcadia knows of"}`
  ].join("\n\n");
}

/** The tick lock serializes claims. Context failures are counted on the active attempt. */
async function continueAtContextLine(deps: TickDeps, slug: string, taskId: string, activeId: string, outcome: WorkerOutcome, at: Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  const active = task?.attempts.at(-1);
  if (!task || task.status !== "running" || active?.id !== activeId) return;
  const source = active.contextHandoff ? active : task.attempts.find((item) => item.id === active.contextFrom);
  const failures = active.contextFailures ?? 0;
  const final = (reason: string) => {
    const handoffFailed = stoppedHandoff(deps, project, task, source);
    return finishAttempt(deps, slug, task.id, {
      kind: "failed", retryable: false, handoffFailed, usage: outcome.usage, ranOn: outcome.ranOn, summary: stoppedSummary(reason, handoffFailed)
    }, at);
  };
  if (!source?.workerId || !source.contextHandoff) return final("The stopped session's record could not be found.");
  if (!active.contextHandoff && failures >= 1) return final(outcome.summary);

  // A failed, unconfirmed replacement cannot have used tools. Always retry from the original predecessor.
  const plan = requirePlan(project, task.planId);
  const replacement = !active.contextHandoff;
  const deadline = contextDeadline(project, task, source);
  try {
    if (task.withdrawn) throw new Error("The task was withdrawn from its plan.");
    const handoff = saveHandoff(deps, project, task, source, source.contextHandoff.reason);
    if (!handoff) throw new Error("The stopped worker's working copy could not be verified.");
    if (deps.store.isKilled()) throw new Error("The loop's OFF switch is set.");
    if (project.settings.paused) throw new Error("The project is paused.");
    if (task.scheduleId && scheduledHeld(deps, at)) throw new Error("Scheduled work is paused.");
    if (at.getTime() >= deadline) throw new Error("The task reached its original run deadline.");
    const day = localDay(at, project.settings.timeZone);
    if ((project.startsByDay[day] ?? 0) >= project.settings.maxStartsPerDay) throw new Error("The daily start limit is reached.");

    const earlier = task.attempts.slice(0, task.attempts.indexOf(source));
    const lastReset = earlier.filter((item) => item.resetByOperator).at(-1);
    const prior = earlier.slice(lastReset ? earlier.indexOf(lastReset) + 1 : 0).filter((item) => item.contextHandoff?.streak !== undefined);
    const seen = new Set(prior.flatMap((item) => item.contextHandoff?.finished ?? []));
    const finished = (handoff.finished ?? []).filter((step) => !seen.has(step));
    const streak = finished.length > 0 ? 1 : (prior.at(-1)?.contextHandoff?.streak ?? 0) + 1;
    if (streak >= 3) return final("The task reached the context line three times without a finished step between them.");

    const agent = deps.launcher.agentOf?.({ id: source.workerId });
    if (agent !== "codex" && agent !== "claude") throw new Error("The original worker's coding agent is unknown or cannot confirm a handoff.");
    if (deps.launcher.agents && !agentSettings(deps.store, deps.env).order.includes(agent)) throw new Error("The original coding agent is turned off.");
    const harness = harnessById(agent);
    const fixed = resolveChoice(harness, task.modelChoice);
    if (!deps.launcher.agents && !fixed.ok) throw new Error(fixed.reason);
    const pick = chooseAgent({ ...deps, provider: harness.spendProvider, model: fixed.ok ? fixed.choice.model ?? undefined : undefined }, at, agent, undefined, task.modelChoice);
    if (!pick.ok) throw new Error(pick.reason);

    const id = newId("att");
    const dispatch = beginDispatch();
    const chosen = briefFor(deps, project, plan, task, id);
    deps.store.updateProject(slug, (fresh) => {
      const item = fresh.tasks.find((entry) => entry.id === taskId);
      const last = item?.attempts.at(-1);
      const original = item?.attempts.find((entry) => entry.id === source.id);
      if (!item || item.status !== "running" || item.withdrawn || !last || last.id !== activeId || !original?.contextHandoff) throw new Error("The task changed during the handoff.");
      if (deps.store.isKilled() || fresh.settings.paused || (fresh.startsByDay[day] ?? 0) >= fresh.settings.maxStartsPerDay) throw new Error("A start limit changed during the handoff.");
      if (item.updatedAt !== task.updatedAt || !isDeepStrictEqual(fresh.settings, project.settings) || !isDeepStrictEqual(requirePlan(fresh, task.planId), plan)) {
        throw new Error("The approved work or its settings changed during the handoff.");
      }
      Object.assign(original.contextHandoff, { finished, streak });
      closeAttempt(last, { ...outcome, kind: "failed", summary: replacement ? outcome.summary : original.contextHandoff.reason }, at);
      item.attempts.push({ id, workerId: null, persona: item.persona, launchedBy: source.launchedBy, recovery: source.recovery,
        startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [],
        continuedFrom: source.id, contextFrom: source.id, contextFailures: replacement ? 1 : failures });
      item.updatedAt = at.toISOString();
      fresh.startsByDay = { [day]: (fresh.startsByDay[day] ?? 0) + 1 };
    }, at);
    try {
      const started = await deps.launcher.start({ agent, project, plan, task, attemptId: id, brief: chosen.brief,
        handoff: { ...handoff, context: true, deadline }, startup: dispatch.end(null, task, "loop", chosen), fallback: chosen.fallback });
      recordHandle(deps.store, slug, task.id, id, started, at);
    } catch (error) {
      // Leave the durable claim in place. The next poll adopts a process if it started, otherwise it retries.
      deps.store.updateProject(slug, (fresh) => {
        const last = fresh.tasks.find((item) => item.id === taskId)?.attempts.at(-1);
        if (last?.id === id) last.summary = `The replacement failed to start: ${(error as Error).message}`;
      }, at);
    }
  } catch (error) {
    const reason = (error as Error).message;
    if (replacement || failures >= 1) return final(reason);
    deps.store.updateProject(slug, (fresh) => {
      const last = fresh.tasks.find((item) => item.id === taskId)?.attempts.at(-1);
      if (last?.id === activeId) last.contextFailures = 1;
    }, at);
  }
}

/**
 * A note the operator sent as the worker was finishing (after its last Stop
 * hook) never reached it, though the operator was told it would. Say so in
 * the attempt's summary, where the operator reads how it ended.
 */
function withMissedNotes(deps: TickDeps, task: LoopTask, workerId: string, outcome: WorkerOutcome): WorkerOutcome {
  let dir: string | null;
  try {
    dir = deps.launcher.notesDir?.({ id: workerId }) ?? null;
  } catch {
    return outcome;
  }
  if (!dir) return outcome;
  const missed = missedNotes(dir);
  if (missed.length === 0) return outcome;
  const who = personaName(task.persona);
  const quoted = missed.map((text) => `"${text.length > 200 ? `${text.slice(0, 199)}…` : text}"`).join(", ");
  const line = missed.length === 1
    ? `${who} finished before it read your note (${quoted}), so it didn't act on it. Write again to pick its session back up.`
    : `${who} finished before it read your ${missed.length} notes (${quoted}), so it didn't act on them. Write again to pick its session back up.`;
  return { ...outcome, summary: outcome.summary ? `${outcome.summary} ${line}` : line };
}

/**
 * A worker's permission questions (permit.ts): each new one becomes a
 * needs-you card, each answered card goes back to the worker, and a question
 * that can no longer be answered (the worker ended, or the server gave up
 * waiting) has its card closed so it stops asking for the operator.
 */
function serviceAsks(deps: TickDeps, slug: string, task: LoopTask, workerId: string, ended: boolean, at: Date): void {
  const dir = deps.launcher.asksDir?.({ id: workerId }) ?? null;
  if (!dir) return;
  let asks: PermitAsk[];
  try {
    asks = readAsks(dir);
  } catch {
    return;
  }
  // What the Project's record says, read once for the whole pass: it can be megabytes, and every waiting request needs it.
  // Nothing else runs in between, so each request would read the same.
  let project: { title: string | null; recordSlug: string | null; auto: boolean; context: ReturnType<typeof standingContext> } | null = null;
  const about = () => project ??= {
    title: projectTitle(deps, slug),
    recordSlug: recordSlug(deps, slug),
    // Auto mode: a step the plain table reads as routine (look, check, build inside its own copy) needs no card.
    // Only "routine" passes; anything the table can't read, or reads as check or riskier, still asks.
    auto: !task.scheduleId && workerAutoMode(deps.store.readProject(slug)?.settings, deps.env),
    context: standingContext(deps, slug, workerId)
  };
  const judge = (ask: PermitAsk, options: ReturnType<typeof askOptions>) => {
    const plain = plainWords(() => plainForPermit(ask.tool, ask.input, {
      project: about().title,
      slug,
      recordSlug: about().recordSlug,
      workspace: worktreeFor(deps, workerId),
      shellStartsInWorktree: deps.launcher.shellStartsInWorktree?.(workerId),
      repo: about().context.repo,
      isolatedBrowser: isolatedBrowserFor(deps, workerId),
      operatorPort: operatorPort(deps.store.stateDir)
    }, options));
    const { auto } = about();
    // A routine request whose card would quote a pull request description in part is still Arcadia's to approve (describeAsk).
    const allowed = plain?.tier === "routine" && auto && (options.some((option) => option.id === "allow") || describeAsk(ask.tool, ask.input).complete);
    return { plain, auto, allowed };
  };
  for (const ask of asks) {
    try {
      if (ask.answer === null && ask.cardId === null) {
        if (ended) continue;
        // Nobody waits for it any more: no card.
        if (waiterGone(dir, ask)) {
          writeAskAnswer(dir, ask.id, { behavior: "deny", message: "The worker stopped waiting.", by: "arcadia" });
          continue;
        }
        // The worker asked again for what an open card already asks: this ask shares that card and its answer.
        const twin = task.scheduleId ? undefined : asks.find((other) => other !== ask && other.cardId !== null && other.answer === null && sameAsk(other, ask)
          && deps.store.readCards().cards.some((card) => card.id === other.cardId && card.answer === null));
        if (twin?.cardId) {
          recordAskCard(dir, ask.id, twin.cardId);
          ask.cardId = twin.cardId;
          continue;
        }
        const { action, detail } = describeAsk(ask.tool, ask.input);
        const who = personaName(task.persona);
        const options = askOptions(ask.tool, ask.input);
        const { plain, auto, allowed } = judge(ask, options);
        const { context } = about();
        const shape = !task.scheduleId && options.some((option) => option.id === "allow") ? standingShape(ask.tool, ask.input, plain, context) : null;
        // An accepted rule answers requests that still qualify, in any Project, with or without auto mode.
        const standing = shape ? standingMatch(readStanding(deps.store.stateDir), ask.tool, ask.input, context) : null;
        if (standing) {
          writeAskAnswer(dir, ask.id, standingAnswer(standing));
          continue;
        }
        if (plain && allowed) {
          writeAskAnswer(dir, ask.id, { behavior: "allow", message: `Auto mode: ${plain.sentence}`, by: "auto" });
          continue;
        }
        // A request too long to show offers no yes, so a card for it would only keep the worker waiting for a no.
        if (!options.some((option) => option.id === "allow")) {
          writeAskAnswer(dir, ask.id, { behavior: "deny", message: TOO_LONG, by: "auto" });
          continue;
        }
        // A request that names no danger, but that Arcadia can't read or approve, is turned down once, with how to do it another
        // way, so the operator isn't shown shell they would have to decode. Nothing is allowed. The same request again means
        // the worker needs it: that one gets a card.
        if (plain && auto && worthAnotherWay(ask.tool, ask.input, plain) && !asks.some((other) => other !== ask && other.answer?.by === "auto" && other.answer.behavior === "deny" && sameRequest(other, ask))) {
          writeAskAnswer(dir, ask.id, { behavior: "deny", message: `Arcadia turned this down without asking the operator. ${plain.why?.includes("asks you") ? "It isn't in a form auto mode approves." : plain.why ?? ""} ${ANOTHER_WAY}`, by: "auto" });
          continue;
        }
        // The card says why it reached the operator: with auto mode off, that is the reason, whatever the tier.
        if (plain && !auto) plain.why = task.scheduleId
          ? "Scheduled work asks you once for each action outside its read tools."
          : "Auto mode is off for this project, so everything outside the builder's allow list asks you.";
        // An ask that must always be asked (going live, deleting, keys, anything unexplained) never offers a run-wide yes.
        // Words that failed to come out are no excuse for less care: without them, the run-wide yes goes too.
        const narrowed = task.scheduleId || !plain || neverAutoApproved(plain.tier) ? options.filter((option) => option.id !== "always") : options;
        const raised = deps.store.updateCards((file) => raiseCard(file, {
          project: slug,
          taskId: task.id,
          kind: "needs-you",
          questionKey: `permit:${workerId}:${ask.id}`,
          permissionRequestedAt: ask.at,
          title: `${who} wants to ${action}`.slice(0, 200),
          body: [`While working on "${task.title}", ${who} asked to ${action}. It isn't on the worker's allow list, so it is waiting for you.`, detail].filter(Boolean).join("\n\n"),
          options: narrowed,
          standingCandidate: shape ?? undefined,
          recommended: null,
          plain
        }, at));
        recordAskCard(dir, ask.id, raised.card.id);
        ask.cardId = raised.card.id;
        continue;
      }
      if (ask.cardId === null) continue;
      const card = deps.store.readCards().cards.find((item) => item.id === ask.cardId);
      if (!card) continue;
      if (ask.answer === null && !ended && waiterGone(dir, ask)) {
        // Nobody is waiting for this answer any more (the hook or server that asked timed out or ended, and the worker
        // carried on without it): the card would only be noise, so it closes now instead of when the run ends.
        writeAskAnswer(dir, ask.id, { behavior: "deny", message: "The worker stopped waiting.", by: "arcadia" });
        ask.answer = { behavior: "deny", message: "The worker stopped waiting.", by: "arcadia" };
        // A twin that shares this card and is still waiting keeps it open: the operator's answer still reaches that one.
        const waiting = asks.some((other) => other !== ask && other.cardId === card.id && other.answer === null && !waiterGone(dir, other));
        if (!waiting) closeAskCard(deps.store, card.id, "The worker stopped waiting for this answer and carried on without it, so nothing was allowed.", at, true);
        continue;
      }
      if (ask.answer === null) {
        // A rule saved since this card went up answers it too: the card closes and says so.
        const { context } = about();
        const current = card.answer || ended ? null : judge(ask, askOptions(ask.tool, ask.input));
        const standing = !task.scheduleId && current && card.options.some((option) => option.id === "allow") && standingShape(ask.tool, ask.input, current.plain, context)
          ? standingMatch(readStanding(deps.store.stateDir), ask.tool, ask.input, context) : null;
        if (standing) {
          const answer = standingAnswer(standing);
          if (writeAskAnswer(dir, ask.id, answer)) {
            closeAskCardWithAnswer(deps.store, card.id, answer.behavior === "allow" ? STANDING_OPTION : "deny", answer.message, at);
          }
          continue;
        }
        // Arcadia learned since this card went up that the request is routine (an update, or auto mode turned on): it no longer needs the operator.
        if (current?.plain && current.allowed) {
          // Another answer may have got there first: then the next poll closes the card with that one.
          const delivered = writeAskAnswer(dir, ask.id, { behavior: "allow", message: `Auto mode: ${current.plain.sentence}`, by: "auto" });
          if (delivered) closeAskCardWithAnswer(deps.store, card.id, "allow", "Arcadia now knows this is routine, so it went ahead without you.", at);
          continue;
        }
        // The operator is away: the worker is told no and carries on without it, rather than holding its task and place for hours.
        // This also reaches a worker started before the wait got shorter.
        if (!card.answer && !ended && at.getTime() - Date.parse(ask.at) > permitWaitMinutes(deps.env) * 60_000) {
          const none = { behavior: "deny" as const, message: NOBODY_ANSWERED, by: "timeout" as const };
          if (writeAskAnswer(dir, ask.id, none)) ask.answer = none;
          const waiting = asks.some((other) => other !== ask && other.cardId === card.id && other.answer === null && !waiterGone(dir, other));
          if (!waiting) closeAskCard(deps.store, card.id, "Nobody answered in time, so the worker was told no and carried on without it.", at, true);
          continue;
        }
        if (card.answer?.optionId === STANDING_OPTION && card.answer.by !== "arcadia") {
          const shape = standingShape(ask.tool, ask.input, card.plain ?? undefined, about().context);
          if (shape) addStanding(deps.store.stateDir, { ...shape, from: { project: slug, cardId: card.id } }, at);
        }
        if (card.answer) {
          // Two asks can share a card (a twin): one Arcadia allowed is allowed for both.
          const wentAhead = card.answer.by === "arcadia" && (card.answer.optionId === "allow" || card.answer.optionId === STANDING_OPTION);
          const answer = card.answer.by === "arcadia" && !wentAhead
            ? { behavior: "deny" as const, message: "Arcadia closed this question, so nothing was allowed.", by: "arcadia" as const }
            : { ...answerForOption(card.answer.optionId, card.answer.note), ...(wentAhead ? { by: "auto" as const } : {}) };
          const delivered = writeAskAnswer(dir, ask.id, answer);
          // The server gave up a moment earlier: say so on the card, so an Allow there isn't mistaken for one that took effect.
          if (!delivered && answer.behavior === "allow") noteOnCard(deps.store, card.id, "The worker had already been told no before this answer arrived, so it had no effect.");
        } else if (ended) {
          writeAskAnswer(dir, ask.id, { behavior: "deny", message: "The worker ended before the operator answered.", by: "arcadia" });
          closeAskCard(deps.store, card.id, "The worker finished before you answered, so nothing was allowed.", at, true);
        }
      } else if (!card.answer && !asks.some((other) => other !== ask && other.cardId === card.id && other.answer === null && !ended && !waiterGone(dir, other))) {
        const why = ask.answer.by === "timeout"
          ? "Nobody answered in time, so the worker was told no."
          : ask.answer.message === "The worker stopped waiting."
            ? "The worker stopped waiting for this answer, so nothing was allowed."
            : "The worker finished before you answered, so nothing was allowed.";
        closeAskCard(deps.store, card.id, why, at, true);
      }
    } catch {
      // One bad question never stops the poll; the next poll tries again.
    }
  }
}

/**
 * Whoever asks (the permit server, the Codex guard hook) writes its process id into the question and touches the file
 * every minute while it waits (loop-permit-server.mjs askOperator). A question whose process has ended has nobody
 * waiting on it; a live process is waiting, however long the computer slept. A question with no process id (an older
 * asker) counts as abandoned once untouched for this long.
 */
export const ASK_WAITER_GONE_MS = 10 * 60_000;
/** The asker touches its question every minute; two missed touches with its process gone means nobody waits. */
export const ASK_TOUCH_GONE_MS = 2.5 * 60_000;

export function waiterGone(dir: string, ask: PermitAsk): boolean {
  let age: number;
  try {
    age = Date.now() - statSync(path.join(dir, `${ask.id}.json`)).mtimeMs;
  } catch {
    return false;
  }
  if (ask.pid !== undefined) {
    // A live process is waiting, however long the computer slept. A missing one is gone only if it also stopped touching
    // its question: an asker seen through another process namespace looks missing but keeps touching.
    try {
      process.kill(ask.pid, 0);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ESRCH" && age > ASK_TOUCH_GONE_MS;
    }
  }
  return age > ASK_WAITER_GONE_MS;
}

/** What a worker hears when the operator didn't answer in time. */
const NOBODY_ANSWERED = "The operator didn't answer in time, so this isn't allowed. Don't ask for it again: finish everything that doesn't need it and say in your report what was left out, or end with a needs-you outcome if the task can't be done without it.";

/** What a worker hears about a request no card could show in full. */
const TOO_LONG = [
  `Arcadia turned this down without asking the operator: at over ${ASK_DETAIL_MAX} characters it is too long to show in full, so nobody could say yes to it.`,
  "Shorten it: use your file-editing tools to write or change files, then run short commands, one plain command per call.",
  "Asking again for the same request gets the same answer."
].join(" ");

/** What a worker hears when a request is turned down before the operator is asked. */
const ANOTHER_WAY = [
  "Do it another way: run one plain command per call from the top of your own copy, with relative paths (cat, sed -n, rg, ls, git status, git log), and no loops, $VARIABLES or substitutions.",
  "Keep scratch files in your own copy, uncommitted, and use your file-editing tools to write them.",
  "Don't disguise the request or split it up to get it through.",
  "If the task can't be finished without it, send exactly the same request once more and the operator will be asked."
].join(" ");

/** Everyday words are an extra: a fault in them never keeps a question from reaching the operator. */
function plainWords(make: () => PlainAsk): PlainAsk | undefined {
  try {
    return make();
  } catch (error) {
    // The card still goes up, in technical words and without the run-wide yes; say why.
    process.stderr.write(`Plain words for an ask failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return undefined;
  }
}

/** The Project's own name for a plain sentence, or null when it can't be read. */
function projectTitle(deps: TickDeps, slug: string): string | null {
  try {
    return deps.store.requireProject(slug).title || null;
  } catch {
    return null;
  }
}

/** The project's own GitHub repository (owner/name), from its checkout's origin, or null. */
function projectRepo(deps: TickDeps, slug: string): string | null {
  try {
    const folder = deps.store.readProject(slug)?.repoPath;
    return folder ? originRepo(folder) : null;
  } catch {
    return null;
  }
}

/**
 * The name the Project's own PROJECT.md gives it, which can differ from the loop's ("ppn" is "private-practice-now" there) and is
 * the one a worker reads and uses. Read from the Project's main folder, never the worker's copy, which the worker can change.
 */
function recordSlug(deps: TickDeps, slug: string): string | null {
  try {
    const folder = deps.store.readProject(slug)?.repoPath;
    const named = folder ? parseFrontmatter(readFileSync(path.join(folder, "PROJECT.md"), "utf8"))?.slug : null;
    return typeof named === "string" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(named) ? named : null;
  } catch {
    return null;
  }
}

/** The worker's own copy, when its launcher knows it. */
function isolatedBrowserFor(deps: TickDeps, workerId: string): boolean {
  try {
    return deps.launcher.isolatedBrowser?.(workerId) === true;
  } catch {
    return false;
  }
}

function worktreeFor(deps: TickDeps, workerId: string): string | null {
  try {
    return deps.launcher.worktreeOf?.(workerId) ?? null;
  } catch {
    return null;
  }
}

/**
 * Closes a worker's open permission cards once no running worker can use the
 * answer: its task was reset or restarted under a new worker, say. The ask
 * itself needs no answer then; its worker is gone.
 */
function closeOrphanAsks(deps: TickDeps, slug: string, at: Date): void {
  const store = deps.store;
  const project = store.requireProject(slug);
  const live = new Set(project.tasks.filter((task) => task.status === "running").map((task) => task.attempts.at(-1)?.workerId).filter((id): id is string => !!id));
  const orphans = store.readCards().cards.filter((card) => card.project === slug && card.answer === null && card.questionKey.startsWith("permit:")
    && !live.has(card.questionKey.split(":")[1] ?? ""));
  for (const card of orphans) {
    closeAskCard(store, card.id, "The worker that asked has stopped, so nothing was allowed.", at, true);
    // If that worker is somehow still waiting, tell it no now rather than at its deadline.
    const [, workerId, askId] = card.questionKey.split(":");
    const dir = workerId ? deps.launcher.asksDir?.({ id: workerId }) ?? null : null;
    try {
      if (dir && askId) writeAskAnswer(dir, askId, { behavior: "deny", message: "Arcadia closed this question, so nothing was allowed.", by: "arcadia" });
    } catch {
      // Its folder is gone: nothing is waiting.
    }
  }
}

function noteOnCard(store: LoopStore, cardId: string, note: string): void {
  store.updateCards((file) => {
    const card = file.cards.find((item) => item.id === cardId);
    if (card?.answer && !card.answer.note?.includes(note)) card.answer.note = [card.answer.note, note].filter(Boolean).join(" ");
  });
}

/** What a standing rule is checked against: the Project's repository and the worker's own copy. */
function standingContext(deps: TickDeps, slug: string, workerId: string) {
  return { repo: projectRepo(deps, slug), workspace: worktreeFor(deps, workerId), shellStartsInWorktree: deps.launcher.shellStartsInWorktree?.(workerId) === true };
}

function standingAnswer(rule: StandingRule) {
  const behavior = rule.behavior ?? "allow";
  return { behavior, message: `${behavior === "deny" ? "Denied" : "Allowed"} by the operator's standing rule: ${rule.label}`, by: "auto" as const };
}

function closeAskCardWithAnswer(store: LoopStore, cardId: string, optionId: string, note: string, at: Date): void {
  store.updateCards((file) => {
    const card = file.cards.find((item) => item.id === cardId);
    if (card && !card.answer) card.answer = { optionId, note, answeredAt: at.toISOString(), by: "arcadia" };
  });
}

function closeAskCard(store: LoopStore, cardId: string, note: string, at: Date, expired?: true): void {
  store.updateCards((file) => {
    const card = file.cards.find((item) => item.id === cardId);
    if (card && !card.answer) card.answer = { optionId: card.options.some((option) => option.id === "deny") ? "deny" : null, note, answeredAt: at.toISOString(), by: "arcadia", ...(expired && { expired }) };
  });
}

/** Marks a running task's open attempt as stopped for going quiet (kept on the record when it closes). */
function markStalled(store: LoopStore, slug: string, taskId: string, at: Date): void {
  store.updateProject(slug, (fresh) => {
    const attempt = fresh.tasks.find((item) => item.id === taskId)?.attempts.at(-1);
    if (attempt && attempt.endedAt === null) attempt.stalled = true;
  }, at);
}

export const STALL_RESUME_NOTE = [
  "You were stopped because you produced no output for a while: a command may have hung (a server or watcher left in the foreground, an interactive prompt, a test waiting on input).",
  "Look at what you were last doing, don't run it that way again (background it with a timeout, or pass the flag that makes it non-interactive), and carry on with the task."
].join(" ");

/**
 * An automatic restart: closes a stopped attempt and starts the next. After a
 * stall (once) or usage limit, a launcher with a saved record starts a fresh
 * session in the stopped worker's worktree. Older launchers retain their
 * resume or branch-based behavior. Every restart holds the OFF
 * switch, the project's pause, the daily cap and the spend guard; the stopped
 * worker's slot is the one it reuses.
 */
async function restartAttempt(deps: TickDeps, slug: string, taskId: string, stalledAttemptId: string, outcome: { summary: string; usageLimited?: { agent: string; until: string } }, at: Date, handoff?: WorkerStartRequest["handoff"]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { summary, usageLimited } = outcome;
  const project = deps.store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  const stalled = task?.attempts.find((item) => item.id === stalledAttemptId);
  if (!task || !stalled || task.status !== "running") return { ok: false, reason: "the task changed meanwhile." };
  // Help over time's grant covers exactly one attempt; a replacement would need its own authority.
  if (stalled.launchedBy === "help") return { ok: false, reason: "it was help over time's one authorized attempt, which is never restarted." };
  if (sampleAttempt(stalled)) return { ok: false, reason: "startup sample attempts are never restarted." };
  if (task.withdrawn) return { ok: false, reason: "the task was withdrawn from its plan." };
  if (task.scheduleId && scheduledHeld(deps, at)) return { ok: false, reason: "scheduled work is paused by the loop or an attention setting." };
  if (deps.store.isKilled()) return { ok: false, reason: "the loop's OFF switch is set." };
  if (project.settings.paused) return { ok: false, reason: "the project is paused." };
  const target = fixTarget(task);
  if (target && deps.readFixPr) {
    const wait = await fixLaunchWait(deps, target, at, fixReason(task), { exceptTask: task.id, continuing: true });
    if (wait instanceof FixAlreadyOver) {
      finishStoppedFix(deps, slug, task.id, stalled.workerId, target, wait.head, wait.reason, at);
      return { ok: true };
    }
    if (wait) return { ok: false, reason: wait.message };
  }
  const day = localDay(at, project.settings.timeZone);
  if ((project.startsByDay[day] ?? 0) >= project.settings.maxStartsPerDay) return { ok: false, reason: `the daily cap of ${project.settings.maxStartsPerDay} starts is reached.` };
  const ranOn = stalled.workerId ? deps.launcher.agentOf?.({ id: stalled.workerId }) ?? undefined : undefined;
  const pick = chooseAgent(deps, at, usageLimited || handoff ? undefined : ranOn, undefined, task.modelChoice);
  if (!pick.ok) return { ok: false, reason: pick.reason };
  const agent = pick.agent;

  const plan = requirePlan(project, task.planId);
  const resume = !handoff && !usageLimited && stalled.sessionId && deps.launcher.canResume?.({ sessionId: stalled.sessionId, workerId: stalled.workerId }) === null
    ? { sessionId: stalled.sessionId, workerId: stalled.workerId }
    : null;
  const attemptId = newId("att");
  deps.store.updateProject(slug, (fresh) => {
    const item = fresh.tasks.find((t) => t.id === taskId);
    const old = item?.attempts.find((a) => a.id === stalledAttemptId);
    if (!item || !old || old.endedAt !== null) throw new Error(`Task ${taskId} changed while restarting it.`);
    closeAttempt(old, { kind: "failed", summary, retryable: true, ...(usageLimited ? { usageLimited } : {}) }, at);
    if (!usageLimited) old.stalled = true;
    item.attempts.push({
      id: attemptId, persona: item.persona, workerId: null, startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [],
      ...(old.launchedBy === "operator" ? { launchedBy: "operator" as const } : {}),
      ...(resume ? { sessionId: resume.sessionId, resumedFrom: old.id } : {}),
      ...(handoff ? { continuedFrom: old.id } : {}),
      ...(!usageLimited || old.afterStall ? { afterStall: true } : {}),
      ...(old.recovery ? { recovery: old.recovery } : {})
    });
    item.updatedAt = at.toISOString();
    fresh.startsByDay = { [day]: (fresh.startsByDay[day] ?? 0) + 1 };
  }, at);
  const fresh = deps.store.requireProject(slug);
  const current = fresh.tasks.find((t) => t.id === taskId)!;
  let handle: { id: string; sessionId?: string | null };
  try {
    const dispatch = beginDispatch();
    // A resumed session continues its own conversation, so it gets only the note, never a scoped brief.
    const chosen = resume ? null : briefFor(deps, fresh, plan, current, attemptId);
    const brief = chosen ? chosen.brief : withVisionHandoff(deps, slug, taskId, resumeBrief(STALL_RESUME_NOTE, attemptId, "Arcadia restarted this session and says:"));
    // A restart after a stall never waited in the queue.
    const startup = dispatch.end(null, current, "loop", chosen ?? undefined);
    handle = resume
      ? await deps.launcher.start({ agent, project: fresh, plan, task: current, attemptId, brief, resume, startup })
      : await deps.launcher.start({ agent, project: fresh, plan, task: current, attemptId, brief, handoff, prior: priorOf(current, attemptId), startup, ...(chosen?.fallback ? { fallback: chosen.fallback } : {}) });
  } catch (error) {
    applyOutcome(deps.store, slug, taskId, { kind: "failed", summary: `${summary} The restart did not start: ${(error as Error).message}`, retryable: false }, at);
    return { ok: true };
  }
  recordHandle(deps.store, slug, taskId, attemptId, { id: handle.id, sessionId: handle.sessionId ?? resume?.sessionId ?? null }, at);
  if (agent) deps.launcher.agents?.started(agent);
  return { ok: true };
}

function saveHandoff(deps: TickDeps, project: LoopProject, task: LoopTask, attempt: TaskAttempt, reason: string): WorkerStartRequest["handoff"] {
  return deps.launcher.saveHandoff?.({ project, plan: requirePlan(project, task.planId), task, attempt,
    cards: deps.store.readCards().cards, stateDir: deps.store.stateDir, reason }) ?? undefined;
}

function markHandoffRequired(store: LoopStore, slug: string, taskId: string, attemptId: string, at: Date): void {
  store.updateProject(slug, (project) => {
    const attempt = project.tasks.find((item) => item.id === taskId)?.attempts.at(-1);
    if (attempt?.id === attemptId) attempt.handoffRequired = true;
  }, at);
}

/**
 * The coding agent the next worker runs on, once the spend guard clears it:
 * the operator's setting decides when the launcher has one (agents.ts), else
 * the launcher's own. `only` asks about the agent a session already ran on.
 */
export function chooseAgent(deps: Pick<TickDeps, "provider" | "model" | "spendCheck"> & { launcher?: WorkerLauncher }, at: Date, only?: string, avoid?: string, choice?: ModelChoice): { ok: true; agent?: string } | { ok: false; reason: string } {
  const spendCheck = deps.spendCheck ?? defaultSpendCheck;
  // The task's own model and effort pass over an agent that doesn't offer them; the spend guard checks the model it resolves to.
  return deps.launcher?.agents ? deps.launcher.agents.choose(spendCheck, at, only, avoid, choice) : spendCheck(deps.provider, deps.model);
}

/** The latest earlier attempt that had a worker, for a fresh start to build on. */
function priorOf(task: LoopTask, exceptAttemptId: string): WorkerStartRequest["prior"] {
  for (let i = task.attempts.length - 1; i >= 0; i -= 1) {
    const attempt = task.attempts[i];
    if (attempt.id === exceptAttemptId || !attempt.workerId) continue;
    // A resumed attempt works in the worktree, and on the branch, of the attempt it continued.
    let owner = attempt;
    for (let hops = 0; (owner.resumedFrom || owner.continuedFrom) && hops < task.attempts.length; hops += 1) {
      const earlier = task.attempts.find((item) => item.id === (owner.resumedFrom ?? owner.continuedFrom));
      if (!earlier) break;
      owner = earlier;
    }
    // Every link any earlier attempt reported, so a pull request opened two attempts ago isn't forgotten.
    const links = [...new Set(task.attempts.filter((item) => item.id !== exceptAttemptId).flatMap((item) => item.links))];
    return { attemptId: owner.id, workerId: attempt.workerId, links };
  }
  return null;
}

/** The brief a fresh worker gets: the current one, or the task-scoped one with the current one as its fallback (briefScope.ts). */
interface BriefChoice {
  brief: string;
  fallback?: { brief: string; references: string[] };
  variant: BriefVariant;
  reason?: BriefFallback;
}

function briefFor(deps: TickDeps, project: LoopProject, plan: LoopPlan, task: LoopTask, attemptId: string, suffix = "", sample?: BriefVariant): BriefChoice {
  const history = [
    ...task.attempts.filter((attempt) => attempt.summary).map((attempt) => `Attempt by ${attempt.persona} ended ${attempt.outcome}: ${attempt.summary}`),
    ...answersForTask(deps.store.readCards(), project.slug, task.id, task.askedKeys)
  ];
  const active = activePlugins({ stateDir: deps.store.stateDir, env: deps.env ?? process.env }, project.slug);
  // A scheduled run keeps a plugin's rules and skills but gets none of its connections (harness/), so its brief names none.
  const plugins = task.scheduleId ? active.map((plugin) => ({ ...plugin, connections: [] })) : active;
  const job = project.schedules?.find((item) => item.id === task.scheduleId);
  const previous = job && project.tasks.filter((item) => item.scheduleId === job.id && item.id !== task.id)
    .reverse().map((item) => item.attempts.at(-1)?.summary).find((summary) => summary && summary !== "No change.");
  const scheduled = job ? `\n\nThis is one scheduled run. Use read-only tools for checks. Deploying, publishing, spending, deleting, and sending messages each need fresh approval. If you verified there is nothing new to report, return a done outcome with summary exactly "No change." and no links or artifacts.\nPrevious result: ${previous ?? "No previous run."}` : "";
  const input = { project, plan, task, attemptId, history, artifacts: artifactsEnabled(deps.env), plugins, startupSample: sample !== undefined };
  // The vision checkpoint is observed once per dispatch, whichever brief goes out.
  const vision = deps.visionCheckpoints?.observe("handoff", { kind: "worker", project: project.slug, task: task.id })?.lines;
  const finish = (brief: string): string => `${brief}${scheduled}${vision?.length ? `\n\n${vision.join("\n")}` : ""}${suffix}`;
  const current = finish(buildPersonaBrief(input));
  // Selection runs after dispatch chose the task, persona and agent; it changes none of them.
  const scopeEnv = sample ? { [LEAN_BRIEF_ENV]: sample === "lean" ? "1" : "0" } : deps.env;
  const choice = chooseScope({
    project, task, stateDir: deps.store.stateDir, env: scopeEnv, skills: listProjectSkills(project.repoPath),
    memoryIndex: readMemoryIndex(project, Number.MAX_SAFE_INTEGER), planWords: [plan.title, plan.outcome]
  });
  if (choice.variant === "current") return { brief: current, variant: "current", reason: choice.fallback };
  return { brief: finish(buildPersonaBrief({ ...input, scope: choice.scope })), fallback: { brief: current, references: choice.scope.references }, variant: "lean" };
}

function withVisionHandoff(deps: TickDeps, project: string, task: string, brief: string): string {
  const lines = deps.visionCheckpoints?.observe("handoff", { kind: "worker", project, task })?.lines;
  return lines?.length ? `${brief}\n\n${lines.join("\n")}` : brief;
}

function finishStoppedFix(deps: TickDeps, slug: string, taskId: string, workerId: string | null, target: { number: number; head: string }, remoteHead: string, reason: string, at: Date): void {
  const retained = retainedFixWork(workerId ? worktreeFor(deps, workerId) : null, remoteHead, target.head);
  const summary = `PR #${target.number} is already ${reason}. The fixer stopped.${retained}`;
  finishAttempt(deps, slug, taskId, { kind: "done", summary }, at);
}

function finishAttempt(deps: TickDeps, slug: string, taskId: string, outcome: WorkerOutcome, at: Date): void {
  const kind = applyOutcome(deps.store, slug, taskId, outcome, at, deps.env);
  deps.visionCheckpoints?.observe(kind === "done" ? "milestone-review" : "handoff");
}

/** Records a worker's result on its task and raises the matching card. Exported for the API and tests. */
export function applyOutcome(store: LoopStore, slug: string, taskId: string, outcome: WorkerOutcome, at: Date, env: NodeJS.ProcessEnv = process.env): WorkerOutcome["kind"] | undefined {
  // Raise the card first, so the task can point at it.
  const project = store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task || task.status !== "running") return;
  const plan = requirePlan(project, task.planId);
  if (isVisionBoardProof(slug, plan.title, task)) {
    if (outcome.kind === "done" && !allTaskChecksPassed(task, outcome.report)) {
      outcome = { ...outcome, kind: "failed", cause: "blocked",
        summary: `M0.6 needs a passing structured report with evidence for every approved check. ${outcome.summary}` };
    } else if (outcome.kind === "failed" && outcome.cause === "code" && !outcome.usageLimited) {
      // Another proof is useful only once the reported gaps have been addressed.
      outcome = { ...outcome, cause: "blocked" };
    }
  }
  const links = outcome.links ?? [];
  // Running out of usage says nothing about the task: it waits for an agent, and no attempt is used up.
  const usageLimited = outcome.kind === "failed" && outcome.usageLimited !== undefined;
  const totalCap = project.settings.maxAttempts * 3;

  let nextStatus: LoopTask["status"];
  let cardId: string | null = null;
  let held: string | null = null;
  const capReached = task.attempts.filter((attempt) => !attempt.usageLimited).length - (usageLimited ? 1 : 0) >= totalCap;
  const byOperator = task.attempts.at(-1)?.launchedBy === "operator";
  // Help over time's grant covers one attempt: its end never puts the task back for an unprompted retry.
  const byHelp = task.attempts.at(-1)?.launchedBy === "help";
  const helpEnded = " (This was help over time's one authorized attempt, so it isn't retried by itself; the next step is yours.)";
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
  const prs = outcome.kind === "done" ? pullRequestLinks(links) : [];
  const schedule = project.schedules?.find((job) => job.id === task.scheduleId);
  let silent = false;
  if (outcome.kind === "done") {
    nextStatus = "done";
    // Merged is not deployed: a worker's "Merging doesn't deploy this; to ship it: …" becomes a Focus Board step and the card's first line.
    const noted = task.scheduleId ? null : deployNote(outcome.summary);
    // Done as written isn't all that was asked: what is left out comes before anything else (notBuilt.ts).
    const gaps = cardGaps(plan, task, outcome, prs.length > 0);
    const gapText = gaps.lines.length > 0 ? `${gaps.lines.join("\n")}\n\n` : "";
    // The loop's own operator app pulls merged main and restarts itself: no step to launch, nothing to Allow.
    const ownApp = !!noted && selfUpdatingApp(env) && isSelfProject(project, env);
    const selfShips = ownApp && appOnlyShip(noted, env);
    // Nor for the beta channel: its next release ships everything on main at once.
    const betaShips = ownApp && !selfShips && betaOnlyShip(noted, env);
    const ship = selfShips || betaShips ? null : noted;
    let deployLine = selfShips ? `${selfShipCardLine(prs.length > 0)}\n` : betaShips ? `${betaCardLine(prs.length > 0)}\n` : "";
    if (ship) {
      try {
        addDeployStep(store.stateDir, project, task, ship, prs, at, gaps.missing);
        deployLine = `${deployCardLine(ship, prs.length > 0)}\n`;
      } catch (error) {
        deployLine = `This isn't deployed yet (${ship}), and its Focus Board step couldn't be added: ${(error as Error).message}\n`;
      }
    }
    // Detect services: what the worker found goes into the project's links now, and its summary on the card.
    const detected = isDetectTask(task) ? `${applyDetection(store, slug, taskId, outcome.services, at)}\n` : "";
    // "Done, but…": the worker's own doubts and any criterion it didn't fully meet go on the card, not under it.
    const doubts = concernLines(outcome.report);
    const kept = skillLines(outcome.report);
    const reminder = schedule?.reminder;
    silent = !!schedule && !reminder && outcome.summary.trim() === "No change." && !links.length && !outcome.artifacts?.length && !gaps.lines.length && !doubts.length;
    const done = silent ? null : store.updateCards((file) => raiseCard(file, {
      project: slug, taskId, kind: "done", questionKey: `task:${taskId}:done`,
      title: reminder ? (task.title === "Reminder" ? task.title : `Reminder: ${task.title}`) : `${prs.length > 0 ? `Ready to merge${ship ? " (then deploy)" : ""}` : `Done${ship ? " (not deployed)" : ""}`}${gaps.title}${doubts.length > 0 ? ", with concerns" : ""}: ${task.title}`,
      body: `${gapText}${deployLine}${detected}${prs.length > 0 ? `${outcome.summary}\nTasks that depend on this wait until it merges.` : outcome.summary}${doubts.length > 0 ? `\n${doubts.join("\n")}` : ""}${kept.length > 0 ? `\n${kept.join("\n")}` : ""}`,
      links
    }, at));
    if (done?.kind === "raised") showArtifacts(done.card.id);
  } else if (outcome.kind === "needs-you") {
    const raised = store.updateCards((file) => raiseCard(file, {
      project: slug, taskId, kind: "needs-you", questionKey: outcome.questionKey,
      title: outcome.question, body: `${task.title} (${plan.title}): ${outcome.summary}`,
      links, options: outcome.options, recommended: outcome.recommended ?? null
    }, at));
    if (raised.kind === "already-answered") {
      // Answered before: hand the stored answer to the next worker instead of asking again, or keep waiting if it said wait.
      held = holdChoice(raised.card);
      if (!held && (capReached || byHelp)) {
        nextStatus = "needs-you";
        cardId = failureCard(store, slug, task, {
          summary: byHelp ? `${outcome.summary}${helpEnded}` : `${outcome.summary} (The worker kept asking "${outcome.question}", which was already answered.)`, links, retryable: false
        }, at, env).id;
      } else {
        nextStatus = "ready";
      }
    } else {
      nextStatus = "needs-you";
      cardId = raised.card.id;
      if (raised.kind === "raised") showArtifacts(cardId);
    }
  } else if (task.withdrawn || (usageLimited && !byOperator && !byHelp && !capReached)) {
    nextStatus = "ready";
  } else if (schedule && schedule.time.cadence !== "once" && !usageLimited && !outcome.handoffFailed) {
    // End this occurrence. Only the next scheduled time may start another.
    nextStatus = "skipped";
  } else {
    nextStatus = "needs-you";
    cardId = failureCard(store, slug, task, byHelp && usageLimited ? { ...outcome, summary: `${outcome.summary}${helpEnded}` } : outcome, at, env).id;
    showArtifacts(cardId);
  }

  store.updateProject(slug, (fresh) => {
    const target = fresh.tasks.find((item) => item.id === taskId);
    if (!target) return;
    const attempt = target.attempts.at(-1);
    if (attempt) {
      closeAttempt(attempt, outcome, at);
      if (silent) attempt.quietSchedule = true;
    }
    const job = fresh.schedules?.find((j) => j.id === target.scheduleId);
    if (job && nextStatus === "done") job.failures = 0;
    if (job && nextStatus === "skipped" && outcome.kind === "failed" && !target.withdrawn) {
      job.failures = (job.failures ?? 0) + 1;
      if (job.failures >= 3 && !job.stopped && !job.paused) {
        job.paused = true;
        job.nextAt = null;
        job.pauseQuestion = `schedule:${job.id}:${taskId}`;
        job.revision = (job.revision ?? 0) + 1;
      }
    }
    // A task withdrawn from its plan document is never re-queued automatically.
    target.status = target.withdrawn && nextStatus === "ready" ? "skipped" : nextStatus;
    target.openCardId = target.status === "skipped" ? null : cardId;
    if (held && target.status === "ready") target.onHold = { at: at.toISOString(), choice: held };
    if (outcome.kind === "needs-you") target.askedKeys = [...new Set([...(target.askedKeys ?? []), outcome.questionKey])];
    target.updatedAt = at.toISOString();
    if (job && target.status === "skipped") settlePlanIfComplete(fresh, target.planId, at);
    if (nextStatus === "done") {
      if (attempt && target.ask?.trim() && allTaskChecksPassed(target, outcome.report)) attempt.verifiedPreparationAt ??= at.toISOString();
      // A resumed session often pushes to the PR it already opened without naming it again: keep the earlier ones.
      target.pendingMerges = attempt?.resumedFrom || attempt?.continuedFrom ? [...new Set([...(target.pendingMerges ?? []), ...prs])] : prs;
      // Velocity: work done without a pull request lands now; with one, when it merges (resolveMerges).
      target.mergedAt = target.pendingMerges.length === 0 ? at.toISOString() : null;
      settlePlanIfComplete(fresh, target.planId, at);
    }
  }, at);
  if (schedule && nextStatus === "skipped") reconcileScheduleQuestions(store, store.requireProject(slug), at);
  return outcome.kind;
}

/**
 * Merges a Detect services worker's findings into the project's links and
 * keeps the summary on its settings. A list that can't be merged changes no
 * link: the summary says why. Returns the card's words.
 */
function applyDetection(store: LoopStore, slug: string, taskId: string, services: unknown, at: Date): string {
  return store.updateProject(slug, (fresh) => {
    let merged: ReturnType<typeof mergeDetected>;
    try {
      merged = mergeDetected(fresh.settings.links ?? [], services, at, taskId);
    } catch (error) {
      const summary = { at: at.toISOString(), taskId, configured: [], kept: [], unverified: [], missing: [], conflicts: [], previews: 0, problems: [`Nothing was saved: ${(error as Error).message}`] };
      fresh.settings = { ...fresh.settings, placesDetection: summary };
      return detectionWords(summary);
    }
    fresh.settings = { ...fresh.settings, links: merged.links, placesDetection: merged.summary };
    return detectionWords(merged.summary);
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
      const hadPending = (target.pendingMerges ?? []).length > 0;
      target.pendingMerges = (target.pendingMerges ?? []).filter((url) => states.get(url) !== "merged" && states.get(url) !== "closed");
      if (cardId) {
        target.status = "needs-you";
        target.openCardId = cardId;
      } else if (hadPending && target.pendingMerges.length === 0 && target.status === "done") {
        // Velocity: the task's last pull request merged now.
        target.mergedAt = at.toISOString();
      }
      target.updatedAt = at.toISOString();
      settlePlanIfComplete(fresh, target.planId, at);
    }, at);
    if (cardId || [...states.values()].includes("merged")) deps.visionCheckpoints?.observe("release-review");
    if (closed.length > 0) report.polled.push({ taskId: task.id, outcome: "failed" });
  }
}

/**
 * Closes a failed task's card once the work it was stuck on merged anyway.
 * Found on the operator's Mac, 2026-12-21: a worker opened PR #3752, then
 * stopped as "blocked" on a phone check it couldn't run; the operator merged
 * the PR, but the card kept asking him to escalate or retry finished work.
 * A merged pull request is the loop's own meaning of done, so when every pull
 * request the last attempt linked has merged, Arcadia files the card, marks
 * the task done and moves the plan on. Only "failed" cards: a question the
 * worker asked still waits for its answer, and a PR still open or closed
 * unmerged changes nothing.
 */
async function resolveMergedFailures(deps: TickDeps, slug: string, now: () => Date): Promise<void> {
  if (!deps.mergeCheck) return;
  const project = deps.store.requireProject(slug);
  const open = new Map(deps.store.readCards().cards.filter((card) => card.project === slug && card.answer === null && card.kind === "failed").map((card) => [card.id, card]));
  const repo = projectRepo(deps, slug)?.toLowerCase() ?? null;
  if (!repo) return;
  // One on hold (escalated, or Arcadia's to try again) has no open card; its pull request may still have merged.
  for (const task of project.tasks.filter((item) => item.openCardId ? item.status === "needs-you" && open.has(item.openCardId) : item.status === "failed" && !item.withdrawn)) {
    const attempt = task.attempts.at(-1);
    // Only a worker stopped by something outside the work (blocked), and only pull requests on the project's own repository.
    if (attempt?.outcome !== "failed" || attempt.cause !== "blocked") continue;
    const prs = pullRequestLinks(attempt.links ?? []);
    if (prs.length === 0 || !prs.every((url) => url.toLowerCase().startsWith(`https://github.com/${repo}/pull/`))) continue;
    let merged = true;
    for (const url of prs) {
      let state: MergeState;
      try {
        // Only this task's own work: its workers push loop/<task>-<attempt> branches. A PR it merely cited reads "unknown".
        state = await deps.mergeCheck(url, { headPrefix: `loop/${task.id}-` });
      } catch {
        state = "unknown";
      }
      if (state !== "merged") {
        merged = false;
        break;
      }
    }
    if (!merged) continue;
    const at = now();
    const cardId = task.openCardId;
    const note = prs.length === 1 ? "Its pull request merged, so there was nothing left to unblock." : "Its pull requests merged, so there was nothing left to unblock.";
    // The operator may have answered while GitHub was asked: then his answer stands and nothing else changes.
    const filed = cardId === null || deps.store.updateCards((file) => {
      const card = file.cards.find((item) => item.id === cardId);
      if (!card || card.answer) return false;
      card.answer = { optionId: null, note, answeredAt: at.toISOString(), by: "arcadia" };
      return true;
    });
    if (!filed) continue;
    deps.store.updateProject(slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      if (!target || target.status !== task.status || target.openCardId !== cardId) return;
      delete target.attempts.at(-1)?.recovering;
      target.status = "done";
      target.openCardId = null;
      target.pendingMerges = [];
      target.mergedAt = at.toISOString();
      target.updatedAt = at.toISOString();
      settlePlanIfComplete(fresh, target.planId, at);
    }, at);
    deps.visionCheckpoints?.observe("release-review");
  }
}

function closeAttempt(attempt: TaskAttempt, outcome: WorkerOutcome, at: Date): void {
  attempt.endedAt = at.toISOString();
  attempt.outcome = outcome.kind;
  attempt.summary = outcome.summary;
  attempt.links = outcome.links ?? [];
  if (outcome.report) attempt.report = outcome.report;
  if (outcome.kind === "failed" && outcome.cause) attempt.cause = outcome.cause;
  if (outcome.kind === "failed" && outcome.retryable === false) attempt.final = true;
  if (outcome.kind === "failed" && outcome.usageLimited) attempt.usageLimited = true;
  if (outcome.handoffFailed) attempt.handoffFailed = outcome.handoffFailed;
  if (outcome.usage) attempt.usage = outcome.usage;
  if (outcome.ranOn) attempt.ranOn = outcome.ranOn;
}

export function failureKey(task: LoopTask): string {
  return `task:${task.id}:failed:${task.attempts.at(-1)?.id ?? "none"}`;
}

export function failureCard(store: LoopStore, slug: string, task: LoopTask, failure: {
  summary: string; links?: string[]; cause?: TaskAttempt["cause"]; retryable?: boolean; handoffFailed?: StoppedHandoff;
}, at: Date, env: NodeJS.ProcessEnv = process.env): DecisionCard {
  const questionKey = failureKey(task);
  const blocked = failure.cause === "blocked";
  const resume = task.attempts.at(-1)?.launchedBy === "operator"
    ? "Arcadia puts a fresh worker on it, or press Launch to start one now."
    : "The task goes back in the queue for a fresh worker.";
  const words = causeWords(failure.cause, task.title);
  const pick = failure.cause === "spec" ? null : failure.retryable === false || failure.cause === "intent" ? "skip" : "retry";
  return store.updateCards((file) => {
    // A restart can replay the outcome between the card write and the task write.
    const existing = file.cards.find((card) => card.project === slug && card.kind === "failed" && card.questionKey === questionKey);
    if (existing) return existing;
    return raiseCard(file, {
      project: slug, taskId: task.id, kind: "failed", questionKey,
      title: words.title, body: words.line ? `${words.line}\n${failure.summary}` : failure.summary, links: failure.links,
      options: failure.handoffFailed ? [
        { id: "retry", label: "Check and continue", consequence: "A fresh worker checks what is uncertain first, then carries on from the saved work." },
        { id: "later", label: "Leave it for now", consequence: "The saved work stays as it is, and nothing starts until you start it.", hold: true }
      ] : blocked ? blockedOptions(resume, recoveryOn(env)) : [
        { id: "retry", label: "Try again", consequence: resume },
        { id: "skip", label: "Skip it", consequence: "The task is set aside and the plan moves on without it." }
      ],
      recommended: failure.handoffFailed ? "retry" : blocked ? "escalate" : pick
    }, at).card;
  });
}

/** Older loops could leave a failed attempt ready for a silent retry. Repair it before scheduling. */
function recoverFailureCards(store: LoopStore, project: LoopProject, at: Date, env?: NodeJS.ProcessEnv): void {
  let failures: Map<string, DecisionCard> | undefined;
  for (const task of project.tasks) {
    if (task.withdrawn || !["ready", "failed", "needs-you"].includes(task.status)) continue;
    const attempt = task.attempts.at(-1);
    if (attempt?.outcome !== "failed" || attempt.usageLimited || attempt.resetByOperator) continue;
    // Earlier resets only recorded a cancellation in the summary.
    if (task.status === "ready" && attempt.summary === "Cancelled by the operator.") continue;
    failures ??= new Map(store.readCards().cards
      .filter((card) => card.project === project.slug && card.kind === "failed")
      .map((card) => [card.questionKey, card]));
    const existing = failures.get(failureKey(task));
    // An answered card includes explicit retries and escalations that deliberately leave the task failed.
    if (existing?.answer || (existing && task.status === "needs-you" && task.openCardId === existing.id)) continue;
    const card = existing ?? failureCard(store, project.slug, task, {
      summary: attempt.summary ?? "The worker failed.", links: attempt.links, cause: attempt.cause, handoffFailed: attempt.handoffFailed
    }, at, env);
    store.updateProject(project.slug, (fresh) => {
      const target = fresh.tasks.find((item) => item.id === task.id);
      if (!target || target.status !== task.status || target.attempts.at(-1)?.id !== attempt.id) return;
      target.status = "needs-you";
      target.openCardId = card.id;
      target.updatedAt = at.toISOString();
    }, at);
  }
}

/** Takes over the failures Arcadia can clear, starts the first one whose turn it is, and hands back what it can't. */
async function recoverStuck(deps: TickDeps, slug: string, report: ProjectTickReport, now: () => Date): Promise<void> {
  await takeOver(deps, slug, now);
  report.started = await startRecovery(deps, slug, report, now);
  // That start may itself have failed: it goes back on Arcadia's own list, not to the operator, until its tries are used up.
  await takeOver(deps, slug, now);
}

async function maybeStart(deps: TickDeps, slug: string, report: ProjectTickReport, spendCheck: SpendCheck, now: () => Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  const at = now();
  // A Project back at work closes any momentum card it raised while dry.
  if (!runDry(project)) closeStaleMomentum(deps, project, at);
  // A "Start it?" card whose plan was approved or dropped by other means closes quietly.
  closeStaleAsked(deps, project, at);
  const cap = projectCap(project, at);
  if (!cap.ok) {
    report.skipped = cap.reason;
    return;
  }
  const next = nextReadyTask(project, deps.env);
  if (!next) {
    report.skipped = heldReason(project, deps.env) ?? operatorWaitReason(project) ?? NOTHING_READY;
    if (askToStartDrafts(deps, project, at)) report.skipped += " Arcadia asked you to start the drafted plans.";
    return;
  }
  const pick = chooseAgent({ ...deps, spendCheck }, at, undefined, undefined, next.task.modelChoice);
  if (!pick.ok) {
    report.skipped = pick.reason;
    return;
  }
  report.started = await startTask(deps, slug, next.plan.id, next.task.id, "loop", at, report, pick.agent);
}

function scheduledHeld(deps: TickDeps, at: Date): boolean {
  if (loopGate(deps.store, deps.env).state !== "on" || (deps.quietNow?.(at) ?? quietNow(deps.store.readConfig(), at))) return true;
  const cards = deps.store.readCards();
  return !!(activeFocus(cards.focus, at) || activeOffDuty(cards, at));
}

function scheduledRunning(store: LoopStore): boolean {
  return store.listProjectSlugs().some((slug) => store.readProject(slug)?.tasks.some((task) => task.scheduleId && task.status === "running"));
}

async function startScheduled(deps: TickDeps, slug: string, report: ProjectTickReport, at: Date): Promise<void> {
  const project = deps.store.requireProject(slug);
  if (!project.schedules?.length || !projectCap(project, at).ok) return;
  if (!project.schedules.some((job) => job.nextAt !== null && job.nextAt <= at.toISOString()) && !project.tasks.some((task) => task.scheduleId && task.status === "ready")) return;
  if (scheduledHeld(deps, at) || scheduledRunning(deps.store)) return;
  const id = deps.store.updateProject(slug, (fresh) => queueScheduled(fresh, at), at);
  if (!id) return;
  const fresh = deps.store.requireProject(slug);
  const task = fresh.tasks.find((item) => item.id === id)!;
  const reminder = fresh.schedules?.find((job) => job.id === task.scheduleId)?.reminder;
  const pick = reminder ? { ok: true as const, agent: undefined } : chooseAgent(deps, at, undefined, undefined, task.modelChoice);
  if (!pick.ok) { report.skipped = pick.reason; return; }
  report.started = await startTask(deps, slug, task.planId, id, "loop", at, report, pick.agent, undefined, (current) => {
    const cap = projectCap(current, at);
    if (!cap.ok) throw new Error(cap.reason);
    if (loopGate(deps.store, deps.env).state !== "on") throw new Error("The loop is off.");
  });
}

/**
 * The momentum keeper: a Project that has run dry while drafted plans wait
 * asks the operator, once per set of drafts, to start them (momentum.ts).
 * Asking changes nothing; only the answer approves. A card whose drafts went
 * stale is closed quietly so it never misleads.
 */
function askToStartDrafts(deps: TickDeps, project: LoopProject, at: Date): boolean {
  if ((deps.env ?? process.env)[MOMENTUM_ENV] === "0") return false;
  const result = deps.store.updateCards((file) => {
    // A draft with its own open "Start it?" card isn't asked about twice.
    const input = momentumCard(project, askedPlanIds(file, project.slug));
    closeStale(file, project, input?.questionKey ?? null, at);
    return input ? raiseCard(file, input, at) : null;
  });
  return result?.kind === "raised";
}

function closeStale(file: CardsFile, project: LoopProject, keep: string | null, at: Date): void {
  for (const stale of staleMomentumCards(file, project, keep)) {
    // Retire the key too: a quiet close is no answer, so the same drafts are asked again the next time the Project runs dry.
    stale.questionKey = `${stale.questionKey}:closed:${at.toISOString()}`;
    stale.answer = { optionId: null, note: "The Project or its drafted plans changed, so this question no longer applies.", answeredAt: at.toISOString(), by: "arcadia" };
  }
}

function closeStaleAsked(deps: TickDeps, project: LoopProject, at: Date): void {
  if (staleAskedCards(deps.store.readCards(), project).length === 0) return;
  deps.store.updateCards((file) => {
    for (const stale of staleAskedCards(file, project)) {
      stale.questionKey = `${stale.questionKey}:closed:${at.toISOString()}`;
      stale.answer = { optionId: null, note: "The plan was started or changed another way, so this question no longer applies.", answeredAt: at.toISOString(), by: "arcadia" };
    }
  });
}

function closeStaleMomentum(deps: TickDeps, project: LoopProject, at: Date): void {
  if (!deps.store.readCards().cards.some((card) => card.project === project.slug && card.answer === null && card.questionKey.startsWith(MOMENTUM_KEY))) return;
  deps.store.updateCards((file) => closeStale(file, project, null, at));
}

/**
 * Claims a ready task and starts its worker. Returns what started, or null
 * (with report.skipped saying why) when the claim or the start failed.
 */
export async function startTask(
  deps: TickDeps,
  slug: string,
  planId: string,
  taskId: string,
  launchedBy: LaunchOrigin,
  at: Date,
  report: { skipped: string | null; claimedAttemptId?: string },
  agent?: string,
  requestKey?: string,
  recheck?: (fresh: LoopProject, at: Date) => void,
  hold?: CommitHold,
  recovery?: Recovery,
  retry?: LoopTask
): Promise<ProjectTickReport["started"]> {
  const project = deps.store.requireProject(slug);
  const plan = requirePlan(project, planId);
  const found = project.tasks.find((item) => item.id === taskId);
  const task = found && recovery?.persona ? { ...found, persona: recovery.persona } : found;
  if (!task) {
    report.skipped = `Task ${taskId} is gone.`;
    return null;
  }
  if (task.scheduleId && (scheduledRunning(deps.store) || (launchedBy !== "operator" && scheduledHeld(deps, at)))) {
    report.skipped = "Scheduled work is held or already running.";
    return null;
  }
  // The last guard on every launch path: the operator's own step never gets a worker.
  if (isOperatorTask(task)) {
    report.skipped = `"${task.title}" is your own step; no worker starts for it.`;
    return null;
  }
  if (launchedBy !== "operator" && isHostDeployTask(project, task, deps.env)) {
    report.skipped = "Deployments wait for Launch on the Focus Board.";
    return null;
  }
  const readCards = () => deps.store.readCards();
  const variant = sampleVariant(project, plan, task, readCards, requestKey);
  const sample = variant ? deps.startupSample : undefined;
  if (variant && (sample?.taskId !== task.id || sample.requestKey !== requestKey || launchedBy !== "operator" || recovery || retry || fixTarget(task))) {
    throw new Error("Startup samples can only be launched explicitly as fresh benchmark tasks.");
  }
  const workerTask = sample ? { ...task, modelChoice: sample.choice, ask: sample.request } : task;
  // The ordinary request reader resolves the task in its project. The short,
  // synthetic request is provided in full for this sample and never persisted.
  const briefProject = sample ? { ...project, tasks: project.tasks.map((item) => item.id === taskId ? workerTask : item) } : project;
  const attemptId = newId("att");
  // Dispatch is timed from here, before the brief's context is selected (startupTelemetry.ts).
  const dispatch = beginDispatch();
  const suffix = recovery ? `\n\n${recoveryNote(recovery)}` : "";
  const chosen = briefFor(deps, briefProject, plan, workerTask, attemptId, suffix, variant);
  const brief = chosen.brief;
  const startup = dispatch.end(project, workerTask, launchedBy, chosen);
  const prior = priorOf(task, attemptId);
  const predecessor = task.attempts.filter((item) => item.workerId === prior?.workerId).at(-1);
  // One worker per task: an earlier worker that is somehow still running blocks a new one.
  if (prior?.workerId) {
    let earlier: WorkerOutcome | null;
    try {
      earlier = await deps.launcher.poll({ id: prior.workerId });
    } catch {
      earlier = { kind: "failed", summary: "", retryable: true };
    }
    if (earlier === null) {
      report.skipped = `An earlier worker on "${task.title}" (${prior.workerId}) is still running; stop it before starting another.`;
      return null;
    }
  }

  let handoff: WorkerStartRequest["handoff"];
  if (predecessor && (predecessor.handoffRequired || predecessor.continuedFrom)) {
    try {
      handoff = saveHandoff(deps, project, task, predecessor, predecessor.summary ?? "Continue the stopped task.");
    } catch (error) {
      report.skipped = `Handoff blocked: ${(error as Error).message}`;
      return null;
    }
  }

  const target = fixTarget(task);
  if (target && deps.readFixPr) {
    const wait = await fixLaunchWait(deps, target, (deps.now ?? (() => new Date()))(), fixReason(task), { exceptTask: task.id });
    if (wait) {
      report.skipped = wait.message;
      return null;
    }
  }
  // Claim before launching, so a crash between the two leaves a visible running task, not a double start.
  // `stamp` is the time the project write records; help moves it to its post-lock time before the write.
  const stamp = new Date(at.getTime());
  let startsBeforeRetry: LoopProject["startsByDay"] | undefined;
  try {
    (hold ?? ((fn) => fn()))(() => deps.store.updateProject(slug, (fresh) => {
      // A hand launch rechecks its rails on the state it claims, after every await above (the previous worker's poll).
      if (launchedBy === "operator") {
        if (deps.store.isKilled()) throw new Error("The loop's OFF switch is set, so nothing new starts. Clear it with `arcadia loop on`, then launch again.");
        handLaunchHeld(fresh, task.id, at);
      }
      // Help's one time, taken inside every lock after every await: its final checks, the attempt's start and the
      // day it counts against all use it. Other callers keep their own time.
      if (launchedBy === "help") {
        at = (deps.now ?? (() => new Date()))();
        stamp.setTime(at.getTime());
      }
      // A caller's own final check (a hand launch's reviewed revision, help over time's live request); ticks pass none.
      recheck?.(fresh, at);
      if (variant) {
        const freshTask = fresh.tasks.find((item) => item.id === taskId);
        const freshPlan = fresh.plans.find((item) => item.id === planId);
        if (!freshTask || !freshPlan || !isDeepStrictEqual(task, freshTask) || !isDeepStrictEqual(plan, freshPlan)) {
          throw new Error("The startup sample changed before its attempt could be claimed.");
        }
        sampleVariant(fresh, freshPlan, freshTask, readCards, requestKey);
      }
      if (retry) {
        const stopped = fresh.tasks.find((item) => item.id === taskId);
        if (!stopped || !isDeepStrictEqual(stopped, retry)) throw new Error(`"${retry.title}" changed meanwhile, so nothing was started.`);
        startsBeforeRetry = fresh.startsByDay;
        // Change straight from failed to running in the claim's write.
        stopped.status = "ready";
      }
      claim(fresh, task.id, attemptId, at, launchedBy, requestKey, recovery);
      const claimed = fresh.tasks.find((item) => item.id === task.id)?.attempts.at(-1);
      if (claimed && handoff && predecessor) claimed.continuedFrom = predecessor.id;
    }, stamp));
  } catch (error) {
    report.skipped = (error as Error).message;
    return null;
  }
  report.claimedAttemptId = attemptId;
  if (task.scheduleId && project.schedules?.find((job) => job.id === task.scheduleId)?.reminder) {
    finishAttempt(deps, slug, task.id, { kind: "done", summary: task.title }, at);
    return { taskId: task.id, attemptId, persona: task.persona };
  }
  let handle: { id: string; sessionId?: string | null };
  let preparingRelease = true;
  try {
    const batch = sharedRelease(deps.store, project, task, deps.env);
    if (batch) {
      if (batch.app && !deps.deployApp?.owns(project.repoPath)) throw new Error("Launch this app release from the Focus Board served by its own checkout with ARCADIA_APP_SELF_RESTART=1.");
      const unlock = deps.store.acquireCheckoutLock();
      if (!unlock) throw new Error("The app is updating this checkout. Launch again after the update.");
      let cardId: string | undefined;
      try {
        const release = await prepareRelease(deps.store, project, task, attemptId, batch, deps.deployHost ?? deployHost, at);
        cardId = release.cardId;
        deps.store.updateProject(slug, (fresh) => {
          const attempt = fresh.tasks.find((item) => item.id === task.id)?.attempts.at(-1);
          if (attempt?.id !== attemptId || attempt.endedAt) throw new Error("Deployment cancelled.");
          attempt.hostDeploy = release;
        }, at);
      } catch (error) {
        if (cardId) closeAskCard(deps.store, cardId, "Deployment cancelled before approval.", at);
        throw error;
      } finally {
        unlock();
      }
      return { taskId: task.id, attemptId, persona: task.persona };
    }
    preparingRelease = false;
    handle = await deps.launcher.start({ agent, project, plan, task: workerTask, attemptId, brief, prior, handoff, startup, ...(chosen.fallback ? { fallback: chosen.fallback } : {}) });
  } catch (error) {
    const summary = `${preparingRelease ? "Deployment did not start" : "The worker did not start"}: ${(error as Error).message}`;
    const starts = startsBeforeRetry;
    if (retry && starts && !preparingRelease) {
      const restored = deps.store.updateProject(slug, (fresh) => {
        const current = fresh.tasks.find((item) => item.id === taskId);
        const attempt = current?.attempts.at(-1);
        // Another writer may have replaced the claim or stopped it meanwhile.
        if (current?.status !== "running" || attempt?.id !== attemptId || attempt.workerId !== null) return false;
        current.attempts.pop();
        const last = current.attempts.at(-1);
        const recovering = retry.attempts.at(-1)?.recovering;
        if (last && recovering !== undefined) last.recovering = recovering;
        current.status = "failed";
        if (current.updatedAt === at.toISOString()) current.updatedAt = retry.updatedAt;
        fresh.startsByDay = starts;
        return true;
      }, at);
      if (restored) delete report.claimedAttemptId;
      report.skipped = summary;
      return null;
    }
    applyOutcome(deps.store, slug, task.id, { kind: "failed", summary, retryable: !preparingRelease }, at);
    // Whoever pressed Launch is told why right here, so no card is left behind asking about it.
    if (preparingRelease) returnUnstartedDeploy(deps.store, slug, task.id, at);
    report.skipped = launchedBy === "loop" ? "worker failed to start" : summary;
    return null;
  }
  recordHandle(deps.store, slug, task.id, attemptId, handle, at, retry !== undefined);
  if (agent) deps.launcher.agents?.started(agent);
  return { taskId: task.id, attemptId, persona: task.persona };
}

/**
 * Why a hand launch in this project would be refused right now, or null.
 * The same checks launchTask makes, so callers can refuse before changing anything.
 */
export function launchRefusal(deps: Pick<TickDeps, "store" | "provider" | "model" | "spendCheck"> & { launcher?: WorkerLauncher }, project: LoopProject, at: Date): string | null {
  const ready = launchReady(deps, project, at);
  return ready.ok ? null : ready.reason;
}

/** launchRefusal's checks, with the coding agent that would run the launch. `only`: the agent a resumed session ran on. */
function launchReady(deps: Parameters<typeof launchRefusal>[0], project: LoopProject, at: Date, only?: string, choice?: ModelChoice): ReturnType<typeof chooseAgent> {
  const refuse = (reason: string) => ({ ok: false as const, reason });
  if (deps.store.isKilled()) return refuse("The loop's OFF switch is set, so nothing new starts. Clear it with `arcadia loop on`, then launch again.");
  const cap = projectCap(project, at);
  if (!cap.ok) return refuse(`${project.title} can't start another worker: ${cap.reason}.`);
  return chooseAgent(deps, at, only, undefined, choice);
}

export interface LaunchResult {
  taskId: string;
  attemptId: string;
  persona: string;
  noteId?: string;
}

/** The launch claimed its attempt, then its worker did not start (or its start is unknown): the attempt is the receipt. */
export class LaunchClaimedError extends Error {
  constructor(message: string, readonly claimed: LaunchResult) {
    super(message);
    this.name = "LaunchClaimedError";
  }
}

/** The launch lock was held (a tick, or another launch, perhaps this same press): nothing was read or changed for this request. */
export class LaunchBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaunchBusyError";
  }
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
  const release = await waitForTickLock(deps.store, now, lockWaitMs);
  if (!release) throw new LaunchBusyError("A loop tick or another launch is running right now. Try again in a minute.");
  try {
    return await fn();
  } finally {
    release();
  }
}

/** launchTask's body, for a caller that already holds the lock. */
/** Who asked for an attempt. "help" is help over time's one authorized attempt (helpOverTime.ts): it is never restarted. */
export type LaunchOrigin = "loop" | "operator" | "help";
/** Holds other records' locks around the attempt's claim, so nothing they guard can change between the final check and the commit. */
export type CommitHold = <T>(fn: () => T) => T;

export async function launchTaskLocked(deps: TickDeps, slug: string, taskId: string, by: LaunchOrigin = "operator", requestKey?: string, recheck?: (fresh: LoopProject, at: Date) => void, hold?: CommitHold, retry?: LoopTask): Promise<LaunchResult> {
  const now = deps.now ?? (() => new Date());
  const project = deps.store.requireProject(slug);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
  if (task.withdrawn) throw new Error(`Task ${taskId} was withdrawn from its plan.`);
  if (isOperatorTask(task)) throw new Error(`"${task.title}" is your own step; no worker starts for it. Mark it done on the Focus Board when you've done it.`);
  const parkedPlan = project.plans.find((item) => item.id === task.planId && item.parked);
  if (parkedPlan) throw new Error(`"${parkedPlan.title}" is on the back burner. Bring it back first to launch its steps.`);
  if (task.status !== (retry ? "failed" : "ready")) throw new Error(`"${task.title}" is ${task.status}, not ready to launch.`);
  if (waitsForVisionProof(project, task)) throw new Error(`"${task.title}" waits for verified M0.6 fresh-session proof.`);
  if (task.acceptance.length === 0) throw new Error(`"${task.title}" has no acceptance criteria, so it can't start.`);
  // A hand launch never jumps its own plan's order: explained, with a proposal, before anything starts.
  const barrier = samePlanBarrier(project, task);
  if (barrier) throw new Error(barrier);
  const at = now();
  const ready = launchReady(deps, project, at, undefined, task.modelChoice);
  if (!ready.ok) throw new Error(ready.reason);
  const report: { skipped: string | null; claimedAttemptId?: string } = { skipped: null };
  const claimed = () => ({ taskId: task.id, attemptId: report.claimedAttemptId!, persona: task.persona });
  let started: Awaited<ReturnType<typeof startTask>>;
  try {
    started = await startTask(deps, slug, task.planId, task.id, by, at, report, ready.agent, requestKey, recheck, hold, undefined, retry);
  } catch (error) {
    // Thrown after the claim (saving the worker's handle, say): the attempt is on record, and its start is unknown.
    if (report.claimedAttemptId) throw new LaunchClaimedError((error as Error).message, claimed());
    throw error;
  }
  const why = report.skipped ?? "The worker did not start.";
  // After the claim the press was accepted: its attempt is on record (failed, or not yet known), never a plain refusal.
  if (!started) throw report.claimedAttemptId ? new LaunchClaimedError(why, claimed()) : new Error(why);
  return started;
}

export async function launchTask(deps: TickDeps, slug: string, taskId: string, lockWaitMs = 5_000): Promise<LaunchResult> {
  const now = deps.now ?? (() => new Date());
  if (deps.store.isKilled()) throw new Error(launchRefusal(deps, deps.store.requireProject(slug), now()) ?? "The loop's OFF switch is set.");
  return withLaunchLock(deps, () => launchTaskLocked(deps, slug, taskId), lockWaitMs);
}

/**
 * Polls every running worker and settles merged pull requests. It starts no
 * new work, so it runs whatever the loop's switches say: a hand-launched
 * worker is still watched while the loop is off. The two exceptions hold the
 * OFF switch, pause, daily cap and spend guard: the single restart of a worker
 * that went quiet, and, only while the loop is on, Arcadia's own next try at a
 * task that got stuck (recovery.ts). Takes the tick lock; returns null when a
 * tick holds it.
 */
export async function pollWorkers(deps: TickDeps): Promise<ProjectTickReport[] | null> {
  const now = deps.now ?? (() => new Date());
  const release = deps.store.acquireTickLock(now());
  if (!release) return null;
  const reports: ProjectTickReport[] = [];
  // The operator app runs this beside its pages: let waiting requests through between projects, and between the checks of one,
  // which each read the records afresh.
  const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));
  let batch: CardBatch | null = null;
  let returns: ReturnPing[];
  try {
    const watchingSince = deps.store.observeWatch(now());
    for (const slug of deps.store.listProjectSlugs()) {
      await breathe();
      const report: ProjectTickReport = { project: slug, polled: [], started: null, skipped: null };
      reports.push(report);
      try {
        await pollRunning(deps, slug, report, now, watchingSince);
        await breathe();
        closeOrphanAsks(deps, slug, now());
        await breathe();
        await resolveMerges(deps, slug, report, now);
        await breathe();
        await resolveMergedFailures(deps, slug, now);
        await breathe();
        flagStrandedPlans(deps.store, slug, now());
        // Waking starts nothing; it only takes the plan off the shelf. Runs while the loop is off too.
        wakeProjectPlans(deps.store, slug, now());
        await breathe();
        await settleStuck(deps, slug, now);
        // Clearing a stuck task is the loop's own work, so it needs every loop switch on, unlike the watching above.
        if (loopGate(deps.store, deps.env).state === "on") {
          await recoverStuck(deps, slug, report, now);
          if (!report.started) await startScheduled(deps, slug, report, now());
        }
        // A process without ARCADIA_LOOP leaves alone what the timer's process took over; only a shared switch gives it back.
        else if (!deps.store.readConfig().enabled || deps.store.isKilled()) handBack(deps, slug, now(), true);
      } catch (error) {
        report.skipped = `error: ${(error as Error).message}`;
      }
    }
    returns = takeReturns(deps, now);
    // With a notifier (the operator app passes one when asked to), hand-launched
    // work is digested here too, so a phone hears about it while the loop is off.
    if (deps.notify && (deps.notifyOn?.() ?? true)) batch = takeDigest(deps, now);
  } finally {
    release();
  }
  await deliverReturns(deps, returns, now);
  await deliverDigest(deps, batch, now);
  return reports;
}

async function setupChecks(deps: TickDeps): Promise<FixItResult[]> {
  if (!deps.fixItChecks) return [];
  try {
    return await deps.fixItChecks();
  } catch (error) {
    // A check that couldn't run opens and closes nothing; the tick goes on.
    process.stderr.write(`Setup checks failed: ${(error as Error).message}\n`);
    return [];
  }
}

/** Fix-it cards follow the checks. A new one is filed under the first project: setup is the whole host's. */
function applySetupChecks(deps: TickDeps, results: FixItResult[], at: Date, checkedFrom: Date): void {
  const home = deps.store.listProjectSlugs()[0];
  if (!results.length || !home) return;
  deps.store.updateCards((file) => syncFixIts(file, home, results, at, checkedFrom));
}

/**
 * Batches pending cards into a digest, at most one per the config's window.
 * A new question for the operator (an unanswered needs-you card) doesn't wait
 * for the window: decisions ping on the next tick or watch, and done/failed
 * news rides along. Call under the tick lock.
 */
function takeDigest(deps: TickDeps, now: () => Date): CardBatch | null {
  const window = deps.store.readConfig().digestEveryMinutes;
  const at = now();
  const quiet = deps.quietNow?.(at) === true;
  const pings = pingsFor(deps.store);
  const { broken, setup } = pingChoices(deps.store.readConfig());
  const before = deps.store.readCards();
  const focus = activeFocus(before.focus, at);
  let order: ReturnType<typeof focusOrder> | null = null;
  if (focus || (before.offDuty && !activeOffDuty(before, at))) {
    try {
      order = focusOrder(deps.store, deps.env ?? process.env, at);
    } catch (error) {
      // Unreadable priority can never make a card urgent or stop otherwise independent work.
      process.stderr.write(`Focus priority couldn't be read: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  return deps.store.updateCards((file) => {
    const currentFocus = activeFocus(file.focus, at);
    const offDuty = activeOffDuty(file, at);
    // Off duty decides, with or without a focus: an exception the operator allowed isn't silenced by a creative block reserved for the same time.
    if (offDuty) return claimOffDutyException(file, offDuty, at, (card) => offDutyAllows(offDuty, card, quiet) && (setup || card.kind !== "fix-it") && (broken || card.kind !== "product-outage"));
    // A met goal ends the day's asks, but a live product outage is customer harm now.
    if (currentFocus?.kind !== "creative" && dailyGoalHolds(file, at)) {
      if (quiet || !broken || !deps.notify || !(deps.notifyOn?.() ?? true)) return null;
      return claimOutage(file, at);
    }
    if (currentFocus) {
      const alerts = currentFocus.id === focus?.id && currentFocus.since === focus.since ? focusAlerts(currentFocus, order ?? [], file.cards) : [];
      // Outages keep quiet nights, as they do outside a focus; a decision with a cost before the return doesn't wait.
      const outages = new Set(quiet || !broken ? file.cards.filter((card) => card.kind === "product-outage").map(({ id }) => id) : []);
      const alert = alerts.find((entry) => !outages.has(entry.cardId) && undelivered(file)(entry));
      holdFocusCards(file, at, alert?.cardId);
      if (!alert || !deps.notify || !(deps.notifyOn?.() ?? true)) return null;
      return claimFocusAlert(file, currentFocus, alert, at);
    }
    // At night only a broken setup pings; every other card waits, undelivered, for the first check after it.
    if (quiet) return batchPending(file, now(), (card) => card.kind === "fix-it" && pings.may(card));
    // Ordinary decisions that were waiting at return belong to the unread catch-up.
    // Keep new decisions and urgent work on their usual notification path.
    const returnAt = file.offDuty?.returnAt;
    const urgent = new Set(order?.flatMap(({ customerHarm, target }) => customerHarm && target.kind === "card" ? [target.id] : []));
    // News the operator keeps off their phone is in the app already, unless customers are harmed meanwhile.
    for (const card of file.cards) if (card.batchId === null && pings.never(card) && !urgent.has(card.id)) card.batchId = KEPT_IN_APP;
    const eligible = (card: DecisionCard) => (pings.may(card) || urgent.has(card.id)) && (!returnAt || !order || card.createdAt > returnAt || !openDecision(card) || urgent.has(card.id));
    const last = file.batches.at(-1);
    // A broken setup pings like a question: at once, not at the window.
    const asks = file.cards.some((card) => card.batchId === null && eligible(card) && (card.kind === "needs-you" || card.kind === "fix-it" || card.kind === "product-outage") && card.answer === null);
    if (!asks && last && window > 0 && now().getTime() - Date.parse(last.createdAt) < window * 60_000) return null;
    return batchPending(file, now(), eligible);
  });
}

const undelivered = (file: CardsFile) => ({ cardId }: FocusAlert) => file.cards.some((card) => card.id === cardId && card.batchId === null);

function claimOffDutyException(file: CardsFile, period: OffDutyRecord, at: Date, eligible: (card: DecisionCard) => boolean): CardBatch | null {
  // A card the operator held for a creative block still waits for that block.
  const focus = activeFocus(file.focus, at);
  const heldForBlock = (id: string) => focus?.kind === "creative" && interruptionChoice(focus, id)?.reason === null;
  const first = file.cards.find((card) => card.batchId === null && !heldForBlock(card.id) && eligible(card));
  if (!first) return null;
  const batch = batchPending(file, at, (card) => card.id === first.id);
  if (batch) {
    batch.offDutySince = period.since;
    // A restart between claim and confirmation should show an unconfirmed ping.
    period.attempted.push({ id: first.id, accepted: false });
  }
  return batch;
}

/** One alert, one ping: the batch that may interrupt a protected focus. */
function claimFocusAlert(file: CardsFile, focus: FocusRecord, alert: FocusAlert, at: Date): CardBatch | null {
  const batch = batchPending(file, at, (card) => card.id === alert.cardId);
  if (batch) {
    focus.interrupted.push(alert.cardId);
    focus.held = focus.held.filter((id) => id !== alert.cardId);
    batch.focusAlert = alert;
  }
  return batch;
}

/**
 * Brings back parked Focus Board steps whose time came, then takes one ping
 * for each return not yet pinged (returns.ts), when a ping can go anywhere.
 * Call under the tick lock: taking claims each return before it is sent, and
 * deliverReturns releases any claim whose ping reached no one.
 */
function takeReturns(deps: TickDeps, now: () => Date): ReturnPing[] {
  try {
    wakeBoardSteps(deps.store, now());
    if (!deps.returnPing || !(deps.notifyOn?.() ?? true) || deps.quietNow?.(now())) return [];
    const file = deps.store.readCards();
    const at = now();
    if (activeOffDuty(file, at) || activeFocus(file.focus, at) || dailyGoalHolds(file, at)) return [];
    if (!pingChoices(deps.store.readConfig()).dates) return [];
    return takeReturnPings(deps.store, now(), deps.store.readConfig().appUrl);
  } catch (error) {
    // The back burner never stops a tick.
    process.stderr.write(`Back burner returns failed: ${(error as Error).message}\n`);
    return [];
  }
}

/** Sends the claimed pings; any that reached no one is released for a later tick to try again. */
async function deliverReturns(deps: TickDeps, pings: ReturnPing[], now: () => Date): Promise<void> {
  if (!pings.length || !deps.returnPing) return;
  let unsent: ReturnPing[];
  try {
    const file = deps.store.readCards();
    const at = now();
    unsent = activeOffDuty(file, at) || activeFocus(file.focus, at) || dailyGoalHolds(file, at) ? pings : (await deps.returnPing(pings)) ?? [];
  } catch (error) {
    process.stderr.write(`Return ping failed, to be tried again: ${(error as Error).message}\n`);
    unsent = pings;
  }
  if (!unsent.length) return;
  try {
    releaseReturnPings(deps.store, unsent, now());
  } catch (error) {
    process.stderr.write(`Return ping could not be released for another try: ${(error as Error).message}\n`);
  }
}

const isOutage = (card: DecisionCard) => card.kind === "product-outage";

/** Claims undelivered outages only: one at a time in a focus, together outside it. */
function claimOutage(file: CardsFile, at: Date, tried: ReadonlySet<string> = new Set()): CardBatch | null {
  const focus = activeFocus(file.focus, at);
  if (!focus) return batchPending(file, at, (card) => isOutage(card) && !tried.has(card.id));
  const alert = focusAlerts(focus, [], file.cards).filter(undelivered(file)).find(({ cardId }) => !tried.has(cardId));
  return alert ? claimFocusAlert(file, focus, alert, at) : null;
}

/** Outages use the same batch claim even on a host that does not watch workers. */
export async function notifyProductOutages(deps: Pick<TickDeps, "store" | "notify" | "notifyOn" | "quietNow">, now: Date): Promise<void> {
  if (!deps.notify || deps.notifyOn?.() === false || deps.quietNow?.(now) || !pingChoices(deps.store.readConfig()).broken) return;
  if (!deps.store.readCards().cards.some((card) => isOutage(card) && card.batchId === null)) return;
  // Each is claimed just before its own send, so a stop part-way leaves the rest to a later check.
  const tried = new Set<string>();
  const started = Date.now();
  for (;;) {
    // A slow send can run into the night, or past the operator turning pings off.
    const at = new Date(now.getTime() + Date.now() - started);
    if (deps.notifyOn?.() === false || deps.quietNow?.(at)) return;
    const batch = deps.store.updateCards((file) => {
      const offDuty = activeOffDuty(file, now);
      if (offDuty) return claimOffDutyException(file, offDuty, now, (card) => isOutage(card) && !tried.has(card.id) && offDutyAllows(offDuty, card, false));
      return claimOutage(file, now, tried);
    });
    if (!batch) return;
    for (const id of batch.cardIds) tried.add(id);
    await deliverDigest(deps, batch, () => now);
  }
}

async function deliverDigest(deps: Pick<TickDeps, "store" | "notify" | "quietNow">, batch: CardBatch | null, now: () => Date): Promise<void> {
  if (!batch || !deps.notify) return;
  try {
    // A focus can start after the tick claims an ordinary batch but before the sender runs.
    const at = now();
    const shouldHold = (file: CardsFile) => {
      const offDuty = activeOffDuty(file, at);
      const focus = activeFocus(file.focus, at);
      if (!offDuty && focus?.kind === "creative") {
        const alert = batch.focusAlert;
        if (batch.offDutySince || !alert || !focus.interrupted.includes(alert.cardId)) return true;
        const choice = interruptionChoice(focus, alert.cardId);
        return !!choice && choice.reason !== alert.waitingCost;
      }
      if (offDuty) return batch.offDutySince !== offDuty.since || !file.cards.some((card) =>
        card.batchId === batch.id && offDutyAllows(offDuty, card, deps.quietNow?.(at) === true));
      // A met goal holds every batch but one of outages alone.
      const outages = batch.cardIds.every((id) => file.cards.some((card) => card.id === id && isOutage(card)));
      return !!batch.offDutySince || (!outages && dailyGoalHolds(file, at)) || (!!focus && !batch.focusAlert);
    };
    const file = deps.store.readCards();
    if (shouldHold(file)) {
      const held = deps.store.updateCards((fresh) => {
        if (!shouldHold(fresh)) return false;
        for (const card of fresh.cards) if (card.batchId === batch.id) card.batchId = null;
        fresh.batches = fresh.batches.filter(({ id }) => id !== batch.id);
        if (fresh.offDuty && fresh.offDuty.since === batch.offDutySince) {
          fresh.offDuty.attempted = fresh.offDuty.attempted.filter(({ id }) => id !== batch.cardIds[0]);
        }
        if (batch.focusAlert && fresh.focus) fresh.focus.interrupted = fresh.focus.interrupted.filter((id) => id !== batch.focusAlert?.cardId);
        holdFocusCards(fresh, at);
        return true;
      });
      if (held) return;
    }
    const cards = file.cards.filter((card) => batch.cardIds.includes(card.id));
    const accepted = await deps.notify(batch, cards);
    if (batch.offDutySince && accepted === true) {
      deps.store.updateCards(({ offDuty }) => {
        if (!offDuty || offDuty.since !== batch.offDutySince) return;
        const attempt = offDuty.attempted.find(({ id }) => id === batch.cardIds[0]);
        if (attempt) attempt.accepted = true;
      });
    }
  } catch (error) {
    // The batch is already committed; a failed ping must not fail the tick.
    process.stderr.write(`Digest notification failed: ${(error as Error).message}\n`);
  }
}

/** Puts the worker's handle (and its session id, when known) on its attempt. */
function recordHandle(store: LoopStore, slug: string, taskId: string, attemptId: string, handle: { id: string; sessionId?: string | null }, at: Date, retry = false): void {
  store.updateProject(slug, (fresh) => {
    const task = fresh.tasks.find((item) => item.id === taskId);
    if (!task) return;
    const index = task.attempts.findIndex((item) => item.id === attemptId);
    const attempt = task.attempts[index];
    if (!attempt) return;
    attempt.workerId = handle.id;
    if (handle.sessionId) attempt.sessionId = handle.sessionId;
    if (retry && task.status === "running" && index === task.attempts.length - 1) {
      const previous = task.attempts[index - 1];
      if (previous?.outcome === "failed") previous.resetByOperator = true;
      task.openCardId = null;
      delete task.letGoAt;
      endHold(task, at);
    }
  }, at);
}

/** Task states the operator can resume from: a worker ran and stopped. */
const RESUMABLE: ReadonlySet<LoopTask["status"]> = new Set(["done", "failed", "needs-you"]);

/** The latest attempt whose session can be resumed, or null. */
export function resumableAttempt(task: LoopTask): TaskAttempt | null {
  for (let i = task.attempts.length - 1; i >= 0; i -= 1) {
    const attempt = task.attempts[i];
    if (attempt.sessionId) return attempt;
  }
  return null;
}

/** Why the operator can't resume this task's session right now, or null. */
export function resumeRefusal(task: LoopTask): string | null {
  if (task.attempts.some(sampleAttempt)) return "Startup sample attempts cannot be resumed.";
  if (task.withdrawn) return `"${task.title}" was withdrawn from its plan.`;
  if (task.status === "running") return `${task.title} is running; wait for it to finish, then resume.`;
  if (task.status === "ready") return task.attempts.length ? `"${task.title}" is queued for a fresh worker already.` : `"${task.title}" hasn't run yet; launch it instead.`;
  if (!RESUMABLE.has(task.status)) return `"${task.title}" is ${task.status}, so there's nothing to resume.`;
  if (!resumableAttempt(task)) return `"${task.title}" has no saved session to resume.`;
  return null;
}

export const RESUME_MESSAGE_MAX = 4000;

/** The prompt a resumed session gets: the operator's words, then the finishing rule again. */
export function resumeBrief(message: string, attemptId: string, lead = "The operator read this session and says:"): string {
  return [
    lead,
    "",
    message.trim(),
    "",
    "Carry on from where you left off. Finish the same way as before: end with exactly one JSON outcome line (done, needs-you or failed) on the last line. If anything the operator asked for is still not built, list it under notBuilt again: an empty list says it is built.",
    `Attempt id: ${attemptId}`
  ].join("\n");
}

/**
 * The operator's Resume: a new attempt that continues the latest attempt's
 * session with the operator's message. It holds the same rails as a hand
 * launch (OFF switch, pause, caps, spend guard) and is marked launchedBy
 * "operator", so a failure comes straight back as a card.
 */
export async function resumeTask(deps: TickDeps, slug: string, taskId: string, message: string, lockWaitMs = 5_000): Promise<LaunchResult> {
  const now = deps.now ?? (() => new Date());
  const text = message.trim();
  if (!text) throw new Error("Say something for the worker to pick up.");
  if (text.length > RESUME_MESSAGE_MAX) throw new Error(`Keep the message under ${RESUME_MESSAGE_MAX} characters.`);
  // A worker that is still running takes the words as a note, mid-task, instead of a new attempt.
  const current = deps.store.requireProject(slug).tasks.find((item) => item.id === taskId);
  if (current?.status === "running") return noteToWorker(deps, slug, taskId, text);
  return withLaunchLock(deps, async () => {
    const project = deps.store.requireProject(slug);
    const task = project.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
    const refused = resumeRefusal(task);
    if (refused) throw new Error(refused);
    if (waitsForVisionProof(project, task)) throw new Error(`"${task.title}" waits for verified M0.6 fresh-session proof.`);
    const from = resumableAttempt(task)!;
    const at = now();
    // A session resumes on the coding agent that ran it, whichever one new work goes to now.
    const ready = launchReady(deps, project, at, (from.workerId ? deps.launcher.agentOf?.({ id: from.workerId }) : null) ?? undefined, task.modelChoice);
    if (!ready.ok) throw new Error(ready.reason);
    // The Card stays the only question: an open question is answered there, and an open
    // failure card is sealed as "Try again" with the operator's words, so nothing is left asking.
    const openCard = task.openCardId ? deps.store.readCards().cards.find((card) => card.id === task.openCardId && card.answer === null) ?? null : null;
    if (openCard && openCard.kind !== "failed") throw new Error(`"${task.title}" is waiting on a card: answer it there, and the next worker gets your answer.`);
    if (openCard && !openCard.options.some((option) => option.id === "retry")) throw new Error(`"${task.title}" is waiting on a card; answer it first.`);
    const unready = deps.launcher.canResume?.({ sessionId: from.sessionId!, workerId: from.workerId }) ?? null;
    if (unready) throw new Error(unready);
    const target = fixTarget(task);
    if (target && deps.readFixPr) {
      const wait = await fixLaunchWait(deps, target, at, fixReason(task), { exceptTask: task.id, continuing: true });
      if (wait) throw wait;
    }
    const plan = requirePlan(project, task.planId);
    const attemptId = newId("att");
    deps.store.updateProject(slug, (fresh) => {
      const item = fresh.tasks.find((t) => t.id === task.id);
      if (!item || resumeRefusal(item)) throw new Error(`"${task.title}" changed meanwhile; look again before resuming.`);
      item.status = "running";
      item.openCardId = null;
      item.attempts.push({ id: attemptId, persona: item.persona, workerId: null, startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [], launchedBy: "operator", sessionId: from.sessionId, resumedFrom: from.id });
      item.updatedAt = at.toISOString();
      // A finished plan is open again while one of its tasks works.
      const owner = fresh.plans.find((p) => p.id === item.planId);
      if (owner?.status === "done") {
        owner.status = "approved";
        owner.updatedAt = at.toISOString();
      }
      const day = localDay(at, fresh.settings.timeZone);
      fresh.startsByDay = { [day]: (fresh.startsByDay[day] ?? 0) + 1 };
    }, at);
    if (openCard) deps.store.updateCards((file) => answerCard(file, openCard.id, { optionId: "retry", note: `Resumed the session: ${text}`.slice(0, 2000) }, at));
    let handle: { id: string; sessionId?: string | null };
    try {
      const dispatch = beginDispatch();
      const brief = withVisionHandoff(deps, slug, taskId, resumeBrief(text, attemptId));
      // The operator's message resumes at once: no queue wait.
      const startup = dispatch.end(null, task, "operator");
      handle = await deps.launcher.start({ agent: ready.agent, project, plan, task, attemptId, brief, resume: { sessionId: from.sessionId!, workerId: from.workerId }, startup });
    } catch (error) {
      applyOutcome(deps.store, slug, task.id, { kind: "failed", summary: `The session did not resume: ${(error as Error).message}`, retryable: true }, at);
      throw new Error(`The session did not resume: ${(error as Error).message}`, { cause: error });
    }
    recordHandle(deps.store, slug, task.id, attemptId, { id: handle.id, sessionId: handle.sessionId ?? from.sessionId }, at);
    return { taskId: task.id, attemptId, persona: task.persona };
  }, lockWaitMs);
}

/**
 * The operator's words to a worker that is running: left as a note it picks
 * up after its next step, or before it finishes (notes.ts). Starts nothing,
 * so no rail is involved; the worker's own allow and deny lists still apply.
 */
export function noteToWorker(deps: Pick<TickDeps, "store" | "launcher" | "now">, slug: string, taskId: string, message: string): LaunchResult {
  const now = deps.now ?? (() => new Date());
  const task = deps.store.requireProject(slug).tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
  const attempt = task.attempts.at(-1);
  if (task.status !== "running" || !attempt || attempt.endedAt !== null) throw new Error(`"${task.title}" isn't running, so there's no worker to tell.`);
  if (!attempt.workerId) throw new Error(`"${task.title}" is still starting; try again in a moment.`);
  const dir = deps.launcher.notesDir?.({ id: attempt.workerId }) ?? null;
  if (!dir) throw new Error(`"${task.title}" is running, and this worker can't take notes while it runs. Once it stops, write again to pick its session back up.`);
  const noteId = writeNote(dir, message, now()).slice(0, -3);
  return { taskId: task.id, attemptId: attempt.id, persona: task.persona, noteId };
}

/** Withdraw a queued instruction or correct the worker that has already taken it. */
export function correctWorkerNote(deps: Pick<TickDeps, "store" | "launcher" | "now">, slug: string, taskId: string, attemptId: string, noteId: string): string {
  const task = deps.store.requireProject(slug).tasks.find((item) => item.id === taskId);
  const attempt = task?.attempts.find((a) => a.id === attemptId);
  const dir = attempt?.workerId ? deps.launcher.notesDir?.({ id: attempt.workerId }) : null;
  if (!dir) return "Couldn’t verify the original worker instruction.";
  try {
    withdrawNote(dir, noteId);
    return "Withdrew the instruction before the worker read it.";
  } catch {
    // A worker or the completion sweep may have claimed it during Move.
  }
  const original = listNotes(dir).find((note) => note.id === noteId);
  if (original?.state === "missed") return "The worker finished before reading the instruction.";
  const latest = task?.attempts.at(-1);
  if (original?.state !== "delivered" || !task || !attempt || !latest || (latest.id !== attemptId && (!attempt.sessionId || latest.sessionId !== attempt.sessionId))) {
    return "Couldn’t verify a correction with the original worker.";
  }
  try {
    noteToWorker(deps, slug, taskId, `Correction from the operator: disregard this earlier instruction. It belonged in another thread. Stop acting on it and report any work already done from it.\n\n${original.text}`.slice(0, 4000));
    return "Queued a correction for the original worker.";
  } catch {
    return "The worker took the instruction before Move. A correction could not be queued.";
  }
}

/**
 * The operator's notes to this task's session, oldest first: every attempt
 * that shares the latest session's id, so a resumed session keeps its notes.
 * A note left queued by an attempt that has ended reads as missed.
 */
export function taskNotes(deps: Pick<TickDeps, "store" | "launcher">, slug: string, taskId: string): NoteView[] {
  const task = deps.store.requireProject(slug).tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
  const sessionId = [...task.attempts].reverse().find((a) => a.sessionId)?.sessionId ?? null;
  const attempts = task.attempts.filter((a) => a.workerId && (sessionId === null ? a === task.attempts.at(-1) : a.sessionId === sessionId));
  const notes: NoteView[] = [];
  for (const attempt of attempts) {
    const dir = deps.launcher.notesDir?.({ id: attempt.workerId! }) ?? null;
    if (!dir) continue;
    const live = task.status === "running" && attempt.endedAt === null;
    for (const note of listNotes(dir)) notes.push(note.state === "queued" && !live ? { ...note, state: "missed" } : note);
  }
  return notes.sort((a, b) => a.id.localeCompare(b.id));
}

/** Changes (text) or drops (null) a note the running worker hasn't read yet. */
export function changeTaskNote(deps: Pick<TickDeps, "store" | "launcher">, slug: string, taskId: string, noteId: string, text: string | null): NoteView[] {
  const task = deps.store.requireProject(slug).tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${slug}.`);
  const attempt = task.attempts.at(-1);
  if (task.status !== "running" || !attempt || attempt.endedAt !== null || !attempt.workerId) throw new Error(`"${task.title}" isn't running any more, so its notes can't be changed.`);
  const dir = deps.launcher.notesDir?.({ id: attempt.workerId }) ?? null;
  if (!dir) throw new Error("This worker doesn't take notes.");
  if (text === null) withdrawNote(dir, noteId);
  else editNote(dir, noteId, text);
  return taskNotes(deps, slug, taskId);
}

/** A hand launch's rails on the project it is about to claim in: refusing throws, before anything is written. */
export function handLaunchHeld(project: LoopProject, taskId: string, at: Date): void {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task ${taskId} is gone.`);
  if (task.withdrawn) throw new Error(`Task ${taskId} was withdrawn from its plan.`);
  const parked = project.plans.find((item) => item.id === task.planId && item.parked);
  if (parked) throw new Error(`"${parked.title}" is on the back burner. Bring it back first to launch its steps.`);
  const barrier = samePlanBarrier(project, task);
  if (barrier) throw new Error(barrier);
  const cap = projectCap(project, at);
  if (!cap.ok) throw new Error(`${project.title} can't start another worker: ${cap.reason}.`);
}

function claim(project: LoopProject, taskId: string, attemptId: string, at: Date, launchedBy: LaunchOrigin = "loop", requestKey?: string, recovery?: Recovery): void {
  const task = project.tasks.find((item) => item.id === taskId);
  const last = task?.attempts.at(-1);
  // A recovery starts from the failure it takes over, in the same write, so the queue never sees it as ready.
  if (!task || (task.status !== "ready" && !(recovery && task.status === "failed"))) throw new Error(`Task ${taskId} is no longer ready.`);
  if (task.scheduleId) {
    const job = project.schedules?.find((item) => item.id === task.scheduleId);
    if (!job || job.stopped || job.paused) throw new Error("That schedule was stopped or paused.");
    if (!last) job.nextAt = nextOccurrence(job.time, at);
  }
  if (last) delete last.recovering;
  if (recovery?.persona) task.persona = recovery.persona;
  if (task.onHold) endHold(task, at);
  task.status = "running";
  task.attempts.push({ id: attemptId, persona: task.persona, workerId: null, startedAt: at.toISOString(), endedAt: null, outcome: null, summary: null, links: [], ...(launchedBy !== "loop" ? { launchedBy } : {}), ...(requestKey ? { requestKey } : {}), ...(recovery && last ? { recovery: { situation: recovery.situation, of: last.id } } : {}) });
  task.updatedAt = at.toISOString();
  const day = localDay(at, project.settings.timeZone);
  project.startsByDay = { [day]: (project.startsByDay[day] ?? 0) + 1 };
}

function minutesSince(iso: string, now: Date): number {
  return (now.getTime() - Date.parse(iso)) / 60_000;
}
