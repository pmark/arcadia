/**
 * The task-scoped ("lean") worker brief, and the fallback to the current one
 * (docs/design/worker-startup/README.md, "Task-scoped brief").
 *
 * Selection runs downstream of dispatch: the dispatcher has already chosen the
 * task, its persona and its agent; this only decides what context the brief
 * carries. It is deterministic (words in, words out, no model call), keeps
 * every required instruction, criterion and permission boundary the current
 * brief has, and narrows only the optional parts: which project skills are
 * listed, which memory-index lines are quoted, and which passages of the
 * operator's request are quoted. What it leaves out stays one command or one
 * file away.
 *
 * It is off unless ARCADIA_LEAN_BRIEF=1. The default rollout waits for the
 * paired benchmark (Quinn); any doubt falls back to the current brief.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SKILLS_DIR, type ProjectSkill } from "./skills.js";
import type { LoopProject, LoopTask } from "./types.js";

export const LEAN_BRIEF_ENV = "ARCADIA_LEAN_BRIEF";
/** Where the conversation clips a task's `ask` (conversation.ts). */
export const ASK_CLIP = 4000;
/** The harnesses the lean brief has been built for; any other one gets the current brief. */
export const LEAN_HARNESSES: ReadonlySet<string> = new Set(["claude", "codex"]);

export type BriefVariant = "current" | "lean";
/** Why a worker got the current brief instead of the lean one; only ids, never words (startupTelemetry.ts). */
export type BriefFallback = "off" | "ambiguous-scope" | "missing-source" | "unsupported-harness" | "missing-reference";

/** The lean brief is on only by the operator's explicit switch; unset or anything else means the current brief (the rollback). */
export function leanBriefOn(env: NodeJS.ProcessEnv | undefined): boolean {
  const value = env?.[LEAN_BRIEF_ENV]?.trim().toLowerCase();
  return value === "1" || value === "on" || value === "lean";
}

// ---------------------------------------------------------------------------
// The operator's whole request, kept before the clip.

/** On the task: the stored original's length and digest, so a reader can prove it is the one that was asked. */
export interface OriginalAskRef {
  chars: number;
  sha: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

export function originalAskFile(stateDir: string, project: string, taskId: string): string {
  if (!SAFE_ID.test(project) || !SAFE_ID.test(taskId)) throw new Error("A stored request needs a plain project and task id.");
  return path.join(stateDir, "requests", project, `${taskId}.txt`);
}

/** Writes the operator's whole request, readable by this user only, and returns its reference. */
export function saveOriginalAsk(stateDir: string, project: string, taskId: string, text: string): OriginalAskRef {
  const file = originalAskFile(stateDir, project, taskId);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
  chmodSync(file, 0o600);
  return { chars: text.length, sha: sha(text) };
}

/**
 * The run a worker is, from its environment (ARCADIA_LOOP_WORKER), and the
 * project that run belongs to. Null outside a worker (the operator's own
 * terminal). A worker whose run can't be read is refused, never trusted.
 */
export function requesterProject(stateDir: string, env: NodeJS.ProcessEnv, runEnv = "ARCADIA_LOOP_WORKER"): string | null {
  const run = env[runEnv]?.trim();
  if (!run) return null;
  if (!SAFE_ID.test(run)) throw new Error("This worker's run id isn't one Arcadia wrote, so the request can't be read.");
  try {
    const meta = JSON.parse(readFileSync(path.join(stateDir, "runs", run, "meta.json"), "utf8")) as { project?: unknown };
    if (typeof meta.project === "string" && meta.project) return meta.project;
  } catch {
    // Falls through to the refusal.
  }
  throw new Error("This worker's run record can't be read, so the request can't be read.");
}

/**
 * The operator's whole request for a task, for an authorized reader: the
 * operator (requester null) or a worker of the same project. Another
 * project's worker is refused, and so is a stored copy that doesn't match
 * the task's reference.
 */
export function readOriginalAsk(stateDir: string, project: Pick<LoopProject, "slug" | "tasks">, taskId: string, requester: string | null): string {
  if (requester !== null && requester !== project.slug) throw new Error(`This request belongs to another project than ${requester}; a worker reads only its own project's requests.`);
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${project.slug}.`);
  if (!task.askOriginal) {
    if (task.ask !== undefined && task.ask.length < ASK_CLIP) return task.ask;
    throw new Error(`Task ${taskId} keeps no stored request${task.ask ? " beyond what its brief quoted" : ""}.`);
  }
  let text: string;
  try {
    text = readFileSync(originalAskFile(stateDir, project.slug, taskId), "utf8");
  } catch {
    throw new Error(`Task ${taskId}'s stored request is missing.`);
  }
  if (text.length !== task.askOriginal.chars || sha(text) !== task.askOriginal.sha) throw new Error(`Task ${taskId}'s stored request doesn't match its record.`);
  return text;
}

