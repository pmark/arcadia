/**
 * Workers ask before they act. A worker runs Claude Code in print mode, which
 * can't show a permission prompt, so anything outside its allow list used to
 * fail quietly. With this, Claude Code hands the prompt to a small MCP server
 * (scripts/loop-permit-server.mjs) that writes the question into the worker's
 * run folder and waits. The loop turns each waiting question into a needs-you
 * card, and the operator's answer goes back to the worker, which carries on.
 *
 * Files, all in <run folder>/asks/:
 *   <id>.json          the question: { id, tool, input, at }, written by the server
 *   <id>.card          the card raised for it, written by the loop
 *   <id>.answer.json   the answer: { behavior, always?, message?, by }, written by
 *                      the loop, or by the server when nobody answered in time
 *
 * Only the operator's answer allows anything. Deny rules (DEFAULT_WORKER_DENY)
 * are checked by Claude Code before it asks, so no card can allow a merge or a
 * force push.
 */
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The MCP tool Claude Code calls instead of prompting: mcp__<server>__<tool>. */
export const PERMIT_SERVER_NAME = "arcadia";
export const PERMIT_TOOL = `mcp__${PERMIT_SERVER_NAME}__ask`;
/** Env var the server reads for its asks folder. */
export const PERMIT_DIR_ENV = "ARCADIA_PERMIT_DIR";
/** Env var for how long a question waits for the operator before the server says no. */
export const PERMIT_WAIT_ENV = "ARCADIA_PERMIT_WAIT_MINUTES";
/** Default wait: long enough for a phone ping to be seen, short of the 360-minute run backstop. */
export const DEFAULT_PERMIT_WAIT_MINUTES = 30;

/** How long a question waits for the operator before it counts as a no, in minutes. */
export function permitWaitMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const wait = env[PERMIT_WAIT_ENV];
  return wait && /^\d{1,4}$/.test(wait) && Number.parseInt(wait, 10) > 0 ? Number.parseInt(wait, 10) : DEFAULT_PERMIT_WAIT_MINUTES;
}
/** ARCADIA_WORKER_ASKS=0 turns asking off: workers are refused quietly, as before. */
export const WORKER_ASKS_ENV = "ARCADIA_WORKER_ASKS";

/** ARCADIA_WORKER_AUTO=0 turns auto mode off for every project, whatever its own setting. */
export const WORKER_AUTO_ENV = "ARCADIA_WORKER_AUTO";

/** True when routine worker requests are approved without a card (LoopProjectSettings.autoMode). */
export function workerAutoMode(settings: { autoMode?: boolean } | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WORKER_AUTO_ENV] !== "0" && settings?.autoMode !== false;
}

export interface PermitAsk {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  at: string;
  /** The card raised for it, once the loop has raised one. */
  cardId: string | null;
  /** The process waiting for the answer (the permit server or the guard hook), when it said. */
  pid?: number;
  /** The answer, once there is one (from the operator, or the server's own timeout). */
  answer: PermitAnswer | null;
}

export interface PermitAnswer {
  behavior: "allow" | "deny";
  /** Allow the same kind of call for the rest of this worker's run without asking again. */
  always?: boolean;
  message?: string;
  /** "auto": Arcadia's auto mode approved it with no card (tick.ts serviceAsks). */
  by: "operator" | "arcadia" | "timeout" | "auto";
}

export function workerAsksEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WORKER_ASKS_ENV] !== "0";
}

/** The server script, from the source tree (tsx) or the built dist/ tree; null when neither is there. */
export function permitServerPath(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, "..", "..", "scripts", "loop-permit-server.mjs"), path.join(here, "..", "scripts", "loop-permit-server.mjs")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function asksDirOf(runDir: string): string {
  return path.join(runDir, "asks");
}

/**
 * How long Claude Code waits on one `ask` call, in ms: the server's own wait
 * plus ten minutes, so the server always answers first (no answer in time is
 * a no the worker can act on). The server is silent while the operator
 * decides, and Claude Code aborts a silent stdio tool call after 30 minutes
 * unless the server's "timeout" is longer: it raises that idle limit and the
 * call's total limit together. Without it, a card unanswered for 30 minutes
 * was dropped and its command never ran.
 */
export function permitCallTimeoutMs(wait: string | undefined): number {
  return (permitWaitMinutes({ [PERMIT_WAIT_ENV]: wait }) + 10) * 60_000;
}

