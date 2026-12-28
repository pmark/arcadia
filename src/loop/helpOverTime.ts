/**
 * Help over time (Zen launchpad plan, step zen-help-over-time, REQ-06).
 *
 * While a verified, consequential operator request keeps waiting, the host
 * uses that eligible time to reduce what is left for the operator, in four
 * stages by eligible hours:
 *
 *   2 h  gather       read-only: one set of approved instructions, links and checks from the board step and card
 *   6 h  candidate    read-only: at most one independent step clear of its plan's barriers, with its reason
 *   24 h smaller-test one scoped proposal for a smaller test, from the sample and acceptance checks on record
 *   48 h alternative  one alternative route through verified independent work, or a proposed plan split
 *
 * Everything here is a projection: reading it starts nothing, calls no model,
 * sends nothing and asks for no permission. The two later stages are proposal
 * only by default. `advanceHelp` can prepare work for them only through the
 * existing launch operation (tick.ts launchTaskLocked, under every rail), only
 * with a separately verified authority naming the exact task, its revision,
 * the proposal's inputs and the allowance, and only after a durable claim
 * keyed by project, request, scope revision and stage. One attempt per key.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BoardStep } from "./board.js";
import { isHostDeployTask, isOperatorTask, isSettled, planInTheWay, samePlanBarrier, waitsForVisionProof } from "./model.js";
import { localDay, projectCap } from "./rails.js";
import { withFileLock, writeJsonAtomic } from "./store.js";
import type { DecisionCard, LoopProject, LoopTask, StepInstruction } from "./types.js";
import { operatorRequestWaitId, requestWaitId, stepLinks, type WorkItem } from "./workSnapshot.js";

export const HOUR_MS = 3_600_000;

export const HELP_STAGES = [
  { stage: "gather", hours: 2 },
  { stage: "candidate", hours: 6 },
  { stage: "smaller-test", hours: 24 },
  { stage: "alternative", hours: 48 }
] as const;

export type HelpStage = (typeof HELP_STAGES)[number]["stage"];
export type PreparingStage = "smaller-test" | "alternative";

export function isPreparingStage(stage: HelpStage | null): stage is PreparingStage {
  return stage === "smaller-test" || stage === "alternative";
}

/** The highest stage a request's verified eligible time has reached; null below two hours or when unknown. */
export function reachedStage(eligibleMs: number | null): HelpStage | null {
  if (eligibleMs === null || !Number.isFinite(eligibleMs)) return null;
  let reached: HelpStage | null = null;
  for (const { stage, hours } of HELP_STAGES) if (eligibleMs >= hours * HOUR_MS) reached = stage;
  return reached;
}

type Check = { ok: boolean; detail: string };

/** Checked before every operation, read-only stages included. */
export interface HelpChecks {
  scope: Check;
  dependencies: Check;
  impact: Check;
  allowance: Check;
  authorization: Check;
}

export interface HelpGathered {
  instructions: Pick<StepInstruction, "text" | "command" | "link" | "check" | "materials">[];
  links: string[];
  checks: string[];
}

export interface HelpCandidate {
  taskId: string;
  title: string;
  reason: string;
}

export interface HelpProposal {
  stage: PreparingStage;
  kind: "smaller-test" | "independent-route" | "plan-split";
  text: string;
  /** Required evidence and human checks the proposal keeps; it never drops them. */
  retains: string[];
  /** The task the proposal would use, when it names one. */
  taskId: string | null;
  /** Revision of the proposal's inputs: an authority must name this exactly. */
  revision: string;
}

export type HelpAttemptState = "started" | "running" | "done" | "failed" | "refused" | "deferred" | "unknown";

export interface HelpAttempt {
  key: string;
  stage: PreparingStage;
  taskId: string;
  attemptId: string | null;
  state: HelpAttemptState;
  summary: string | null;
}

