import { createHash } from "node:crypto";
import { permitWaitMinutes } from "./permit.js";
import { stepBusyReason, type BoardStep } from "./board.js";
import { questionScope } from "./cards.js";
import { focusProjectStatus } from "./focusCommitment.js";
import { isSettled, isVisionBoardProof, nextReadyTask, operatorStepsDue, taskHolds, verifiedVisionProofAt } from "./model.js";
import { isMomentumCard, momentumPlanIds } from "./momentum.js";
import { neverAutoApproved } from "./plain.js";
import { loopGate, projectCap, type GateState } from "./rails.js";
import type { LoopStore } from "./store.js";
import type { CardAnswer, DecisionCard, LoopPlan, LoopProject, LoopTask } from "./types.js";
import type { WaitClock, WaitObservation, WaitTiming } from "./waitClock.js";
import { cardTaskReady, cardWaitScope, operatorWaitScope, waitContinuity } from "./waitContinuity.js";
import { readWorkBoard, readWorkProject } from "./workInputs.js";
import type { ServedOutcome } from "./workPriority.js";

/** Plan sources whose work the operator launches by hand from a deliberately paused plan (api.ts HAND_LAUNCHED_SOURCES). */
const HAND_LAUNCHED: ReadonlySet<string> = new Set(["board", "pr-flow", "conversation"]);

type ReadState = "fresh" | "cached" | "stale" | "missing" | "unverified" | "contradictory";
type Read<T> = { source: string; revision: string | null; state: ReadState; value: T | null };
type Evidence = Omit<Read<unknown>, "value">;
type Move = "answer" | "check-setup" | "review-outage" | "do-step" | "check-launch" | "review-task" | "wait" | "refresh" | "none";
type ProjectState = "uncertain" | "operator-due" | "starts-paused" | "running" | "eligible-idle" | "external-wait" | "waiting" | "complete";

export interface WorkItem {
  id: string;
  project: string;
  owner: "operator" | "agent";
  title: string;
  cardId: string | null;
  evidence: Evidence[];
  freshness: ReadState;
  move: Move;
  tasks: { id: string; status: LoopTask["status"]; dependsOn: string[]; complete: boolean | null }[];
  steps: { code: string; checked: number[] | null }[];
  answer: CardAnswer | null;
  firstActionableAt: string | null;
  wait: WaitTiming | null;
  request: WaitObservation | null;
  consequences: { optionId: string; label: string; effect: string }[];
  /** Null means that the impact was not established. Count distinct ids across items. */
  heldTaskIds: string[] | null;
  recommendable: boolean;
  /** It may need the operator, but its records disagree or couldn't be read, so it is not offered. Nothing may say all clear over it. */
  withheld: boolean;
  consequenceAt: string | null;
  customerHarm?: string;
  waitingCost?: string;
  impactAt?: string;
  commitments?: string[];
  humanOnly?: boolean;
  /** The minutes in `effort`, with zero for under a minute and null when unknown. */
  effortMinutes: number | null;
  /** The step's stated effort or a simple yes/no choice. Null when there is no estimate. */
  effort: { minutes: number; from: "instructions" } | { minutes: 0; from: "yes-no" } | null;
  /**
   * The item's own work that stands still until the operator acts, by task id: the task a question,
   * failure or permission ask is stopping, a failed task waiting for review, or every open step of
   * the plans a "Start it?" card would start. Not counted in heldTaskIds, which is only other work.
   * Null with heldTaskIds; absent on older snapshots.
   */
  stoppedTaskIds?: string[] | null;
  /**
   * The names of what waits on it, sorted: its own stopped work, the held tasks' titles and a broken
   * setup's blocks. Empty: no record names anything, which is not proof that nothing waits, so nothing
   * is said. Null with heldTaskIds.
   */
  waitsOn: string[] | null;
  /** A pull request to review: what it changes, in the words of the worker that made it. Null when it isn't one or nobody said. */
  changes: string | null;
  /** Customer impact described by a confirmed outage card. */
  outage?: string;
}

/** A direct yes/no, or its equivalent on a routine permission request. */
function isSimpleChoice(card: DecisionCard): boolean {
  if (card.kind !== "needs-you" || card.options.length !== 2) return false;
  if (card.plain && neverAutoApproved(card.plain.tier)) return false;
  if (card.questionKey.startsWith("permit:")) {
    return card.plain?.tier === "routine" &&
      card.options.some(({ id }) => id === "allow") && card.options.some(({ id }) => id === "deny");
  }
  const labels = card.options.map(({ label }) => label.trim().toLowerCase());
  return labels.includes("yes") && labels.includes("no");
}