/**
 * Writes <run folder>/mcp.json for one worker and returns the extra Claude
 * Code flags that route its permission prompts to the server. Empty when the
 * server script can't be found, so a worker still starts (and is refused
 * quietly, as before).
 */
export function permitFlags(runDir: string, env: NodeJS.ProcessEnv = process.env, nodePath: string = process.execPath, deadline: Date | null = null): string[] {
  const server = permitServerPath();
  if (!server || !workerAsksEnabled(env)) return [];
  const asks = asksDirOf(runDir);
  mkdirSync(asks, { recursive: true });
  const serverEnv: Record<string, string> = { [PERMIT_DIR_ENV]: asks };
  const wait = env[PERMIT_WAIT_ENV];
  if (wait && /^\d{1,4}$/.test(wait)) serverEnv[PERMIT_WAIT_ENV] = wait;
  // A question never outlives the run's backstop: it is a no by then, not a killed worker.
  if (deadline) serverEnv.ARCADIA_PERMIT_DEADLINE = deadline.toISOString();
  const config = { mcpServers: { [PERMIT_SERVER_NAME]: { type: "stdio", command: nodePath, args: [server], env: serverEnv, timeout: permitCallTimeoutMs(wait) } } };
  const file = path.join(runDir, "mcp.json");
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return ["--mcp-config", file, "--permission-prompt-tool", PERMIT_TOOL];
}

const ASK_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Every question in an asks folder, oldest first. */
export function readAsks(asksDir: string): PermitAsk[] {
  if (!existsSync(asksDir)) return [];
  const asks: PermitAsk[] = [];
  for (const name of readdirSync(asksDir)) {
    const match = /^(.+)\.json$/.exec(name);
    if (!match || name.endsWith(".answer.json") || !ASK_ID.test(match[1])) continue;
    const id = match[1];
    const question = readJson(path.join(asksDir, name));
    if (!question || typeof question.tool !== "string") continue;
    const input = typeof question.input === "object" && question.input !== null && !Array.isArray(question.input) ? question.input as Record<string, unknown> : {};
    const cardFile = path.join(asksDir, `${id}.card`);
    const cardId = existsSync(cardFile) ? readFileSync(cardFile, "utf8").trim() || null : null;
    const pid = typeof question.pid === "number" && Number.isSafeInteger(question.pid) && question.pid > 1 ? question.pid : undefined;
    asks.push({ id, tool: question.tool, input, at: typeof question.at === "string" ? question.at : "", cardId, answer: readAnswer(asksDir, id), ...(pid ? { pid } : {}) });
  }
  return asks.sort((a, b) => a.at.localeCompare(b.at));
}

function readAnswer(asksDir: string, id: string): PermitAnswer | null {
  const value = readJson(path.join(asksDir, `${id}.answer.json`));
  if (!value || (value.behavior !== "allow" && value.behavior !== "deny")) return null;
  const by = value.by === "operator" || value.by === "timeout" || value.by === "auto" ? value.by : "arcadia";
  return { behavior: value.behavior, ...(value.always === true ? { always: true } : {}), ...(typeof value.message === "string" ? { message: value.message } : {}), by };
}

export function recordAskCard(asksDir: string, id: string, cardId: string): void {
  if (!ASK_ID.test(id)) throw new Error(`Bad ask id ${id}.`);
  writeFileSync(path.join(asksDir, `${id}.card`), `${cardId}\n`, "utf8");
}

