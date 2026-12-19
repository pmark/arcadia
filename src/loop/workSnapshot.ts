import { createHash } from "node:crypto";
import { BOARD_SCHEMA, readBoard, stepBusyReason, type BoardStep } from "./board.js";
import { questionScope } from "./cards.js";
import { isSettled, isVisionBoardProof, nextReadyTask, operatorStepsDue, taskHolds, verifiedVisionProofAt } from "./model.js";
import { loopGate, projectCap, type GateState } from "./rails.js";
import type { LoopStore } from "./store.js";
import type { CardAnswer, DecisionCard, LoopProject, LoopTask } from "./types.js";
import type { WaitClock, WaitObservation, WaitTiming } from "./waitClock.js";

type ReadState = "fresh" | "cached" | "stale" | "missing" | "unverified" | "contradictory";
type Read<T> = { source: string; revision: string | null; state: ReadState; value: T | null };
type Evidence = Omit<Read<unknown>, "value">;
type Move = "answer" | "check-setup" | "do-step" | "check-launch" | "review-task" | "wait" | "refresh" | "none";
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

function waitId(project: string, itemId: string, scope: unknown): string {
  const revision = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  return JSON.stringify([project, itemId, revision]);
}

export function requestWaitId(card: DecisionCard, itemId: string): string {
  return waitId(card.project, itemId, [
    card.id, card.taskId, card.kind, card.title, card.body,
    card.options.map(({ id, label, consequence }) => [id, label, consequence])
  ]);
}

export function cardItemId(card: DecisionCard): string {
  return card.kind === "needs-you" ? `question:${questionScope(card.project, card.questionKey)}` : `card:${card.project}:${card.id}`;
}

function requiresAction(card: DecisionCard): boolean {
  return card.kind === "fix-it" || card.options.length > 0;
}

function actionable(card: DecisionCard): boolean {
  return card.answer === null && requiresAction(card);
}

function stepLinks(task: LoopTask, step: BoardStep): boolean {
  const linked = step.planTask ?? step.taskId;
  return linked ? linked === task.id : task.boardCode === step.code;
}

