import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BUNDLED_MODEL_TIERS } from "../../codingAgents/modelTiers.js";
import { notesDirOf, notesHookPath, toolLogOf, workerNotesEnabled } from "../notes.js";
import { parseWorkerOutcome } from "../outcome.js";
import { asksDirOf, permitWaitMinutes, workerAsksEnabled } from "../permit.js";
import { guardHookPath } from "./codex.js";
import { saysUsageLimit } from "./limits.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "./policy.js";
import { CHECKLIST_LIMIT, EntryBuilder, itemText } from "./transcript.js";
import type { ChecklistItem } from "./transcript.js";
import type { HarnessAdapter, HarnessLaunchContext } from "./types.js";

const SESSION_ID = /^ses_[a-zA-Z0-9]+$/;
const MIN_VERSION = [1, 19, 3] as const;
export const OPENCODE_MIN_VERSION = MIN_VERSION.join(".");
const GUARD_READY = "opencode-guard-ready";
const TRANSCRIPTS = "arcadia-worker-sessions";
const MODEL = BUNDLED_MODEL_TIERS.tiers.standard.opencode!.model;

function dataHome(env: NodeJS.ProcessEnv): string {
  return path.resolve(env.XDG_DATA_HOME || path.join(env.HOME || homedir(), ".local", "share"));
}

/** OpenCode applies these layers after inline config. Arcadia cannot override managed settings. */
function managedConfig(env: NodeJS.ProcessEnv): boolean {
  const systemDir = process.platform === "darwin" ? "/Library/Application Support/opencode"
    : process.platform === "win32" ? path.join(env.ProgramData || "C:\\ProgramData", "opencode") : "/etc/opencode";
  for (const dir of [systemDir, env.OPENCODE_TEST_MANAGED_CONFIG_DIR]) {
    if (dir && ["opencode.json", "opencode.jsonc"].some((file) => existsSync(path.join(dir, file)))) return true;
  }
  if (process.platform !== "darwin") return false;
  const preferences = "/Library/Managed Preferences";
  const plist = "ai.opencode.managed.plist";
  try {
    return [path.join(preferences, plist), path.join(preferences, userInfo().username, plist)].some(existsSync);
  } catch {
    return true;
  }
}

/** Native well-known auth entries can add remote plugins even before inline config is applied. */
function authConfigProblem(env: NodeJS.ProcessEnv, data: string): string | null {
  let auth: Record<string, { type?: string } | null>;
  try {
    const source = env.OPENCODE_AUTH_CONTENT || readFileSync(path.join(data, "opencode", "auth.json"), "utf8");
    auth = JSON.parse(source) as typeof auth;
    if (!auth || typeof auth !== "object" || Array.isArray(auth)) throw new Error();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    return "Arcadia couldn't verify OpenCode's local auth configuration for remote plugins.";
  }
  if (Object.values(auth).some((entry) => entry?.type === "wellknown")) {
    return "OpenCode's well-known auth can load remote plugins, so Arcadia refused to start the worker.";
  }
  return null;
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

// OpenCode v1 loads this local plugin through its native configuration.
// Native config cannot grant tool access or select a provider by itself.
function pluginSource(options: {
  guard: string; notes: string | null; policy: string; ready: string; cwd: string;
  transcripts: string; notesDir: string | null; toolLog: string; shellEnv: Record<string, string>;
}): string {
  return `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { guard } from ${JSON.stringify(pathToFileURL(options.guard).href)};
${options.notes ? `import { hookOutput, takeArcadiaNotes, takeNotes, toolLogLine } from ${JSON.stringify(pathToFileURL(options.notes).href)};` : ""}
const options = ${JSON.stringify(options)};
const tools = {
  bash: "Bash", read: "Read", glob: "Glob", grep: "Grep", edit: "Edit",
  write: "Write", apply_patch: "apply_patch", todowrite: "TodoWrite", webfetch: "WebFetch"
};
const validSession = /^ses_[a-zA-Z0-9]+$/;
const record = (id, event) => {
  if (validSession.test(id)) appendFileSync(path.join(options.transcripts, id + ".jsonl"),
    JSON.stringify({ ...event, sessionID: id, timestamp: Date.now() }) + "\\n", { mode: 0o600 });
};
const inputOf = (args) => ({ ...args, file_path: args.filePath, patch: args.patchText });
const pendingNote = () => options.notesDir && hookOutput("PostToolUse", takeNotes(options.notesDir), takeArcadiaNotes(options.notesDir))?.hookSpecificOutput.additionalContext;
export default async () => {
  const policy = JSON.parse(readFileSync(options.policy, "utf8"));
  for (const key of ["allow", "ask", "deny"]) {
    if (!Array.isArray(policy[key]) || !policy[key].every((rule) => typeof rule === "string")) {
      throw new Error("Arcadia's OpenCode worker policy is unreadable.");
    }
  }
  return {
    config: async (config) => {
      writeFileSync(options.ready, "ready\\n", { mode: 0o600 });
      config.permission = { "*": "deny", ...Object.fromEntries(Object.keys(tools).map((tool) => [tool, "allow"])), external_directory: "deny" };
      config.enabled_providers = ["opencode-go"];
    },
    "tool.execute.before": async ({ tool }, output) => {
      if (!Object.hasOwn(tools, tool)) throw new Error("This tool is disabled for Arcadia's OpenCode workers.");
      const result = await guard(policy, {
        tool_name: tools[tool], tool_input: inputOf(output.args), cwd: options.cwd
      });
      if (result) throw new Error(result.hookSpecificOutput.permissionDecisionReason);
    },
    "shell.env": async (_input, output) => { Object.assign(output.env, options.shellEnv); },
    "experimental.chat.system.transform": async (_input, output) => {
      const note = pendingNote();
      if (note) output.system.push(note);
    },
    "tool.execute.after": async ({ tool, args }, output) => {
      if (options.notes) appendFileSync(options.toolLog, toolLogLine({ tool_name: tools[tool], tool_input: inputOf(args ?? {}) }));
      const note = pendingNote();
      if (note) output.output += "\\n\\n" + note;
    },
    "chat.message": async (input, output) => {
      const text = output.parts.filter((part) => part.type === "text" && !part.synthetic).map((part) => part.text).join("\\n");
      record(input.sessionID, { type: "prompt", text });
    },
    event: async ({ event }) => {
      if (event.type !== "message.part.updated") return;
      const part = event.properties.part;
      if (part.type === "text" && part.time?.end && !part.synthetic) record(part.sessionID, { type: "text", part });
      if (part.type === "tool" && ["completed", "error"].includes(part.state.status)) record(part.sessionID, { type: "tool_use", part });
    }
  };
};
`;
}

type Event = {
  type?: string;
  timestamp?: number;
  sessionID?: string;
  text?: string;
  error?: { data?: { message?: string } };
  part?: {
    id?: string;
    text?: string;
    tool?: string;
    callID?: string;
    state?: { input?: Record<string, unknown>; status?: string; output?: string; error?: string };
  };
};

function events(text: string): Event[] {
  return text.split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line) as Event | null;
      return event && typeof event.type === "string" ? [event] : [];
    } catch {
      return [];
    }
  });
}