/** The first sentence of a worker's summary, kept short enough for one line. */
function firstSentence(text: string): string {
  const line = text.trim().split(/\n/)[0].trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(line)?.[1] ?? line;
  return sentence.length > 200 ? `${sentence.slice(0, 199).trimEnd()}…` : sentence;
}

/** A pull request this item asks the operator to review: what the worker that opened it said it changes. */
function changesFor(tasks: readonly LoopTask[], linked: readonly LoopTask[], board: readonly BoardStep[]): string | null {
  const urls = new Set(board.flatMap((step) => step.prs ?? []));
  // The linked task's own open pull request, else the task that opened the one the step names.
  const authors = [...linked.filter((task) => (task.pendingMerges ?? []).length > 0),
    ...tasks.filter((task) => (task.pendingMerges ?? []).some((url) => urls.has(url)))];
  if (!urls.size && !authors.length) return null;
  const summary = authors.flatMap((task) => [...task.attempts].reverse().find((attempt) => attempt.summary?.trim())?.summary ?? []).at(0);
  return summary ? firstSentence(summary) : null;
}

interface ProjectReads {
  slug: string;
  project: Read<LoopProject>;
  cards: Read<DecisionCard[]>;
  board: Read<BoardStep[]>;
}

export interface WorkSnapshotReads {
  observedAt: string;
  portfolio: Read<string[]>;
  gate: Read<GateState>;
  killed: Read<boolean>;
  projects: ProjectReads[];
}

// These fields have no general durable receipt. Keep them explicit in the consumer contract.
const unsupported = {
  externalDeadline: null,
  confirmedTurn: null,
  assistanceBudget: null,
  assistanceAttempt: null,
  milestoneProof: null,
  presentationClaim: null
} as const;

function evidence({ source, revision, state }: Read<unknown>): Evidence {
  return { source, revision, state };
}

function valid<T>(read: Read<T>, source: string): Read<T> {
  if (read.source !== source) return { source, state: "unverified", revision: null, value: null };
  if (read.state === "fresh" && (read.revision === null || read.value === null)) return { ...read, state: "unverified" };
  return read;
}

function waitId(project: string, itemId: string, scope: unknown, revisions: (string | undefined)[]): string {
  const stamped = revisions.filter((revision) => revision !== undefined);
  // Preserve the exact key for pre-existing requests until their scope changes.
  const revision = createHash("sha256").update(JSON.stringify(stamped.length ? [scope, stamped] : scope)).digest("hex");
  return JSON.stringify([project, itemId, revision]);
}

export function requestWaitId(card: DecisionCard, itemId: string): string {
  return waitId(card.project, itemId, cardWaitScope(card), [card.waitScopeRevision]);
}

/** An operator plan step's request key: project, item and its material scope revision (task and linked board steps). */
export function operatorRequestWaitId(slug: string, task: LoopTask, board: readonly BoardStep[]): string {
  const boardScopes = board.flatMap((step) => step.waitScopeRevision ? [step.waitScopeRevision] : []).sort();
  return waitId(slug, `task:${slug}:${task.id}`, operatorWaitScope(task), [task.waitScopeRevision, ...boardScopes]);
}

export function cardItemId(card: DecisionCard): string {
  return card.kind === "needs-you" ? `question:${questionScope(card.project, card.questionKey)}` : `card:${card.project}:${card.id}`;
}

function requiresAction(card: DecisionCard): boolean {
  return card.kind === "fix-it" || card.kind === "product-outage" || card.options.length > 0;
}

function actionable(card: DecisionCard): boolean {
  return card.answer === null && card.kind !== "product-outage" && requiresAction(card);
}

export function stepLinks(task: LoopTask, step: BoardStep): boolean {
  const linked = step.planTask ?? step.taskId;
  return linked ? linked === task.id : task.boardCode === step.code;
}

/** When the last of these tasks was settled: its attempt ended, its pull request merged or the operator finished it, whichever came last. Null when none says. */
function lastEnded(tasks: readonly LoopTask[]): string | null {
  const ends = tasks.flatMap((task) => [task.attempts.at(-1)?.endedAt, task.mergedAt, task.operatorCompletedAt]).filter((at): at is string => !!at && Number.isFinite(Date.parse(at)));
  return ends.length ? ends.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)) : null;
}

