/**
 * Standing rules for eligible worker permission requests.
 *
 * After the operator accepts an offer, every later request of the same shape, from any worker in any Project, is answered
 * without a card. A shape keeps a command's program, its subcommand words and its flags exactly, and lets the other words
 * (files, patterns, numbers) vary, as long as each stays inside the worker's own copy. Only requests that read are offered
 * the button: nothing that deletes, writes outside the copy, runs other code, posts, goes live or touches keys or Arcadia's
 * own rules. Rules live in <loop state>/standing-allows.json and can be listed and removed (`arcadia loop allows`,
 * Settings); the classifier in plain.ts stays the reviewed source of routine reads, and rules are its feedback.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BROWSER_LOOK_SENTENCE, GITHUB_READ_SENTENCE, LOCAL_TOOLS, LOOK_SENTENCE, UNKNOWN_SENTENCE, WEB_SEARCH_SENTENCE, browserLook, insideWord, soundsDangerous, splitCommand, webSearch, type PlainAsk } from "./plain.js";
import { withFileLock, writeJsonAtomic } from "./store.js";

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
  /** Older rules always allow. */
  behavior?: "allow" | "deny";
  createdAt: string;
  /** Where the operator pressed it. */
  from: { project: string | null; cardId: string | null };
}

export type StandingShape = Pick<StandingRule, "tool" | "shape" | "ownRepo" | "label">;

interface StandingFile {
  rules: StandingRule[];
}

export interface StandingContext {
  /** The Project's own GitHub repository, owner/name. */
  repo?: string | null;
  /** The worker's own copy: a command that names another folder to run in never matches. */
  workspace?: string | null;
  /** Whether the worker's shell starts in its copy; relative words only stay inside when it does. */
  shellStartsInWorktree?: boolean;
}

/**
 * The only programs a rule may name: each reads, and none runs other code or writes through its words. An allowlist, so a
 * runner nobody thought of (uv run, go run, cargo, swift, …) is never offered. Write flags are refused per program below.
 */
const READERS = new Set([
  "cat", "head", "tail", "wc", "ls", "rg", "grep", "cut", "sort", "uniq", "tr", "nl", "diff", "cmp", "comm", "file", "stat", "du", "pwd",
  "basename", "dirname", "realpath", "readlink", "tree", "column", "fold", "paste", "expand", "od", "hexdump", "shasum", "md5", "true"
]);

/** Flags that write a file in an otherwise reading program (sort -o, uniq's second file is handled by the wildcard rule). */
const WRITE_FLAGS: Record<string, RegExp> = { sort: /^-[a-zA-Z]*o|^--output/, diff: /^--(to-file|from-file)/, tree: /^-[a-zA-Z]*o/, file: /^-[a-zA-Z]*C|^--compile/, shasum: /^-[a-zA-Z]*c|^--check/, md5: /^-[a-zA-Z]*c/ };

/** Flags that run another program, or write, in otherwise reading programs (rg --pre, --output, --fix …). */
const RUNS_OR_WRITES = /^--?(pre|pre-glob|exec|execdir|ok|delete|output|in-place|write|fix|config|eval|require|import|loader|hostname-bin)(=|$)/;

/** GitHub read tools: the only tools a rule may name. Local, browser, mail and clipboard tools never get one. */
const READ_TOOL = /^mcp__(codex_apps__github|github)__(get|fetch|search|list)_[a-z0-9_]+$/;

/** Words in a tool's input that could point past the Project's own repository. */
const ELSEWHERE = /\b(repo|org|user|owner):/i;

/** The rule a card would save for this request, or null when it can't be offered one. */
export function standingShape(tool: string, input: Record<string, unknown>, plain: Pick<PlainAsk, "sentence" | "tier"> | undefined, context: StandingContext = {}): StandingShape | null {
  if (!plain || plain.tier === "always-ask") return null;
  const browser = browserShape(tool, input, context);
  if (browser && plain.sentence.startsWith(BROWSER_LOOK_SENTENCE)) return browser;
  // Searching the web reads results and changes nothing: one rule covers every search, in either tool.
  if (webSearch(tool, input) && plain.sentence === WEB_SEARCH_SENTENCE) return { tool: "WebSearch", shape: [], ownRepo: false, label: "Web: search the web" };
  if (!(plain.sentence === UNKNOWN_SENTENCE || plain.sentence.startsWith(LOOK_SENTENCE) || plain.sentence.startsWith(GITHUB_READ_SENTENCE))) return null;
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command : "";
    const shape = commandShape(command);
    return shape && inOwnCopy(input, context) ? { tool, shape, ownRepo: false, label: shapeLabel(shape) } : null;
  }
  if (!READ_TOOL.test(tool) || LOCAL_TOOLS.test(tool) || soundsDangerous(tool.slice(tool.lastIndexOf("__") + 2).replace(/_/g, " "))) return null;
  if (!ownRepository(input, context)) return null;
  const name = tool.slice(tool.lastIndexOf("__") + 2).replace(/_/g, " ");
  return { tool, shape: [], ownRepo: true, label: `${toolFamily(tool)}: ${name} on the project's own repository` };
}

