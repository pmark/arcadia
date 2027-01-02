/**
 * Claude Code, the first harness adapter. Everything here is what the worker
 * launcher did for Claude Code before adapters existed, unchanged: print mode,
 * the policy as native allow/deny flags and `permissions.ask` settings, the
 * permit server as its permission-prompt tool, the notes hooks, a pinned
 * session id, and the transcript under ~/.claude for the stall check.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { workerSettingsFlags } from "../notes.js";
import { permitFlags } from "../permit.js";
import { claudeServers, connectionAllow, type PluginConnection } from "../plugins.js";
import { cachedTranscript, claudeConfigDir, findTranscript, parseChecklist, parseTranscript, subagentFiles } from "./claudeTranscript.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "./policy.js";
import { saysUsageLimit } from "./limits.js";
import type { HarnessAdapter, HarnessLaunch, HarnessLaunchContext } from "./types.js";
import { CLAUDE_MODELS, type ResolvedChoice } from "./models.js";
import { claudeTranscriptModel, claudeTranscriptUsage, readText } from "./usage.js";
import type { AttemptUsage } from "../types.js";

/**
 * Claude Code in print mode with the allow and deny lists (plus a task's own
 * extras). With auto true it runs in Claude Code's auto mode: a classifier
 * approves routine steps the lists don't name, deny rules still refuse, and
 * ask rules (DEFAULT_WORKER_ASK) still come to the operator.
 */
export function defaultWorkerCommand(extraAllow: readonly string[] = [], extraDeny: readonly string[] = [], auto = false, scheduled = false): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "text",
    "--permission-mode",
    scheduled ? "default" : auto ? "auto" : "acceptEdits",
    "--allowedTools",
    (scheduled ? SCHEDULED_WORKER_READS : [...DEFAULT_WORKER_ALLOW, ...extraAllow]).join(","),
    "--disallowedTools",
    [...DEFAULT_WORKER_DENY, ...extraDeny].join(",")
  ];
}

/** The whole Claude Code worker command: the defaults, extra flags, and the session it starts or resumes. */
export function claudeWorkerCommand(allowTools: readonly string[], session?: { id: string; resume: boolean } | null, extra: readonly string[] = [], extraDeny: readonly string[] = [], auto = false, scheduled = false): string[] {
  const base = [...defaultWorkerCommand(allowTools, extraDeny, auto, scheduled), ...extra];
  if (!session) return base;
  return [...base, session.resume ? "--resume" : "--session-id", session.id];
}

/** Claude Code's flags for a model and effort; none for the agent's own default. */
export function claudeChoiceFlags(choice: ResolvedChoice | undefined): string[] {
  return [...(choice?.model ? ["--model", choice.model] : []), ...(choice?.effort ? ["--effort", choice.effort] : [])];
}

/** The first Claude Code version whose print mode takes --permission-mode auto. */
export const AUTO_MODE_MIN_CLAUDE = [2, 1, 228] as const;

/** True when `claude --version` output (e.g. "2.1.302 (Claude Code)") is at least min. */
export function claudeVersionAtLeast(output: string, min: readonly number[]): boolean {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match) return false;
  const have = match.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== min[i]) return have[i] > min[i];
  }
  return true;
}

const autoModeKnown = new Map<string, boolean>();

/** True when the worker's claude is new enough for --permission-mode auto in print mode (asked once per PATH). */
export function claudeKnowsAutoMode(env: NodeJS.ProcessEnv): boolean {
  const key = env.PATH ?? "";
  const known = autoModeKnown.get(key);
  if (known !== undefined) return known;
  const result = spawnSync("claude", ["--version"], { encoding: "utf8", env: { ...env }, timeout: 15_000 });
  // Only a version that was read is remembered: a failed or timed-out check is tried again next launch.
  if (result.status !== 0) return false;
  const answer = claudeVersionAtLeast(result.stdout, AUTO_MODE_MIN_CLAUDE);
  autoModeKnown.set(key, answer);
  return answer;
}