function projectItems(input: ProjectReads, gate: Read<GateState>, killed: Read<boolean>, now: Date, env: NodeJS.ProcessEnv) {
  const slug = input.slug;
  const p = valid(input.project, `project:${slug}`);
  const c = valid(input.cards, `cards:${slug}`);
  const b = valid(input.board, `board:${slug}`);
  const project = p.value;
  const tasks = project?.tasks ?? [];
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const plansById = new Map(project?.plans.map((plan) => [plan.id, plan]));
  const steps = b.value ?? [];
  const cards = c.value ?? [];
  const due = new Set(project ? operatorStepsDue(project).map(({ task }) => task.id) : []);
  const eligible = project ? nextReadyTask(project, env)?.task.id ?? null : null;
  const holds = project ? taskHolds(project, env) : new Map<string, { taskIds: Set<string> }>();
  const cap = project ? projectCap(project, now) : null;
  const startRefusal = gate.state === "fresh" && gate.value?.state !== "on" ? gate.value?.reason : null;
  const launchRefusal = killed.state === "fresh" && killed.value ? "The loop's OFF switch is set." : cap?.ok === false && p.state === "fresh" ? cap.reason : null;
  const questions = new Map<string, DecisionCard[]>();
  for (const card of cards) {
    if (!requiresAction(card)) continue;
    const id = cardItemId(card);
    const entries = questions.get(id) ?? [];
    entries.push(card);
    questions.set(id, entries);
  }
  const conflictingCards = [...questions.values()].filter((entries) => entries.length > 1).flat();
  const unresolved = new Set(tasks.filter((task) =>
    !project?.plans.some((plan) => plan.id === task.planId) ||
    task.dependsOn.some((id) => !tasks.some((dep) => dep.id === id && dep.planId === task.planId)) ||
    (task.openCardId !== null && !cards.some((card) => card.id === task.openCardId && actionable(card))) ||
    (task.status === "needs-you" && !task.openCardId) ||
    (task.boardCode && !steps.some((step) => stepLinks(task, step))) ||
    conflictingCards.some((card) => task.id === card.taskId || task.openCardId === card.id)
  ).map((task) => task.id));

  function item(id: string, title: string, owner: WorkItem["owner"], move: Move, linked: LoopTask[], board: BoardStep[], card?: DecisionCard): WorkItem {
    const orderedSteps = [...board].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
    const outage = card?.kind === "product-outage" ? card : undefined;
    const sources = (outage ? [c] : [p, c, b, ...((move === "check-launch" || linked.some((t) => t.id === eligible)) ? [gate, killed] : [])]).map(evidence);
    const mismatch = linked.some((t) => unresolved.has(t.id)) || (card?.taskId != null && actionable(card) && !linked.some((t) => t.id === card.taskId)) || board.some((step) => {
      const ref = step.planTask ?? step.taskId;
      const task = linked.find((t) => t.id === ref);
      return ref != null && (!task || (step.planTask != null && Boolean(step.doneAt) !== (isSettled(task) || task.status === "skipped")));
    });
    const freshness = sources.find((source) => source.state !== "fresh")?.state ?? (mismatch ? "contradictory" : "fresh");
    const prerequisites = linked.every((task) => cardTaskReady(task, plansById.get(task.planId), tasksById)) &&
      !board.some((step) => step.parked);
    const permit = card?.questionKey.startsWith("permit:") ? card : undefined;
    // A permission card stands in for the running task. Use the same roots
    // as the task itself, including when it has no dependent work.
    const taskRoot = (task: LoopTask) => task.status === "running" || holds.has(task.id) || due.has(task.id);
    const roots = linked.filter((task) => !card ? taskRoot(task) :
      permit ? permit.taskId === task.id && taskRoot(task) : task.openCardId === card.id);
    const effects = [...new Set(roots.flatMap((t) => [...(holds.get(t.id)?.taskIds ?? [])].filter((id) => id !== t.id)))];
    const primary = orderedSteps[0];
    const instructions = primary?.instructions ?? linked[0]?.instructions ?? [];
    const minutes = primary?.minutes ?? (instructions.length && instructions.every((line) => line.minutes && line.minutes > 0)
      ? instructions.reduce((sum, line) => sum + line.minutes!, 0) : null);
    // A linked step's instructions time the step itself, not the decision on its card.
    const stated = !card && minutes && Number.isFinite(minutes) && minutes > 0
      ? { minutes: Math.ceil(minutes), from: "instructions" as const } : null;
    const effort: WorkItem["effort"] = card && isSimpleChoice(card) ? { minutes: 0, from: "yes-no" } : stated;
    // What waits on it, from the plans' own holds. Only a disagreement inside the plans this item belongs to leaves it open;
    // an odd record in some other plan can't change what waits here.
    const plans = new Set(linked.map((task) => task.planId));
    const disputed = [...unresolved].some((taskId) => plans.has(tasksById.get(taskId)?.planId ?? ""));
    const held = freshness === "fresh" && !disputed ? effects : null;
    // Its own work stands still too, though no other task waits behind it (Issues 3878, 3880).
    const startsPlans = card && isMomentumCard(card) ? new Set(momentumPlanIds(card)) : null;
    const stopped = held === null ? null : startsPlans
      ? tasks.filter((task) => startsPlans.has(task.planId) && !task.withdrawn && !isSettled(task) && task.status !== "skipped").map((task) => task.id)
      : card ? roots.filter((task) => permit ? task.status === "running" : task.status === "needs-you" || task.status === "failed").map((task) => task.id)
      : move === "review-task" ? linked.filter((task) => task.status === "failed").map((task) => task.id) : [];
    const stoppedNames = startsPlans && stopped
      ? [...startsPlans].flatMap((planId) => {
        const steps = stopped.filter((taskId) => tasksById.get(taskId)?.planId === planId).length;
        const plan = plansById.get(planId);
        return plan && steps ? [`${plan.title}, ${steps === 1 ? "its one step" : `all ${steps} steps`}`] : [];
      })
      : (stopped ?? []).map((taskId) => tasksById.get(taskId)?.title ?? taskId);
    const boardDate = primary?.consequenceAt ? Date.parse(primary.consequenceAt) : NaN;
    const permitDate = permit ? Date.parse(permit.permissionRequestedAt ?? permit.createdAt) + permitWaitMinutes(env) * 60_000 : NaN;
    const consequence = outage ? Date.parse(outage.outageSince ?? "") : permit ? permitDate : boardDate;
    const readyForReview = linked.every((task) => {
      const plan = plansById.get(task.planId);
      // Hand-launched work (board, PR flow's fix tasks, conversation) lives in deliberately paused plans.
      // Its open request can still be answered; dependencies, withdrawal and parking still hold it.
      const manual = plan?.status === "paused" && !!plan.source && HAND_LAUNCHED.has(plan.source.kind);
      return cardTaskReady(task, manual ? { ...plan, status: "approved" } : plan, tasksById);
    }) && !orderedSteps.some((step) => step.parked);
    const actionableMove = move === "answer" || move === "check-setup" || move === "review-outage" || move === "do-step" || move === "review-task" ||
      (move === "check-launch" && !launchRefusal && !project?.settings.paused);
    return {
      id, title, cardId: card?.id ?? null, project: slug, owner, evidence: sources, freshness,
      move: freshness === "fresh" ? move : "refresh",
      tasks: linked.map((task) => ({ id: task.id, status: task.status, dependsOn: task.dependsOn, complete: p.state === "fresh" ? isSettled(task) : null })),
      steps: orderedSteps.map((step) => ({ code: step.code, checked: step.kind === "you" && b.state === "fresh" ? step.checked ?? [] : null })),
      answer: c.state === "fresh" ? card?.answer ?? null : null,
      firstActionableAt: null,
      wait: null,
      request: card && !outage ? {
        id: requestWaitId(card, id), newRequest: card.observeWait === true,
        eligible: freshness === "fresh" && actionable(card) && prerequisites,
        continuity: waitContinuity(linked, board),
        answeredAt: c.state === "fresh" ? card.answer?.answeredAt ?? null : null
      } : null,
      consequences: card?.options.map((option) => ({ optionId: option.id, label: option.label, effect: option.consequence })) ?? [],
      heldTaskIds: held,
      stoppedTaskIds: stopped,
      waitsOn: held && [...new Set([...stoppedNames, ...held.map((taskId) => tasksById.get(taskId)?.title ?? taskId), ...(card?.fixIt?.blocks ?? [])])].sort(),
      recommendable: freshness === "fresh" && readyForReview && actionableMove,
      // "missing" is a project nobody set up here yet, which is no failure.
      withheld: freshness !== "fresh" && freshness !== "missing" &&
        (["answer", "check-setup", "review-outage", "do-step", "review-task"].includes(move) || linked.some((task) => task.status === "needs-you")),
      consequenceAt: Number.isFinite(consequence) ? new Date(consequence).toISOString() : null,
      customerHarm: primary?.customerHarm,
      waitingCost: permit ? "The worker's permission request expires without approval." : primary?.waitingCost,
      impactAt: primary?.impactAt,
      commitments: [...plans].flatMap((id) => {
        const plan = plansById.get(id);
        return plan?.approvedAt ? [plan.title] : [];
      }),
      humanOnly: outage ? undefined : card || move === "review-task" ? true : move === "do-step" ? owner === "operator" : undefined,
      effortMinutes: effort?.minutes ?? null,
      effort,
      changes: changesFor(tasks, linked, board),
      ...(outage ? { outage: outage.body } : {})
    };
  }

  const items: WorkItem[] = [];
  const represented = new Set<string>();
  for (const [id, entries] of questions) {
    const [card] = entries;
    const linked = tasks.filter((task) => entries.some((entry) => task.id === entry.taskId || task.openCardId === entry.id));
    // An open or conflicting question governs the next move for its linked work.
    if (entries.some(actionable) || entries.length > 1) for (const task of linked) represented.add(task.id);
    const board = steps.filter((step) => linked.some((task) => stepLinks(task, step)));
    const move = card.kind === "product-outage" ? "review-outage" : card.kind === "fix-it" ? "check-setup" : "answer";
    const question = item(id, card.title, "operator", card.answer ? "none" : move, linked, board, card);
    // A valid journal has one card per question key. Keep all its links and withhold any ambiguous choice.
    items.push(entries.length === 1 ? question : {
      ...question, cardId: null, freshness: "contradictory", move: "refresh", answer: null,
      request: null, consequences: [], heldTaskIds: null, stoppedTaskIds: null, waitsOn: null, recommendable: false, withheld: true
    });
  }
  for (const task of tasks) {
    if (represented.has(task.id)) continue;
    const board = steps.filter((step) => stepLinks(task, step));
    const available = !board.some((step) => step.parked);
    const handLaunch = project && board.some((step) => step.kind !== "you" && !step.parked && !step.doneAt && !stepBusyReason(project, step));
    const move = due.has(task.id) && available ? "do-step" : handLaunch ? "check-launch" : task.status === "failed" ? "review-task" :
      isSettled(task) || task.status === "skipped" || task.withdrawn ? "none" : "wait";
    const id = `task:${slug}:${task.id}`;
    const entry = item(id, task.title, handLaunch ? "operator" : task.owner ?? "agent", move, [task], board);
    if (task.owner === "operator") {
      const boardScopes = board.flatMap((step) => step.waitScopeRevision ? [step.waitScopeRevision] : []).sort();
      entry.request = {
        id: operatorRequestWaitId(slug, task, board),
        newRequest: task.observeWait === true || boardScopes.length > 0,
        eligible: entry.move === "do-step",
        continuity: waitContinuity([task], board),
        answeredAt: entry.freshness === "fresh" && isSettled(task) ? board.find((step) => step.doneAt)?.doneAt ?? task.updatedAt : null
      };
    }
    items.push(entry);
  }
  for (const step of steps) {
    if (tasks.some((task) => stepLinks(task, step))) continue;
    const move = step.doneAt ? "none" : step.parked ? "wait" : step.kind === "you" ? "do-step" : "check-launch";
    items.push(item(`step:${slug}:${step.code}`, step.title, "operator", move, [], [step]));
  }

  // A running task can be a claim made before the launcher returned its handle.
  const activity = tasks.filter((t) => t.status === "running").map((t) => {
    const attempt = t.attempts.at(-1);
    const execution = p.state === "fresh" && attempt && !attempt.endedAt && (attempt.workerId || attempt.hostDeploy?.phase === "checking-app") ? "recorded" as const : "unverified" as const;
    return { taskId: t.id, attemptId: attempt?.id ?? null, startedAt: attempt?.startedAt ?? null, execution, evidence: evidence(p) };
  });
  const uncertain = [p, c, b, gate, killed].some((source) => source.state !== "fresh") ||
    items.some((entry) => entry.move === "refresh") || activity.some((entry) => entry.execution === "unverified");
  const needsOperator = items.some((entry) => ["answer", "check-setup", "review-outage", "do-step", "check-launch", "review-task"].includes(entry.move));
  const waits = tasks.flatMap((task) => (task.pendingMerges ?? []).map((url) => ({ taskId: task.id, url })));
  const parked = [
    ...(project?.plans.flatMap((plan) => plan.parked ? [{ id: plan.id, wake: plan.parked.wake }] : []) ?? []),
    ...steps.flatMap((step) => step.parked ? [{ id: step.code, wake: step.parked.wake }] : [])
  ];
  const unfinished = tasks.some((t) => !t.withdrawn && !isSettled(t) && t.status !== "skipped") || items.some((entry) => entry.move === "wait");
  const startsPaused = Boolean(startRefusal || project?.settings.paused);
  // Facts for the shared status line (workStatus.ts). Bookkeeping plans (board, PR flow, conversation) are never a milestone.
  const title = (id: string) => tasksById.get(id)?.title ?? id;
  const open = (task: LoopTask) => !task.withdrawn && task.status !== "skipped" && !isSettled(task);
  const inMotion = (project?.plans ?? []).filter((plan) => plan.status === "approved" && !plan.parked &&
    !HAND_LAUNCHED.has(plan.source?.kind ?? "") && tasks.some((task) => task.planId === plan.id && open(task)))
    .sort((a, b) => a.priority - b.priority || (a.approvedAt ?? "").localeCompare(b.approvedAt ?? "") || (a.id < b.id ? -1 : 1));
  const lead = (eligible && inMotion.find((plan) => plan.id === tasksById.get(eligible)?.planId)) ||
    inMotion.find((plan) => tasks.some((task) => task.planId === plan.id && task.status === "running")) || inMotion[0];
  const milestone = (plan: LoopPlan) => {
    const counted = tasks.filter((task) => task.planId === plan.id && !task.withdrawn && task.status !== "skipped");
    return { planId: plan.id, title: plan.title, done: counted.filter(isSettled).length, total: counted.length, taskIds: counted.map((task) => task.id) };
  };
  const goalPlans = (project?.plans ?? []).filter((plan) => !HAND_LAUNCHED.has(plan.source?.kind ?? ""));
  const finished = goalPlans.some((plan) => plan.status === "done") &&
    goalPlans.every((plan) => plan.status === "done" || !tasks.some((task) => task.planId === plan.id && open(task)));
  const status = {
    title: project?.title ?? slug,
    paused: project?.settings.paused === true,
    killed: killed.state === "fresh" && killed.value === true,
    capacity: project && !project.settings.paused && cap?.ok === false ? cap.reason : null,
    startsOff: startRefusal ?? null,
    /** In motion, the lead first: the eligible task's plan, else a running one, else by plan priority. */
    milestones: lead ? [lead, ...inMotion.filter((plan) => plan !== lead)].map(milestone) : [],
    /** Complete only when no plan, in motion or not (paused, parked, draft), still has open work, and at least one is done. */
    finished,
    /** When the last step of those plans ended, so a step of a bookkeeping plan finishing later is not mistaken for arriving. */
    finishedAt: finished ? lastEnded(tasks.filter((task) => goalPlans.some((plan) => plan.id === task.planId) && isSettled(task))) : null,
    nextTask: eligible ? { id: eligible, title: title(eligible) } : null,
    moving: activity.map((entry) => ({ taskId: entry.taskId, title: title(entry.taskId) })),
    failed: tasks.filter((task) => task.status === "failed" && !task.withdrawn).map((task) => ({ taskId: task.id, title: task.title }))
  };
  const state: ProjectState = uncertain ? "uncertain" : needsOperator ? "operator-due" : startsPaused && unfinished ? "starts-paused" :
    activity.length ? "running" : eligible && !launchRefusal ? "eligible-idle" : waits.length ? "external-wait" : unfinished ? "waiting" : "complete";
  const served: ServedOutcome[] = [];
  const historyReadable = p.state === "fresh" && c.state === "fresh" && b.state === "fresh";
  const confirm = (id: string, confirmedAt: string | null | undefined) => {
    if (confirmedAt && Number.isFinite(Date.parse(confirmedAt))) served.push({ id: JSON.stringify([slug, id]), project: slug, confirmedAt });
  };
  for (const card of cards) {
    const start = isMomentumCard(card) && (card.answer?.optionId === "start-all" || card.answer?.optionId === "start-first");
    if (card.kind !== "done" && card.answer?.by === "operator" && card.answer.optionId &&
        (start ? card.answer.startApplied : !card.answer.refused?.length)) {
      confirm(`answer:${card.id}`, card.answer.answeredAt);
    }
  }
  for (const task of tasks) {
    if (task.withdrawn) continue;
    if (task.owner === "operator" && isSettled(task)) confirm(`task:${task.id}`, task.operatorCompletedAt);
    const successful = task.attempts.filter((attempt) => attempt.outcome === "done" && attempt.endedAt);
    for (const attempt of successful) {
      confirm(`attempt:${task.id}:${attempt.id}`, attempt.verifiedPreparationAt);
    }
    const latest = successful.at(-1);
    if (latest && isSettled(task) && !latest.verifiedPreparationAt) {
      confirm(`attempt:${task.id}:${latest.id}`, task.mergedAt);
    }
  }
  for (const step of steps) {
    // Linked Board mirrors can change on a retry. The linked task owns the turn.
    if (step.planTask || step.taskId || tasks.some((task) => stepLinks(task, step))) continue;
    // A done step an import moved here was completed elsewhere: it supplies no turn while it is here.
    if (step.completedProject !== undefined && step.completedProject !== slug) continue;
    if (step.doneBy === "operator" && step.doneAt) confirm(`step:${step.code}`, step.operatorCompletedAt);
    if (step.doneBy === "merged" && step.doneAt && step.live?.prs.some((pr) => pr.mergedAt === step.doneAt)) {
      confirm(`step:${step.code}`, step.doneAt);
    }
  }
  return {
    slug, evidence: [p, c, b, gate, killed].map(evidence), items, activity, needsOperator, uncertain, state, status,
    served, historyReadable,
    eligibleTaskId: uncertain || startsPaused || launchRefusal ? null : eligible,
    startRefusal: startRefusal ?? launchRefusal,
    launchPermission: { state: launchRefusal ? "refused" as const : "unverified" as const, reason: launchRefusal },
    waits, parked,
    focus: focusProjectStatus({
      project, steps, nextTask: eligible, startsOff: startRefusal ?? null, capacity: status.capacity, killed: status.killed,
      stale: (p.state !== "fresh" && p.state !== "missing") || [b, c, gate, killed].some((read) => read.state !== "fresh") ||
        unresolved.size > 0 || items.some((entry) => entry.freshness === "contradictory") || activity.some((entry) => entry.execution === "unverified"),
      taskFor: (step) => tasks.find((task) => stepLinks(task, step))
    }),
    blockedTaskCount: uncertain || items.some((entry) => entry.move === "check-setup" || (entry.move === "answer" && entry.heldTaskIds === null)) ? null :
      new Set([...holds].flatMap(([root, hold]) => [...hold.taskIds].filter((id) => id !== root))).size,
    visionProof: p.state === "fresh" ? tasks.flatMap((t) => {
      const plan = project?.plans.find((plan) => plan.id === t.planId);
      const at = isVisionBoardProof(slug, plan?.title, t) ? verifiedVisionProofAt(t) : null;
      return at ? [{ taskId: t.id, at }] : [];
    }) : []
  };
}

