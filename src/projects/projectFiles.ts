import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";

import { discoverDocs } from "../docs/discover.js";
import { localDateStamp } from "../utils/time.js";

/**
 * The files every Arcadia Project owns itself, which the shared AGENTS.md
 * region tells an agent to read before it starts.
 *
 * The Way's own text (AGENTS.md, CONSTITUTION.md, the guidance library) is
 * copied from Arcadia and kept in step with it. These are different: each one
 * is started once, when it is missing, and belongs to the Project from then
 * on. Delivering the first kind without the second is how a Project came to
 * carry rules pointing at files it never had, and how an agent that followed
 * them stopped before its first edit.
 */
export const PROJECT_DOCUMENT = "PROJECT.md";
export const NOTES_FILE = "docs/notes-to-self.md";
export const CONTEXT_FILES = [".arcadia/AGENT_CONTEXT_POLICY.md", ".arcadia/repo-context.md", ".arcadia/context-policy.json"] as const;

/** Who a repository is: what PROJECT.md must say and nothing may guess. */
export interface ProjectIdentity {
  slug: string;
  name: string;
  /** What the Project is for, in the operator's words, or null when nobody wrote it down. */
  goal?: string | null;
}

/** The Project-owned files this repository doesn't have yet, in reading order. Writes nothing. */
export function missingProjectFiles(repoPath: string): string[] {
  return [PROJECT_DOCUMENT, ...CONTEXT_FILES, NOTES_FILE].filter((file) => {
    if (present(path.join(repoPath, file))) return false;
    // A project document is known by its frontmatter, so one filed elsewhere still counts.
    return file !== PROJECT_DOCUMENT || !declaresProject(repoPath);
  });
}

function declaresProject(repoPath: string): boolean {
  return existsSync(repoPath) && discoverDocs(repoPath).docs.some((doc) => doc.type === "project");
}

/** A broken link is still there: it is the Project's to repair, never written through. */
function present(target: string): boolean {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * PROJECT.md for a Project that has no Plan yet.
 *
 * It names no Plan or Action, because there is none and a generator must not
 * invent one. It says so in words, so an agent reads a settled state instead
 * of a missing pointer.
 */
export function renderStarterProjectDocument(identity: ProjectIdentity): string {
  const goal = identity.goal?.trim().replace(/\s+/g, " ") || `Not written down yet. Ask the operator what ${identity.name} is for, then replace this line.`;
  const frontmatter = stringifyYaml(
    { arcadia: "v1", type: "project", slug: identity.slug, name: identity.name, status: "active", goal, updated: localDateStamp() },
    { lineWidth: 0 }
  ).trimEnd();
  return [
    "---",
    frontmatter,
    "---",
    "",
    `# ${identity.name}`,
    "",
    "## Mission",
    "",
    goal,
    "",
    "## Current work",
    "",
    "No Arcadia Plan is active here, so this file names no `active_plan` or",
    "`current_action`. That is a normal state, not a blocker. Work the operator",
    "asked for directly goes ahead under",
    "`docs/agent-guidance/operator-directed-work.md`, with every approval gate",
    "unchanged. Never invent a Plan or an Action to get started.",
    "",
    "Arcadia started this file once. It is now this Project's own: nothing",
    "regenerates it.",
    ""
  ].join("\n");
}

/** An empty Notes To Self, with just enough to say how to use it. */
export function renderStarterNotes(): string {
  return [
    "# Notes To Self",
    "",
    "Answers to things agents here keep working out again. Search before you dig:",
    "",
    "```sh",
    'grep -n -i -A8 "keys:.*<word>" docs/notes-to-self.md',
    "```",
    "",
    "If something took more than two failed tries to learn, add it in the same",
    "change: a question as the heading, a `keys:` line of words to search for, then",
    "at most five lines with the exact command and one gotcha. Correct an entry you",
    "find wrong. Keep at most 25 entries; fixing the cause beats writing a note.",
    "",
    "No entries yet.",
    ""
  ].join("\n");
}
