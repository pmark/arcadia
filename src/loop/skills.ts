/**
 * Self-written skills (after Hermes Agent's skill_manage and its background
 * skill review, github.com/NousResearch/hermes-agent).
 *
 * A project's skills are its procedural memory: "how to do this kind of task
 * here", beside docs/ (what is true). They live in the project repo at
 * .agents/skills/<name>/SKILL.md, which Codex reads, with a link at
 * .claude/skills/<name> for Claude Code. A worker that learned something a
 * later worker would need (a technique, a fix, an operator's correction, a
 * skill that proved wrong) updates the class-level skill that governs that
 * work, or creates one, in the same pull request. Unlike Hermes, nothing is
 * written outside a reviewed change: the skill merges with the code or not at all.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const SKILLS_DIR = ".agents/skills";
export const CLAUDE_SKILLS_DIR = ".claude/skills";
const MAX_LISTED = 30;
const MAX_DESCRIPTION = 200;

export interface ProjectSkill {
  name: string;
  description: string;
}

/** The project's own skills, by name and one-line description; empty when it has none or the folder can't be read. */
export function listProjectSkills(repoPath: string): ProjectSkill[] {
  // An older or hand-written project record may lack a repo path: no skills, rather than a brief that fails.
  if (typeof repoPath !== "string" || !repoPath) return [];
  const root = path.join(repoPath, SKILLS_DIR);
  if (!existsSync(root)) return [];
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => entry.name).filter((name) => /^[A-Za-z0-9]/.test(name)).sort(); // a hidden folder is not a skill
  } catch {
    return [];
  }
  const skills: ProjectSkill[] = [];
  for (const name of names) {
    const file = path.join(root, name, "SKILL.md");
    if (!existsSync(file)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    skills.push({ name, description: frontmatterDescription(text) });
  }
  return skills;
}

/**
 * The `description:` of a SKILL.md's front matter as one line, clipped; ""
 * when it has none. Folds a wrapped value or a YAML block (`>-`, `|`) into
 * one line.
 */
export function frontmatterDescription(text: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return "";
  const lines = match[1].split(/\r?\n/);
  const at = lines.findIndex((item) => /^description:/.test(item));
  if (at < 0) return "";
  const first = lines[at].replace(/^description:\s*/, "").trim();
  const more: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^\s+\S/.test(line)) break;
    more.push(line.trim());
  }
  const parts = /^[>|][+-]?$/.test(first) ? more : [first, ...more];
  const value = parts.join(" ").trim().replace(/^["']|["']$/g, "");
  return value.length > MAX_DESCRIPTION ? `${value.slice(0, MAX_DESCRIPTION - 1)}…` : value;
}

/**
 * The brief's skills section: the skills a worker can use, and (for a worker
 * that may change the repo) when and how to keep one. Short on purpose.
 */
export function skillsBrief(skills: ProjectSkill[], mayWrite: boolean, notMatched?: number): string[] {
  const listed = skills.slice(0, MAX_LISTED);
  // The task-scoped brief (briefScope.ts) lists only the skills its task's words match, and says how many others there are.
  const scoped = notMatched !== undefined;
  const lines = [
    "## Project skills",
    listed.length > 0
      ? `${scoped ? "The project's skills for this task" : "This project's skills"} (${SKILLS_DIR}/<name>/SKILL.md): read the one that covers your task before you start, and follow it.`
      : scoped && notMatched > 0 ? `None of this project's skills matches this task's words.` : `This project has no skills yet (${SKILLS_DIR}/).`,
    ...listed.map((skill) => `- ${skill.name}${skill.description ? `: ${skill.description}` : ""}`),
    ...(skills.length > listed.length ? [`- …and ${skills.length - listed.length} more in ${SKILLS_DIR}/`] : []),
    ...(scoped && notMatched > 0 ? [`${notMatched} other skill${notMatched === 1 ? "" : "s"} in ${SKILLS_DIR}/ ${notMatched === 1 ? "doesn't" : "don't"} match this task's words; list the folder if none of these covers it.`] : [])
  ];
  if (!mayWrite) return [...lines, ""];
  return [
    ...lines,
    "Keep a skill when this task taught you something the next worker would need: a technique, fix or workaround that took real effort, a correction from the operator, or a skill you used that turned out wrong or missing a step. A smooth task with nothing new needs none.",
    `- Prefer, in order: patch the skill you used; patch the skill that covers this kind of work; add a references/ file under it (by topic, never per task); only then create a new one. Name a new skill for the class of work (e.g. deploy-workers, app-store-listing), never for today's task, bug or PR.`,
    `- A new skill is ${SKILLS_DIR}/<name>/SKILL.md with front matter (name, and a one-line description of when to use it), plus a link ${CLAUDE_SKILLS_DIR}/<name> -> ../../${SKILLS_DIR}/<name> so every coding agent finds it.`,
    "- Write only what worked. Never write up failed attempts as a method, and never put secrets, keys, personal details or one-off state in a skill.",
    "- Commit it in your pull request with the rest of your work, and list it in your report's skills.",
    ""
  ];
}
