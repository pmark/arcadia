/**
 * The Focus Board: the operator's launchpad across every project.
 *
 * A board is a short, ordered list of steps per project, each one either an
 * agent's job (launched by hand into the loop as a task) or the operator's
 * own (a step-by-step instruction set they tick off). It lives in the loop's
 * state folder as board.json, beside the projects, and is the operator's
 * file: workers never write it.
 *
 * An agent step becomes a loop task only when the operator presses Launch.
 * Its status is then the task's status, read live; nothing is copied.
 */
import { notYours, type NotYours } from "./notYours.js";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { followWait, type BoardCameBack, type BoardParked } from "./backBurner.js";
import { asideAsks, asideGroups, parkedPlanGroups, type AsideAnswer, type AsideAsk, type AsideGroup } from "./setAside.js";
import { goalMet, type StoreRelease } from "./appStore.js";
import path from "node:path";
import { addPlan, addTask, isPersona, requireTask } from "./model.js";
import { inferPersona } from "./personas.js";
import { instructionMinutes, keepMessages, MAX_INSTRUCTIONS, nextCheckedAt, parseStepInstructions, ticksAfterRewrite, totalInstructionMinutes } from "./instructions.js";
import { cleanAllowTools } from "./workers.js";
import { readPriorJsonForReplacement, withFileLock, writeJsonAtomic } from "./store.js";
import { cardTaskReady, trackBoardWaitContinuity } from "./waitContinuity.js";
import type { LoopPlan, LoopProject, LoopTask, PersonaId, StepInstruction, TaskAttempt, TaskStatus } from "./types.js";

export const BOARD_SCHEMA = "arcadia-board-v1" as const;

/** agent: a worker can do it anywhere. agent-mac: it needs the Mac's own tools (Xcode, signed-in CLIs). you: only the operator can. */
export type BoardStepKind = "agent" | "agent-mac" | "you";
export const BOARD_STEP_KINDS: readonly BoardStepKind[] = ["agent", "agent-mac", "you"];

/** One line of a "you" step's instructions: what to do, with an optional command or link, minutes, check and undo. */
export type BoardInstruction = StepInstruction;

export interface BoardStep {
  /** Host revision of edits to a linked Operator step's displayed request. */
  waitScopeRevision?: string;
  /** Host revision of this step's wait eligibility facts. Absent in older records. */
  waitRevision?: string;
  /** Short stable code, e.g. PPN-3. */
  code: string;
  /** The loop project slug this step belongs to. */
  project: string;
  /** Heading the step sits under inside its project. */
  group: string;
  kind: BoardStepKind;
  title: string;
  /** One short paragraph: what and why. */
  detail: string;
  /** Rough minutes of the operator's time, for "you" steps. */
  minutes?: number;
  /** Agent steps: what done means. Defaults to the detail. */
  acceptance?: string[];
  persona?: PersonaId;
  /** Agent steps: extra worker permissions (Claude Code --allowedTools rules). */
  allowTools?: string[];
  /**
   * Agent steps: the code of the operator ("you") step in the same project
   * this step prepares. The board lists it as that step's independent
   * preparation; it launches only as its own step, under every launch rail.
   * An operator step with no such agent step offers no preparation.
   */
  prepares?: string;
  /** You steps: the instructions, one per line, in order. */
  instructions?: BoardInstruction[];

  /** The loop task launched for this step, once launched. */
  taskId?: string | null;
  /**
   * You steps the loop wrote for a plan's operator step (src/loop/operatorSteps.ts):
   * that task's id. Marking the step done marks the task done; letting it go sets the task aside.
   */
  planTask?: string | null;
  /** Already checked for recorded instruction details, including when there were none. */
  preparedAt?: string;
  /**
   * Plan operator steps: Rowan's one look at what the step lacks, a
   * recommendation or a time, proposed from its own words or said plainly as
   * missing (stepEstimate.ts). Beside the step's words, never in them.
   */
  estimate?: import("./stepEstimate.js").StepEstimate;
  /** Set when the operator marks the step done by hand. */
  doneAt?: string | null;
  /** First confirmed manual completion of a standalone step. */
  operatorCompletedAt?: string;
  /**
   * The project a done step was completed in, recorded when an import moves the done step to another
   * project. Only provenance: while the step sits elsewhere it supplies no served turn to anyone (the
   * project it now belongs to never gets credit, and the one that earned it no longer holds the row).
   * Moving it back restores that project's one turn; reopening it clears this, so finishing it again earns a new turn.
   */
  completedProject?: string;
  /** The operator added it themselves on their to-do list (ownStep.ts): theirs, in no order, and an import keeps it. */
  own?: true;
  /** Explicit time of a known consequence for delaying this step. */
  consequenceAt?: string;
  /** The consequenceAt the operator was pinged about (returns.ts), so each date pings once. */
  duePinged?: string;
  /** Recorded time this work is expected to reach its intended outcome. */
  impactAt?: string;
  /** Recorded harm already reaching customers while the linked decision waits. */
  customerHarm?: string;
  /** What happens if the operator waits past consequenceAt. */
  waitingCost?: string;
  /** You steps: indexes of instructions ticked off. */
  checked?: number[];
  /** When the host last changed `checked`, strictly increasing per step: a device keeps a read only when it isn't older than its own save. */
  checkedAt?: string;