// ---------------------------------------------------------------------------
// Deterministic selection.

const STOP = new Set(("about above after again against also among another because been before being below between both but can could does doing down each every from further have having here into itself just make more most much must need only other over same should some such than that their them then there these they this those through under until upon very want were what when where which while will with within without would your yours task work worker workers brief plan project").split(" "));

/** The words that name a task's scope: lower-cased, four letters or more, without common words; a plural's "s" dropped. */
export function scopeTerms(...texts: (string | null | undefined)[]): Set<string> {
  const terms = new Set<string>();
  for (const text of texts) {
    for (const raw of (text ?? "").toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []) {
      const word = raw.replace(/-+$/, "");
      if (STOP.has(word)) continue;
      terms.add(word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);
    }
  }
  return terms;
}

function overlap(text: string, terms: ReadonlySet<string>): number {
  let hits = 0;
  for (const term of scopeTerms(text)) if (terms.has(term)) hits += 1;
  return hits;
}

const MIN_HITS = 2;
const MAX_SKILLS = 6;

/** A skill is asked for by name when its exact name appears in the task's own words. */
export function namedSkills(skills: readonly ProjectSkill[], texts: readonly (string | null | undefined)[]): Set<string> {
  const words = texts.filter(Boolean).join("\n").toLowerCase();
  return new Set(skills.filter((skill) => new RegExp(`(^|[^a-z0-9-])${skill.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9-])`).test(words)).map((skill) => skill.name));
}

/** The skills the lean brief lists: every one asked for by name, then the best matches by the task's words. */
export function selectSkills(skills: readonly ProjectSkill[], terms: ReadonlySet<string>, named: ReadonlySet<string>): ProjectSkill[] {
  const explicit = skills.filter((skill) => named.has(skill.name));
  const scored = skills.filter((skill) => !named.has(skill.name))
    .map((skill) => ({ skill, hits: overlap(`${skill.name.replace(/-/g, " ")} ${skill.description}`, terms) }))
    .filter((item) => item.hits >= MIN_HITS)
    .sort((a, b) => b.hits - a.hits || a.skill.name.localeCompare(b.skill.name))
    .slice(0, MAX_SKILLS)
    .map((item) => item.skill);
  return [...explicit, ...scored];
}

/** The memory-index notes every worker keeps, whatever the task: the verified fixes for recurring failures. */
const ALWAYS_NOTES = /notes-to-self\.md/;

export interface MemorySelection {
  text: string;
  /** Repo-relative paths of the notes it links to, checked at the launched revision. */
  references: string[];
  omitted: number;
}

/**
 * The memory index narrowed to the task: its headings and opening lines, the
 * notes-to-self line, and each note line that matches the task's words. A
 * link that doesn't exist in `repoPath` is left out rather than pointed at.
 */