/** Pure shared projection. Consumers can retain a failed read for display, with its non-fresh state. */
export function projectWorkSnapshot(reads: WorkSnapshotReads, env: NodeJS.ProcessEnv = process.env) {
  const portfolio = valid(reads.portfolio, "portfolio");
  const gate = valid(reads.gate, "automatic-starts");
  const killed = valid(reads.killed, "hand-starts-off");
  const now = new Date(reads.observedAt);
  const projects = reads.projects.map((p) => {
    try {
      return projectItems(p, gate, killed, now, env);
    } catch {
      // An unreadable nested record must never turn a portfolio read into an
      // error or offer an action based on partial evidence.
      const unavailable = <T>(input: Read<T>): Read<T> => ({ ...input, value: null, revision: null, state: "unverified" });
      return projectItems({ ...p, project: unavailable(p.project), board: unavailable(p.board), cards: unavailable(p.cards) }, gate, killed, now, env);
    }
  });
  const covered = new Set(projects.map((p) => p.slug));
  const complete = portfolio.state === "fresh" && portfolio.value?.length === covered.size && projects.length === covered.size &&
    portfolio.value.every((slug) => covered.has(slug));
  const uncertain = !complete || gate.state !== "fresh" || killed.state !== "fresh" || projects.some((p) => p.uncertain);
  return {
    observedAt: reads.observedAt, evidence: [portfolio, gate, killed].map(evidence), projects, unsupported, uncertain,
    historyReadable: complete && projects.every((project) => project.historyReadable),
    nothingNeedsYou: !uncertain && projects.every((p) => !p.needsOperator),
    activity: projects.flatMap((p) => p.activity.map((entry) => ({ ...entry, project: p.slug })))
  };
}

