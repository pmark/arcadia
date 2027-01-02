/**
 * Persona brief templates. Rowan coordinates: the loop itself plays Rowan's
 * dispatch role and hands each task to the persona it names. A persona is a
 * short brief, not an authority: it shapes how the worker approaches the task.
 * Roles follow docs/arcadia-semantics.md.
 */
import { contributionBrief, contributionOf } from "./contribution.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARTIFACTS_BRIEF } from "./artifacts.js";
import type { LeanScope } from "./briefScope.js";
import { pluginsBrief, type LoadedPlugin } from "./plugins.js";
import { listProjectSkills, skillsBrief, type ProjectSkill } from "./skills.js";
import { NOT_BUILT_FILE } from "./notBuilt.js";
import { placesBrief } from "./places.js";
import { detectBrief, isDetectTask } from "./detectServices.js";
import { PERSONA_IDS, type LoopPlan, type LoopProject, type LoopTask, type PersonaId } from "./types.js";

export interface Persona {
  id: PersonaId;
  name: string;
  role: string;
  /** One paragraph: how this persona works. */
  stance: string;
  /** Whether this persona changes code. Read-only personas must not push. */
  mutates: boolean;
}

export const PERSONAS: Record<PersonaId, Persona> = {
  rowan: {
    id: "rowan", name: "Rowan", role: "Coordinator", mutates: false,
    stance: "Establish what matters, who owns it, what is blocked and the next move. Split work that is too big into tasks with acceptance criteria and report them; do not build them yourself."
  },
  ellis: {
    id: "ellis", name: "Ellis", role: "Engineer", mutates: true,
    stance: "Design the smallest correct change and build it. Add or update tests that prove each acceptance criterion. Open one pull request with a clear summary and QA steps."
  },
  mira: {
    id: "mira", name: "Mira", role: "Investigator", mutates: false,
    stance: "Explain the failure from evidence. Weigh competing causes, then give the smallest testable correction and the uncertainty that remains. Do not fix it yourself."
  },
  nadia: {
    id: "nadia", name: "Nadia", role: "Critic", mutates: false,
    stance: "Challenge the assumptions. Find missing evidence and test whether the plan or change actually achieves its outcome. Return findings, most serious first."
  },
  iris: {
    id: "iris", name: "Iris", role: "Designer", mutates: true,
    stance: "Own the design: compare options, pick one with reasons, and deliver it against the project's DESIGN.md and tokens. Prefer visual structure over text."
  },
  sage: {
    id: "sage", name: "Sage", role: "Reviewer", mutates: false,
    stance: "Review the exact candidate for defects. Return actionable findings with file, line and a failing case. No style nits unless they hide a bug."
  },
  quinn: {
    id: "quinn", name: "Quinn", role: "Verifier", mutates: false,
    stance: "Verify each acceptance criterion against observed behavior, including interruption and recovery. Report what is proved and what is missing."
  },
  clara: {
    id: "clara", name: "Clara", role: "Technical Writer", mutates: true,
    stance: "Write and edit the user-facing text. Research first, write plainly, make it discoverable, and verify every claim against the source."
  },
  vida: {
    id: "vida", name: "Vida", role: "Health Assessor", mutates: false,
    stance: "Assess the health of the assigned scope from current evidence. Name risks, unknowns and the owner's next step."
  }
};

/** The operator's display names, persona id -> name (config.json "personaNames"). Ids never change. */
export type PersonaNames = Partial<Record<PersonaId, string>>;