export type HelpSuppression = { cause: "closed" | "deferred" | "withdrawn" | "changed" | "unverified" | "cosmetic"; reason: string };

export interface HelpProjection {
  project: string;
  itemId: string;
  requestId: string;
  title: string;
  target: { kind: "card"; id: string } | { kind: "step"; code: string } | null;
  eligibleMs: number | null;
  /** The highest stage reached; null when suppressed or under two hours. */
  stage: HelpStage | null;
  suppressed: HelpSuppression | null;
  checks: HelpChecks;
  /** Work actually completed for this request: automatic attempts that finished done. */
  completed: HelpAttempt[];
  /** Every automatic attempt on record for this request, in any state. */
  attempts: HelpAttempt[];
  proposals: HelpProposal[];
  /** What is still the operator's to do. Help never removes a human check. */
  humanSteps: string[];
  gathered: HelpGathered | null;
  candidate: HelpCandidate | null;
  /** Why no candidate is shown at six hours and above. */
  candidateNote: string | null;
  /** At 48 hours with no route or split to offer: why nothing can go ahead. */
  routeNote: string | null;
  /** The request's own linked tasks, and the steps it holds, as read. */
  blockerTaskIds: string[];
  heldTaskIds: string[];
  /** "authorized" only while a verified authority covers the highest stage exactly. */
  mode: "proposal-only" | "authorized";
}

/**
 * A separately verified grant to run the existing launch operation for one
 * exact task, revision, proposal inputs and allowance. Nothing in the
 * operator app creates one: a button press, a card answer or an earlier hand
 * launch is never unattended authority. In this release the host has none,
 * so every stage stays proposal only.
 */
export interface HelpAuthority {
  operation: "launch-task";
  /** Where the separate verification of this grant is recorded. */
  verifiedBy: string;
  project: string;
  requestId: string;
  stage: PreparingStage;
  taskId: string;
  taskRevision: string;
  /** The proposal revision whose inputs it covers. */
  inputs: string;
  /** At most one attempt; never more than the project's existing daily allowance. */
  allowance: { attempts: 1; maxStartsPerDay: number };
}

export interface HelpClaim {
  key: string;
  project: string;
  requestId: string;
  scopeRevision: string;
  stage: PreparingStage;
  taskId: string;
  /** Recorded on the attempt the launch claims, so the attempt can be found again by key. */
  requestKey: string;
  claimedAt: string;
  attemptId: string | null;
  /**
   * pending: claimed, dispatch not yet settled. started: help's attempt is on record.
   * deferred: the launch refused before any attempt was saved, proven by the project record carrying no attempt
   * with this key; a later verified pass may reconsider the same key. unknown: no proof either way, which blocks
   * every further attempt for the request. refused: an earlier release's terminal refusal.
   */
  result: "pending" | "started" | "deferred" | "refused" | "unknown";
  reason?: string;
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The request id's scope revision (workSnapshot.ts waitId: [project, item, revision]). */
export function scopeRevisionOf(requestId: string): string {
  try {
    const parsed = JSON.parse(requestId) as unknown;
    if (Array.isArray(parsed) && typeof parsed[2] === "string") return parsed[2];
  } catch {
    // fall through
  }
  return hash(requestId);
}

export function helpClaimKey(project: string, requestId: string, stage: PreparingStage): string {
  return JSON.stringify([project, requestId, scopeRevisionOf(requestId), stage]);
}

/** The key's attempt marker: letters, digits and underscores, within LoopApi's request-key shape. */
export function helpRequestKey(key: string): string {
  return `help_${hash(key).slice(0, 40)}`;
}

/** What an authority's task revision covers: the task's words, checks, links, permissions and place in its plan. */
export function helpTaskRevision(task: LoopTask): string {
  return hash([task.id, task.planId, task.title, task.acceptance, task.dependsOn, task.order, task.persona, task.allowTools ?? null, task.instructions ?? null, task.withdrawn ?? false]);
}

/** The durable claims ledger (`help-claims.json`): one row per key, never removed. */
export class HelpClaims {
  readonly file: string;

