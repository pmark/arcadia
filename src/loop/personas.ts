/**
 * Persona brief templates. Rowan coordinates: the loop itself plays Rowan's
 * dispatch role and hands each task to the persona it names. A persona is a
 * short brief, not an authority: it shapes how the worker approaches the task.
 * Roles follow docs/arcadia-semantics.md.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARTIFACTS_BRIEF } from "./artifacts.js";
import { listProjectSkills, skillsBrief, type ProjectSkill } from "./skills.js";
import { placesBrief } from "./places.js";
import { detectBrief, isDetectTask } from "./detectServices.js";
import { RELEASE_LIVE_CHECK, RELEASE_VERIFY_CHECK } from "./types.js";
import type { LoopPlan, LoopProject, LoopTask, PersonaId } from "./types.js";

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
}

/**
 * The whole brief a fresh worker starts with. Short on purpose: the worker
 * reads the repo and the memory index itself.
 */
export function buildPersonaBrief(input: BriefInput): string {
  const { project, plan, task } = input;
  const persona = PERSONAS[task.persona];
  const module = plan.moduleId ? project.modules.find((item) => item.id === plan.moduleId) : null;
  const memory = input.memoryIndex === undefined ? readMemoryIndex(project) : input.memoryIndex;
  const lines = [
    `You are ${persona.name}, the ${persona.role}, working for Rowan on project "${project.title}".`,
    persona.stance,
    persona.mutates && task.sourceId?.startsWith("pr-flow:")
      ? "You fix an existing pull request: work on its head as the criteria say, push only to its branch, never force, and open no new pull request. Put that pull request's URL in your outcome's links. Never merge or message anyone. Deploy or publish only when this task's criteria call for it: such a command waits for the operator's Allow on a card before it runs (or is refused when they can't be asked), so run it as written and report what it printed, or that it was refused."
      : persona.mutates
      ? "You may change code on a new branch and open one pull request. Put its URL in your outcome's links: tasks that depend on yours wait until it merges. Never merge or message anyone. Deploy or publish only when this task's criteria call for it: such a command waits for the operator's Allow on a card before it runs (or is refused when they can't be asked), so run it as written and report what it printed, or that it was refused."
      : "Do not change code or push. Report in words only.",
    "",
    "## You are a loop worker",
    "This brief is your whole assignment. The loop, acting for Rowan, owns the governance around it. Where the repository's AGENTS.md or CLAUDE.md tells a session to do any of the following, skip it:",
    "- resolve or take custody of a Plan or Action;",
    "- file or settle Agent Asks;",
    "- retitle sessions;",
    "- launch reviewers or helpers;",
    "- hand off.",
    "Everything else in those files still binds you: coding, testing, safety and secrecy rules.",
    "If your change only takes effect once it is deployed (a Worker's or server's config, a site, an app build) and deploying isn't in your criteria, say so in your outcome's summary: \"Merging doesn't deploy this; to ship it: <the exact deploy command and environment>\".",
    ...(persona.mutates ? [
      'If you run an approved deployment, report the release ID and separate evidence for the live revision and a post-deploy probe in report.checks. Use these exact criterion strings: "' + RELEASE_LIVE_CHECK + '" and "' + RELEASE_VERIFY_CHECK + '". Use no for an observed failure. Use partly or omit a check when its evidence is missing. A dry run or a command that was allowed is not evidence that it went live. For a production site, use the Live URL from project settings when present. If it is missing, report the stable production HTTPS address in report.liveUrl and include that same address in the successful post-deploy probe evidence. Use the public site, not a preview, control panel or temporary check URL.'
    ] : []),
    "Your commit identity is already set: GIT_AUTHOR_* and GIT_COMMITTER_* in your environment name the agent you are. Commit with them as they are; don't change Git config or set other names.",
    "Use your file-editing tools (Edit and Write in Claude Code) for changes that need more than a simple text substitution. Auto mode can approve a single sed substitution in regular files in your copy. General shell scripts need permission. Run one thing per command where you can.",
    "",
    `## Task: ${task.title}`,
    `Plan: ${plan.title}${module ? ` (module: ${module.title})` : ""}`,
    `Plan outcome: ${plan.outcome}`,
    ...((plan.acceptance ?? []).length > 0 ? [`The whole plan is done when: ${(plan.acceptance ?? []).join("; ")}`] : []),
    "",
    "Acceptance criteria (prove each one):",
    ...task.acceptance.map((line, index) => `${index + 1}. ${line}`),
    ""
  ];
  if (task.ask) {
    // Quoted as data: the operator's request explains the task, and the rules above still bind.
    lines.push("## What the operator asked, in their words", ...task.ask.split("\n").map((line) => `> ${line}`), "");
  }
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
  lines.push(...skillsBrief(input.skills === undefined ? listProjectSkills(project.repoPath) : input.skills, persona.mutates));
  lines.push(
    "## Project memory",
    memory ?? `No memory index yet at ${project.memoryIndex}. If you learn something a later worker needs, create it and add one line per note.`,
    "",
    ...(input.artifacts ? [ARTIFACTS_BRIEF, ""] : []),
    "## How to finish",
    "Before you say done, check your work fresh: re-read the files you changed and re-run each check now, not from memory. Compare the result with each acceptance criterion word by word: close is not met.",
    "End by writing exactly one JSON object on the last line of your output, with no code fence:",
    `{"kind":"done","summary":"…","links":["https://…"],"report":{"checks":[{"criterion":"<each acceptance criterion, as written>","met":"yes","evidence":"<what you ran or read, and what it showed>"}],"concerns":[],"deviations":[],"decisions":[],"deferred":[]${persona.mutates ? ',"skills":[]' : ""}}}`,
    "links are your outputs: the room shows them under the message that reports your work, and the Project's Library keeps them. List each pull request's URL, and each picture, recording or file you put in the workspace asset store as its asset:<project>/<key> ref.",
    "In report: met is yes, partly or no. concerns: any doubt about the finished work; never say a plain done while you have one. deviations: what you did differently from this task as written, and why. decisions: choices later work should know. deferred: things worth doing that are outside this task; each becomes a proposal. Leave a list empty when you have nothing for it. If your task bears on a line of the whole plan's done-when, check that line too, word for word as written.",
    ...(persona.mutates ? ["In report, skills: each project skill you created or updated, as {\"name\":\"<skill>\",\"action\":\"created\" or \"updated\",\"summary\":\"<what it now says, in a line>\"}."] : []),
    "or, when only the operator can decide something (including information you need that isn't in the repo or this brief: ask, don't guess):",
    "{\"kind\":\"needs-you\",\"summary\":\"…\",\"question\":\"…\",\"questionKey\":\"short-stable-key\",\"options\":[{\"id\":\"a\",\"label\":\"…\",\"consequence\":\"…\"}],\"recommended\":\"a\"}",
    "or, when you could not finish:",
    "{\"kind\":\"failed\",\"summary\":\"…\",\"retryable\":true,\"cause\":\"code\"}",
    "Before fixing or giving up, sort where the problem lives, as cause: code (the task is right and the work doesn't meet it yet), spec (the acceptance criteria are wrong or missing something), intent (the task asks for the wrong thing), or blocked (access, a missing tool or a broken service stops you; say what you tried and what would unblock it). Only code is retried by another worker; the others go to the operator.",
    `Attempt id: ${input.attemptId}`
  );
  return lines.join("\n");
}
