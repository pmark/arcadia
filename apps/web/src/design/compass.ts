/**
 * The Project page's compass (docs/design/project-compass.md): where the
 * project is heading, Arcadia's read of how it is going, why it is stalled
 * when it is, and a short menu of next moves with what each one does.
 *
 * Pure and deterministic: the same project and cards always give the same
 * compass, so it is tested here and drawn by components/Compass.tsx. It
 * reads the records the page already holds and never starts, merges or
 * answers anything itself; every move is the operator's tap.
 */
import { notYours } from "../../../../src/loop/notYours.ts";
import { isOpenCard, type DecisionCard, type LoopPlan, type LoopProject, type LoopTask, type Persona } from "../contract/operator.ts";
import { stuckFor } from "./work.ts";
import { isDeliberate } from "./deliberate.ts";
import { coordinatorName } from "../contract/personaNames.ts";

/** What a move does when tapped. Each maps to one existing operator operation. */
export type CompassAction =
  | { kind: "answer"; cardId: string; optionId: string }
  | { kind: "open-card"; cardId: string }
  | { kind: "open-task"; taskId: string }
  | { kind: "open-link"; url: string }
  | { kind: "resume" }
  | { kind: "restart"; taskId: string }
  | { kind: "approve"; planId: string }
  | { kind: "start-plan"; planId: string }
  | { kind: "promote"; proposalId: string }
  | { kind: "open-plans" }
  | { kind: "open-board"; code: string }
  | { kind: "ask"; text: string };

export interface CompassMove {
  id: string;
  label: string;
  /** What happens after the tap, in one plain sentence. */
  consequence: string;
  action: CompassAction;
  recommended?: true;
}

export type CompassState = "you" | "your-step" | "paused" | "failed" | "quiet" | "moving" | "merge-held" | "ready-idle" | "held" | "plan-paused" | "no-plan" | "complete" | "empty";

export interface Compass {
  state: CompassState;
  /** True when the operator is what the project is waiting for. */
  operatorHolds: boolean;
  /** The plan in focus and how far along it is; null with no plan in motion. */
  heading: { planId: string; title: string; outcome: string; done: number; total: number } | null;
  /** Arcadia's read, one sentence. */
  read: string;
  /** The evidence behind the read, a few short lines. */
  why: string[];
  /** Other plans that are stalled too, one line each, at most two. */
  also: string[];
  /** What Arcadia is curious about when progress has stalled; null when it is moving. */
  wonder: string | null;
  /** At most four, the recommended one first. */
  moves: CompassMove[];
}

const MAX_MOVES = 4;

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "45 minutes", "9 hours", "3 days": how long, in words, or null when unknown. */
export function longAge(at: string | null | undefined, now: number): string | null {
  if (!at) return null;
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return null;
  const min = Math.max(0, Math.floor((now - t) / 60_000));
  if (min < 2) return "a minute";
  if (min < 60) return `${min} minutes`;
  const h = Math.floor(min / 60);
  if (h < 48) return plural(h, "hour");
  return plural(Math.floor(h / 24), "day");
}

/** A pull request's address as words: "pull request 3709", else "a pull request". */
export function prWords(url: string): string {
  const n = /\/pull\/(\d+)/.exec(url)?.[1];
  return n ? `pull request ${n}` : "a pull request";
}

const live = (t: LoopTask) => !t.withdrawn;
const finished = (t: LoopTask | undefined) => t !== undefined && (t.status === "skipped" || t.withdrawn === true || (t.status === "done" && (t.pendingMerges ?? []).length === 0));
const awaitingMerge = (t: LoopTask) => t.status === "done" && (t.pendingMerges ?? []).length > 0 && !t.withdrawn;
const lastEnd = (t: LoopTask) => t.attempts.at(-1)?.endedAt ?? null;

