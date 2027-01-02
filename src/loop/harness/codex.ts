/**
 * Codex, the second harness adapter. Codex runs headless with `codex exec`;
 * Arcadia's worker policy reaches it as a PreToolUse hook
 * (scripts/loop-guard-hook.mjs) because Codex has no allow/deny/ask rule
 * flags of Claude Code's kind. The hooks are passed as session config
 * (`-c hooks.<Event>=...`), so nothing is written to the operator's ~/.codex.
 * The notes hook is the one Claude Code workers use: Codex's PostToolUse and
 * Stop hooks take the same output.
 *
 * Checked against openai/codex main on 2026-12-12 (codex-rs/hooks,
 * codex-rs/exec). See docs/design/harness-adapters.md.
 */
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";
import { artifactsEnabled } from "../artifacts.js";
import { notesDirOf, notesHookPath, toolLogOf, workerNotesEnabled } from "../notes.js";
import { asksDirOf, permitWaitMinutes, workerAsksEnabled } from "../permit.js";
import { parseCodexChecklist, parseCodexTranscript } from "./codexTranscript.js";
import { saysUsageLimit } from "./limits.js";
import { codexConnectionAllow, codexServers } from "../plugins.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "./policy.js";
import type { HarnessAdapter, HarnessLaunch, HarnessLaunchContext } from "./types.js";
import { CODEX_MODELS } from "./models.js";
import { codexEventUsage, codexRolloutModel } from "./usage.js";
import type { AttemptUsage } from "../types.js";

/** ARCADIA_CODEX_SANDBOX=off runs Codex without its own sandbox (the guard hook still holds). Default: workspace-write. */
export const CODEX_SANDBOX_ENV = "ARCADIA_CODEX_SANDBOX";
/** The flag a Codex needs for session-config hooks to run headless; older builds lack it and are refused. */
export const CODEX_HOOK_TRUST_FLAG = "--dangerously-bypass-hook-trust";
export const CODEX_LAST_MESSAGE = "last-message.txt";
/** The first Codex whose hooks take onFailure "block" (rust-v0.173.0): older ones let a call through when the guard fails. */
export const CODEX_MIN_VERSION = [0, 173, 0] as const;
/** Written by the guard hook on every call it sees (loop-guard-hook.mjs). */
export const GUARD_SEEN = "guard-seen";

/** True when `codex --version` output (e.g. "codex-cli 0.173.0") is at least min. */
export function codexVersionAtLeast(output: string, min: readonly number[]): boolean {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match) return false;
  const have = match.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== min[i]) return have[i] > min[i];
  }
  return true;
}

/** The guard hook script, from the source tree (tsx) or the built dist/ tree; null when neither is there. */
export function guardHookPath(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, "..", "..", "..", "scripts", "loop-guard-hook.mjs"), path.join(here, "..", "..", "scripts", "loop-guard-hook.mjs")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** A value as inline TOML, for `-c key=value`. JSON string escapes are valid TOML basic-string escapes. */
export function inlineToml(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(inlineToml).join(", ")}]`;
  if (value && typeof value === "object") {
    return `{ ${Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => `${/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)} = ${inlineToml(item)}`).join(", ")} }`;
  }
  throw new Error(`Can't write ${String(value)} as TOML.`);
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The repository's shared Git folder: a worktree commits into it, so the sandbox must let the worker write there. */
function gitCommonDir(cwd: string): string | null {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  const dir = result.status === 0 ? result.stdout.trim() : "";
  return dir ? dir : null;
}

/**
 * The worktree's own Git folder (<common>/worktrees/<name>), where its index
 * and index.lock live. On 2026-12-20 two fix workers' sandboxes refused to
 * create index.lock there although the shared folder above it was writable,
 * so it is named as a writable folder of its own too.
 */
function gitWorktreeDir(cwd: string, common: string | null): string | null {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--absolute-git-dir"], { encoding: "utf8" });
  const dir = result.status === 0 ? result.stdout.trim() : "";
  return dir && dir !== common ? dir : null;
}

const preflightCache = new Map<string, null>();