  /**
   * Pull requests this step is about, as full GitHub URLs. Written as
   * "#123" (the project's repo), "owner/repo#123" or a URL; a title ending
   * "(#123)" counts too. When every one has merged (or closed, with at least
   * one merged) a refresh marks the step done.
   */
  prs?: string[];
  /** Who marked it done: the operator, a refresh that saw its pull requests merge, a refresh that saw it live (deployStep.ts, appStore.ts), or the operator letting it go. */
  doneBy?: "operator" | "merged" | "deployed" | "let-go" | null;
  /** The operator took a merge-marked step back to not done: refreshes leave it open. */
  keepOpen?: boolean;
  /** What the last refresh read about this step's pull requests (its own and its task's). */
  live?: BoardStepLive | null;
  /** Earlier wordings, newest last, each kept when the coordinator rewrote the step (reviseStep). */
  revisions?: BoardStepRevision[];
  /** Deploy steps: the merged changes this one deploy ships (src/loop/deployStep.ts), oldest first. */
  deploys?: BoardDeploy[];
  /** On the back burner, and how it comes back (src/loop/backBurner.ts). */
  parked?: BoardParked | null;
  /** How many times it has been parked. */
  parkedTimes?: number;
  /** When and why it last came back by itself; the board marks it "Back" for a day. */
  cameBack?: BoardCameBack | null;
  /** The operator let it go: it sits in Done as "let go". */
  letGo?: { at: string; why?: string } | null;
}

/** One finished task whose change ships only once deployed. */
export interface BoardDeploy {
  taskId: string;
  /** The task's title. */
  title: string;
  /** What the worker said ships it: the command and environment. */
  ship: string;
  /** The task's pull requests. */
  prs: string[];
  /** What the operator asked for that this change leaves unbuilt (notBuilt.ts); absent when nothing is. */
  leftOut?: string[];
}

/** A step's words before a rewrite, and who rewrote them and why. */
export interface BoardStepRevision {
  at: string;
  by: string;
  why: string;
  title: string;
  detail: string;
  instructions?: BoardInstruction[];
}

/** The most earlier wordings a step keeps. */
export const MAX_REVISIONS = 10;

/**
 * Rewrites a step's words in place, keeping the earlier wording in
 * `revisions`. Status, task and pull requests are untouched. When the
 * instructions change, ticks on the unchanged lines before the first changed
 * one stand; every tick from that line on must be checked again
 * (instructions.ts ticksAfterRewrite).
 */
export function reviseStep(step: BoardStep, input: { title?: string; detail?: string; instructions?: BoardInstruction[]; why: string; by: string }, now: Date): BoardStep {
  const why = input.why.trim();
  if (!why) throw new Error("Say why the step changes, in one sentence.");
  if (why.length > 500) throw new Error("Keep the reason under 500 characters.");
  const title = input.title === undefined ? undefined : text(input.title, `${step.code} title`, 200);
  const detail = input.detail === undefined ? undefined : input.detail.trim().slice(0, 2000);
  let instructions: BoardInstruction[] | undefined;
  if (input.instructions !== undefined) {
    if (step.kind !== "you") throw new Error(`${step.code} is an agent's step; it has no instructions. Change its title or detail instead.`);
    instructions = parseInstructions(input.instructions, step.code);
    if (instructions.length === 0) throw new Error(`${step.code} needs at least one instruction.`);
  }
  if (title === undefined && detail === undefined && instructions === undefined) throw new Error("Nothing to change: give a new title, detail or instructions.");
  const before: BoardStepRevision = { at: now.toISOString(), by: input.by, why, title: step.title, detail: step.detail, ...(step.instructions ? { instructions: step.instructions } : {}) };
  step.revisions = [...(step.revisions ?? []), before].slice(-MAX_REVISIONS);
  if (title !== undefined) step.title = title;
  if (detail !== undefined) step.detail = detail;
  if (instructions !== undefined) {
    const earlier = { instructions: step.instructions ?? [], checked: step.checked ?? [] };
    step.checked = ticksAfterRewrite(earlier.instructions, instructions, step.checked ?? []);
    step.checkedAt = nextCheckedAt(step, now);
    step.instructions = instructions;
    if (step.planTask && (step.minutes === undefined || step.minutes === instructionMinutes(earlier.instructions))) {
      step.minutes = totalInstructionMinutes(instructions);
    }
    followWait(step, earlier, now.toISOString());
  }
  return step;
}

/**
 * Puts a step's previous wording back, as one more rewrite, so nothing is lost
 * and doing it twice returns to where it was.
 */