/** Tasks of a plan, in order, without the withdrawn ones. */
function planTasks(project: Pick<LoopProject, "tasks">, planId: string): LoopTask[] {
  return project.tasks.filter((t) => t.planId === planId && live(t)).sort((a, b) => a.order - b.order);
}

/** A ready task held up only by dependencies that are done but not merged yet. */
function mergeHolds(tasks: LoopTask[]): { holder: LoopTask; held: LoopTask[] }[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const holds = new Map<string, { holder: LoopTask; held: LoopTask[] }>();
  for (const t of tasks) {
    if (t.status !== "ready" || t.owner === "operator") continue;
    const deps = t.dependsOn.map((id) => byId.get(id)).filter((d): d is LoopTask => d !== undefined);
    if (deps.length === 0 || deps.some((d) => !finished(d) && !awaitingMerge(d))) continue;
    for (const d of deps.filter(awaitingMerge)) {
      const entry = holds.get(d.id) ?? { holder: d, held: [] };
      entry.held.push(t);
      holds.set(d.id, entry);
    }
  }
  return [...holds.values()];
}

/** The first ready agent task whose dependencies are all finished: the one the loop would start next. */
function nextStartable(tasks: LoopTask[], self = true): LoopTask | null {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const t of tasks) {
    if (t.owner === "operator" && !finished(t)) return null;
    if (t.status !== "ready" || t.owner === "operator" || t.acceptance.length === 0 || (self && isDeployStep(t))) continue;
    if (t.dependsOn.every((id) => finished(byId.get(id)))) return t;
  }
  return null;
}

/** The project the host runs from, whose deploy steps the operator launches (src/loop/model.ts isSelfProject's default). */
const SELF_PROJECT = "arcadia";

/** A Focus Board deploy step: the loop never starts it; the operator launches it from the Focus Board (src/loop/model.ts isHostDeployTask). */
export const isDeployStep = (t: Pick<LoopTask, "boardCode">) => t.boardCode?.startsWith("DEPLOY-") === true;

/** The operator's own step that is due: ready, everything before it finished. */
function yourStep(tasks: LoopTask[]): LoopTask | null {
  for (const [i, t] of tasks.entries()) {
    if (t.owner !== "operator" || t.status !== "ready") continue;
    if (tasks.slice(0, i).every(finished)) return t;
    return null;
  }
  return null;
}

function personaName(id: string, people: readonly Persona[]): string {
  return people.find((p) => p.id === id)?.name ?? "A builder";
}

/** The card's words for a move label: its plain sentence if any, else its title. */
function cardWords(card: DecisionCard): string {
  return (card.plain?.sentence ?? card.title).replace(/[.?!]*$/, "");
}

/** Asking Rowan to think: the room's coordinator answers in the conversation. */
function askMove(id: string, label: string, text: string, consequence = `${coordinatorName()} looks into it now and answers here in the conversation.`): CompassMove {
  return { id, label, consequence, action: { kind: "ask", text } };
}

function recommend(moves: CompassMove[]): CompassMove[] {
  const out = moves.slice(0, MAX_MOVES);
  if (out.length > 0 && !out.some((m) => m.recommended)) out[0] = { ...out[0], recommended: true };
  // The recommended move leads.
  return [...out.filter((m) => m.recommended), ...out.filter((m) => !m.recommended)];
}


/** Plans the loop keeps for its own bookkeeping (the Focus Board, the PR flow, conversation asks): work, but not a direction. */
const SYSTEM_PLANS = new Set(["board", "pr-flow", "conversation"]);
const isDirection = (p: LoopPlan) => !p.source || !SYSTEM_PLANS.has(p.source.kind);
const workLeft = (project: Pick<LoopProject, "tasks">, p: LoopPlan) => project.tasks.some((t) => t.planId === p.id && live(t) && !finished(t));