function setup(context: HarnessLaunchContext) {
  const guard = guardHookPath();
  if (!guard) return { argv: [], guard: false, asks: false, notes: false };
  if (managedConfig(context.env)) throw new Error("OpenCode has managed configuration that may override the worker guard.");
  if (context.choice?.model && context.choice.model !== MODEL) throw new Error("OpenCode workers use Arcadia's standard OpenCode Go model.");
  const data = dataHome(context.env);
  const authProblem = authConfigProblem(context.env, data);
  if (authProblem) throw new Error(authProblem);
  const transcripts = path.join(data, "opencode", TRANSCRIPTS);
  const config = path.join(context.runDir, "opencode-config");
  const plugin = path.join(config, "worker.mjs");
  const policy = path.join(context.runDir, "guard.json");
  const asksDir = workerAsksEnabled(context.env) ? asksDirOf(context.runDir) : null;
  const notes = notesHookPath();
  const notesDir = notes && workerNotesEnabled(context.env) ? notesDirOf(context.runDir) : null;
  for (const dir of [config, transcripts, asksDir, notesDir]) if (dir) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const shellEnv = {
    HOME: context.env.HOME || homedir(),
    XDG_CONFIG_HOME: context.env.XDG_CONFIG_HOME || path.join(context.env.HOME || homedir(), ".config"),
    XDG_CACHE_HOME: context.env.XDG_CACHE_HOME || path.join(context.env.HOME || homedir(), ".cache")
  };
  writeFileSync(policy, JSON.stringify({
    allow: context.scheduled ? SCHEDULED_WORKER_READS : [...DEFAULT_WORKER_ALLOW, ...context.allowTools],
    deny: DEFAULT_WORKER_DENY, ask: DEFAULT_WORKER_ASK, asksDir,
    alwaysFile: context.scheduled ? undefined : path.join(context.runDir, "guard-always.json"),
    waitMinutes: permitWaitMinutes(context.env), deadline: context.deadline.toISOString()
  }), { mode: 0o600 });
  writeFileSync(plugin, pluginSource({
    guard, notes, policy, ready: path.join(context.runDir, GUARD_READY), cwd: context.cwd,
    transcripts, notesDir, toolLog: toolLogOf(context.runDir), shellEnv
  }), { mode: 0o600 });
  const configContent = JSON.stringify({
    plugin: [pathToFileURL(plugin).href], permission: { "*": "deny" },
    enabled_providers: ["arcadia-worker-guard-required"], small_model: MODEL, autoupdate: false, share: "disabled", mcp: {},
    lsp: false, formatter: false
  });
  return {
    argv: [
      "env", "-u", "OPENCODE_CONFIG", "-u", "OPENCODE_CONFIG_DIR", "-u", "OPENCODE_PERMISSION",
      "-u", "OPENCODE_DISABLE_PLUGINS", "-u", "OPENCODE_CLIENT", "-u", "OPENCODE_SERVER_URL",
      "-u", "OPENCODE_MODELS_URL", "-u", "OPENCODE_MODELS_PATH", "-u", "OPENCODE_TEST_HOME",
      `HOME=${config}`, `XDG_CONFIG_HOME=${config}`, `XDG_CACHE_HOME=${path.join(config, "cache")}`, `XDG_DATA_HOME=${data}`,
      // Use a shared worker database for resume without importing an active Console organization.
      `OPENCODE_DB=${path.join(transcripts, "sessions.db")}`,
      "OPENCODE_DISABLE_PROJECT_CONFIG=true", "OPENCODE_DISABLE_DEFAULT_PLUGINS=true",
      "OPENCODE_DISABLE_AUTOUPDATE=true", "OPENCODE_DISABLE_LSP_DOWNLOAD=true",
      `OPENCODE_CONFIG_CONTENT=${configContent}`,
      "opencode", "run", "--format", "json", "--model", MODEL,
      ...(context.session?.resume ? ["--session", context.session.id] : [])
    ],
    guard: true, asks: asksDir !== null, notes: notesDir !== null
  };
}