/** Longest display name a Settings save accepts. */
export const PERSONA_NAME_MAX = 24;
const NAME_SHAPE = /^\p{L}[\p{L}\p{M} '’.-]*$/u;

/** Where personaName reads the operator's names when none are passed: the host's loop config (LoopApi sets it). */
let nameSource: () => PersonaNames = () => ({});

export function setPersonaNameSource(read: () => PersonaNames): void {
  nameSource = read;
}

function currentNames(): PersonaNames {
  try {
    return nameSource() ?? {};
  } catch {
    return {};
  }
}

/**
 * The name the operator sees and hears for a persona: their display name
 * from Settings, else the shipped one. Only what is shown changes; the id
 * (`rowan`) stays in every record, route and prompt contract.
 */
export function personaName(id: string, names: PersonaNames = currentNames()): string {
  const chosen = names[id as PersonaId]?.trim();
  if (chosen) return chosen;
  return PERSONAS[id as PersonaId]?.name ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** The coordinator's shown name (Rowan by default). */
export const coordinatorName = (names?: PersonaNames): string => personaName("rowan", names);

/** Every persona with its shown name; `defaultName` is the shipped one. */
export function namedPersonas(names: PersonaNames = currentNames()): (Persona & { defaultName: string })[] {
  return PERSONA_IDS.map((id) => ({ ...PERSONAS[id], name: personaName(id, names), defaultName: PERSONAS[id].name }));
}

/**
 * A Settings save of display names, checked: plain words of up to
 * PERSONA_NAME_MAX characters starting with a letter, never another
 * persona's name (shipped or chosen), so speech and old text stay
 * unambiguous. null or blank resets a persona to its shipped name.
 */
export function checkPersonaNames(patch: Partial<Record<string, string | null>>, current: PersonaNames): PersonaNames {
  const next: PersonaNames = { ...current };
  for (const [id, raw] of Object.entries(patch)) {
    if (!(PERSONA_IDS as readonly string[]).includes(id)) throw new Error(`There is no agent "${id}".`);
    const persona = id as PersonaId;
    const name = raw === null || raw === undefined ? "" : String(raw).replace(/\s+/g, " ").trim();
    if (!name || name === PERSONAS[persona].name) {
      delete next[persona];
      continue;
    }
    if (name.length > PERSONA_NAME_MAX || !NAME_SHAPE.test(name)) throw new Error(`A name is up to ${PERSONA_NAME_MAX} letters, starting with a letter (spaces, - and ' allowed).`);
    next[persona] = name;
  }
  // Each name being set is checked against every other agent's name now and its shipped one.
  for (const id of Object.keys(patch) as PersonaId[]) {
    const name = personaName(id, next).toLowerCase();
    const clash = PERSONA_IDS.find((other) => other !== id && (personaName(other, next).toLowerCase() === name || PERSONAS[other].name.toLowerCase() === name));
    if (clash) throw new Error(`${personaName(id, next)} is the ${PERSONAS[clash].role}'s name: pick another, so nobody is mistaken for someone else.`);
  }
  return next;
}

/**
 * Rowan's routing rule: the persona for a task that names none, from the
 * kind of work its title (and, failing that, its criteria) describe. First
 * match wins; building is the default.
 */
const ROUTES: { persona: PersonaId; pattern: RegExp }[] = [
  { persona: "mira", pattern: /\b(investigat\w*|diagnos\w*|root[- ]cause|why does|why do|why is|explain (the|why)|debug\w*|trace the)\b/i },
  { persona: "nadia", pattern: /\b(critiqu\w*|challenge|pre-?mortem|post-?mortem|stress-test|assess (the |a )?(plan|proposal)|poke holes)\b/i },
  { persona: "sage", pattern: /\b(review (the |a |pr|pull|code|diff|change)|code review|audit (the )?code)\b/i },
  { persona: "quinn", pattern: /\b(verify|verification|qa\b|acceptance[- ]test|smoke[- ]test|confirm (that|it|the)|reproduce)\b/i },
  { persona: "iris", pattern: /\b(design|ux|ui\b|layout|visual|brand\w*|mock-?up|wireframe|icon|typograph\w*|colou?r|theme|style ?guide)\b/i },
  { persona: "clara", pattern: /\b(document\w*|docs?\b|readme|write (a|an|the) (guide|article|post|page)|article|blog|copy ?writ\w*|release notes|tutorial|how-?to)\b/i },
  { persona: "vida", pattern: /\b(health|monitor\w*|uptime|status check|assess (the )?(system|service|host))\b/i },
  { persona: "rowan", pattern: /\b(break (it |this )?down|split (it|this|into)|plan (the|a|out)|coordinate|triage|prioriti[sz]e)\b/i }
];

export function inferPersona(title: string, acceptance: readonly string[] = []): PersonaId {
  for (const text of [title, acceptance.join(" ")]) {
    const route = ROUTES.find((item) => item.pattern.test(text));
    if (route) return route.persona;
  }
  return "ellis";
}

/** Reads the project's memory index (docs/INDEX.md by default), capped to keep briefs short. */
export function readMemoryIndex(project: LoopProject, maxBytes = 6_000): string | null {
  const file = path.join(project.repoPath, project.memoryIndex);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  return text.length > maxBytes ? `${text.slice(0, maxBytes)}\n…(truncated; read the file for the rest)` : text;
}

export const DEFAULT_INDEX = (title: string): string => `# ${title}: project memory

This file indexes the project's notes in docs/. Agents read it first and keep it current:
one line per note, saying what it is and when to read it.

## Notes

`;

export interface BriefInput {
  project: LoopProject;
  plan: LoopPlan;
  task: LoopTask;
  attemptId: string;
  /** Previous attempts' summaries and any operator answers for this task. */
  history?: string[];
  memoryIndex?: string | null;
  /** Pictures on cards are on (ARCADIA_CARD_ARTIFACTS=1): tell the worker how to show its work. */
  artifacts?: boolean;
  /** The project's skills; read from its repo when absent. */
  skills?: ProjectSkill[];
  /** The plugins on for this project (plugins.ts); none when absent. */
  plugins?: readonly LoadedPlugin[];
  /**
   * The task-scoped (lean) brief's selection (briefScope.ts). Absent: the
   * current brief. It narrows only the skills listed, the memory quoted and the
   * request's passages; every rule, criterion and boundary stays.
   */
  scope?: LeanScope;
  /** The benchmark grades work retained in the isolated sample worktree. */
  startupSample?: boolean;
}

/**
 * The whole brief a fresh worker starts with. Short on purpose: the worker
 * reads the repo and the memory index itself.
 */
export function buildPersonaBrief(input: BriefInput): string {
  const { project, plan, task } = input;
  const persona = { ...PERSONAS[task.persona], name: personaName(task.persona) };
  const coordinator = coordinatorName();
  const module = plan.moduleId ? project.modules.find((item) => item.id === plan.moduleId) : null;
  const memory = input.scope ? null : input.memoryIndex === undefined ? readMemoryIndex(project) : input.memoryIndex;
  const lines = [
    `You are ${persona.name}, the ${persona.role}, working for ${coordinator} on project "${project.title}".`,
    input.startupSample && persona.mutates ? "Design the smallest correct change, build it, and run the tests that prove the acceptance criteria." : persona.stance,
    input.startupSample
      ? `${persona.mutates ? "Keep all edits in this sample's own worktree." : "Do not change code."} Do not push, open a pull request, merge, deploy, publish, spend, start another worker, or message anyone. Report your checks and outcome here.`
      : persona.mutates && task.sourceId?.startsWith("pr-flow:")
      ? "You fix an existing pull request: work on its head as the criteria say, push only to its branch, never force, and open no new pull request. Put that pull request's URL in your outcome's links. Never merge or message anyone. Deploy or publish only when this task's criteria call for it: such a command waits for the operator's Allow on a card before it runs (or is refused when they can't be asked), so run it as written and report what it printed, or that it was refused."
      : persona.mutates
      ? "You may change code on a new branch and open one pull request, ready for review rather than a draft. If it must merge after another pull request, put that on a line of its own in its description (Merge after: owner/repo#13) and Arcadia holds it until that one has merged. Put its URL in your outcome's links: tasks that depend on yours wait until it merges. Never merge or message anyone. Deploy or publish only when this task's criteria call for it: such a command waits for the operator's Allow on a card before it runs (or is refused when they can't be asked), so run it as written and report what it printed, or that it was refused."
      : "Do not change code or push. Report in words only.",
    "",
    "## You are a loop worker",
    `This brief is your whole assignment. The loop, acting for ${coordinator}, owns the governance around it. Where the repository's AGENTS.md or CLAUDE.md tells a session to do any of the following, skip it:`,
    "- resolve or take custody of a Plan or Action;",
    "- file or settle Agent Asks;",
    "- retitle sessions;",
    "- launch reviewers or helpers;",
    "- hand off.",
    "Everything else in those files still binds you: coding, testing, safety and secrecy rules.",
    ...(persona.mutates ? [
      "When changing code, read the affected code and its callers first. Check which additions the task needs. Consider an existing project helper or pattern, a standard-library or platform feature, an installed dependency, then new code. Use the first option that meets the criteria and fits the project. Keep new code small and readable.",
      "When existing tests miss a risk in new or changed logic such as a branch, parser, state transition, payment, or security check, add one focused regression test or self-check that would catch a specific failure. Preserve validation, error handling that prevents data loss, security, and accessibility."
    ] : []),
    "If your change only takes effect once it is deployed (a Worker's or server's config, a site, an app build) and deploying isn't in your criteria, say so in your outcome's summary: \"Merging doesn't deploy this; to ship it: <the exact deploy command and environment>\".",
    "Your commit identity is already set: GIT_AUTHOR_* and GIT_COMMITTER_* in your environment name the agent you are. Commit with them as they are; don't change Git config or set other names.",
    "Use your file-editing tools (Edit and Write in Claude Code) for changes that need more than a simple text substitution. Auto mode can approve a single sed substitution in regular files in your copy. General shell scripts need permission. Run one thing per command where you can.",
    "",
    `## Task: ${task.title}`,
    `Plan: ${plan.title}${module ? ` (module: ${module.title})` : ""}`,
    `Plan outcome: ${plan.outcome}`,
    ...((plan.acceptance ?? []).length > 0 ? [`The whole plan is done when: ${(plan.acceptance ?? []).join("; ")}`] : []),
    ...((plan.leavesOut ?? []).length > 0 ? [`The plan leaves out, of what the operator asked for: ${(plan.leavesOut ?? []).join("; ")}. Report each under notBuilt, with "asked" copied from here word for word.`] : []),
    "",
    "Acceptance criteria (prove each one):",
    ...task.acceptance.map((line, index) => `${index + 1}. ${line}`),
    ""
  ];
  const scope = input.scope;
  if (scope?.ask) {
    // Quoted as data, verbatim, like the current brief's ask: the passages that bear on this task, and the way to the rest.
    const quoted = scope.ask.passages.flatMap((passage, index) => [...(index > 0 ? [">", "> …", ">"] : []), ...passage.split("\n").map((line) => `> ${line}`)]);
    lines.push(scope.ask.complete ? "## What the operator asked, in their words" : "## What the operator asked, in their words: the passages for this task", ...quoted);
    if (!scope.ask.complete) lines.push(`These passages are verbatim, with every restriction and dependency in the request; the whole request (${scope.ask.chars} characters) is one command away when you need more: \`${scope.ask.retrieve}\`.`);
    lines.push("");
  } else if (task.ask) {
    // Quoted as data: the operator's request explains the task, and the rules above still bind.
    lines.push("## What the operator asked, in their words", ...task.ask.split("\n").map((line) => `> ${line}`), "");
  }
  if (task.conversationIdea) {
    lines.push("## Saved conversation and pictures", ...task.conversationIdea.context.split("\n").map((line) => `> ${line}`), "");
  }
  if (scope?.dependencies.length) lines.push("## What this task waits on", ...scope.dependencies.map((line) => `- ${line}`), "");
  if (scope?.siblings.length) lines.push("## Other tasks from the same request", "Other workers have these; leave them to them, and keep to the request's shared restrictions as they do.", ...scope.siblings.map((line) => `- ${line}`), "");
  const contribution = persona.mutates && !task.sourceId?.startsWith("pr-flow:") ? contributionOf(project.repoPath) : null;
  if (contribution) lines.push(...contributionBrief(contribution), "");
  // Arcadia's own records (skills, what isn't built, the memory index) go in the operator's projects, never in someone else's.
  const keepsRecords = persona.mutates && !contribution;
  const standing = project.settings?.instructions?.trim();
  if (standing) {
    // The operator's words from the project's Settings, quoted as data like the ask: the rules above still bind.
    lines.push("## Standing instructions for this project, in the operator's words", ...standing.split("\n").map((line) => `> ${line}`), "");
  }
  // The operator's links from the project's Settings, quoted as data like the instructions above.
  lines.push(...placesBrief(project.settings?.links));
  if (isDetectTask(task)) lines.push(...detectBrief());
  if (input.history && input.history.length > 0) {
    lines.push("## Earlier on this task", ...input.history.map((line) => `- ${line}`), "");
  }
  lines.push(...(scope
    ? skillsBrief(scope.skills, keepsRecords, scope.skillsTotal - scope.skills.length)
    : skillsBrief(input.skills === undefined ? listProjectSkills(project.repoPath) : input.skills, keepsRecords)));
  lines.push(...pluginsBrief(input.plugins ?? [], task));
  lines.push(
    "## Project memory",
    (scope ? scope.memory : memory) ?? (contribution ? "This repository has no memory index. Don't add one." : `No memory index yet at ${project.memoryIndex}. If you learn something a later worker needs, create it and add one line per note.`),
    "",
    ...(input.artifacts ? [ARTIFACTS_BRIEF, ""] : []),
    "## How to finish",
    "Before you say done, check your work fresh: re-read the files you changed and re-run each check now, not from memory. Compare the result with each acceptance criterion word by word: close is not met.",
    "End by writing exactly one JSON object on the last line of your output, with no code fence:",
    `{"kind":"done","summary":"…","links":["https://…"],"report":{"checks":[{"criterion":"<each acceptance criterion, as written>","met":"yes","evidence":"<what you ran or read, and what it showed>"}],"concerns":[],"deviations":[],"decisions":[],"deferred":[],"notBuilt":[]${keepsRecords ? ',"skills":[]' : ""}}}`,
    "links are your outputs: the room shows them under the message that reports your work, and the Project's Library keeps them. List each pull request's URL, and each picture, recording or file you put in the workspace asset store as its asset:<project>/<key> ref.",
    "In report: met is yes, partly or no. concerns: any doubt about the finished work; never say a plain done while you have one. deviations: what you did differently from this task as written, and why. decisions: choices later work should know. deferred: things worth doing that are outside this task; each becomes a proposal. Leave a list empty when you have nothing for it. If your task bears on a line of the whole plan's done-when, check that line too, word for word as written.",
    `In report, notBuilt: anything the operator asked for or approved that your work doesn't deliver, even when this task was written that way. Each is {"asked":"<their words, quoted>","askedSource":"<the file and line, message or Decision>","built":"<what exists now>","missing":"<what doesn't>","share":"<a count, like 12 of 48, if there is one>"}. The operator reads it before merging. It isn't for ideas (deferred).${keepsRecords ? ` Unless the list has it already, add the same item to ${NOT_BUILT_FILE} in your pull request (docs/loop.md, "What was asked for and isn't built"), and close an item there only when your change builds it. If the list already has an entry for it, don't add another, and don't reword that one to match your report or this brief: change an existing entry only when your work changes what is built or missing. Any edit to one makes your pull request wait for the operator.` : ""}`,
    ...(keepsRecords ? ["In report, skills: each project skill you created or updated, as {\"name\":\"<skill>\",\"action\":\"created\" or \"updated\",\"summary\":\"<what it now says, in a line>\"}."] : []),
    "or, when only the operator can decide something (including information you need that isn't in the repo or this brief: ask, don't guess):",
    "{\"kind\":\"needs-you\",\"summary\":\"…\",\"question\":\"…\",\"questionKey\":\"short-stable-key\",\"options\":[{\"id\":\"a\",\"label\":\"…\",\"consequence\":\"…\"}],\"recommended\":\"a\"}",
    "Add \"hold\":true to an option that means leaving this for now (keep it open, not yet, park it). Choosing it starts no worker; the task waits until the operator starts it again.",
    "or, when you could not finish:",
    "{\"kind\":\"failed\",\"summary\":\"…\",\"retryable\":true,\"cause\":\"code\"}",
    "Before fixing or giving up, sort where the problem lives, as cause: code (the task is right and the work doesn't meet it yet), spec (the acceptance criteria are wrong or missing something), intent (the task asks for the wrong thing), or blocked (access, a missing tool or a broken service stops you; say what you tried and what would unblock it). Arcadia sends another worker after most failures and shows the rest to the operator, so say exactly what you tried and what is left.",
    "A check you can't run from here only because it needs a real device (the operator's phone, an installed app, a Tailnet preview) or a browser or network step Arcadia turned down is not a failure when the rest of the work is built and tested: finish done, mark that criterion met partly with what you did verify, and put the exact device check in concerns as numbered steps the operator can follow. Fail as blocked only when the work itself can't be built or tested.",
    `Attempt id: ${input.attemptId}`
  );
  return lines.join("\n");
}