  constructor(stateDir: string) {
    this.file = join(stateDir, "help-claims.json");
  }

  read(): HelpClaim[] {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows) || rows.some((row) => !row || typeof row.key !== "string" || typeof row.requestKey !== "string" || typeof row.taskId !== "string")) {
      throw new Error("Invalid help claims ledger");
    }
    return rows as HelpClaim[];
  }

  /** Writes the claim unless its key is already on record. Returns the row now on record and whether this call made it. */
  claim(row: HelpClaim): { row: HelpClaim; created: boolean } {
    return withFileLock(this.file, () => {
      const rows = this.read();
      const existing = rows.find((item) => item.key === row.key);
      if (existing) return { row: existing, created: false };
      rows.push(row);
      writeJsonAtomic(this.file, rows, 0o600);
      return { row, created: true };
    });
  }

  /** Takes a deferred claim back to pending for one more dispatch under the same key; false when it isn't deferred any more. */
  reclaim(key: string, claimedAt: string): boolean {
    return withFileLock(this.file, () => {
      const rows = this.read();
      const row = rows.find((item) => item.key === key);
      if (row?.result !== "deferred") return false;
      row.result = "pending";
      row.claimedAt = claimedAt;
      delete row.reason;
      writeJsonAtomic(this.file, rows, 0o600);
      return true;
    });
  }

  /** Records a dispatch's receipt (or its known refusal) on the claim. */
  settle(key: string, patch: Pick<HelpClaim, "result"> & Partial<Pick<HelpClaim, "attemptId" | "reason">>): HelpClaim | null {
    return withFileLock(this.file, () => {
      const rows = this.read();
      const row = rows.find((item) => item.key === key);
      if (!row) return null;
      Object.assign(row, patch);
      writeJsonAtomic(this.file, rows, 0o600);
      return row;
    });
  }
}

/** The attempt a claim dispatched: its receipt, or failing that the attempt carrying its key. */
export function claimedAttempt(project: LoopProject | null, claim: HelpClaim) {
  const task = project?.tasks.find((item) => item.id === claim.taskId);
  // Only an attempt help itself claimed: a hand launch with a coinciding key is never help's receipt.
  return task?.attempts.find((attempt) => attempt.launchedBy === "help" &&
    ((claim.attemptId !== null && attempt.id === claim.attemptId) || attempt.requestKey === claim.requestKey)) ?? null;
}

function attemptOf(project: LoopProject | null, claim: HelpClaim): HelpAttempt {
  const attempt = claimedAttempt(project, claim);
  const state: HelpAttemptState = attempt
    ? attempt.outcome === "done" ? "done" : attempt.outcome ? "failed" : attempt.endedAt ? "failed" : attempt.workerId ? "running" : "started"
    : claim.result === "refused" ? "refused" : claim.result === "deferred" ? "deferred" : "unknown";
  return { key: claim.key, stage: claim.stage, taskId: claim.taskId, attemptId: attempt?.id ?? claim.attemptId, state, summary: attempt?.summary ?? claim.reason ?? null };
}

export interface HelpInput {
  item: WorkItem;
  project: LoopProject | null;
  board: readonly BoardStep[];
  cards: readonly DecisionCard[];
  now: Date;
  killed: boolean;
  claims: readonly HelpClaim[];
  authorities?: readonly HelpAuthority[];
  env?: NodeJS.ProcessEnv;
}

const unique = (values: (string | undefined | null)[]) => [...new Set(values.filter((value): value is string => typeof value === "string" && value.trim() !== ""))];