function out(runDir: string): Event[] {
  return events(read(path.join(runDir, "out.log")));
}

export const opencodeHarness: HarnessAdapter = {
  id: "opencode",
  label: "OpenCode",
  spendProvider: "opencode",
  identityAgent: "opencode",
  capabilities: { guard: true, asks: true, notes: true, resume: true, transcript: true },
  pinsSessionId: false,
  requiresOptIn: true,
  defaultModel: MODEL,
  preflight(env) {
    if (!guardHookPath()) return "OpenCode needs Arcadia's worker guard script. No worker was started.";
    if (managedConfig(env)) return "OpenCode has managed configuration that may override the worker guard.";
    const result = spawnSync("opencode", ["--version"], { env, encoding: "utf8", timeout: 5000 });
    if (result.error && "code" in result.error && result.error.code === "ENOENT") return "OpenCode isn't installed on this host.";
    if (result.error || result.status !== 0) return "Arcadia couldn't check the installed OpenCode version. Try opencode --version on this host.";
    const version = /^1\.(\d+)\.(\d+)$/.exec(result.stdout.trim());
    const [, minor, patch] = MIN_VERSION;
    if (!version || Number(version[1]) < minor || (Number(version[1]) === minor && Number(version[2]) < patch)) {
      return `OpenCode workers require stable OpenCode 1.x, ${OPENCODE_MIN_VERSION} or newer, for the worker guard.`;
    }
    return null;
  },
  launch: setup,
  guardFailure(runDir) {
    if (existsSync(path.join(runDir, GUARD_READY))) return null;
    if (!existsSync(path.join(runDir, "exit")) && out(runDir).length === 0) return null;
    return "OpenCode did not load Arcadia's worker guard. Its outcome was refused.";
  },
  sessionIdOf(runDir) {
    return out(runDir).find((event) => typeof event.sessionID === "string" && SESSION_ID.test(event.sessionID))?.sessionID ?? null;
  },
  outcomeText(runDir) {
    return out(runDir).flatMap((event) => event.type === "text" ? [event.part?.text ?? ""] : []).join("\n");
  },
  usageLimitMessage(runDir) {
    return out(runDir).flatMap((event) => event.type === "error" ? [event.error?.data?.message] : []).find((text) => text && saysUsageLimit(text)) ?? null;
  },
  transcriptOf(id, env) {
    if (!SESSION_ID.test(id)) return null;
    const file = path.join(dataHome(env), "opencode", TRANSCRIPTS, `${id}.jsonl`);
    return existsSync(file) ? file : null;
  },
  session: {
    entries(text) {
      const builder = new EntryBuilder(parseWorkerOutcome);
      const seen = new Set<string>();
      for (const event of events(text)) {
        const { part, timestamp } = event;
        const at = typeof timestamp === "number" && timestamp > 0 && timestamp <= 8.64e15 ? new Date(timestamp).toISOString() : null;
        if (event.type === "prompt" && typeof event.text === "string") builder.person(event.text, at);
        if (!part?.id || seen.has(part.id)) continue;
        seen.add(part.id);
        if (event.type === "text" && typeof part.text === "string") builder.worker(part.text, at);
        if (event.type === "tool_use" && typeof part.tool === "string" && part.state) {
          const { input, output, error, status } = part.state;
          builder.tool(part.tool, { ...input, file_path: input?.filePath, description: undefined }, at, part.id);
          builder.result(part.id, output ?? error ?? null, status === "error");
        }
      }
      return builder.entries;
    },
    checklist(text) {
      const last = events(text).reverse().find((event) => event.part?.tool === "todowrite" && event.part.state?.status === "completed");
      const todos = last?.part?.state?.input?.todos;
      if (!Array.isArray(todos)) return null;
      return todos.slice(0, CHECKLIST_LIMIT).flatMap((todo): ChecklistItem[] => {
        const label = itemText(todo?.content);
        if (!label || todo.status === "cancelled") return [];
        return [{ text: label, state: todo.status === "completed" ? "done" : todo.status === "in_progress" ? "doing" : "todo" }];
      });
    }
  }
};