/** The approved, unparked plans with work left, in the loop's order (priority, then approval). */
export function openPlans(project: Pick<LoopProject, "plans" | "tasks">): LoopPlan[] {
  return project.plans
    .filter((p) => p.status === "approved" && !p.parked && isDirection(p) && workLeft(project, p))
    .sort((a, b) => a.priority - b.priority || (a.approvedAt ?? "").localeCompare(b.approvedAt ?? ""));
}

type PlanRead = Omit<Compass, "heading" | "also"> & { plan: LoopPlan | null; rank: number; brief: string };

/** How much a reading deserves the top of the page: lower leads. The operator's own step first, then whatever is closest to moving. */
const RANK: Partial<Record<CompassState, number>> = { "your-step": 0, quiet: 1, moving: 2, "merge-held": 3, "ready-idle": 4, failed: 5, held: 6 };

function readPlan(project: CompassInput["project"], plan: LoopPlan | null, tasks: LoopTask[], people: readonly Persona[], now: number): PlanRead | null {
  const name = plan ? `“${plan.title}”` : "This work";
  const at = (state: CompassState, rest: Omit<PlanRead, "plan" | "rank" | "state">): PlanRead => ({ plan, state, rank: RANK[state] ?? 9, ...rest });

  // The operator's own step is next in the plan.
  const mine = yourStep(tasks);
  if (mine) {
    const behind = tasks.filter((t) => !finished(t)).length - 1;
    return at("your-step", {
      operatorHolds: true,
      read: `Your step is next: ${mine.title}.`,
      brief: `${name} waits for your step “${mine.title}”.`,
      why: ["Nothing after it starts until it is done.", ...(behind > 0 ? [`${plural(behind, "step")} wait behind it.`] : [])],
      wonder: null,
      moves: recommend([
        { id: `open-task:${mine.id}`, label: "Show me what to do", consequence: "Opens the step with its instructions.", action: { kind: "open-task", taskId: mine.id }, recommended: true },
        askMove("ask:easier", "Make it easier for me", `My step “${mine.title}” is holding up ${project.title}. What is the smallest thing I can do right now to get it moving, and can you do any of it for me?`),
      ]),
    });
  }

  // Work is running: moving, unless it has gone quiet.
  const running = tasks.filter((t) => t.status === "running");
  const next = nextStartable(tasks, project.slug === SELF_PROJECT);
  if (running.length > 0) {
    const r = running[0];
    const who = personaName(r.persona, people);
    const quiet = stuckFor(r, project.settings, now);
    const progress = r.progress && r.progress.total > 0 ? `${r.progress.done} of ${r.progress.total} done${r.progress.now ? `, now ${r.progress.now.replace(/[.]*$/, "")}` : ""}.` : null;
    const others = running.length > 1 ? [`${plural(running.length - 1, "other step")} running too.`] : [];
    if (quiet !== null) {
      return at("quiet", {
        operatorHolds: false,
        read: `${who} has gone quiet on “${r.title}” for ${plural(quiet, "minute")}.`,
        brief: `${name}: ${who} has gone quiet.`,
        why: [...(progress ? [progress] : []), ...others],
        wonder: "Is it stuck on something it can't see, or just thinking hard?",
        moves: recommend([
          askMove("ask:quiet", "Check on it", `${who} has been quiet on “${r.title}” in ${project.title} for ${quiet} minutes. Is it stuck? If so, unstick it or tell me what it needs.`, `${coordinatorName()} checks the run now and tells you here.`),
          { id: `open-task:${r.id}`, label: "Watch it", consequence: "Opens the step and what it is doing.", action: { kind: "open-task", taskId: r.id } },
        ]),
      });
    }
    return at("moving", {
      operatorHolds: false,
      read: `${who} is working on “${r.title}”.`,
      brief: `${name} is moving.`,
      why: [...(progress ? [progress] : []), ...others, ...(next && next.id !== r.id ? [`Next after this: “${next.title}”.`] : [])],
      wonder: null,
      moves: recommend([
        { id: `open-task:${r.id}`, label: "Watch it", consequence: "Opens the step and what it is doing.", action: { kind: "open-task", taskId: r.id }, recommended: true },
        askMove("ask:better-way", "Is there a better way?", `${project.title} is working on “${r.title}”. Looking at ${plan ? `the plan “${plan.title}”` : "the work"} as a whole, is there a faster or better route? Suggest at most three changes, each with what it would cost.`),
      ]),
    });
  }

  // The plan waits on pull requests that are finished but not merged.
  const merges = mergeHolds(tasks);
  if (merges.length > 0) {
    const { holder, held } = merges[0];
    const pr = (holder.pendingMerges ?? [])[0];
    const age = longAge(lastEnd(holder), now);
    const heldCount = new Set(merges.flatMap((m) => m.held.map((t) => t.id))).size;
    const number = pr ? /\/pull\/(\d+)/.exec(pr)?.[1] : undefined;
    const fixFailed = number ? project.tasks.find((t) => t.status === "failed" && live(t) && t.title.includes(`#${number}`)) : undefined;
    return at("merge-held", {
      operatorHolds: false,
      read: `${name} is held up: “${holder.title}” is finished but its ${pr ? prWords(pr) : "pull request"} hasn't merged.`,
      brief: `${name} waits for ${pr ? prWords(pr) : "a pull request"} to merge.`,
      why: [
        `${plural(heldCount, "step")} can't start until it merges${held[0] ? `, starting with “${held[0].title}”` : ""}.`,
        ...(age ? [`It has been waiting ${age}.`] : []),
        ...(fixFailed ? [`An attempt to fix it failed: “${fixFailed.title}”.`] : []),
      ],
      wonder: "Why hasn't it merged? A failing check, a review finding, or is it waiting for someone?",
      moves: recommend([
        askMove("ask:merge", "Find out and get it merged", `In ${project.title}, “${holder.title}” is done but ${pr ? prWords(pr) : "its pull request"} hasn't merged, and ${plural(heldCount, "step")} wait on it. Find out what is stopping it, fix what you can, and tell me in one line if you need my tap.`, `${coordinatorName()} checks the pull request now, fixes what it can and tells you here if it needs you.`),
        ...(pr ? [{ id: `link:${pr}`, label: `Look at ${prWords(pr)}`, consequence: "Opens it on GitHub in a new tab.", action: { kind: "open-link" as const, url: pr } }] : []),
        { id: `open-task:${holder.id}`, label: "Show me the step", consequence: "Opens the finished step and what it reported.", action: { kind: "open-task", taskId: holder.id } },
      ]),
    });
  }

  // A deploy step is due: the loop never launches it; the operator does, from the Focus Board.
  const byId = new Map(tasks.map((t) => [t.id, t]));
  // The loop holds DEPLOY- steps back only on its own project (src/loop/model.ts isHostDeployTask); an open operator step earlier still comes first.
  const operatorFirst = (t: LoopTask) => tasks.some((o) => o.order < t.order && o.owner === "operator" && !finished(o));
  const deploy = project.slug === SELF_PROJECT ? tasks.find((t) => t.status === "ready" && isDeployStep(t) && !operatorFirst(t) && t.dependsOn.every((id) => finished(byId.get(id)))) : undefined;
  if (deploy && !next) {
    return at("your-step", {
      operatorHolds: true,
      read: `A deploy is waiting for your launch: ${deploy.title}.`,
      brief: `${name} waits for you to launch a deploy.`,
      why: ["Deploys start only from your tap on the Focus Board."],
      wonder: null,
      moves: recommend([
        { id: `board:${deploy.boardCode}`, label: "Launch it on the Focus Board", consequence: "Opens the deploy step on the Focus Board, where one tap starts it.", action: { kind: "open-board", code: deploy.boardCode as string }, recommended: true },
        askMove("ask:deploy", "Is it safe to ship now?", `In ${project.title}, “${deploy.title}” is ready for me to launch. What does it ship, what could go wrong, and is now a good time?`),
      ]),
    });
  }

  // A step can start but nothing is running.
  if (next) {
    return at("ready-idle", {
      operatorHolds: false,
      read: `“${next.title}” is ready, but nothing is running.`,
      brief: `${name} has a step ready that hasn't started.`,
      why: ["Autopilot may be off, at today's start limit, busy elsewhere or waiting for the computer to be free."],
      wonder: "What is keeping it from starting?",
      moves: recommend([
        askMove("ask:start", "Find out and start it", `In ${project.title}, “${next.title}” is ready but nothing is running. Find out what is keeping it from starting and start it if you can; tell me in one line what was in the way.`, `${coordinatorName()} checks what is in the way now and starts it if it can.`),
        { id: `open-task:${next.id}`, label: "Show me the step", consequence: "Opens it with what it must do.", action: { kind: "open-task", taskId: next.id } },
      ]),
    });
  }

  // A step failed and the plan stopped there.
  const f = tasks.find((t) => t.status === "failed" && !notYours(t.attempts.at(-1)));
  if (f) {
    const last = f.attempts.at(-1);
    const age = longAge(last?.endedAt, now);
    const tries = f.attempts.length;
    return at("failed", {
      operatorHolds: false,
      read: `“${f.title}” failed${age ? ` ${age} ago` : ""}, and ${plan ? "the plan" : "the work behind it"} stopped there.`,
      brief: `${name} stopped on a failed step${age ? ` ${age} ago` : ""}.`,
      why: [
        ...(last?.summary ? [last.summary.length > 220 ? `${last.summary.slice(0, 217).trimEnd()}…` : last.summary] : []),
        `${plural(tries, "try", "tries")} so far.`,
      ],
      wonder: tries > 1 ? "It failed more than once. Is the step asking for the wrong thing?" : "Was this a fluke, or is something in the way?",
      moves: recommend([
        askMove("ask:diagnose", "Find out why and fix it", `“${f.title}” in ${project.title} failed${tries > 1 ? ` ${tries} times` : ""}. Find the real cause, fix it if you can, and tell me in one line what you changed or what you need from me. If the step no longer makes sense, say so.`, `${coordinatorName()} looks into the failure now, fixes what it can and tells you here.`),
        { id: `restart:${f.id}`, label: "Try it again as is", consequence: "Starts the same step again, within the usual limits.", action: { kind: "restart", taskId: f.id } },
        { id: `open-task:${f.id}`, label: "Show me what happened", consequence: "Opens the step and its last run.", action: { kind: "open-task", taskId: f.id } },
      ]),
    });
  }

  if (!plan) return null;
  // Work is left but nothing above explains why it isn't moving.
  const blocked = tasks.find((t) => !finished(t));
  return at("held", {
    operatorHolds: blocked?.status === "needs-you",
    read: `${name} is not moving.`,
    brief: `${name} is not moving.`,
    why: blocked ? [`The next step, “${blocked.title}”, is ${blocked.status === "needs-you" ? "waiting for an answer" : "waiting on something earlier"}.`] : [],
    wonder: "What is the plan actually waiting for?",
    moves: recommend([
      askMove("ask:held", "Find out why", `In ${project.title}, the plan “${plan.title}” isn't moving and nothing is running. Find out exactly what it is waiting for and fix it, or tell me the one thing you need from me.`),
      { id: "plans", label: "Show me the plan", consequence: "Opens the plan with every step and its state.", action: { kind: "open-plans" } },
    ]),
  });
}