/** The first saved rule this request fits, or null. */
export function standingMatch(rules: readonly StandingRule[], tool: string, input: Record<string, unknown>, context: StandingContext = {}): StandingRule | null {
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command : "";
    const shape = commandShape(command);
    if (!shape || !inOwnCopy(input, context)) return null;
    return rules.find((rule) => rule.tool === "Bash" && fits(rule.shape, shape)) ?? null;
  }
  if (webSearch(tool, input)) return rules.find((item) => item.tool === "WebSearch") ?? null;
  const browser = browserShape(tool, input, context);
  if (browser) return rules.find((item) => item.tool === tool && JSON.stringify(item.shape) === JSON.stringify(browser.shape)) ?? null;
  const rule = rules.find((item) => item.tool === tool);
  if (!rule || !READ_TOOL.test(tool) || !ownRepository(input, context)) return null;
  return rule;
}

/**
 * The test browser (Chrome DevTools): a tool that only looks at its open tabs, by tool name. Nothing that clicks, types, runs a
 * script or opens a page ever gets one (a page on this computer's ports may be any service, in any Project); the operator's
 * own Chrome (claude-in-chrome) never does.
 */
function browserShape(tool: string, input: Record<string, unknown>, context: StandingContext): Omit<StandingRule, "id" | "createdAt" | "from"> | null {
  const name = tool.slice(tool.lastIndexOf("__") + 2).replace(/_/g, " ");
  return browserLook(tool, input, context.workspace) ? { tool, shape: [], ownRepo: false, label: `Browser: ${name} in its test browser` } : null;
}

/** A command's shape: per piece, the program, up to two subcommand words and every flag exactly; "*" for the rest. Null when unsafe. */
export function commandShape(command: string): string[][] | null {
  if (command.length === 0 || command.length > 2000 || soundsDangerous(command)) return null;
  const pieces = splitCommand(command);
  if (!pieces || pieces.length === 0 || pieces.length > 8) return null;
  const shape: string[][] = [];
  for (const words of pieces) {
    const [program, ...args] = words;
    if (program === undefined || !READERS.has(program)) return null;
    // uniq IN OUT writes OUT: one file at most.
    if (program === "uniq" && args.filter((word) => !word.startsWith("-")).length > 1) return null;
    const out = [program];
    let subcommands = 0;
    let open = true;
    for (const word of args) {
      if (word.startsWith("-") && word !== "-") {
        if (word.length > 80 || RUNS_OR_WRITES.test(word) || WRITE_FLAGS[program]?.test(word) || /[$`\\~]|\.\.|\//.test(word.replace(/^-+[A-Za-z]/, ""))) return null;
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

/**
 * Whether a tool's input names the Project's own repository and nothing else: a repository key equal to it (or an owner and
 * repo pair that make it), no other key that could name an owner, and no query qualifier that reaches elsewhere.
 */
function ownRepository(input: Record<string, unknown>, context: StandingContext): boolean {
  const own = context.repo?.toLowerCase();
  if (!own) return false;
  const owner = input.owner;
  let named = false;
  for (const [key, value] of Object.entries(input)) {
    if (value !== null && typeof value === "object") return false;
    if (typeof value !== "string") continue;
    if (/^(owner|org|organization|user|username)$/i.test(key)) continue;
    if (/repo/i.test(key)) {
      const full = value.includes("/") ? value : typeof owner === "string" ? `${owner}/${value}` : "";
      if (full.toLowerCase() !== own) return false;
      named = true;
    } else if (ELSEWHERE.test(value) || /:\/\/|github\.com\//i.test(value)) return false;
  }
  if (typeof owner === "string" && owner.toLowerCase() !== own.split("/")[0]) return false;
  for (const key of ["org", "organization", "user", "username"]) if (key in input) return false;
  return named;
}

/** A command runs in the worker's copy: its shell starts there, and any folder it names to run in is inside it. */
function inOwnCopy(input: Record<string, unknown>, context: StandingContext): boolean {
  for (const key of ["workdir", "cwd"]) {
    const folder = input[key];
    if (folder === undefined || folder === null) continue;
    if (typeof folder !== "string" || !context.workspace) return false;
    const relative = path.relative(path.resolve(context.workspace), path.resolve(context.workspace, folder));
    if (relative.startsWith("..") || path.isAbsolute(relative)) return false;
  }
  return context.shellStartsInWorktree === true || typeof input.workdir === "string" || typeof input.cwd === "string";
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
  return withFileLock(file(stateDir), () => {
    const rules = readStanding(stateDir);
    const same = rules.find((item) => item.tool === rule.tool && JSON.stringify(item.shape) === JSON.stringify(rule.shape));
    if (same) return same;
    const saved: StandingRule = { id: `allow_${crypto.randomBytes(5).toString("hex")}`, createdAt: at.toISOString(), ...rule };
    writeJsonAtomic(file(stateDir), { rules: [...rules, saved] } satisfies StandingFile);
    return saved;
  });
}

/** Removes a rule; false when there was none with that id. */
export function removeStanding(stateDir: string, id: string): boolean {
  return withFileLock(file(stateDir), () => {
    const rules = readStanding(stateDir);
    const kept = rules.filter((rule) => rule.id !== id);
    if (kept.length === rules.length) return false;
    writeJsonAtomic(file(stateDir), { rules: kept } satisfies StandingFile);
    return true;
  });
}