function planOrder(project: LoopProject) {
  const plans = new Map(project.plans.map((plan) => [plan.id, plan]));
  return (a: LoopTask, b: LoopTask) => {
    const pa = plans.get(a.planId);
    const pb = plans.get(b.planId);
    return (pa?.priority ?? 0) - (pb?.priority ?? 0) || (pa?.approvedAt ?? "").localeCompare(pb?.approvedAt ?? "") || a.order - b.order || (a.id < b.id ? -1 : 1);
  };
}

/**
 * Why an agent step can't go ahead without this request, by the loop's own rules (model.ts): ready with checks,
 * in an approved plan that isn't parked or in the way of running work in its module (planInTheWay), not held
 * by the request, and clear of its plan's barriers (samePlanBarrier). Null when it can go ahead.
 */
export function independentRefusal(project: LoopProject, task: LoopTask | undefined, blockers: readonly LoopTask[], held: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!task) return "The granted step is no longer in the project.";
  if (isOperatorTask(task)) return `"${task.title}" is the operator's own step.`;
  if (blockers.some((blocker) => blocker.id === task.id)) return `"${task.title}" is the waiting request itself.`;
  if (task.withdrawn || task.status !== "ready" || task.acceptance.length === 0) return `"${task.title}" isn't ready to start.`;
  if (task.onHold) return `"${task.title}" waits, as the operator chose.`;
  const plan = project.plans.find((item) => item.id === task.planId);
  if (!plan || plan.status !== "approved") return `"${task.title}" isn't in an approved plan.`;
  if (plan.parked) return `"${plan.title}" is on the back burner.`;
  if (isHostDeployTask(project, task, env)) return `"${task.title}" is a deploy, which waits for a hand launch.`;
  const conflict = planInTheWay(project, plan);
  if (conflict) return `"${plan.title}" waits while "${conflict.title}" runs in the same module.`;
  if (held.has(task.id)) return samePlanBarrier(project, task) ?? `"${task.title}" waits for this request.`;
  if (waitsForVisionProof(project, task, plan.title)) return `"${task.title}" waits for verified vision proof.`;
  return samePlanBarrier(project, task);
}

/** At most one agent step that can go ahead without this request (independentRefusal), with its reason. */
function independentCandidate(project: LoopProject, blockers: readonly LoopTask[], held: ReadonlySet<string>, env: NodeJS.ProcessEnv): { candidate: HelpCandidate | null; note: string | null } {
  const open = project.tasks.filter((task) => !isOperatorTask(task) && !task.withdrawn && task.status === "ready" && task.acceptance.length > 0 &&
    !blockers.some((blocker) => blocker.id === task.id)).sort(planOrder(project));
  let barrier: string | null = null;
  for (const task of open) {
    const refusal = independentRefusal(project, task, blockers, held, env);
    if (refusal) {
      barrier ??= refusal;
      continue;
    }
    const plan = project.plans.find((item) => item.id === task.planId)!;
    const waitsFor = blockers.map((t) => `"${t.title}"`).join(" and ");
    return {
      candidate: {
        taskId: task.id, title: task.title,
        reason: `"${task.title}" doesn't wait for ${waitsFor || "this request"}, and nothing in its plan ("${plan.title}") or its module holds it.`
      },
      note: null
    };
  }
  return { candidate: null, note: barrier ? `No independent step is clear of its plan's barriers. ${barrier}` : "No other step is ready to go ahead." };
}

/**
 * Whether a split could not free a task: it uses the request's result through any chain of its recorded
 * dependencies, or the chain passes through a dependency that can't be resolved or another open operator step.
 * Steps that pass are held only by plan order.
 */