export function selectMemory(index: string, memoryIndex: string, repoPath: string, terms: ReadonlySet<string>): MemorySelection {
  const lines = index.split("\n");
  const base = path.posix.dirname(memoryIndex.split(path.sep).join("/"));
  const kept: string[] = [];
  const references: string[] = [];
  let omitted = 0;
  let pendingHeading: string | null = null;
  let seenNote = false;
  for (const line of lines) {
    if (/^#{2,}\s/.test(line)) {
      pendingHeading = line;
      continue;
    }
    const note = /^\s*[-*]\s/.test(line);
    if (!note) {
      // The title and the opening paragraph say what the index is; later prose belongs to its section.
      if (!seenNote && !pendingHeading) kept.push(line);
      continue;
    }
    seenNote = true;
    const links = [...line.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1].split("#")[0]).filter((link) => link && !/^[a-z]+:/i.test(link));
    const paths = links.map((link) => path.posix.normalize(path.posix.join(base, link)));
    const wanted = ALWAYS_NOTES.test(line) || overlap(line, terms) >= MIN_HITS;
    if (!wanted || paths.some((file) => file.startsWith("..") || !existsSync(path.join(repoPath, file)))) {
      omitted += 1;
      continue;
    }
    if (pendingHeading) {
      if (kept.at(-1)?.trim()) kept.push("");
      kept.push(pendingHeading);
      pendingHeading = null;
    }
    kept.push(line);
    references.push(...paths);
  }
  while (kept.length && !kept.at(-1)?.trim()) kept.pop();
  if (omitted > 0) kept.push("", `${omitted} other note${omitted === 1 ? "" : "s"} in ${memoryIndex} ${omitted === 1 ? "doesn't" : "don't"} match this task's words; read the file when one of these doesn't cover what you need.`);
  return { text: kept.join("\n"), references: [...new Set(references)], omitted };
}

/** A restriction or dependency that binds every task of one request, in the operator's words. */
const CONSTRAINT = /\b(never|don['’]t|do not|doesn['’]t|must|mustn['’]t|shouldn['’]t|only|always|without|unless|avoid|keep|no one|nobody|not|none|depends?|dependent|blocked|wait(s|ing)? (for|on|until)|once|first|before|after)\b/i;
const WHOLE_UNDER = 1200;
const MAX_PASSAGES = ASK_CLIP;

export interface AskPassages {
  passages: string[];
  /** True when every passage was kept, so nothing is left to retrieve. */
  complete: boolean;
  chars: number;
}

/**
 * The verbatim passages of the operator's request that bear on this task:
 * every restriction or dependency (wherever it is, also past the 4,000th
 * character), then those that name the task's or its dependencies' words.
 * A short request is kept whole. Passages are paragraphs, in their order.
 */
export function askPassages(original: string, terms: ReadonlySet<string>): AskPassages {
  const text = original.trim();
  if (text.length <= WHOLE_UNDER) return { passages: [text], complete: true, chars: text.length };
  const paragraphs = text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  const rank = paragraphs.map((paragraph, at) => ({ at, paragraph, constraint: CONSTRAINT.test(paragraph), hits: overlap(paragraph, terms) }));
  const wanted = rank.filter((item) => item.constraint || item.hits >= MIN_HITS)
    .sort((a, b) => Number(b.constraint) - Number(a.constraint) || b.hits - a.hits || a.at - b.at);
  const chosen: typeof rank = [];
  let used = 0;
  for (const item of wanted) {
    if (used + item.paragraph.length > MAX_PASSAGES && chosen.length > 0) continue;
    chosen.push(item);
    used += item.paragraph.length;
  }
  chosen.sort((a, b) => a.at - b.at);
  return { passages: chosen.map((item) => item.paragraph), complete: chosen.length === paragraphs.length, chars: text.length };
}

// ---------------------------------------------------------------------------
// The whole choice.

/** What the lean brief carries instead of the current brief's full lists. */
export interface LeanScope {
  skills: ProjectSkill[];
  skillsTotal: number;
  memory: string | null;
  /** The request's passages, or null when the task has no request. */
  ask: (AskPassages & { retrieve: string }) | null;
  /** Earlier tasks this one waits on, one line each. */
  dependencies: string[];
  /** Other tasks from the same request, running beside this one, one line each. */
  siblings: string[];
  /** Repo-relative paths the brief points at, verified again at the launched revision. */
  references: string[];
}

export type ScopeChoice = { variant: "lean"; scope: LeanScope } | { variant: "current"; fallback: BriefFallback };

