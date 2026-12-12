/**
 * Claude Code, the first harness adapter. Everything here is what the worker
 * launcher did for Claude Code before adapters existed, unchanged: print mode,
 * the policy as native allow/deny flags and `permissions.ask` settings, the
 * permit server as its permission-prompt tool, the notes hooks, a pinned
 * session id, and the transcript under ~/.claude for the stall check.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { workerSettingsFlags } from "../notes.js";
import { permitFlags } from "../permit.js";
import { claudeConfigDir, findTranscript } from "../session.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY } from "./policy.js";
import type { HarnessAdapter, HarnessLaunch, HarnessLaunchContext } from "./types.js";

/** Claude Code in print mode with the allow and deny lists (plus a task's own extras). */
export function defaultWorkerCommand(extraAllow: readonly string[] = [], extraDeny: readonly string[] = []): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "text",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    [...DEFAULT_WORKER_ALLOW, ...extraAllow].join(","),
    "--disallowedTools",
    [...DEFAULT_WORKER_DENY, ...extraDeny].join(",")
  ];
}

/** The whole Claude Code worker command: the defaults, extra flags, and the session it starts or resumes. */
export function claudeWorkerCommand(allowTools: readonly string[], session?: { id: string; resume: boolean } | null, extra: readonly string[] = [], extraDeny: readonly string[] = []): string[] {
  const base = [...defaultWorkerCommand(allowTools, extraDeny), ...extra];
  if (!session) return base;
  return [...base, session.resume ? "--resume" : "--session-id", session.id];
}

/** Files under dir, at most depth folders down; empty when it isn't there. */
function listFiles(dir: string, depth: number): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const out: string[] = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...listFiles(full, depth - 1));
      else if (entry.isFile()) out.push(full);
    }
  } catch {
    // Gone meanwhile.
  }
  return out;
}

export const claudeHarness: HarnessAdapter = {
  id: "claude",
  label: "Claude Code",
  spendProvider: "claude",
  identityAgent: "claude",
  capabilities: { guard: true, asks: true, notes: true, resume: true, transcript: true },
  pinsSessionId: true,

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
    let alsoDeny: readonly string[] = [];
    let notes = false;
    try {
      // The operator's notes reach the worker while it runs (notes.ts), and deploys always ask (DEFAULT_WORKER_ASK).
      const settings = workerSettingsFlags(context.runDir, DEFAULT_WORKER_ASK, context.env);
      extra = [...extra, ...settings];
      notes = settings.length > 0 && hasNotesHooks(context.runDir);
    } catch {
      // Couldn't write the settings: the worker still runs, notes are refused, and the always-ask commands join the one deny list.
      alsoDeny = DEFAULT_WORKER_ASK;
    }
    // The guard holds either way: as ask rules in settings.json, or folded into the deny list.
    return { argv: claudeWorkerCommand(context.allowTools, context.session, extra, alsoDeny), guard: true, asks, notes };
  },

  outcomeText(runDir: string): string {
    const logFile = path.join(runDir, "out.log");
    return existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
  },

  transcriptOf(sessionId: string, env: NodeJS.ProcessEnv): string | null {
    return findTranscript(sessionId, claudeConfigDir(env));
  },

  activityFiles(sessionId: string, transcript: string): string[] {
    // A subagent the worker started writes its own transcript under <session id>/ beside the main one.
    return listFiles(path.join(path.dirname(transcript), sessionId), 3);
  }
};

function hasNotesHooks(runDir: string): boolean {
  try {
    return JSON.parse(readFileSync(path.join(runDir, "settings.json"), "utf8"))?.hooks !== undefined;
  } catch {
    return false;
  }
}
