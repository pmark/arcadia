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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { addPlan, addTask, isPersona, requireTask } from "./model.js";
import { inferPersona } from "./personas.js";
import { cleanAllowTools } from "./workers.js";
import type { LoopPlan, LoopProject, LoopTask, PersonaId, TaskAttempt, TaskStatus } from "./types.js";

export const BOARD_SCHEMA = "arcadia-board-v1" as const;

/** agent: a worker can do it anywhere. agent-mac: it needs the Mac's own tools (Xcode, signed-in CLIs). you: only the operator can. */
export type BoardStepKind = "agent" | "agent-mac" | "you";
export const BOARD_STEP_KINDS: readonly BoardStepKind[] = ["agent", "agent-mac", "you"];

/** One line of a "you" step's instructions. */
export interface BoardInstruction {
  text: string;
  /** Something to type or paste, shown with a Copy button. */
  command?: string;
  /** Where to do it. */
  link?: string;
}

export interface BoardStep {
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
  /** You steps: the instructions, one per line, in order. */
  instructions?: BoardInstruction[];

  /** The loop task launched for this step, once launched. */
  taskId?: string | null;
  /** Set when the operator marks the step done by hand. */
  doneAt?: string | null;
  /** You steps: indexes of instructions ticked off. */
  checked?: number[];
}

export interface BoardProject {
  slug: string;
  title: string;
  goal: string;
  /** Where it stands, a few plain sentences. */
  stand: string[];
}

export interface BoardFile {
  schema: typeof BOARD_SCHEMA;
  title: string;
  /** When the facts on the board were last read from the repos. */
  asOf: string | null;
  projects: BoardProject[];
  steps: BoardStep[];
  updatedAt: string;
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
}

export interface BoardStepView extends BoardStep {
  task: BoardTaskState | null;
}

export interface BoardView {
  title: string;
  asOf: string | null;
  updatedAt: string | null;
  projects: (BoardProject & { registered: boolean })[];
  steps: BoardStepView[];
  /** The loop's OFF switch: when set, nothing new starts, hand launches included. */
  killed: boolean;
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
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(board, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

/** The most instructions a step may have (the HTTP tick verb accepts indexes below this). */
export const MAX_INSTRUCTIONS = 100;
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,23}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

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
    return { slug, title: text(item.title, `Project ${slug} title`, 120), goal: optText(item.goal, `Project ${slug} goal`) ?? "", stand: strings(item.stand, `Project ${slug} stand`) };
  });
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
    if (kind === "you") {
      if (Array.isArray(item.instructions) && item.instructions.length > MAX_INSTRUCTIONS) throw new Error(`Step ${code} has more than ${MAX_INSTRUCTIONS} instructions.`);
      const instructions = (Array.isArray(item.instructions) ? item.instructions : []).map((line, n): BoardInstruction => {
        if (typeof line === "string") return { text: text(line, `Step ${code} instruction ${n + 1}`) };
        const entry = (line ?? {}) as Record<string, unknown>;
        const out: BoardInstruction = { text: text(entry.text, `Step ${code} instruction ${n + 1}`) };
        const command = optText(entry.command, `Step ${code} instruction ${n + 1} command`, 1000);
        const link = optText(entry.link, `Step ${code} instruction ${n + 1} link`, 500);
        if (command) out.command = command;
        if (link) {
          if (!/^https:\/\//.test(link)) throw new Error(`Step ${code} links must be https URLs.`);
          out.link = link;
        }
        return out;
      });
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
    if (old.taskId && old.project === step.project) kept.taskId = old.taskId;
    if (old.doneAt) kept.doneAt = old.doneAt;
    if (old.checked?.length && step.kind === "you") kept.checked = old.checked.filter((index) => index < (step.instructions?.length ?? 0));
    return kept;
  });
  report.removed = [...before.values()].map((step) => step.code);
  return { board: { ...incoming, steps }, report };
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
    last: task.attempts.at(-1) ?? null
  };
}

/** The board joined with the live tasks. Projects the loop doesn't know are marked unregistered. */
export function boardView(board: BoardFile | null, projectOf: (slug: string) => LoopProject | null, killed: boolean): BoardView {
  const cache = new Map<string, LoopProject | null>();
  const project = (slug: string) => {
    if (!cache.has(slug)) cache.set(slug, projectOf(slug));
    return cache.get(slug) ?? null;
  };
  return {
    title: board?.title ?? "Focus Board",
    asOf: board?.asOf ?? null,
    updatedAt: board?.updatedAt ?? null,
    projects: (board?.projects ?? []).map((item) => ({ ...item, registered: project(item.slug) !== null })),
    steps: (board?.steps ?? []).map((step) => ({ ...step, task: step.taskId ? taskState(project(step.project)?.tasks.find((task) => task.id === step.taskId)) : null })),
    killed
  };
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
    case "running":
      return `${step.code} is already running.`;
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