/** The requirements file that sets allow_managed_hooks_only = true, or null. Checked on every launch: it can change. */
export function managedHooksOnly(env: NodeJS.ProcessEnv, readManaged: (key: string) => string | null = macManagedPreference): string | null {
  for (const file of ["/etc/codex/requirements.toml", path.join(codexHome(env), "requirements.toml")]) {
    const text = readHead(file, 256 * 1024);
    if (text && requiresManagedHooks(text)) return file;
  }
  // macOS MDM delivers requirements as base64 TOML under com.openai.codex (codex-rs/config/src/loader/macos.rs).
  const encoded = readManaged(MANAGED_REQUIREMENTS_KEY);
  if (encoded) {
    const text = Buffer.from(encoded.trim(), "base64").toString("utf8");
    // A forced policy Arcadia can't parse might exclude the guard: refuse rather than guess.
    if (requiresManagedHooks(text, true)) return `managed preferences com.openai.codex ${MANAGED_REQUIREMENTS_KEY}`;
  }
  return null;
}

const MANAGED_PREFERENCES_DOMAIN = "com.openai.codex";
const MANAGED_REQUIREMENTS_KEY = "requirements_toml_base64";

/** A forced (MDM) value from the com.openai.codex managed-preferences plists, or null off macOS or when none is set. */
function macManagedPreference(key: string): string | null {
  if (process.platform !== "darwin") return null;
  const user = process.env.USER ?? "";
  const plists = [path.join("/Library/Managed Preferences", user, `${MANAGED_PREFERENCES_DOMAIN}.plist`), `/Library/Managed Preferences/${MANAGED_PREFERENCES_DOMAIN}.plist`];
  for (const plist of plists) {
    if (!existsSync(plist)) continue;
    const result = spawnSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" });
    if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  }
  return null;
}

/**
 * True when the TOML sets allow_managed_hooks_only = true under any spelling (quoted, dotted, in a table).
 * TOML that won't parse counts when the key appears at all, or always when `strictOnError` (a forced MDM value).
 */
function requiresManagedHooks(text: string, strictOnError = false): boolean {
  let parsed: unknown;
  try {
    parsed = parseToml(text);
  } catch {
    return strictOnError || /allow_managed_hooks_only/.test(text);
  }
  const seen = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (key === "allow_managed_hooks_only" && inner === true) return true;
      if (seen(inner)) return true;
    }
    return false;
  };
  return seen(parsed);
}

/** Written to the run folder at launch: whether the worker's test browser is a fresh, private one (tick.ts reads it). */
export const BROWSER_FILE = "browser.json";
/** chrome-devtools-mcp flags that attach to an existing Chrome or keep a profile: dropped, so the worker's browser is its own. */
const ATTACH_WITH_VALUE = /^--(browserUrl|browser-url|wsEndpoint|ws-endpoint|wsHeaders|ws-headers|userDataDir|user-data-dir)$|^-[uw]$/;
const ATTACH_FLAG = /^--(autoConnect|auto-connect)$/;
const ATTACH_JOINED = /^--(browserUrl|browser-url|wsEndpoint|ws-endpoint|wsHeaders|ws-headers|userDataDir|user-data-dir|autoConnect|auto-connect)=/;

/** A Chrome DevTools MCP server entry in Codex config: by its name, or by the package its args run. */
function devtoolsServer(name: string, server: unknown): boolean {
  if (/chrome[-_]?devtools/i.test(name)) return true;
  const args = server && typeof server === "object" ? (server as { args?: unknown }).args : undefined;
  return Array.isArray(args) && args.some((arg) => typeof arg === "string" && arg.includes("chrome-devtools-mcp"));
}

/**
 * The -c overrides that give a Codex worker its own private test browser (pmark, 2026-12-20: "separate ones that can't
 * capture anything private"): every Chrome DevTools server in the operator's or the project's Codex config starts with
 * --isolated (a fresh profile, deleted afterwards) and --headless, and never attaches to a running Chrome. `isolated` is
 * true only when at least one such server was found and every one could be rewritten.
 */
export function isolatedBrowserOverrides(configs: readonly unknown[]): { args: string[]; isolated: boolean; servers: string[] } {
  const rewritten = new Map<string, string[]>();
  let failed = false;
  for (const config of configs) {
    const servers = config && typeof config === "object" ? (config as { mcp_servers?: unknown }).mcp_servers : undefined;
    if (!servers || typeof servers !== "object") continue;
    for (const [name, server] of Object.entries(servers as Record<string, unknown>)) {
      if (!devtoolsServer(name, server)) continue;
      const args = (server as { args?: unknown }).args;
      if (!/^[A-Za-z0-9_-]+$/.test(name) || typeof (server as { command?: unknown }).command !== "string" || (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === "string")))) {
        failed = true;
        continue;
      }
      const kept: string[] = [];
      const list = args ?? [];
      for (let index = 0; index < list.length; index += 1) {
        const arg = list[index];
        if (ATTACH_JOINED.test(arg)) continue;
        if (ATTACH_WITH_VALUE.test(arg)) {
          index += 1;
          continue;
        }
        if (ATTACH_FLAG.test(arg)) {
          if (list[index + 1] === "true" || list[index + 1] === "false") index += 1;
          continue;
        }
        if (/^--(isolated|headless)(=.*)?$/.test(arg)) continue;
        kept.push(arg);
      }
      rewritten.set(name, [...kept, "--isolated", "--headless"]);
    }
  }
  const args = [...rewritten].flatMap(([name, list]) => ["-c", `mcp_servers.${name}.args=${inlineToml(list)}`]);
  return { args, isolated: rewritten.size > 0 && !failed, servers: [...rewritten.keys()] };
}