export function restoreWording(step: BoardStep, by: string, now: Date): BoardStep {
  const before = step.revisions?.at(-1);
  if (!before) throw new Error(`${step.code} has no earlier wording to put back.`);
  return reviseStep(step, { title: before.title, detail: before.detail, ...(before.instructions?.length ? { instructions: before.instructions } : {}), why: "Put the earlier wording back.", by }, now);
}

/** A pull request as a refresh last read it. */
export interface BoardPrState {
  url: string;
  /** owner/name */
  repo: string;
  number: number;
  title: string | null;
  state: "open" | "draft" | "merged" | "closed" | "unknown";
  /** The head commit's checks, for open pull requests. */
  checks: "passing" | "failing" | "pending" | "none" | "unknown";
  /** Whether GitHub says it merges cleanly, for open pull requests. */
  mergeable: "clean" | "conflicts" | "unknown";
  mergedAt: string | null;
  /** The commit a merged pull request landed as on its base branch. */
  mergeCommit?: string | null;
  /** Why it couldn't be read, when state is unknown. */
  error?: string;
}

export interface BoardStepLive {
  prs: BoardPrState[];
  readAt: string;
}

export interface BoardProject {
  slug: string;
  title: string;
  /** The project's GitHub repo, owner/name, so steps can say "#123". */
  repo?: string;
  goal: string;
  /** Where it stands, a few plain sentences. */
  stand: string[];
  /** Set when the project was renamed in Arcadia; a later board import keeps that name. */
  renamedAt?: string;
  /** What a refresh last saw live on the App Store (appStore.ts). */
  appStore?: StoreRelease;
}

export interface BoardFile {
  schema: typeof BOARD_SCHEMA;
  title: string;
  /** When the facts on the board (its words) were last read from the repos. */
  asOf: string | null;
  projects: BoardProject[];
  steps: BoardStep[];
  updatedAt: string;
  /** When a refresh last read the steps' pull requests from GitHub. */
  refreshedAt?: string | null;
  /** The last refresh's trouble, if any (e.g. gh isn't signed in). */
  refreshError?: string | null;
  /** The operator's answers to Arcadia's "still yours to do?" questions (setAside.ts), so each is asked once. */
  asideAnswers?: AsideAnswer[];
}

/** A launched task, as the board shows it. */
export interface BoardTaskState {
  id: string;
  status: TaskStatus;
  persona: PersonaId;
  pendingMerges: string[];
  openCardId: string | null;
  attempts: number;
  last: TaskAttempt | null;
  /** A failure that isn't the operator's to unblock (notYours.ts): the board shows it quietly. */
  notYours?: NotYours | null;
}

export interface BoardStepView extends BoardStep {
  frees?: string;
  selectionRevision?: string;
  task: BoardTaskState | null;
  wait?: Pick<import("./waitClock.js").WaitTiming, "elapsedMs" | "eligibleMs">;
  /** Help over time for this waiting step (helpOverTime.ts): a read-only projection. */
  help?: import("./helpOverTime.js").HelpProjection;
}

export function stepSelectionRevision(step: BoardStep, project: LoopProject | null, killed: boolean): string {
  const task = project?.tasks.find(({ id, boardCode }) => id === (step.planTask ?? step.taskId) || (!step.planTask && !step.taskId && boardCode === step.code));
  const plan = task && project?.plans.find(({ id }) => id === task.planId);
  const ready = task && project && cardTaskReady(task, plan, new Map(project.tasks.map((entry) => [entry.id, entry])));
  return createHash("sha256").update(JSON.stringify([
    step.code, step.project, step.kind, step.title, step.detail, step.instructions, step.acceptance, step.persona, step.allowTools,
    step.waitScopeRevision, step.waitRevision, step.revisions, step.parked, step.parkedTimes, Boolean(step.doneAt), step.planTask, step.taskId,
    task?.waitScopeRevision, task?.waitRevision, task?.title, task?.status, task?.owner, task?.instructions, task?.dependsOn, task?.openCardId,
    ready, step.kind === "you" ? null : [killed, project?.settings.paused]
  ])).digest("hex");
}

export interface BoardView {
  title: string;
  asOf: string | null;
  updatedAt: string | null;
  refreshedAt: string | null;
  refreshError: string | null;
  unavailable?: string;
  projects: (BoardProject & { registered: boolean; goalMet?: string })[];
  steps: BoardStepView[];
  /** The loop's OFF switch: when set, nothing new starts, hand launches included. */
  killed: boolean;
  /** Groups of the operator's steps set aside, kept off `steps`, each with its one line and one tap back (setAside.ts). */
  asides?: AsideGroup[];
  /** Groups Arcadia suspects are out of date: asked once each, nothing removed until answered (setAside.ts). */
  asideAsks?: AsideAsk[];
}

export function boardFile(stateDir: string): string {
  return path.join(stateDir, "board.json");
}

export function readBoard(stateDir: string): BoardFile | null {
  const file = boardFile(stateDir);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as BoardFile;
}