export interface ScopeInput {
  project: LoopProject;
  task: LoopTask;
  stateDir: string;
  env: NodeJS.ProcessEnv | undefined;
  skills: readonly ProjectSkill[];
  /** The whole memory index, unclipped, or null when there is none. */
  memoryIndex: string | null;
  /** The plan's title and outcome, part of the task's scope words. */
  planWords: string[];
}

const MIN_TERMS = 3;

function sameRequest(a: LoopTask, b: LoopTask): boolean {
  if (a.askOriginal && b.askOriginal) return a.askOriginal.sha === b.askOriginal.sha;
  return !!a.ask?.trim() && a.ask.trim() === b.ask?.trim();
}

/**
 * Lean, or the current brief and why. Reasons to fall back: the switch is off
 * (rollout and rollback), the task's scope is too thin to select by, or a
 * source the lean brief would rely on can't be read. The harness and the
 * references are checked again by the launcher once the worktree exists.
 */
export function chooseScope(input: ScopeInput): ScopeChoice {
  const { project, task } = input;
  if (!leanBriefOn(input.env)) return { variant: "current", fallback: "off" };
  let original: string | null = null;
  if (task.ask !== undefined) {
    try {
      original = readOriginalAsk(input.stateDir, project, task.id, null);
    } catch {
      return { variant: "current", fallback: "missing-source" };
    }
  }
  const dependencies = (task.dependsOn ?? []).map((id) => project.tasks.find((item) => item.id === id));
  if (dependencies.some((item) => !item)) return { variant: "current", fallback: "missing-source" };
  const own = [task.title, ...task.acceptance];
  const terms = scopeTerms(...own, ...input.planWords);
  if (task.acceptance.length === 0 || scopeTerms(...own).size < MIN_TERMS) return { variant: "current", fallback: "ambiguous-scope" };
  const depTerms = scopeTerms(...dependencies.flatMap((item) => [item!.title, ...item!.acceptance]));
  const named = namedSkills(input.skills, [...own, original]);
  const skills = selectSkills(input.skills, terms, named);
  const memory = input.memoryIndex === null ? null : selectMemory(input.memoryIndex, project.memoryIndex, project.repoPath, terms);
  const ask = original === null ? null : { ...askPassages(original, new Set([...terms, ...depTerms])), retrieve: `arcadia loop request ${project.slug} ${task.id}` };
  const siblings = project.tasks.filter((item) => item.id !== task.id && !item.withdrawn && item.planId === task.planId && sameRequest(item, task))
    .map((item) => `"${item.title}" (${item.status}), another worker's`);
  return {
    variant: "lean",
    scope: {
      skills,
      skillsTotal: input.skills.length,
      memory: memory?.text ?? null,
      ask,
      dependencies: dependencies.map((item) => {
        const links = [...new Set([...(item!.pendingMerges ?? []), ...item!.attempts.flatMap((attempt) => attempt.links)])];
        return `"${item!.title}" (${item!.status})${links.length ? `: ${links.join(", ")}` : ""}`;
      }),
      siblings,
      references: [...skills.map((skill) => `${SKILLS_DIR}/${skill.name}/SKILL.md`), ...(memory ? [project.memoryIndex, ...memory.references] : [])]
    }
  };
}

/** The references a launched revision lacks; empty when the lean brief may go out as written. */
export function missingReferences(cwd: string, references: readonly string[]): string[] {
  return references.filter((file) => !existsSync(path.join(cwd, file)));
}

/**
 * At launch, once the worker's folder exists at the revision it starts on: why
 * a task-scoped brief can't go out as written, or null. A resume never has one.
 */
export function launchFallback(request: { fallback?: { references: readonly string[] }; resume?: unknown }, harness: string, customCommand: boolean, cwd: string): BriefFallback | null {
  if (!request.fallback || request.resume) return null;
  if (customCommand || !LEAN_HARNESSES.has(harness)) return "unsupported-harness";
  return missingReferences(cwd, request.fallback.references).length > 0 ? "missing-reference" : null;
}