function readCodexConfig(file: string): unknown {
  try {
    return parseToml(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Codex's thread ids are UUIDs; anything else is ignored. */
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** At most the first `limit` bytes of a file, read as text; empty when it isn't there. */
function readHead(file: string, limit: number): string {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(Math.min(limit, fstatSync(fd).size));
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The agent's messages from `codex exec --json` output, oldest first. */
export function codexAgentMessages(jsonl: string): string[] {
  const texts: string[] = [];
  for (const line of jsonl.split("\n")) {
    if (!line.includes("agent_message")) continue;
    try {
      const event = JSON.parse(line) as { type?: string; item?: { type?: string; text?: unknown } };
      if (event.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") texts.push(event.item.text);
    } catch {
      // Not an event line.
    }
  }
  return texts;
}

function codexHome(env: NodeJS.ProcessEnv): string {
  return env.CODEX_HOME?.trim() || path.join(homedir(), ".codex");
}

function sortedDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
  } catch {
    return [];
  }
}

export const codexHarness: HarnessAdapter = {
  id: "codex",
  label: "Codex",
  spendProvider: "codex",
  identityAgent: "codex",
  capabilities: { guard: true, asks: true, notes: true, resume: true, transcript: true },
  pinsSessionId: false,
  models: CODEX_MODELS,

  preflight(env: NodeJS.ProcessEnv): string | null {
    // A managed policy that runs only managed hooks would drop Arcadia's guard: refuse before anything runs.
    const managed = managedHooksOnly(env);
    if (managed) return `Codex on this host runs only managed hooks (${managed}), which leaves out Arcadia's worker guard, so Codex workers can't run here.`;
    const key = env.PATH ?? "";
    if (preflightCache.has(key)) return null;
    const help = spawnSync("codex", ["exec", "--help"], { encoding: "utf8", env, timeout: 15_000 });
    let refusal: string | null = null;
    if (help.error && (help.error as NodeJS.ErrnoException).code === "ENOENT") refusal = "Codex isn't installed on this host (no codex on PATH).";
    else if (help.status !== 0) refusal = `Codex didn't answer \`codex exec --help\` (${(help.stderr || help.stdout || String(help.error ?? "")).trim().slice(0, 200)}).`;
    else if (!`${help.stdout}${help.stderr}`.includes(CODEX_HOOK_TRUST_FLAG)) refusal = "This Codex is too old to run Arcadia's worker guard (no session hooks). Update Codex, then try again.";
    else {
      // Session hooks came earlier than the failure policy: a guard that crashes must block, which needs 0.173.0.
      const version = spawnSync("codex", ["--version"], { encoding: "utf8", env, timeout: 15_000 });
      if (!codexVersionAtLeast(`${version.stdout}`, CODEX_MIN_VERSION)) refusal = `This Codex (${(version.stdout || "version unknown").trim().slice(0, 60)}) is too old to run Arcadia's worker guard: it needs ${CODEX_MIN_VERSION.join(".")} or later, where a failed hook blocks the call. Update Codex, then try again.`;
    }
    // Only a pass is remembered: once Codex is installed or updated, the next launch sees it.
    if (refusal === null) preflightCache.set(key, null);
    return refusal;
  },

  launch(context: HarnessLaunchContext): HarnessLaunch {
    // context.autoMode needs nothing here: Codex has no classifier, so auto mode is the loop answering the
    // guard's routine asks without a card (tick.ts), the same for every harness.
    const node = shellQuote(context.nodePath);
    // A scheduled run has nobody watching and only reads, so it gets no connections.
    const connections = context.scheduled ? [] : (context.connections ?? []);
    const guardScript = guardHookPath();
    let guard = false;
    let asks = false;
    const hooks: Record<string, unknown[]> = {};
    if (guardScript) {
      asks = workerAsksEnabled(context.env);
      const asksDir = asks ? asksDirOf(context.runDir) : null;
      if (asksDir) mkdirSync(asksDir, { recursive: true });
      const waitMinutes = permitWaitMinutes(context.env);
      const policy = {
        allow: context.scheduled ? SCHEDULED_WORKER_READS : [...DEFAULT_WORKER_ALLOW, ...context.allowTools, ...codexConnectionAllow(connections)],
        deny: [...DEFAULT_WORKER_DENY],
        ask: [...DEFAULT_WORKER_ASK],
        receipt: context.receipt,
        asksDir,
        seenFile: path.join(context.runDir, GUARD_SEEN),
        alwaysFile: context.scheduled ? undefined : path.join(context.runDir, "guard-always.json"),
        waitMinutes,
        deadline: context.deadline.toISOString()
      };
      const policyFile = path.join(context.runDir, "guard.json");
      writeFileSync(policyFile, `${JSON.stringify(policy, null, 2)}\n`, "utf8");
      // The hook may wait on the operator; it answers by the run's deadline, so give it until then and a little.
      const timeout = Math.max(60, Math.ceil((context.deadline.getTime() - Date.now()) / 1000) + 120);
      // onFailure "block": a hook that crashes or times out refuses the call instead of letting it through.
      hooks.PreToolUse = [{ matcher: "*", hooks: [{ type: "command", command: [node, shellQuote(guardScript), shellQuote(policyFile)].join(" "), timeout, onFailure: "block" }] }];
      guard = true;
    }
    const notesScript = notesHookPath();
    const notes = notesScript !== null && workerNotesEnabled(context.env);
    if (notesScript !== null) {
      // The same hook as Claude Code workers: every step goes to the run's tool log, and notes reach the worker when on.
      const dir = notes ? notesDirOf(context.runDir) : "-";
      if (notes) mkdirSync(dir, { recursive: true });
      const command = [node, shellQuote(notesScript), shellQuote(dir), shellQuote(toolLogOf(context.runDir))].join(" ");
      hooks.PostToolUse = [{ matcher: "*", hooks: [{ type: "command", command, timeout: 10 }] }];
      if (notes) hooks.Stop = [{ hooks: [{ type: "command", command, timeout: 10 }] }];
    }

    // The worker's test browser is its own: fresh, private and headless, whatever the operator's config attaches it to.
    const browser = isolatedBrowserOverrides([readCodexConfig(path.join(codexHome(context.env), "config.toml")), readCodexConfig(path.join(context.cwd, ".codex", "config.toml"))]);
    writeFileSync(path.join(context.runDir, BROWSER_FILE), `${JSON.stringify({ isolated: browser.isolated, servers: browser.servers }, null, 2)}\n`, "utf8");

    const sandboxOff = !context.scheduled && context.env[CODEX_SANDBOX_ENV] === "off";
    const commonDir = sandboxOff ? null : gitCommonDir(context.cwd);
    const worktreeDir = sandboxOff ? null : gitWorktreeDir(context.cwd, commonDir);
    const argv = [
      "codex",
      "exec",
      "--json",
      "--output-last-message",
      path.join(context.runDir, CODEX_LAST_MESSAGE),
      ...(sandboxOff
        ? ["--dangerously-bypass-approvals-and-sandbox"]
        : ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true", "-c", 'approval_policy="never"', ...(commonDir ? ["--add-dir", commonDir] : []), ...(worktreeDir ? ["--add-dir", worktreeDir] : []), ...(artifactsEnabled(context.env) ? ["--add-dir", path.join(context.runDir, "artifacts")] : [])]),
      // The model and effort asked for; none leaves Codex on the operator's own config.
      ...(context.choice?.model ? ["--model", context.choice.model] : []),
      ...(context.choice?.effort ? ["-c", `model_reasoning_effort=${inlineToml(context.choice.effort)}`] : []),
      // Hooks on, whatever the operator's config says: the guard is one of them.
      "-c",
      "features.hooks=true",
      ...Object.entries(hooks).flatMap(([event, groups]) => ["-c", `hooks.${event}=${inlineToml(groups)}`]),
      ...browser.args,
      ...Object.entries(codexServers(connections)).flatMap(([name, server]) => ["-c", `mcp_servers.${name}=${inlineToml(server)}`]),
      CODEX_HOOK_TRUST_FLAG,
      ...(context.session?.resume ? ["resume", context.session.id] : []),
      "-"
    ];
    return { argv, guard, asks: guard && asks, notes };
  },

  guardFailure(runDir: string): string | null {
    // The guard marks every call it sees. A tool call in the event log with no mark means Codex isn't running the guard
    // (hooks turned off by a managed policy, say), so the worker must stop.
    // Read the log before looking for the mark, so a call that completed has had its mark written by then.
    const log = readHead(path.join(runDir, "out.log"), 4 * 1024 * 1024);
    if (existsSync(path.join(runDir, GUARD_SEEN))) return null;
    for (const line of log.split("\n")) {
      if (!line.includes("item.")) continue;
      try {
        const event = JSON.parse(line) as { type?: string; item?: { type?: string } };
        // Only completed items: PreToolUse runs (and writes the mark) before the call does, but item.started can be printed first.
        if (event.type === "item.completed" && ["command_execution", "file_change", "mcp_tool_call"].includes(event.item?.type ?? "")) {
          return "Codex ran a tool call without Arcadia's worker guard (its hooks may be turned off on this host), so the worker was stopped.";
        }
      } catch {
        // Not an event line.
      }
    }
    return null;
  },

  sessionIdOf(runDir: string): string | null {
    // thread.started is the first event `codex exec --json` prints.
    for (const line of readHead(path.join(runDir, "out.log"), 256 * 1024).split("\n")) {
      if (!line.includes("thread.started")) continue;
      try {
        const event = JSON.parse(line) as { type?: string; thread_id?: unknown };
        if (event.type === "thread.started" && typeof event.thread_id === "string" && THREAD_ID.test(event.thread_id)) return event.thread_id;
      } catch {
        // Not an event line.
      }
    }
    return null;
  },

  usageLimitMessage(runDir: string): string | null {
    // Only Codex's own error events count: a worker's messages and command output may talk about limits too.
    for (const line of readHead(path.join(runDir, "out.log"), 64 * 1024 * 1024).split("\n")) {
      if (!line.includes('"error"') && !line.includes("turn.failed")) continue;
      try {
        const event = JSON.parse(line) as { type?: string; message?: unknown; error?: { message?: unknown } };
        const message = event.type === "error" ? event.message : event.type === "turn.failed" ? event.error?.message : null;
        if (typeof message === "string" && saysUsageLimit(message)) return message;
      } catch {
        // Not an event line.
      }
    }
    return null;
  },

  usageOf(runDir: string): AttemptUsage | null {
    // The run's own event log: each finished turn reports what it used.
    return codexEventUsage(readHead(path.join(runDir, "out.log"), 64 * 1024 * 1024));
  },

  outcomeText(runDir: string): string {
    // The last message file is the agent's final answer; the event log's messages are the fallback when it's missing.
    const last = readHead(path.join(runDir, CODEX_LAST_MESSAGE), 1024 * 1024);
    if (last.trim()) return last;
    return codexAgentMessages(readHead(path.join(runDir, "out.log"), 64 * 1024 * 1024)).join("\n");
  },

  transcriptOf(sessionId: string, env: NodeJS.ProcessEnv, includeCompressed = false): string | null {
    if (!THREAD_ID.test(sessionId)) return null;
    // $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl; newest days first, the last 60 at most.
    const root = path.join(codexHome(env), "sessions");
    let days = 0;
    for (const year of sortedDirs(root)) {
      for (const month of sortedDirs(path.join(root, year))) {
        for (const day of sortedDirs(path.join(root, year, month))) {
          if ((days += 1) > 60) return null;
          const dir = path.join(root, year, month, day);
          try {
            const names = readdirSync(dir);
            const suffix = `-${sessionId}.jsonl`;
            const file = names.find((name) => name.endsWith(suffix))
              ?? (includeCompressed ? names.find((name) => name.endsWith(`${suffix}.zst`)) : undefined);
            if (file) return path.join(dir, file);
          } catch {
            // Gone meanwhile.
          }
        }
      }
    }
    return null;
  },

  ranOnOf(_runDir: string, sessionId: string | null, env: NodeJS.ProcessEnv): { model: string | null; effort: string | null } | null {
    // The rollout's turn_context names the model and effort of every turn.
    const file = sessionId ? codexHarness.transcriptOf!(sessionId, env) : null;
    return file ? codexRolloutModel(readHead(file, 64 * 1024 * 1024)) : null;
  },

  // The task session view reads the transcript with these (src/loop/session.ts).
  session: { entries: parseCodexTranscript, checklist: parseCodexChecklist }
};