/** Writes an answer once (atomically); a second answer is ignored. True when this call wrote it. */
export function writeAskAnswer(asksDir: string, id: string, answer: PermitAnswer): boolean {
  if (!ASK_ID.test(id)) throw new Error(`Bad ask id ${id}.`);
  const file = path.join(asksDir, `${id}.answer.json`);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(answer)}\n`, "utf8");
  try {
    // link() refuses to replace a file: of the loop and the server's timeout, the first answer wins.
    linkSync(temp, file);
    return true;
  } catch {
    return false;
  } finally {
    rmSync(temp, { force: true });
  }
}

/** How much of a request a card shows. A longer one can only be refused (askOptions). */
export const ASK_DETAIL_MAX = 3000;

/**
 * The ask, for a card: what the worker wants to do, the request in full, and
 * whether it fit. Everything the worker wrote goes inside a code block, and
 * the one-line action keeps only plain characters, so a worker can't write
 * text on the card that reads as Arcadia's own.
 */
export function describeAsk(tool: string, input: Record<string, unknown>, quoteProse = true): { action: string; detail: string; complete: boolean } {
  const text = (key: string) => (typeof input[key] === "string" ? (input[key]) : "");
  const shown = (value: string) => ({ detail: fenced(value.length > ASK_DETAIL_MAX ? `${value.slice(0, ASK_DETAIL_MAX)}…` : value), complete: value.length <= ASK_DETAIL_MAX });
  if (tool === "Bash") {
    const command = text("command");
    const { detail, complete } = shown(quoteProse ? shownCommand(command) : command);
    const why = text("description").trim().slice(0, 300);
    // A chained command is named as one, so the headline never hides its later parts behind the first word;
    // it still names the programs it starts, so two different chained asks don't read alike.
    const action = SHELL_SYNTAX.test(command) ? shellAction(command) : `run ${plain(firstWord(command)) || "a command"}`;
    return { action, detail: [detail, why ? `Its stated reason:\n\n${fenced(why)}` : ""].filter(Boolean).join("\n\n"), complete };
  }
  if (tool === "WebFetch") return { action: `open ${plain(hostOf(text("url"))) || "a web page"}`, ...shown(text("url")) };
  if (tool === "WebSearch") return { action: "search the web", ...shown(text("query")) };
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") {
    const file = text("file_path") || text("notebook_path");
    return { action: `change ${plain(path.basename(file)) || "a file"}`, ...shown(`${file}\n\n${JSON.stringify(input, null, 2)}`) };
  }
  if (tool === "Read") return { action: `read ${plain(path.basename(text("file_path"))) || "a file"}`, ...shown(text("file_path")) };
  return { action: `use ${plain(tool) || "a tool"}`, ...shown(JSON.stringify(quoteProse ? shownInput(tool, input) : input, null, 2)) };
}

/** Tools whose long text is pull request prose (title and description), not instructions. */
const PULL_REQUEST_TEXT_TOOLS = new Set(["mcp__codex_apps__github__create_pull_request", "mcp__codex_apps__github__update_pull_request"]);

/** How much of a pull request's description a card quotes before it says how much more there is. */
export const PR_BODY_SHOWN = 1200;

/**
 * The request as a card shows it. A pull request's description is prose the
 * builder wrote for reviewers: a long one is quoted in part, with how much is
 * left, so a routine "open a pull request" isn't refused for being too long to
 * show. Every other field, and every other tool, is shown exactly. Only
 * Arcadia's own auto mode may approve such a request: a card never offers a
 * yes to text it shows in part (askOptions measures the whole request).
 */
export function shownInput(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  if (!PULL_REQUEST_TEXT_TOOLS.has(tool) || typeof input.body !== "string" || input.body.length <= PR_BODY_SHOWN) return input;
  const rest = input.body.length - PR_BODY_SHOWN;
  return { ...input, body: `${input.body.slice(0, PR_BODY_SHOWN)}… [${rest} more characters of pull request description]` };
}

/**
 * "gh pr create" or "gh pr edit" as a card shows it: like the app's own tool above, a long description is quoted in part.
 * Auto mode still reads the whole command before it says yes, and a card can only refuse it.
 */
export function shownCommand(command: string): string {
  if (command.length <= ASK_DETAIL_MAX || command.length > 65_536 || !/^\s*gh pr (create|edit) /.test(command)) return command;
  return `${command.slice(0, PR_BODY_SHOWN)}… [${command.length - PR_BODY_SHOWN} more characters of this pull request command]`;
}

/** Only characters that can't format: letters, digits and . _ - @ + / (at most 60). */
function plain(value: string): string {
  return value.replace(/[^A-Za-z0-9._@+/-]/g, "").slice(0, 60);
}

/** A command as a code block whose fence can't be closed from inside it. */
function fenced(value: string): string {
  const longest = Math.max(2, ...[...value.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${value}\n${fence}`;
}

/**
 * "run a shell command (git, npx …)": the first word of each part split at
 * ; & | and newlines, in order, at most three. A label only; the card shows
 * the command in full.
 */
