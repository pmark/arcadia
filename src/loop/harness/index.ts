/**
 * The harness registry. Adding a harness: one adapter file implementing
 * HarnessAdapter, one entry here, and the shared conformance suite
 * (tests/loop-harness-conformance.test.ts) run against it.
 */
import { claudeHarness } from "./claude.js";
import { codexHarness } from "./codex.js";
import { opencodeHarness } from "./opencode.js";
import type { HarnessAdapter } from "./types.js";

export type { HarnessAdapter, HarnessCapabilities, HarnessLaunch, HarnessLaunchContext } from "./types.js";
export { claudeHarness, claudeWorkerCommand, defaultWorkerCommand } from "./claude.js";
export { codexHarness } from "./codex.js";
export type { ChecklistItem, SessionEntry, SessionReader, SessionStep } from "./transcript.js";

/** ARCADIA_WORKER_HARNESS picks the harness when no --harness is given. Default: claude. */
export const WORKER_HARNESS_ENV = "ARCADIA_WORKER_HARNESS";
/** A custom worker command has no guard; it runs only with ARCADIA_ALLOW_UNGUARDED_WORKER=1. */
export const UNGUARDED_WORKER_ENV = "ARCADIA_ALLOW_UNGUARDED_WORKER";

export const HARNESSES: readonly HarnessAdapter[] = [claudeHarness, codexHarness, opencodeHarness];

export function harnessIds(): string[] {
  return HARNESSES.map((harness) => harness.id);
}

/** The adapter for an id, or a refusal naming the ones there are. */
export function harnessById(id: string): HarnessAdapter {
  const found = HARNESSES.find((harness) => harness.id === id.trim().toLowerCase());
  if (!found) throw new Error(`Unknown worker harness "${id}". Arcadia runs workers on: ${harnessIds().join(", ")}.`);
  return found;
}

/** The harness asked for (a flag, then ARCADIA_WORKER_HARNESS), else Claude Code. */
export function resolveHarness(explicit: string | undefined, env: NodeJS.ProcessEnv = process.env): HarnessAdapter {
  const id = explicit?.trim() || env[WORKER_HARNESS_ENV]?.trim();
  return id ? harnessById(id) : claudeHarness;
}