function read<T>(source: string, get: () => T | null, version?: string): Read<T> {
  try {
    const value = get();
    if (value === null) return { source, value, revision: null, state: "missing" };
    return { source, value, revision: createHash("sha256").update(JSON.stringify([value, version])).digest("hex"), state: "fresh" };
  } catch {
    return { source, value: null, revision: null, state: "unverified" };
  }
}

function verify<T>(first: Read<T>, second: Read<T>): Read<T> {
  if (first.source !== second.source) return { ...second, state: "unverified" };
  if (first.state !== "fresh") return { ...second, state: first.state };
  if (second.state !== "fresh" || first.revision === second.revision) return second;
  return { ...second, state: "contradictory" };
}

/** In-process evidence only. The work snapshot's JSON contract carries projections, not raw records. */
export const workSnapshotReads = Symbol("workSnapshotReads");

export function readWorkSnapshot(store: LoopStore, env: NodeJS.ProcessEnv, now: Date, scope?: readonly string[]) {
  const collect = () => {
    const cards = read("cards", () => {
      const values = store.readCards().cards;
      if (!Array.isArray(values) || values.some((c) => !c || typeof c.project !== "string" || typeof c.id !== "string" ||
        typeof c.questionKey !== "string" || !Array.isArray(c.options) || c.answer === undefined)) throw new Error("Invalid Cards journal");
      return values;
    });
    const { board, unknown, damagedProjects } = readWorkBoard(store.stateDir);
    const portfolio = read("portfolio", () => scope ? [...new Set(scope)].sort() : [...new Set([
      ...store.listProjectSlugs(), ...(board?.projects.map((p) => p.slug) ?? []),
      ...(board?.steps.map((s) => s.project) ?? []), ...damagedProjects, ...(cards.value?.map((c) => c.project) ?? [])
    ])].sort());
    if (unknown || (!portfolio.value?.length && cards.state !== "fresh")) portfolio.state = "unverified";
    return {
      portfolio, gate: read("automatic-starts", () => loopGate(store, env)), killed: read("hand-starts-off", () => store.isKilled()),
      projects: (portfolio.value ?? []).map((slug) => ({
        slug,
        project: read(`project:${slug}`, () => readWorkProject(store, slug)),
        cards: read(`cards:${slug}`, () => {
          if (cards.state === "unverified") throw new Error("Unreadable Cards journal");
          return cards.value?.filter((c) => c.project === slug) ?? null;
        }),
        board: read(`board:${slug}`, () => {
          if (unknown || damagedProjects.has(slug)) throw new Error("Unreadable Focus Board");
          return board?.steps.filter((s) => s.project === slug) ?? [];
        }, board?.updatedAt ?? "")
      }))
    };
  };
  const before = collect();
  const after = collect();
  const reads: WorkSnapshotReads = {
    observedAt: now.toISOString(), portfolio: verify(before.portfolio, after.portfolio),
    gate: verify(before.gate, after.gate), killed: verify(before.killed, after.killed),
    projects: after.projects.map((p) => {
      const prior = before.projects.find((entry) => entry.slug === p.slug);
      return prior ? { slug: p.slug, project: verify(prior.project, p.project), cards: verify(prior.cards, p.cards), board: verify(prior.board, p.board) } : p;
    })
  };
  const snapshot = { ...projectWorkSnapshot(reads, env), [workSnapshotReads]: reads };
  Object.defineProperty(snapshot, workSnapshotReads, { enumerable: false });
  return snapshot;
}

/** Host observation is explicit. All normal projections remain read-only. */
export function withWaitTiming(snapshot: ReturnType<typeof readWorkSnapshot>, clock: WaitClock, now: Date, observe = false) {
  const items = snapshot.projects.flatMap((project) => project.items);
  const requests = items.flatMap((item) => item.request ? [item.request] : []);
  if (observe) clock.observe(requests, now);
  const timings = clock.timings(requests, now);
  for (const item of items) {
    const timing = item.request ? timings.get(item.request.id) ?? null : null;
    item.wait = timing && item.evidence.some((source) => source.state === "unverified" || source.state === "missing")
      ? { ...timing, startedAt: null, elapsedMs: null, eligibleMs: null, assistanceTimingReady: false }
      : timing;
    item.firstActionableAt = item.wait?.startedAt ?? null;
  }
  return snapshot;
}
