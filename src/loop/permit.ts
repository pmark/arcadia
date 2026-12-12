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
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
export const DEFAULT_PERMIT_WAIT_MINUTES = 240;
/** ARCADIA_WORKER_ASKS=0 turns asking off: workers are refused quietly, as before. */
export const WORKER_ASKS_ENV = "ARCADIA_WORKER_ASKS";

export interface PermitAsk {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  at: string;
  /** The card raised for it, once the loop has raised one. */
  cardId: string | null;
  /** The answer, once there is one (from the operator, or the server's own timeout). */
  answer: PermitAnswer | null;
}

export interface PermitAnswer {
  behavior: "allow" | "deny";
  /** Allow the same kind of call for the rest of this worker's run without asking again. */
  always?: boolean;
  message?: string;
  by: "operator" | "arcadia" | "timeout";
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
 * Writes <run folder>/mcp.json for one worker and returns the extra Claude
 * Code flags that route its permission prompts to the server. Empty when the
 * server script can't be found, so a worker still starts (and is refused
 * quietly, as before).
 */
export function permitFlags(runDir: string, env: NodeJS.ProcessEnv = process.env, nodePath: string = process.execPath): string[] {
  const server = permitServerPath();
  if (!server || !workerAsksEnabled(env)) return [];
  const asks = asksDirOf(runDir);
  mkdirSync(asks, { recursive: true });
  const serverEnv: Record<string, string> = { [PERMIT_DIR_ENV]: asks };
  const wait = env[PERMIT_WAIT_ENV];
  if (wait && /^\d{1,4}$/.test(wait)) serverEnv[PERMIT_WAIT_ENV] = wait;
  const config = { mcpServers: { [PERMIT_SERVER_NAME]: { type: "stdio", command: nodePath, args: [server], env: serverEnv } } };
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
    asks.push({ id, tool: question.tool, input, at: typeof question.at === "string" ? question.at : "", cardId, answer: readAnswer(asksDir, id) });
  }
  return asks.sort((a, b) => a.at.localeCompare(b.at));
}

function readAnswer(asksDir: string, id: string): PermitAnswer | null {
  const value = readJson(path.join(asksDir, `${id}.answer.json`));
  if (!value || (value.behavior !== "allow" && value.behavior !== "deny")) return null;
  const by = value.by === "operator" || value.by === "timeout" ? value.by : "arcadia";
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
  if (existsSync(file)) return false;
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(answer)}\n`, "utf8");
  renameSync(temp, file);
  return true;
}

/** The ask, in plain words for a card: what the worker wants to do. */
export function describeAsk(tool: string, input: Record<string, unknown>): { action: string; detail: string } {
  const text = (key: string) => (typeof input[key] === "string" ? (input[key]) : "");
  if (tool === "Bash") {
    const command = text("command").trim();
    const why = text("description").trim();
    return { action: `run ${firstWord(command) || "a command"}`, detail: [`\`${clip(command, 300)}\``, why].filter(Boolean).join("\n\n") };
  }
  if (tool === "WebFetch") return { action: `open ${hostOf(text("url")) || "a web page"}`, detail: clip(text("url"), 300) };
  if (tool === "WebSearch") return { action: "search the web", detail: clip(text("query"), 300) };
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") {
    return { action: `change ${path.basename(text("file_path") || text("notebook_path")) || "a file"}`, detail: clip(text("file_path") || text("notebook_path"), 300) };
  }
  if (tool === "Read") return { action: `read ${path.basename(text("file_path")) || "a file"}`, detail: clip(text("file_path"), 300) };
  return { action: `use ${tool}`, detail: clip(JSON.stringify(input), 300) };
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

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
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
  const { action } = describeAsk(tool, input);
  const options = [{ id: "allow", label: "Allow once", consequence: `The worker may ${action} this once, then carries on.` }];
  if (alwaysScope(tool, input)) {
    options.push({ id: "always", label: "Allow for this run", consequence: `The worker may ${action} again without asking until it finishes.` });
  }
  options.push({ id: "deny", label: "Don't allow", consequence: "The worker is told no and finishes without it, or asks you on a card." });
  return options;
}

/** Mirrors scopeOf in scripts/loop-permit-server.mjs: what an "always" answer covers, or null. */
export function alwaysScope(tool: string, input: Record<string, unknown>): string | null {
  if (tool === "Bash") {
    const command = typeof input.command === "string" ? input.command : "";
    const word = command.split(/\s+/).filter(Boolean).find((item) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item)) ?? "";
    if (!word || /[;&|`$<>(){}]/.test(command)) return null;
    return `Bash:${word}`;
  }
  if (tool === "WebFetch") {
    try {
      return `WebFetch:${new URL(typeof input.url === "string" ? input.url : "").host}`;
    } catch {
      return null;
    }
  }
  if (tool === "WebSearch") return "WebSearch";
  return null;
}

/** The answer a card's option gives the worker. */
export function answerForOption(optionId: string | null, note: string | null): PermitAnswer {
  if (optionId === "allow" || optionId === "always") return { behavior: "allow", ...(optionId === "always" ? { always: true } : {}), by: "operator" };
  const message = note
    ? `The operator said no: ${note}`
    : "The operator said no. Don't try this again; finish without it, or end with a needs-you outcome if the task can't be done without it.";
  return { behavior: "deny", message, by: "operator" };
}