export interface CompassInput {
  project: Pick<LoopProject, "slug" | "title" | "plans" | "tasks" | "settings" | "proposals">;
  cards: readonly DecisionCard[];
  people?: readonly Persona[];
  now?: number;
}

function headingOf(project: Pick<LoopProject, "tasks">, plan: LoopPlan | null): Compass["heading"] {
  if (!plan) return null;
  const tasks = planTasks(project, plan.id);
  return { planId: plan.id, title: plan.title, outcome: plan.outcome, done: tasks.filter(finished).length, total: tasks.length };
}

export function projectCompass({ project, cards, people = [], now = Date.now() }: CompassInput): Compass {
  const plans = openPlans(project);
  const reads = plans
    .map((plan, order) => ({ order, read: readPlan(project, plan, planTasks(project, plan.id), people, now) }))
    .filter((r): r is { order: number; read: PlanRead } => r.read !== null)
    .sort((a, b) => a.read.rank - b.read.rank || a.order - b.order)
    .map((r) => r.read);
  // Running work outside a direction (a conversation ask, a PR fix) still means the project is moving.
  const loose = project.tasks.filter((t) => live(t) && !plans.some((p) => p.id === t.planId));
  const looseRead = readPlan(project, null, loose.filter((t) => t.status === "running"), people, now);
  const best = reads[0] && (!looseRead || reads[0].rank <= looseRead.rank) ? reads[0] : (looseRead ?? reads[0]);
  const heading = headingOf(project, best?.plan ?? plans[0] ?? null);
  const also = reads.filter((r) => r !== best && r.state !== "moving").slice(0, 2).map((r) => `Also: ${r.brief}`);
  const open = cards.filter((c) => c.project === project.slug && isOpenCard(c)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const base = { heading, also };

  // 1. Something is waiting on the operator: their answer is the fastest way forward.
  if (open.length > 0) {
    const first = open[0];
    const age = longAge(first.createdAt, now);
    const holds = first.taskId ? project.tasks.find((t) => t.id === first.taskId) : undefined;
    const why = [
      `${open.length === 1 ? "One question waits" : `${plural(open.length, "question")} wait`} for you${age ? `, the oldest for ${age}` : ""}.`,
      holds ? `It holds “${holds.title}”.` : "Work here waits on your answer.",
    ];
    // Only the card's own pick is starred (its safe pick, else its recommendation): the compass never invents one.
    const pick = first.plain?.request ? (first.plain.safe.optionId ?? first.recommended) : first.recommended;
    // A risky or wordless permission ask keeps its deliberate form on the card: the compass only opens it.
    const options = isDeliberate(first) ? [] : [...first.options].sort((a, b) => Number(b.id === pick) - Number(a.id === pick)).slice(0, 3);
    const moves: CompassMove[] = options.map((o) => ({
      id: `answer:${first.id}:${o.id}`,
      label: o.label,
      consequence: o.consequence,
      action: { kind: "answer", cardId: first.id, optionId: o.id },
      ...(o.id === pick ? { recommended: true as const } : {}),
    }));
    const opener: CompassMove = { id: `open:${first.id}`, label: options.length ? "Show me the whole question" : "Open it", consequence: "Opens the question with everything it is about.", action: { kind: "open-card", cardId: first.id } };
    moves.push(moves.some((m) => m.recommended) ? opener : { ...opener, recommended: true });
    return { ...base, state: "you", operatorHolds: true, read: `This project is waiting on you: ${cardWords(first)}.`, why, wonder: null, moves: recommend(moves) };
  }

  // 2. Paused by the operator.
  if (project.settings.paused) {
    const next = plans.map((p) => nextStartable(planTasks(project, p.id), project.slug === SELF_PROJECT)).find((t) => t !== null) ?? null;
    return {
      ...base,
      state: "paused",
      operatorHolds: true,
      read: "Paused. Nothing new starts here until you resume.",
      why: next ? [`Next up: “${next.title}”.`] : [],
      wonder: "Is there something you wanted to settle before this goes on?",
      moves: recommend([
        { id: "resume", label: "Resume", consequence: next ? `Autopilot can start “${next.title}” again.` : "Autopilot can start steps here again.", action: { kind: "resume" }, recommended: true },
        askMove("ask:before-resume", "What should change first?", `${project.title} is paused. Before I resume it, what would you change about the plan or the next step, and why?`),
      ]),
    };
  }

  // 3. The best reading across plans and loose work.
  if (best) {
    const { plan: _plan, rank: _rank, brief: _brief, ...read } = best;
    return { ...base, ...read };
  }

  // 4. A recent failure outside any plan in motion (a PR fix, a conversation ask).
  const recentFailure = loose.filter((t) => t.status === "failed" && !notYours(t.attempts.at(-1)) && lastEnd(t) !== null && now - Date.parse(lastEnd(t) as string) < 86_400_000);
  const failedRead = readPlan(project, null, recentFailure, people, now);
  if (failedRead) {
    const { plan: _plan, rank: _rank, brief: _brief, ...read } = failedRead;
    return { ...base, ...read };
  }

  // 5. A plan of the operator's is paused with work left: offer to start it again.
  const pausedPlan = project.plans.find((p) => p.status === "paused" && !p.parked && isDirection(p) && workLeft(project, p));
  if (pausedPlan) {
    const left = planTasks(project, pausedPlan.id).filter((t) => !finished(t)).length;
    return {
      ...base,
      heading: headingOf(project, pausedPlan),
      state: "plan-paused",
      operatorHolds: true,
      read: `“${pausedPlan.title}” is paused with ${plural(left, "step")} left.`,
      why: [],
      wonder: "Is it still worth doing, or has something better come along?",
      moves: recommend([
        { id: `start:${pausedPlan.id}`, label: "Start it again", consequence: "Autopilot picks up its next step when it can.", action: { kind: "start-plan", planId: pausedPlan.id }, recommended: true },
        askMove("ask:paused-plan", "Is it still the right plan?", `In ${project.title}, the plan “${pausedPlan.title}” is paused with ${left} steps left. Is it still the most valuable thing to do here? Recommend resume, change or drop, in a few lines.`),
      ]),
    };
  }

  // 6. No plan in motion: offer the next direction.
  const drafts = project.plans.filter((p) => p.status === "draft" && !p.parked);
  const exploring = project.proposals.filter((p) => p.status === "exploring");
  const ideas = exploring.slice(-2).reverse();
  const anyDone = project.plans.some((p) => p.status === "done" && isDirection(p));
  const moves: CompassMove[] = [
    askMove("ask:next", "What should we do next?", `${project.title} has no plan in motion. Looking at what it is for and what has been done, propose the most valuable next plan in a few lines, with why now and what it would take.`, `${coordinatorName()} thinks about the best next plan and proposes it here; nothing starts until you approve.`),
  ];
  for (const d of drafts.slice(0, 2)) {
    moves.push({ id: `approve:${d.id}`, label: `Approve “${d.title}”`, consequence: "It joins the queue and Autopilot starts its first step when it can.", action: { kind: "approve", planId: d.id } });
  }
  for (const idea of ideas) {
    if (moves.length >= MAX_MOVES) break;
    moves.push({ id: `promote:${idea.id}`, label: `Plan “${idea.title.length > 70 ? `${idea.title.slice(0, 67).trimEnd()}…` : idea.title}”`, consequence: "Turns the idea into a draft plan for you to look over. Nothing starts.", action: { kind: "promote", proposalId: idea.id } });
  }
  return {
    ...base,
    state: anyDone && drafts.length === 0 ? "complete" : project.plans.some(isDirection) ? "no-plan" : "empty",
    operatorHolds: true,
    read: anyDone && drafts.length === 0 ? "Everything planned here is done." : "Nothing is planned here right now.",
    why: [...(drafts.length ? [`${plural(drafts.length, "draft plan")} waiting for your look.`] : []), ...(exploring.length ? [`${plural(exploring.length, "idea")} on file.`] : [])],
    wonder: "What would make the biggest difference here next?",
    moves: recommend(moves),
  };
}
