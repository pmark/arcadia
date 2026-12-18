/**
 * Standing allows: "Always allow requests like this" on a permission card.
 *
 * The operator answers one card, and every later request of the same shape, from any worker in any Project, is allowed
 * without a card. A shape keeps a command's program, its subcommand words and its flags exactly, and lets the other words
 * (files, patterns, numbers) vary, as long as each stays inside the worker's own copy. Only requests that read are offered
 * the button: nothing that deletes, writes outside the copy, runs other code, posts, goes live or touches keys or Arcadia's
 * own rules. Rules live in <loop state>/standing-allows.json and can be listed and removed (`arcadia loop allows`,
 * Settings); the classifier in plain.ts stays the reviewed source of routine reads, and rules are its feedback.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GITHUB_READ_SENTENCE, LOCAL_TOOLS, LOOK_SENTENCE, UNKNOWN_SENTENCE, insideWord, soundsDangerous, splitCommand, type PlainAsk } from "./plain.js";
import { writeJsonAtomic } from "./store.js";

export const STANDING_FILE = "standing-allows.json";
export const STANDING_OPTION = "standing";
const ANY = "*";

export interface StandingRule {
  id: string;
  /** "Bash", or the tool's name. */
  tool: string;
  /** Bash: each piece's words, with "*" for one or more words inside the copy. Tools: []. */
  shape: string[][];
  /** Tools: the request must name the Project's own repository wherever it names one. */
  ownRepo: boolean;
  /** What the operator was shown, in plain words. */
  label: string;
  createdAt: string;
  /** Where the operator pressed it. */
  from: { project: string | null; cardId: string | null };
}

interface StandingFile {
  rules: StandingRule[];
}

export interface StandingContext {
  /** The Project's own GitHub repository, owner/name. */
  repo?: string | null;
}

/** Programs whose words can run code, write, delete, reach out or change Arcadia, whatever their flags: never a rule. */
const NEVER = new Set([
  "sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "python", "python2", "python3", "node", "deno", "bun", "perl", "ruby", "php", "lua", "osascript",
  "eval", "exec", "source", ".", "xargs", "env", "sudo", "su", "doas", "nohup", "timeout", "watch", "time", "nice", "command", "builtin", "parallel",
  "npx", "pnpm", "npm", "yarn", "make", "tsx", "ts-node", "awk", "gawk", "nawk", "sed", "find", "fd", "tee", "cp", "mv", "rm", "ln", "install", "dd", "touch", "mkdir",
  "curl", "wget", "ssh", "scp", "rsync", "nc", "ncat", "open", "git", "gh", "docker", "kubectl", "jq", "yq", "vim", "vi", "emacs", "nano", "code",
  "crontab", "launchctl", "kill", "pkill", "killall", "chmod", "chown", "security", "arcadia", "claude", "codex", "opencode", "defaults", "sqlite3", "psql", "mysql"
]);

/** Flags that run another program, or write, in otherwise reading programs (rg --pre, --output, --fix …). */
const RUNS_OR_WRITES = /^--?(pre|pre-glob|exec|execdir|ok|delete|output|in-place|write|fix|config|eval|require|import|loader|hostname-bin)(=|$)/;

/** Read verbs a tool's own name must start with to be offered a rule. */
const READ_TOOL = /__(get|fetch|search|list|read|view|find)_[a-z0-9_]+$/;

/** Words in a tool's input that could point past the Project's own repository. */
const ELSEWHERE = /\b(repo|org|user|owner):/i;

/** The rule a card would save for this request, or null when it can't be offered one. */
export function standingShape(tool: string, input: Record<string, unknown>, plain: Pick<PlainAsk, "sentence" | "tier"> | undefined, context: StandingContext = {}): Omit<StandingRule, "id" | "createdAt" | "from"> | null {
  if (!plain || plain.tier === "always-ask") return null;
  if (!(plain.sentence === UNKNOWN_SENTENCE || plain.sentence.startsWith(LOOK_SENTENCE) || plain.sentence.startsWith(GITHUB_READ_SENTENCE))) return null;
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command : "";
    const shape = commandShape(command);
    return shape ? { tool, shape, ownRepo: false, label: shapeLabel(shape) } : null;
  }
  if (!READ_TOOL.test(tool) || LOCAL_TOOLS.test(tool) || soundsDangerous(tool.slice(tool.lastIndexOf("__") + 2).replace(/_/g, " "))) return null;
  const repo = repoWords(input);
  if (repo === null) return null;
  if (repo.length > 0 && !(context.repo && repo.every((name) => name.toLowerCase() === context.repo!.toLowerCase()))) return null;
  const name = tool.slice(tool.lastIndexOf("__") + 2).replace(/_/g, " ");
  return { tool, shape: [], ownRepo: true, label: `${toolFamily(tool)}: ${name}${repo.length > 0 ? " on the project's own repository" : ""}` };
}

