/**
 * The loop's rails, checked before anything starts:
 *
 * 1. Flag: ARCADIA_LOOP=1 in the environment AND config.json "enabled": true.
 *    Both default off. With either off, a tick does nothing at all.
 * 2. Kill switch: an OFF file in the state dir. Polling of running workers
 *    continues (it only records results), but nothing new starts.
 * 3. Per-project cap: paused, max concurrent workers, max starts per day.
 * 4. Spend guard: the same check every Arcadia launcher uses; risk or
 *    unknown refuses.
 */
import { evaluateLaunchSpend, spendProviderFor, spendRefusalMessage } from "../spend/spendGuard.js";
import type { LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

export const LOOP_FLAG_ENV = "ARCADIA_LOOP";

export type GateState =
  | { state: "disabled"; reason: string }
  | { state: "killed"; reason: string }
  | { state: "on" };

export function loopGate(store: LoopStore, env: NodeJS.ProcessEnv = process.env): GateState {
  if (env[LOOP_FLAG_ENV] !== "1") return { state: "disabled", reason: `${LOOP_FLAG_ENV} is not set to 1.` };
  if (!store.readConfig().enabled) return { state: "disabled", reason: "The loop is not enabled in its config.json." };
  if (store.isKilled()) return { state: "killed", reason: "The loop's OFF switch is set." };
  return { state: "on" };
}

/** The calendar day (YYYY-MM-DD) in a time zone; the daily cap resets at that zone's midnight. */
export function localDay(now: Date, timeZone = "America/Los_Angeles"): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export type CapResult = { ok: true } | { ok: false; reason: string };

export function projectCap(project: LoopProject, now: Date): CapResult {
  const { settings } = project;
  if (settings.paused) return { ok: false, reason: "project is paused" };
  const running = project.tasks.filter((task) => task.status === "running").length;
  if (running >= settings.maxConcurrent) return { ok: false, reason: `${running} of ${settings.maxConcurrent} workers running` };
  const started = project.startsByDay[localDay(now, settings.timeZone)] ?? 0;
  if (started >= settings.maxStartsPerDay) return { ok: false, reason: `daily cap reached (${started} of ${settings.maxStartsPerDay} starts)` };
  return { ok: true };
}

export type SpendCheck = (provider: string, model?: string) => CapResult;

export const defaultSpendCheck: SpendCheck = (provider, model) => {
  // The shared guard treats a provider it does not know as clear; the loop refuses instead.
  if (spendProviderFor(provider) === null) return { ok: false, reason: `Unknown provider "${provider}": the loop only launches claude, codex or opencode, which the spend guard covers.` };
  const result = evaluateLaunchSpend(provider, model);
  const refusal = spendRefusalMessage(result, "This loop worker");
  return refusal === null ? { ok: true } : { ok: false, reason: refusal };
};