function needsResult(task: LoopTask, blockers: readonly LoopTask[], tasks: readonly LoopTask[]): boolean {
  const blockerIds = new Set(blockers.map((entry) => entry.id));
  const byId = new Map(tasks.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const pending = [...task.dependsOn];
  while (pending.length) {
    const id = pending.pop()!;
    if (blockerIds.has(id)) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const dep = byId.get(id);
    if (!dep) return true;
    if (isSettled(dep) || dep.status === "skipped") continue;
    // Another open human step on the way: a split can't promise to free this one either.
    if (isOperatorTask(dep)) return true;
    pending.push(...dep.dependsOn);
  }
  return false;
}

function proposalRevision(requestId: string, proposal: Omit<HelpProposal, "revision">): string {
  return hash([requestId, proposal.stage, proposal.kind, proposal.text, proposal.retains, proposal.taskId]);
}

/**
 * One request's help projection. Pure: reads the records it is given and
 * writes nothing. Null for an item with no operator request.
 */
export function projectHelp(input: HelpInput): HelpProjection | null {
  const { item, project, board, cards, now, killed, claims } = input;
  const request = item.request;
  if (!request || item.owner !== "operator") return null;
  const tasks = project?.tasks ?? [];
  const linked = item.tasks.flatMap(({ id }) => tasks.filter((task) => task.id === id));
  const card = item.cardId ? cards.find((entry) => entry.id === item.cardId) : undefined;
  const steps = item.steps.flatMap(({ code }) => board.filter((step) => step.code === code));
  const step = steps.find((entry) => entry.kind === "you") ?? steps[0];
  const lines: StepInstruction[] = step?.instructions ?? linked.find((task) => task.instructions?.length)?.instructions ?? [];
  const ticked = new Set(step?.checked ?? []);
  const acceptance = unique([...linked.flatMap((task) => task.acceptance), ...(step?.acceptance ?? [])]);
  const humanSteps = lines.length ? lines.flatMap((line, index) => ticked.has(index) ? [] : [line.text]) : [card?.title ?? item.title];

  // Scope: the request still has the revision the snapshot observed.
  const recomputed = card ? requestWaitId(card, item.id) : linked.length === 1 && linked[0].owner === "operator"
    ? operatorRequestWaitId(item.project, linked[0], board.filter((entry) => stepLinks(linked[0], entry))) : null;
  const scopeOk = recomputed !== null && recomputed === request.id;
  const heldIds = item.heldTaskIds;
  const plans = new Map(project?.plans.map((plan) => [plan.id, plan]));
  const cap = project ? projectCap(project, now) : { ok: false as const, reason: "the project could not be read" };
  const allowance: Check = killed ? { ok: false, detail: "The loop's OFF switch is set." } : cap.ok
    ? { ok: true, detail: `Within ${project!.title}'s existing allowance.` } : { ok: false, detail: `No remaining capacity: ${cap.reason}.` };
  const checks: HelpChecks = {
    scope: scopeOk ? { ok: true, detail: "The request's scope revision is unchanged." } : { ok: false, detail: "The request changed since it was observed." },
    dependencies: item.freshness === "fresh" && request.eligible
      ? { ok: true, detail: "Its prerequisites are met and its records are fresh." }
      : { ok: false, detail: item.freshness === "fresh" ? "Its prerequisites are not met." : "Its records need a refresh." },
    impact: heldIds === null ? { ok: false, detail: "Its plan's records disagree, so what waits on it isn't counted." }
      : heldIds.length === 0 ? { ok: false, detail: "No dependent work waits on it." }
      : { ok: true, detail: `It holds ${heldIds.length} ${heldIds.length === 1 ? "step" : "steps"}.` },
    allowance,
    authorization: { ok: false, detail: "Proposal only: no separately verified host operation covers this task, revision, inputs and allowance." }
  };

  const closed = item.answer !== null || card?.answer != null || request.answeredAt !== null ||
    linked.some((task) => isSettled(task) || task.status === "done" || task.status === "skipped") || steps.some((entry) => entry.doneAt);
  const withdrawn = linked.some((task) => task.withdrawn) || steps.some((entry) => entry.letGo);
  const deferred = steps.some((entry) => entry.parked) || linked.some((task) => plans.get(task.planId)?.parked);
  // Waiting for a reply isn't putting it off, so it isn't called the back burner.
  const replyFrom = steps.find((entry) => entry.parked?.waitingOn)?.parked?.waitingOn?.who;
  const wait = item.wait;
  const suppressed: HelpSuppression | null =
    closed ? { cause: "closed", reason: "This request is closed, so no more help is prepared for it." } :
    withdrawn ? { cause: "withdrawn", reason: "This request was withdrawn or let go." } :
    replyFrom ? { cause: "deferred", reason: `This request is waiting for ${replyFrom} to reply.` } :
    deferred ? { cause: "deferred", reason: "This request is on the back burner until it comes back." } :
    !scopeOk ? { cause: "changed", reason: "This request changed. Help starts over once the new wording has its own wait." } :
    item.freshness !== "fresh" || !request.eligible || !wait || wait.eligibleMs === null || !wait.assistanceTimingReady
      ? { cause: "unverified", reason: "Its waiting time isn't verified right now, so no stage runs." } :
    heldIds === null ? { cause: "unverified", reason: "Its plan's records disagree, so what waits on it isn't counted and no stage runs." } :
    heldIds.length === 0 ? { cause: "cosmetic", reason: "Nothing waits on this choice. Aging alone never adds work for it." } :
    null;
  const eligibleMs = wait?.eligibleMs ?? null;
  const stage = suppressed ? null : reachedStage(eligibleMs);
  const at = (name: HelpStage) => stage !== null && HELP_STAGES.findIndex((s) => s.stage === stage) >= HELP_STAGES.findIndex((s) => s.stage === name);

  const gathered: HelpGathered | null = at("gather") ? {
    instructions: lines.map(({ text, command, link, check, materials }) => ({ text, ...(command ? { command } : {}), ...(link ? { link } : {}), ...(check ? { check } : {}), ...(materials?.length ? { materials } : {}) })),
    links: unique([...lines.map((line) => line.link), ...(step?.prs ?? []), ...(card?.links ?? [])]),
    checks: unique([...lines.map((line) => line.check), ...acceptance])
  } : null;

  const independent = at("candidate") && project ? independentCandidate(project, linked, new Set(heldIds ?? []), input.env ?? process.env) : { candidate: null, note: null };

  const proposals: HelpProposal[] = [];
  let routeNote: string | null = null;
  // Every remaining human instruction stays the operator's: setup lines as well as the actual check.
  const retained = unique([...acceptance, ...humanSteps.map((line) => `Still yours: ${line}`)]);
  if (stage === "smaller-test") {
    const open = lines.filter((_, index) => !ticked.has(index));
    const sample = open.find((line) => line.materials?.length) ?? open[0];
    const check = sample?.check ?? acceptance[0];
    if (sample && check) {
      const made = {
        stage: "smaller-test" as const, kind: "smaller-test" as const, taskId: null,
        text: `Try a smaller test first: ${sample.text}${sample.materials?.length ? `, using ${sample.materials.join(", ")}` : ""}. It counts when: ${check}.`,
        retains: retained
      };
      proposals.push({ ...made, revision: proposalRevision(request.id, made) });
    }
  } else if (stage === "alternative") {
    const candidate = independent.candidate;
    if (candidate) {
      const made = {
        stage: "alternative" as const, kind: "independent-route" as const, taskId: candidate.taskId,
        text: `Another route: "${candidate.title}" can go ahead while this waits. ${candidate.reason}`,
        retains: retained
      };
      proposals.push({ ...made, revision: proposalRevision(request.id, made) });
    } else if (project && linked[0]) {
      const plan = plans.get(linked[0].planId);
      const heldTasks = tasks.filter((task) => heldIds?.includes(task.id)).sort((a, b) => a.order - b.order);
      const loose = heldTasks.filter((task) => !needsResult(task, linked, tasks));
      const waiting = heldTasks.filter((task) => !loose.includes(task)).map((task) => `"${task.title}"`).join(", ");
      if (loose.length) {
        const moving = loose.map((task) => `"${task.title}"`).join(", ");
        const one = loose.length === 1;
        const made = {
          stage: "alternative" as const, kind: "plan-split" as const, taskId: null,
          text: `Split "${plan?.title ?? "this plan"}": ${moving} ${one ? "doesn't" : "don't"} use this step's result through any recorded dependency, so ${one ? "it" : "they"} could move to a plan of ${one ? "its" : "their"} own, keeping every other dependency, and stop waiting for "${linked[0].title}".` +
            (waiting ? ` ${waiting} still ${heldTasks.length - loose.length === 1 ? "needs" : "need"} this step's result and keep waiting for it.` : ""),
          retains: retained
        };
        proposals.push({ ...made, revision: proposalRevision(request.id, made) });
      } else {
        // Every held step uses the result, directly or through another step: no split frees anything.
        routeNote = `No verified alternative route or split: ${waiting || "the held steps"} ${heldTasks.length === 1 ? "uses" : "use"} this step's result, so ${heldTasks.length === 1 ? "it waits" : "they wait"} for it.`;
      }
    }
  }

  const held = new Set(heldIds ?? []);
  const authority = isPreparingStage(stage) && project ? (input.authorities ?? []).find((grant) => coversExactly(grant, project, item.project, request.id, stage, proposals[0], now) &&
    independentRefusal(project, project.tasks.find((task) => task.id === grant.taskId), linked, held, input.env ?? process.env) === null) : undefined;
  if (authority) checks.authorization = { ok: true, detail: `Covered by a separately verified host operation (${authority.verifiedBy}).` };
  const attempts = claims.filter((claim) => claim.requestId === request.id && claim.project === item.project).map((claim) => attemptOf(project, claim));
  return {
    project: item.project, itemId: item.id, requestId: request.id, title: item.title,
    target: card ? { kind: "card", id: card.id } : step ? { kind: "step", code: step.code } : null,
    eligibleMs, stage, suppressed, checks,
    completed: attempts.filter((attempt) => attempt.state === "done"),
    attempts, proposals, humanSteps, gathered,
    candidate: independent.candidate, candidateNote: independent.note, routeNote,
    blockerTaskIds: linked.map((task) => task.id), heldTaskIds: heldIds ?? [],
    mode: authority ? "authorized" : "proposal-only"
  };
}

/** An authority covers only its exact project, request, stage, task, task revision, proposal inputs and allowance. */
export function coversExactly(grant: HelpAuthority, project: LoopProject | null, slug: string, requestId: string, stage: PreparingStage, proposal: HelpProposal | undefined, now: Date): boolean {
  if (!project || !proposal || grant.operation !== "launch-task" || typeof grant.verifiedBy !== "string" || !grant.verifiedBy.trim()) return false;
  if (grant.project !== slug || grant.requestId !== requestId || grant.stage !== stage || grant.inputs !== proposal.revision) return false;
  // Only a proposal bound to its own task can be authorized, and only for that exact task. A taskless proposal
  // (the 24 h smaller test, a 48 h plan split) stays proposal only: no verified association names its task, and a
  // grant must never choose one.
  if (proposal.taskId === null || proposal.taskId !== grant.taskId) return false;
  // The grant's daily allowance is counted the way projectCap counts the project's: today's starts, in the project's zone.
  const daily = grant.allowance?.maxStartsPerDay;
  const startedToday = project.startsByDay?.[localDay(now, project.settings.timeZone)] ?? 0;
  if (grant.allowance?.attempts !== 1 || !Number.isInteger(daily) || daily < 1 || daily > project.settings.maxStartsPerDay || startedToday >= daily) return false;
  const task = project.tasks.find((entry) => entry.id === grant.taskId);
  return Boolean(task && !isOperatorTask(task) && helpTaskRevision(task) === grant.taskRevision);
}