/** Files under dir, at most depth folders down; empty when it isn't there. */
export const claudeHarness: HarnessAdapter = {
  id: "claude",
  label: "Claude Code",
  spendProvider: "claude",
  identityAgent: "claude",
  capabilities: { guard: true, asks: true, notes: true, resume: true, transcript: true },
  pinsSessionId: true,
  models: CLAUDE_MODELS,

  preflight(): string | null {
    // Unchanged from before adapters: a missing claude binary fails the run, reported by poll.
    return null;
  },

  launch(context: HarnessLaunchContext): HarnessLaunch {
    let extra: string[] = [];
    let asks = false;
    try {
      // Anything outside the allow list becomes a question on a card instead of a quiet refusal (permit.ts).
      extra = permitFlags(context.runDir, context.env, context.nodePath, context.deadline);
      asks = extra.length > 0;
    } catch {
      // Couldn't set up asking: the worker still runs, and is refused quietly as before.
    }
    // A scheduled run has nobody watching and only reads, so it gets no connections.
    let connections = context.scheduled ? [] : (context.connections ?? []);
    if (connections.length > 0) {
      try {
        extra = withConnections(context.runDir, extra, connections);
      } catch (error) {
        connections = []; // the worker runs without them rather than not at all
        console.warn(`[arcadia] plugin connections left out: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (context.scheduled) extra.push("--setting-sources", "", "--strict-mcp-config");
    let alsoDeny: readonly string[] = [];
    let notes = false;
    try {
      // The operator's notes reach the worker while it runs (notes.ts), and deploys always ask (DEFAULT_WORKER_ASK).
      const settings = workerSettingsFlags(context.runDir, DEFAULT_WORKER_ASK, context.env, context.nodePath, context.receipt);
      extra = [...extra, ...settings];
      notes = settings.length > 0 && hasNotesHooks(context.runDir);
    } catch {
      if (context.receipt) throw new Error("Claude Code could not install the handoff receipt guard.");
      // Couldn't write the settings: the worker still runs, notes are refused, and the always-ask commands join the one deny list.
      alsoDeny = DEFAULT_WORKER_ASK;
    }
    // The guard holds either way: as ask rules in settings.json, or folded into the deny list.
    // Auto mode needs a Claude Code that knows it; an older one keeps acceptEdits rather than failing to start.
    // With a plugin's connection, Claude Code's own classifier would approve its tools unasked. Those calls must reach the
    // operator, so the loop's auto mode (tick.ts) answers the routine asks instead, as it does for Codex.
    const auto = !context.scheduled && context.autoMode && connections.length === 0 && claudeKnowsAutoMode(context.env);
    return { argv: claudeWorkerCommand([...context.allowTools, ...connectionAllow(connections)], context.session, [...claudeChoiceFlags(context.choice), ...extra], alsoDeny, auto, context.scheduled), guard: true, asks, notes };
  },

  outcomeText(runDir: string): string {
    const logFile = path.join(runDir, "out.log");
    return existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
  },

  usageLimitMessage(runDir: string): string | null {
    // Print mode exits with a failure and the message as its last line; a worker that finished and only wrote about limits exits 0.
    const exitFile = path.join(runDir, "exit");
    const code = existsSync(exitFile) ? Number.parseInt(readFileSync(exitFile, "utf8").trim(), 10) : 0;
    if (!(code > 0)) return null;
    const last = claudeHarness.outcomeText(runDir).trim().split("\n").at(-1)!.trim();
    return last.length < 600 && saysUsageLimit(last) ? last : null;
  },

  transcriptOf(sessionId: string, env: NodeJS.ProcessEnv): string | null {
    return cachedTranscript(sessionId, claudeConfigDir(env));
  },

  // The task session view reads the transcript with these (src/loop/session.ts).
  session: { entries: parseTranscript, checklist: parseChecklist },

  activityFiles(sessionId: string, transcript: string): string[] {
    // A subagent the worker started writes its own transcript under <session id>/ beside the main one.
    return subagentFiles(sessionId, transcript);
  },

  ranOnOf(_runDir: string, sessionId: string | null, env: NodeJS.ProcessEnv): { model: string | null; effort: string | null } | null {
    // The transcript names the model of every reply; Claude Code records no effort there.
    const transcript = sessionId ? findTranscript(sessionId, claudeConfigDir(env)) : null;
    const model = transcript ? claudeTranscriptModel(readText(transcript)) : null;
    return model ? { model, effort: null } : null;
  },

  usageOf(_runDir: string, sessionId: string | null, env: NodeJS.ProcessEnv, since: Date): AttemptUsage | null {
    // The session's transcript and its subagents' carry every message's usage; print mode's text output carries none.
    const transcript = sessionId ? findTranscript(sessionId, claudeConfigDir(env)) : null;
    if (!transcript || !sessionId) return null;
    return claudeTranscriptUsage([transcript, ...subagentFiles(sessionId, transcript)].map(readText), since.getTime());
  }
};

/** Adds the plugins' servers to the run's mcp.json, beside the permit server when there is one. */
function withConnections(runDir: string, flags: string[], connections: readonly PluginConnection[]): string[] {
  const file = path.join(runDir, "mcp.json");
  const wired = flags.includes("--mcp-config");
  const config = wired ? JSON.parse(readFileSync(file, "utf8")) as { mcpServers: Record<string, unknown> } : { mcpServers: {} };
  writeFileSync(file, `${JSON.stringify({ mcpServers: { ...config.mcpServers, ...claudeServers(connections) } }, null, 2)}\n`, "utf8");
  return wired ? flags : ["--mcp-config", file, ...flags];
}

function hasNotesHooks(runDir: string): boolean {
  try {
    // The Stop hook is there only when notes are on (the PostToolUse hook also keeps the tool log).
    return JSON.parse(readFileSync(path.join(runDir, "settings.json"), "utf8"))?.hooks?.Stop !== undefined;
  } catch {
    return false;
  }
}