function projectItems(input: ProjectReads, gate: Read<GateState>, killed: Read<boolean>, now: Date, env: NodeJS.ProcessEnv) {
  const slug = input.slug;
  const p = valid(input.project, `project:${slug}`);
  const c = valid(input.cards, `cards:${slug}`);
  const b = valid(input.board, `board:${slug}`);
  const project = p.value;
  const tasks = project?.tasks ?? [];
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
    const sources = [p, c, b, ...((move === "check-launch" || linked.some((t) => t.id === eligible)) ? [gate, killed] : [])].map(evidence);
    const mismatch = linked.some((t) => unresolved.has(t.id)) || (card?.taskId != null && actionable(card) && !linked.some((t) => t.id === card.taskId)) || board.some((step) => {
      const ref = step.planTask ?? step.taskId;
      const task = linked.find((t) => t.id === ref);
      return ref != null && (!task || (step.planTask != null && Boolean(step.doneAt) !== (isSettled(task) || task.status === "skipped")));
    });
    const freshness = sources.find((source) => source.state !== "fresh")?.state ?? (mismatch ? "contradictory" : "fresh");
    // A project or linked board write can conceal a transition between two
    // eligible samples. Discard that interval even if the final state agrees.
    const continuity = JSON.stringify([p.revision, board.length ? b.revision : null]);
    const prerequisites = linked.every((task) => {
      const plan = project?.plans.find((entry) => entry.id === task.planId);
      return plan?.status === "approved" && !plan.parked && !task.withdrawn &&
        task.status !== "skipped" && task.status !== "done" && task.dependsOn.every((id) => {
          const dep = tasks.find((entry) => entry.id === id && entry.planId === task.planId);
          return isSettled(dep) || dep?.status === "skipped";
        });
    }) && !board.some((step) => step.parked);
    const roots = linked.filter((t) => card ? t.openCardId === card.id : holds.has(t.id) || due.has(t.id));
    const effects = [...new Set(roots.flatMap((t) => [...(holds.get(t.id)?.taskIds ?? [])].filter((id) => id !== t.id)))];
    return {
      id, title, cardId: card?.id ?? null, project: slug, owner, evidence: sources, freshness,
      move: freshness === "fresh" ? move : "refresh",
      tasks: linked.map((task) => ({ id: task.id, status: task.status, dependsOn: task.dependsOn, complete: p.state === "fresh" ? isSettled(task) : null })),
      steps: board.map((step) => ({ code: step.code, checked: step.kind === "you" && b.state === "fresh" ? step.checked ?? [] : null })),
      answer: c.state === "fresh" ? card?.answer ?? null : null,
      firstActionableAt: null,
      wait: null,
      request: card ? {
        id: requestWaitId(card, id), newRequest: card.observeWait === true,
        eligible: freshness === "fresh" && actionable(card) && prerequisites, continuity,
        answeredAt: c.state === "fresh" ? card.answer?.answeredAt ?? null : null
      } : null,
      consequences: card?.options.map((option) => ({ optionId: option.id, label: option.label, effect: option.consequence })) ?? [],
      heldTaskIds: freshness === "fresh" && roots.length > 0 && unresolved.size === 0 ? effects : null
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
    const question = item(id, card.title, "operator", card.answer ? "none" : card.kind === "fix-it" ? "check-setup" : "answer", linked, board, card);
    // A valid journal has one card per question key. Keep all its links and withhold any ambiguous choice.
    items.push(entries.length === 1 ? question : {
      ...question, cardId: null, freshness: "contradictory", move: "refresh", answer: null,
      request: null, consequences: [], heldTaskIds: null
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
      entry.request = {
        id: waitId(slug, id, [task.planId, task.title, task.acceptance, task.dependsOn, task.instructions]),
        newRequest: task.observeWait === true,
        eligible: entry.move === "do-step",
        continuity: JSON.stringify([p.revision, board.length ? b.revision : null]),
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
  const needsOperator = items.some((entry) => ["answer", "check-setup", "do-step", "check-launch", "review-task"].includes(entry.move));
  const waits = tasks.flatMap((task) => (task.pendingMerges ?? []).map((url) => ({ taskId: task.id, url })));
  const parked = [
    ...(project?.plans.flatMap((plan) => plan.parked ? [{ id: plan.id, wake: plan.parked.wake }] : []) ?? []),
    ...steps.flatMap((step) => step.parked ? [{ id: step.code, wake: step.parked.wake }] : [])
  ];
  const unfinished = tasks.some((t) => !t.withdrawn && !isSettled(t) && t.status !== "skipped") || items.some((entry) => entry.move === "wait");
  const startsPaused = Boolean(startRefusal || project?.settings.paused);
  const state: ProjectState = uncertain ? "uncertain" : needsOperator ? "operator-due" : startsPaused && unfinished ? "starts-paused" :
    activity.length ? "running" : eligible && !launchRefusal ? "eligible-idle" : waits.length ? "external-wait" : unfinished ? "waiting" : "complete";
  return {
    slug, evidence: [p, c, b, gate, killed].map(evidence), items, activity, needsOperator, uncertain, state,
    eligibleTaskId: uncertain || startsPaused || launchRefusal ? null : eligible,
    startRefusal: startRefusal ?? launchRefusal,
    launchPermission: { state: launchRefusal ? "refused" as const : "unverified" as const, reason: launchRefusal },
    waits, parked,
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
  const projects = reads.projects.map((p) => projectItems(p, gate, killed, new Date(reads.observedAt), env));
  const covered = new Set(projects.map((p) => p.slug));
  const complete = portfolio.state === "fresh" && portfolio.value?.length === covered.size && projects.length === covered.size &&
    portfolio.value.every((slug) => covered.has(slug));
  const uncertain = !complete || gate.state !== "fresh" || killed.state !== "fresh" || projects.some((p) => p.uncertain);
  return {
    observedAt: reads.observedAt, evidence: [portfolio, gate, killed].map(evidence), projects, unsupported, uncertain,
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

export function readWorkSnapshot(store: LoopStore, env: NodeJS.ProcessEnv, now: Date, scope?: readonly string[]) {
  const collect = () => {
    const cards = read("cards", () => {
      const values = store.readCards().cards;
      if (!Array.isArray(values) || values.some((c) => !c || typeof c.project !== "string" || typeof c.id !== "string" ||
        typeof c.questionKey !== "string" || !Array.isArray(c.options) || c.answer === undefined)) throw new Error("Invalid Cards journal");
      return values;
    });
    const board = read("board", () => {
      const value = readBoard(store.stateDir);
      if (!value) return { projects: [], steps: [], updatedAt: "" };
      if (value.schema !== BOARD_SCHEMA || !Array.isArray(value.projects) || !Array.isArray(value.steps) || value.steps.some((s) =>
        !s || typeof s.project !== "string" || typeof s.code !== "string")) throw new Error("Invalid Focus Board");
      return value;
    });
    const portfolio = read("portfolio", () => scope ? [...new Set(scope)].sort() : [...new Set([
      ...store.listProjectSlugs(), ...(board.value?.projects.map((p) => p.slug) ?? []),
      ...(board.value?.steps.map((s) => s.project) ?? []), ...(cards.value?.map((c) => c.project) ?? [])
    ])].sort());
    if (!portfolio.value?.length && (board.state !== "fresh" || cards.state !== "fresh")) portfolio.state = "unverified";
    return {
      portfolio, gate: read("automatic-starts", () => loopGate(store, env)), killed: read("hand-starts-off", () => store.isKilled()),
      projects: (portfolio.value ?? []).map((slug) => ({
        slug,
        project: read(`project:${slug}`, () => {
          const value = store.readProject(slug);
          if (!value) return null;
          if (value.slug !== slug || !Array.isArray(value.plans) || !Array.isArray(value.tasks) || value.tasks.some((t) =>
            !t || typeof t.id !== "string" || !Array.isArray(t.dependsOn) || !Array.isArray(t.acceptance) || !Array.isArray(t.attempts))) throw new Error("Invalid project");
          return value;
        }),
        cards: read(`cards:${slug}`, () => {
          if (cards.state === "unverified") throw new Error("Unreadable Cards journal");
          return cards.value?.filter((c) => c.project === slug) ?? null;
        }),
        board: read(`board:${slug}`, () => {
          if (board.state === "unverified") throw new Error("Unreadable Focus Board");
          return board.value?.steps.filter((s) => s.project === slug) ?? null;
        }, board.value?.updatedAt)
      }))
    };
  };
  const before = collect();
  const after = collect();
  return projectWorkSnapshot({
    observedAt: now.toISOString(), portfolio: verify(before.portfolio, after.portfolio),
    gate: verify(before.gate, after.gate), killed: verify(before.killed, after.killed),
    projects: after.projects.map((p) => {
      const prior = before.projects.find((entry) => entry.slug === p.slug);
      return prior ? { slug: p.slug, project: verify(prior.project, p.project), cards: verify(prior.cards, p.cards), board: verify(prior.board, p.board) } : p;
    })
  }, env);
}

/** Host observation is explicit. All normal projections remain read-only. */
export function withWaitTiming(snapshot: ReturnType<typeof readWorkSnapshot>, clock: WaitClock, now: Date, observe = false) {
  const items = snapshot.projects.flatMap((project) => project.items);
  const requests = items.flatMap((item) => item.request ? [item.request] : []);
  if (observe) clock.observe(requests, now);
  const timings = clock.timings(requests, now);
  for (const item of items) {
    item.wait = item.request ? timings.get(item.request.id) ?? null : null;
    item.firstActionableAt = item.wait?.startedAt ?? null;
  }
  return snapshot;
}