function shellAction(raw: string): string {
  // A here-document's body is data, not commands; "2>&1" and "&>" are redirections, not separators.
  const command = (/<<-?\s*['"]?[A-Za-z_]/.test(raw) ? raw.split(/\r?\n/)[0] : raw).replace(/\d*[<>]&\d*-?|&>>?/g, " ");
  const parts = command.split(/[;&|\n\r]+/).map((part) => plain(firstWord(part.replace(/^(?:[\s({!]+|(?:do|then|else|elif|if|while|until|time)\s+)+/, "")))).filter(Boolean);
  const names = [...new Set(parts.filter((name) => !SHELL_WORDS.has(name) && !/^\d+$/.test(name)))];
  if (names.length === 0) return "run a shell command";
  const shown = names.slice(0, 3).join(", ");
  return `run a shell command (${shown}${names.length > 3 ? " …" : ""})`;
}

/** Shell grammar, not programs: left out of a chained command's label. */
const SHELL_WORDS = new Set(["for", "in", "do", "done", "while", "until", "if", "then", "else", "elif", "fi", "case", "esac", "time", "!"]);

/** Same tool and same input: a worker asking again for what it already has a card for. */
export function sameAsk(a: Pick<PermitAsk, "tool" | "input">, b: Pick<PermitAsk, "tool" | "input">): boolean {
  return a.tool === b.tool && stableJson(a.input) === stableJson(b.input);
}

/** The same thing asked for again, however the worker describes it: for a shell command, its text and folder alone. */
export function sameRequest(a: Pick<PermitAsk, "tool" | "input">, b: Pick<PermitAsk, "tool" | "input">): boolean {
  if (a.tool !== "Bash" || b.tool !== "Bash") return sameAsk(a, b);
  const folder = (input: Record<string, unknown>) => input.workdir ?? input.cwd;
  return a.input.command === b.input.command && folder(a.input) === folder(b.input);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function firstWord(command: string): string {
  // Skip leading VAR=value assignments so "FOO=1 curl ..." reads as curl.
  const words = command.split(/\s+/).filter(Boolean);
  const word = words.find((item) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item)) ?? "";
  return word.replace(/[^A-Za-z0-9._/@+-]/g, "").slice(0, 60);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The card options for a question; "always" only where it can be scoped (a command's first word, a web host). */
export function askOptions(tool: string, input: Record<string, unknown>): { id: string; label: string; consequence: string }[] {
  const { action, complete } = describeAsk(tool, input, false);
  const deny = { id: "deny", label: "Don't allow", consequence: "The worker is told no and finishes without it, or asks you on a card." };
  // Never ask for a yes to something the card can't show in full.
  if (!complete) return [deny, { id: "deny-long", label: "Don't allow (too long to show)", consequence: "The worker is told the request was too long to review; it finishes without it." }];
  const options = [{ id: "allow", label: "Allow once", consequence: `The worker may ${action} this once, then carries on.` }];
  const scope = alwaysScope(tool, input);
  if (scope) {
    const covers = scope.startsWith("Bash=") ? "run this exact command again" : scope.startsWith("WebFetch:") ? `open any page on ${plain(scope.slice(9))}` : "search the web again";
    options.push({ id: "always", label: "Allow for this run", consequence: `The worker may ${covers} without asking until it finishes.` });
  }
  options.push(deny);
  return options;
}

/** Shell syntax that chains, substitutes or redirects: such a command's card is headed "run a shell command". */
const SHELL_SYNTAX = /[;&|`$<>(){}\\\n\r*?!~'"]/;

/** Mirrors scopeOf in scripts/loop-permit-server.mjs: what an "always" answer covers, or null. A command is covered only exactly. */
export function alwaysScope(tool: string, input: Record<string, unknown>): string | null {
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command.trim() : "";
    return command ? `Bash=${command}` : null;
  }
  if (tool === "WebFetch") {
    try {
      const url = new URL(typeof input.url === "string" ? input.url : "");
      return url.protocol === "https:" ? `WebFetch:${url.host}` : null;
    } catch {
      return null;
    }
  }
  if (tool === "WebSearch") return "WebSearch";
  return null;
}

/** Whether a permission card's option lets the worker go ahead. */
export const allowsRequest = (optionId: string | null): boolean => optionId === "allow" || optionId === "always" || optionId === "standing";

/** The answer a card's option gives the worker. */
export function answerForOption(optionId: string | null, note: string | null): PermitAnswer {
  if (allowsRequest(optionId)) return { behavior: "allow", ...(optionId === "always" ? { always: true } : {}), by: "operator" };
  if (optionId === "deny-long") return { behavior: "deny", message: "The request was too long for the operator to review on a card. Don't retry it; find a shorter way, or finish without it.", by: "operator" };
  const message = note
    ? `The operator said no: ${note}`
    : "The operator said no. Don't try this again; finish without it, or end with a needs-you outcome if the task can't be done without it.";
  return { behavior: "deny", message, by: "operator" };
}