export function writeBoard(stateDir: string, board: BoardFile): void {
  const file = boardFile(stateDir);
  withFileLock(file, () => {
    const prior = readPriorJsonForReplacement<BoardFile>(file);
    const hasPriorEvidence = prior?.schema === BOARD_SCHEMA && Array.isArray(prior.projects) &&
      Array.isArray(prior.steps) && prior.steps.every((step) =>
        step && typeof step.project === "string" && typeof step.code === "string" &&
        (step.waitRevision === undefined || typeof step.waitRevision === "string"));
    trackBoardWaitContinuity(hasPriorEvidence ? prior.steps : [], board.steps);
    writeJsonAtomic(file, board);
  });
}

export { MAX_INSTRUCTIONS };
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,23}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_-][A-Za-z0-9_.-]*)\/([A-Za-z0-9_-][A-Za-z0-9_.-]*)\/pull\/(\d+)\/?$/;
/** The most pull requests one step may track. */
export const MAX_STEP_PRS = 20;

/** owner/name and number from a pull request URL, or null. */
export function parsePrUrl(url: string): { repo: string; number: number } | null {
  const match = PR_URL.exec(url.trim());
  return match ? { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) } : null;
}

/** Turns "#123", "owner/repo#123" or a URL into a pull request URL, or throws. */
export function prUrl(ref: string, repo: string | undefined, what: string): string {
  const value = ref.trim();
  const parsed = parsePrUrl(value);
  if (parsed) return `https://github.com/${parsed.repo}/pull/${parsed.number}`;
  const named = /^([^#\s]+)#(\d+)$/.exec(value);
  if (named) {
    if (!REPO.test(named[1])) throw new Error(`${what}: "${value}" doesn't name a repo as owner/name.`);
    return `https://github.com/${named[1]}/pull/${Number(named[2])}`;
  }
  const bare = /^#?(\d+)$/.exec(value);
  if (bare) {
    if (!repo) throw new Error(`${what}: "${value}" needs the project's repo (add "repo": "owner/name" to the project).`);
    return `https://github.com/${repo}/pull/${Number(bare[1])}`;
  }
  throw new Error(`${what}: "${value}" isn't a pull request. Write #123, owner/repo#123 or its URL.`);
}

/** A "you" step's instructions: each a string or { text, command?, link?, minutes?, check?, undo? } with an https link. */
export function parseInstructions(value: unknown, code: string): BoardInstruction[] {
  return parseStepInstructions(value, `Step ${code}`);
}

function text(value: unknown, what: string, max = 2000): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is required.`);
  if (value.length > max) throw new Error(`${what} is too long.`);
  return value.trim();
}

function optText(value: unknown, what: string, max = 2000): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return text(value, what, max);
}

function strings(value: unknown, what: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  return value.map((item, index) => text(item, `${what} ${index + 1}`));
}

/**
 * Checks a board someone wrote (by hand, or an agent drafting it) and returns
 * a clean copy holding only the fields the board knows. State fields (taskId,
 * doneAt, checked) are not taken from input: importBoard carries them over.
 */
export function parseBoard(input: unknown, now: Date = new Date()): BoardFile {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("A board is a JSON object with projects and steps.");
  const raw = input as Record<string, unknown>;
  for (const key of ["projects", "steps"] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) throw new Error(`The board's ${key} must be a list.`);
  }
  const projects = (Array.isArray(raw.projects) ? raw.projects : []).map((value, index): BoardProject => {
    const item = (value ?? {}) as Record<string, unknown>;
    const slug = text(item.slug, `Project ${index + 1} slug`, 63);
    if (!SLUG.test(slug)) throw new Error(`Project slug "${slug}" must be lowercase letters, digits and dashes.`);
    const out: BoardProject = { slug, title: text(item.title, `Project ${slug} title`, 120), goal: optText(item.goal, `Project ${slug} goal`) ?? "", stand: strings(item.stand, `Project ${slug} stand`) };
    const repo = optText(item.repo, `Project ${slug} repo`, 200);
    if (repo) {
      if (!REPO.test(repo)) throw new Error(`Project ${slug} repo must read owner/name, like pmark/arcadia.`);
      out.repo = repo;
    }
    return out;
  });
  const repoOf = new Map(projects.map((project) => [project.slug, project.repo]));
  const slugs = new Set<string>();
  for (const project of projects) {
    if (slugs.has(project.slug)) throw new Error(`Project ${project.slug} is listed twice.`);
    slugs.add(project.slug);
  }
  const codes = new Set<string>();
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).map((value, index): BoardStep => {
    const item = (value ?? {}) as Record<string, unknown>;
    const code = text(item.code, `Step ${index + 1} code`, 24);
    if (!CODE.test(code)) throw new Error(`Step code "${code}" must be letters, digits and dashes.`);
    if (codes.has(code.toUpperCase())) throw new Error(`Step ${code} is listed twice.`);
    codes.add(code.toUpperCase());
    const project = text(item.project, `Step ${code} project`, 63);
    if (!slugs.has(project)) throw new Error(`Step ${code} names project "${project}", which the board doesn't list.`);
    const kind = item.kind as BoardStepKind;
    if (!BOARD_STEP_KINDS.includes(kind)) throw new Error(`Step ${code} kind must be agent, agent-mac or you.`);
    const step: BoardStep = {
      code,
      project,
      group: optText(item.group, `Step ${code} group`, 200) ?? "Next",
      kind,
      title: text(item.title, `Step ${code} title`, 200),
      detail: optText(item.detail, `Step ${code} detail`) ?? ""
    };
    if (typeof item.minutes === "number" && Number.isFinite(item.minutes) && item.minutes > 0) step.minutes = Math.round(item.minutes);
    if (typeof item.consequenceAt === "string" && Number.isFinite(Date.parse(item.consequenceAt))) {
      step.consequenceAt = new Date(item.consequenceAt).toISOString();
    }
    if (typeof item.impactAt === "string" && Number.isFinite(Date.parse(item.impactAt))) {
      step.impactAt = new Date(item.impactAt).toISOString();
    }
    const customerHarm = optText(item.customerHarm, `Step ${code} customer harm`, 200);
    const waitingCost = optText(item.waitingCost, `Step ${code} cost of waiting`, 200);
    if (customerHarm) step.customerHarm = customerHarm;
    if (waitingCost) step.waitingCost = waitingCost;
    const prs = stepPrs(item.prs, step.title, repoOf.get(project), code);
    if (prs.length > 0) step.prs = prs;
    if (kind === "you") {
      const instructions = parseInstructions(item.instructions, code);
      step.instructions = instructions.length > 0 ? instructions : [{ text: step.detail || step.title }];
    } else {
      const acceptance = strings(item.acceptance, `Step ${code} acceptance`);
      if (acceptance.length > 0) step.acceptance = acceptance;
      if (typeof item.persona === "string") {
        if (!isPersona(item.persona)) throw new Error(`Step ${code} persona "${item.persona}" is not one of the crew.`);
        step.persona = item.persona;
      }
      const allow = cleanAllowTools(strings(item.allowTools, `Step ${code} allowTools`));
      if (allow.length > 0) step.allowTools = allow;
      // Kept only as given: an over-long or non-text value is ignored whole, never cut down to some other step's code.
      if (typeof item.prepares === "string" && item.prepares.trim() && item.prepares.trim().length <= 24) step.prepares = item.prepares.trim();
    }
    return step;
  });
  return {
    schema: BOARD_SCHEMA,
    title: optText(raw.title, "Board title", 120) ?? "Focus Board",
    asOf: optText(raw.asOf, "asOf", 64) ?? null,
    projects,
    steps,
    updatedAt: now.toISOString()
  };
}