/** The first saved rule this request fits, or null. */
export function standingMatch(rules: readonly StandingRule[], tool: string, input: Record<string, unknown>, context: StandingContext = {}): StandingRule | null {
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command : "";
    const shape = commandShape(command);
    if (!shape) return null;
    return rules.find((rule) => rule.tool === "Bash" && fits(rule.shape, shape)) ?? null;
  }
  const rule = rules.find((item) => item.tool === tool);
  if (!rule) return null;
  const repo = repoWords(input);
  if (repo === null) return null;
  if (repo.length > 0 && !(context.repo && repo.every((name) => name.toLowerCase() === context.repo!.toLowerCase()))) return null;
  return rule;
}

/** A command's shape: per piece, the program, up to two subcommand words and every flag exactly; "*" for the rest. Null when unsafe. */
export function commandShape(command: string): string[][] | null {
  if (command.length === 0 || command.length > 2000 || soundsDangerous(command)) return null;
  const pieces = splitCommand(command);
  if (!pieces || pieces.length === 0 || pieces.length > 8) return null;
  const shape: string[][] = [];
  for (const words of pieces) {
    const [program, ...args] = words;
    if (program === undefined || !/^[a-z][\w.+-]{0,40}$/.test(program) || NEVER.has(program)) return null;
    const out = [program];
    let subcommands = 0;
    let open = true;
    for (const word of args) {
      if (word.startsWith("-") && word !== "-") {
        if (word.length > 80 || RUNS_OR_WRITES.test(word) || (word.includes("=") && /[$`\\~]|^\/|\.\./.test(word.slice(word.indexOf("=") + 1)))) return null;
        out.push(word);
        open = false;
        continue;
      }
      if (open && subcommands < 2 && /^[a-z][a-z0-9-]{0,30}$/.test(word)) {
        out.push(word);
        subcommands += 1;
        continue;
      }
      open = false;
      if (!insideWord(word)) return null;
      if (out.at(-1) !== ANY) out.push(ANY);
    }
    shape.push(out);
  }
  return shape;
}

/** Whether a request's shape is the saved one. "*" stands for one or more words, so a shape is compared word for word. */
function fits(saved: string[][], seen: string[][]): boolean {
  return saved.length === seen.length && saved.every((piece, index) => piece.length === seen[index].length && piece.every((word, at) => word === seen[index][at]));
}

/** Every repository a tool's input names (keys with "repo" in them), or null when one points elsewhere in another way. */
function repoWords(input: Record<string, unknown>): string[] | null {
  const repos: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") {
      if (/repo/i.test(key)) repos.push(value);
      else if (ELSEWHERE.test(value)) return null;
    } else if (value !== null && typeof value === "object") return null;
  }
  return repos;
}

function toolFamily(tool: string): string {
  if (tool.includes("github")) return "GitHub";
  const parts = tool.split("__");
  return parts.length > 2 ? parts[1].replace(/_/g, " ") : tool;
}

export function shapeLabel(shape: string[][]): string {
  return shape.map((piece) => piece.map((word) => (word === ANY ? "<files or words in its copy>" : word)).join(" ")).join(", then ");
}

function file(stateDir: string): string {
  return path.join(stateDir, STANDING_FILE);
}

export function readStanding(stateDir: string): StandingRule[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(file(stateDir), "utf8")) as Partial<StandingFile>;
    return Array.isArray(parsed.rules) ? parsed.rules.filter((rule) => rule && typeof rule.id === "string" && typeof rule.tool === "string" && Array.isArray(rule.shape)) : [];
  } catch {
    return [];
  }
}

/** Saves a rule (or returns the same one already saved). */
export function addStanding(stateDir: string, rule: Omit<StandingRule, "id" | "createdAt">, at: Date = new Date()): StandingRule {
  const rules = readStanding(stateDir);
  const same = rules.find((item) => item.tool === rule.tool && JSON.stringify(item.shape) === JSON.stringify(rule.shape));
  if (same) return same;
  const saved: StandingRule = { id: `allow_${crypto.randomBytes(5).toString("hex")}`, createdAt: at.toISOString(), ...rule };
  writeJsonAtomic(file(stateDir), { rules: [...rules, saved] } satisfies StandingFile);
  return saved;
}

/** Removes a rule; false when there was none with that id. */
export function removeStanding(stateDir: string, id: string): boolean {
  const rules = readStanding(stateDir);
  const kept = rules.filter((rule) => rule.id !== id);
  if (kept.length === rules.length) return false;
  writeJsonAtomic(file(stateDir), { rules: kept } satisfies StandingFile);
  return true;
}
