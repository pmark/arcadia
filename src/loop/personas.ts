/**
 * Persona brief templates. Rowan coordinates: the loop itself plays Rowan's
 * dispatch role and hands each task to the persona it names. A persona is a
 * short brief, not an authority: it shapes how the worker approaches the task.
 * Roles follow docs/arcadia-semantics.md.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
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
    persona.mutates
      ? "You may change code on a new branch and open one pull request. Never merge, deploy or message anyone."
      : "Do not change code or push. Report in words only.",
    "",
    `## Task: ${task.title}`,
    `Plan: ${plan.title}${module ? ` (module: ${module.title})` : ""}`,
    `Plan outcome: ${plan.outcome}`,
    "",
    "Acceptance criteria (prove each one):",
    ...task.acceptance.map((line, index) => `${index + 1}. ${line}`),
    ""
  ];
  if (input.history && input.history.length > 0) {
    lines.push("## Earlier on this task", ...input.history.map((line) => `- ${line}`), "");
  }
  lines.push(
    "## Project memory",
    memory ?? `No memory index yet at ${project.memoryIndex}. If you learn something a later worker needs, create it and add one line per note.`,
    "",
    "## How to finish",
    "End by writing exactly one JSON object on the last line of your output, with no code fence:",
    "{\"kind\":\"done\",\"summary\":\"…\",\"links\":[\"https://…\"]}",
    "or, when only the operator can decide something:",
    "{\"kind\":\"needs-you\",\"summary\":\"…\",\"question\":\"…\",\"questionKey\":\"short-stable-key\",\"options\":[{\"id\":\"a\",\"label\":\"…\",\"consequence\":\"…\"}],\"recommended\":\"a\"}",
    "or, when you could not finish:",
    "{\"kind\":\"failed\",\"summary\":\"…\",\"retryable\":true}",
    `Attempt id: ${input.attemptId}`
  );
  return lines.join("\n");
}