/** A step's pull requests: the ones it lists, else a title ending "(#123)" when the project names its repo. */
function stepPrs(value: unknown, title: string, repo: string | undefined, code: string): string[] {
  const listed = strings(value, `Step ${code} prs`);
  if (listed.length > MAX_STEP_PRS) throw new Error(`Step ${code} lists more than ${MAX_STEP_PRS} pull requests.`);
  const refs = listed.length > 0 ? listed : repo ? [...title.matchAll(/\(#(\d+)\)/g)].map((match) => `#${match[1]}`) : [];
  return [...new Set(refs.map((ref, index) => prUrl(ref, repo, `Step ${code} pull request ${index + 1}`)))];
}

export interface BoardImportReport {
  added: string[];
  updated: string[];
  removed: string[];
}

/** Replaces the board's text with the incoming board, keeping each surviving step's launch and progress. */
export function mergeBoard(existing: BoardFile | null, incoming: BoardFile): { board: BoardFile; report: BoardImportReport } {
  const before = new Map((existing?.steps ?? []).map((step) => [step.code.toUpperCase(), step]));
  const report: BoardImportReport = { added: [], updated: [], removed: [] };
  const steps = incoming.steps.map((step) => {
    const old = before.get(step.code.toUpperCase());
    if (!old) {
      report.added.push(step.code);
      return step;
    }
    before.delete(step.code.toUpperCase());
    report.updated.push(step.code);
    const kept: BoardStep = { ...step };
    // A prepared message was written in Arcadia, not in the board file: it stays while its line does.
    if (step.kind === "you" && step.instructions && old.instructions?.length) kept.instructions = keepMessages(old.instructions, step.instructions);
    if (old.taskId && old.project === step.project) kept.taskId = old.taskId;
    if (old.planTask && old.project === step.project) kept.planTask = old.planTask;
    if (kept.planTask && old.preparedAt) kept.preparedAt = old.preparedAt;
    if (kept.planTask && old.estimate) kept.estimate = old.estimate;
    if (old.doneAt) {
      kept.doneAt = old.doneAt;
      if (old.doneBy) kept.doneBy = old.doneBy;
      if (old.operatorCompletedAt) kept.operatorCompletedAt = old.operatorCompletedAt;
      const completedIn = old.completedProject ?? old.project;
      if (completedIn !== step.project) kept.completedProject = completedIn;
    }
    if (old.keepOpen) kept.keepOpen = true;
    if (old.live) kept.live = old.live;
    if (old.revisions?.length) kept.revisions = old.revisions;
    // The back burner is the operator's, not the board file's: an import never unparks or forgets.
    if (old.parked) kept.parked = structuredClone(old.parked);
    if (old.parkedTimes) kept.parkedTimes = old.parkedTimes;
    if (old.cameBack) kept.cameBack = structuredClone(old.cameBack);
    if (old.letGo) kept.letGo = old.letGo;
    if (old.duePinged) kept.duePinged = old.duePinged;
    // A deploy step's changes and its words are written by the loop, not the board file: an import never rolls them back.
    if (old.deploys?.length && !step.deploys) Object.assign(kept, { deploys: old.deploys, title: old.title, detail: old.detail, acceptance: old.acceptance });
    // A tick stands only while the words it answered do (instructions.ts ticksAfterRewrite).
    if (old.checked?.length && step.kind === "you") kept.checked = ticksAfterRewrite(old.instructions ?? [], kept.instructions ?? [], old.checked);
    if (old.checkedAt) kept.checkedAt = old.checkedAt;
    if (step.kind === "you") followWait(kept, old, incoming.updatedAt);
    return kept;
  });
  // A plan's operator step is written by the loop, not the board file: an import keeps it, ticks and all.
  // So is what the operator added themselves, while its project is still on the board.
  for (const [key, step] of before) {
    if (!step.planTask && !(step.own && incoming.projects.some(({ slug }) => slug === step.project))) continue;
    steps.push(step);
    before.delete(key);
  }
  report.removed = [...before.values()].map((step) => step.code);
  // Checked against the board as it will be (a preserved plan operator step included): a link that names no
  // operator step of the same project is dropped, never the board or the step.
  for (const step of steps) {
    const target = preparesTarget(steps, step);
    if (target) step.prepares = target;
    else delete step.prepares;
  }
  // A name given in Arcadia (rename_project, the app's settings) outlives a re-import of the board file.
  const renamed = new Map((existing?.projects ?? []).filter((project) => project.renamedAt).map((project) => [project.slug, project]));
  const stores = new Map((existing?.projects ?? []).map((project) => [project.slug, project.appStore]));
  const projects = incoming.projects.map((project) => {
    const old = renamed.get(project.slug);
    const appStore = stores.get(project.slug);
    return { ...project, ...(old ? { title: old.title, renamedAt: old.renamedAt } : {}), ...(appStore ? { appStore } : {}) };
  });
  const board: BoardFile = { ...incoming, projects, steps };
  if (existing?.refreshedAt) board.refreshedAt = existing.refreshedAt;
  if (existing?.refreshError) board.refreshError = existing.refreshError;
  // The operator's answers are theirs, not the board file's.
  if (existing?.asideAnswers?.length) board.asideAnswers = existing.asideAnswers;
  return { board, report };
}

export function findStep(board: BoardFile | null, code: string): BoardStep {
  const step = board?.steps.find((item) => item.code.toUpperCase() === code.trim().toUpperCase());
  if (!step) throw new Error(`No step ${code} on the Focus Board.`);
  return step;
}

function taskState(task: LoopTask | undefined): BoardTaskState | null {
  if (!task) return null;
  return {
    id: task.id,
    status: task.status,
    persona: task.persona,
    pendingMerges: task.pendingMerges ?? [],
    openCardId: task.openCardId,
    attempts: task.attempts.length,
    last: task.attempts.at(-1) ?? null,
    ...(task.status === "failed" ? { notYours: notYours(task.attempts.at(-1)) } : {})
  };
}

/** The board joined with the live tasks. Projects the loop doesn't know are marked unregistered. */
/**
 * The operator step an agent step validly prepares: a "you" step of the same
 * project, by code. Null for anything else (a wrong kind, another project, a
 * step not on the board), so an import drops the link and keeps the step.
 */
function preparesTarget(steps: readonly BoardStep[], step: BoardStep): string | null {
  const named: unknown = step.prepares;
  if (typeof named !== "string" || !named || step.kind === "you") return null;
  const target = steps.find((other) => typeof other.code === "string" && other.code.toUpperCase() === named.toUpperCase());
  return target && target.kind === "you" && target.project === step.project ? target.code : null;
}

export function boardView(board: BoardFile | null, projectOf: (slug: string) => LoopProject | null, killed: boolean): BoardView {
  const cache = new Map<string, LoopProject | null>();
  const project = (slug: string) => {
    if (!cache.has(slug)) cache.set(slug, projectOf(slug));
    return cache.get(slug) ?? null;
  };
  const all = board?.steps ?? [];
  // Steps set aside with their group leave the list; they are kept, and listed by group with the way back (setAside.ts).
  const known = [...new Set(all.map((step) => step.project))].map(project).filter((entry): entry is LoopProject => entry !== null);
  // A plan parked on the Plans page takes its operator steps with it: the same one line, and Bring back brings the plan back.
  const asides = [...asideGroups(all), ...known.flatMap((entry) => parkedPlanGroups(all, entry))];
  const asks = asideAsks(all, known, board?.asideAnswers ?? []);
  return {
    title: board?.title ?? "Focus Board",
    asOf: board?.asOf ?? null,
    updatedAt: board?.updatedAt ?? null,
    refreshedAt: board?.refreshedAt ?? null,
    refreshError: board?.refreshError ?? null,
    projects: (board?.projects ?? []).map((item) => {
      const met = goalMet(item.goal ?? "", item.appStore, item.title);
      return { ...item, registered: project(item.slug) !== null, ...(met ? { goalMet: met } : {}) };
    }),
    steps: all
      // An operator step of a plan on the back burner leaves Focus with its plan until the plan comes back (planBurner.ts).
      .filter((step) => !(step.planTask && planParkedFor(project(step.project), step.planTask)))
      .filter((step) => !step.parked?.aside)
      .map((step) => ({ ...step, task: step.taskId ? taskState(project(step.project)?.tasks.find((task) => task.id === step.taskId)) : null })),
    killed,
    ...(asides.length ? { asides } : {}),
    ...(asks.length ? { asideAsks: asks } : {})
  };
}

/** Whether the plan holding this task is on the back burner. */
function planParkedFor(project: LoopProject | null, taskId: string): boolean {
  const planId = project?.tasks.find((task) => task.id === taskId)?.planId;
  return !!planId && !!project?.plans.find((plan) => plan.id === planId)?.parked;
}

/** The loop plan hand launches go into. Paused, so the loop's own ticks never start its tasks. */
export function ensureBoardPlan(project: LoopProject, goal: string, now: Date): LoopPlan {
  const outcome = goal.trim() || `Steps the operator launched from the Focus Board for ${project.title}.`;
  let plan = project.plans.find((item) => item.source?.kind === "board");
  if (!plan) {
    plan = addPlan(project, { title: "Focus Board", outcome }, now);
    plan.source = { kind: "board" };
    plan.priority = 0;
  }
  plan.status = "paused";
  plan.outcome = outcome;
  plan.updatedAt = now.toISOString();
  return plan;
}

/**
 * Makes sure an agent step has a launchable task: creates it on first launch,
 * re-queues one the operator set aside, and refuses one that is busy or done.
 * Returns the task id. Mutates the project; the caller writes it.
 */
/** Why this step's own task can't take a launch now (running, waiting on a card, done), or null. */
export function stepBusyReason(project: LoopProject, step: BoardStep): string | null {
  const existing = step.taskId ? project.tasks.find((task) => task.id === step.taskId) : undefined;
  switch (existing?.status) {
    case "running": {
      // A start whose worker handle was never saved is ambiguous: recover it by its task and attempt, never start a second.
      const attempt = existing.attempts.at(-1);
      if (attempt && !attempt.workerId && !attempt.endedAt && !attempt.hostDeploy) {
        return `Checking start: ${step.code} already has attempt ${attempt.id} on task ${existing.id}, with no confirmed worker yet, so nothing new starts. The next check finds its worker by that attempt, or marks it failed so you can launch again.`;
      }
      return `${step.code} is already running.`;
    }
    case "needs-you":
      return `${step.code} is waiting on your answer to its card.`;
    case "done":
      return `${step.code} is already done.`;
    default:
      return null;
  }
}

export function prepareStepTask(project: LoopProject, step: BoardStep, goal: string, now: Date): string {
  const busy = stepBusyReason(project, step);
  if (busy) throw new Error(busy);
  const existing = step.taskId ? project.tasks.find((task) => task.id === step.taskId) : undefined;
  if (existing) {
    switch (existing.status) {
      case "ready":
        break;
      case "failed":
      case "skipped": {
        const task = requireTask(project, existing.id);
        task.status = "ready";
        task.openCardId = null;
        task.updatedAt = now.toISOString();
        break;
      }
    }
    // Relaunch with the step as it reads now (an edited board may add permissions or criteria); attempts stay.
    const task = requireTask(project, existing.id);
    task.title = `${step.code}: ${step.title}`;
    task.acceptance = step.acceptance?.length ? step.acceptance : [step.detail || step.title];
    task.persona = step.persona ?? inferPersona(task.title, task.acceptance);
    const allow = cleanAllowTools(step.allowTools);
    if (allow.length > 0) task.allowTools = allow;
    else delete task.allowTools;
    return task.id;
  }
  const plan = ensureBoardPlan(project, goal, now);
  const acceptance = step.acceptance?.length ? step.acceptance : [step.detail || step.title];
  const task = addTask(project, { planId: plan.id, title: `${step.code}: ${step.title}`, acceptance, persona: step.persona }, now);
  task.boardCode = step.code;
  const allow = cleanAllowTools(step.allowTools);
  if (allow.length > 0) task.allowTools = allow;
  return task.id;
}

// ---- keeping the board's status fresh ----

/** Reads one pull request's state from GitHub (src/loop/github.ts githubPrReader). Never throws: trouble comes back as state "unknown". */
export type PrReader = (url: string) => Promise<BoardPrState>;

/** The pull requests a refresh reads for a step: its own, then any its task's workers opened. */
export function trackedPrs(step: BoardStep, task: LoopTask | undefined): string[] {
  const urls = [...(step.prs ?? [])];
  // Only what a finished attempt produced, not every link a worker cited.
  const produced = task?.attempts.filter((attempt) => attempt.outcome === "done").flatMap((attempt) => attempt.links) ?? [];
  for (const link of [...produced, ...(task?.pendingMerges ?? [])]) {
    const parsed = parsePrUrl(link);
    if (parsed) urls.push(`https://github.com/${parsed.repo}/pull/${parsed.number}`);
  }
  return [...new Set(urls)];
}

/** Every pull request is merged or closed, and at least one merged. */
export function prsLanded(prs: BoardPrState[]): boolean {
  return prs.length > 0 && prs.every((pr) => pr.state === "merged" || pr.state === "closed") && prs.some((pr) => pr.state === "merged");
}

export interface BoardRefreshReport {
  /** When this refresh read GitHub. */
  at: string;
  /** Pull requests read. */
  checked: number;
  /** Steps this refresh marked done because their pull requests merged. */
  merged: string[];
  /** Pull requests that couldn't be read, with why. */
  unreadable: { url: string; error: string }[];
  /** Deploy steps this refresh closed because their deploy already happened (deployStep.ts closeLiveDeploys). */
  deployed?: string[];
  /** Deploy steps cut down to the changes still waiting, with how many live ones left them. */
  trimmed?: { code: string; live: number }[];
}

/** The operator app this loop runs in: whether the code it is running contains a commit. */
export interface RunningApp {
  contains(commit: string): Promise<boolean>;
}

/**
 * Writes what a refresh read onto the board: each step's pull requests, and
 * "done" for a step whose pull requests all landed (unless the operator took
 * it back to not done, or its task is still at work). Mutates the board.
 */
export function applyRefresh(
  board: BoardFile,
  read: Map<string, BoardPrState>,
  taskOf: (step: BoardStep) => LoopTask | undefined,
  now: Date
): BoardRefreshReport {
  const at = now.toISOString();
  const report: BoardRefreshReport = { at, checked: read.size, merged: [], unreadable: [] };
  for (const step of board.steps) {
    const task = taskOf(step);
    const urls = trackedPrs(step, task);
    if (urls.length === 0) {
      delete step.live;
      continue;
    }
    // A step whose pull requests weren't all read this time keeps what it last knew about the missing ones.
    const before = new Map((step.live?.prs ?? []).map((pr) => [pr.url, pr]));
    const known = urls
      .map((url) => {
        const fresh = read.get(url);
        const prior = before.get(url);
        return fresh && fresh.state !== "unknown" ? fresh : (prior ?? fresh);
      })
      .filter((pr): pr is BoardPrState => pr !== undefined);
    if (known.length === 0) continue;
    step.live = { prs: known, readAt: at };
    const busy = task?.status === "running" || task?.status === "needs-you";
    if (!step.doneAt && !step.keepOpen && !busy && known.length === urls.length && prsLanded(known)) {
      const times = known.map((pr) => pr.mergedAt).filter((time): time is string => !!time).sort();
      step.doneAt = times.at(-1) ?? at;
      step.doneBy = "merged";
      report.merged.push(step.code);
    }
  }
  for (const pr of read.values()) if (pr.state === "unknown") report.unreadable.push({ url: pr.url, error: pr.error ?? "couldn't be read" });
  board.refreshedAt = at;
  board.refreshError = report.unreadable.length > 0 && report.unreadable.length === read.size ? report.unreadable[0].error : null;
  return report;
}

/** Reads pull requests a few at a time, so a long board doesn't open dozens of gh processes at once. */
export async function readPrs(urls: string[], reader: PrReader, parallel = 4): Promise<Map<string, BoardPrState>> {
  const out = new Map<string, BoardPrState>();
  const queue = [...new Set(urls)];
  const worker = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      const parsed = parsePrUrl(url);
      try {
        out.set(url, await reader(url));
      } catch (error) {
        out.set(url, unknownPr(url, parsed, error instanceof Error ? error.message : String(error)));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, worker));
  return out;
}

export function unknownPr(url: string, parsed: { repo: string; number: number } | null, error: string): BoardPrState {
  return { url, repo: parsed?.repo ?? "", number: parsed?.number ?? 0, title: null, state: "unknown", checks: "unknown", mergeable: "unknown", mergedAt: null, error };
}
