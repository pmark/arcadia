/**
 * Rowan on more than one coding agent. Each agent's runtime (agentSdkRuntime.ts
 * for Claude Code, codexRuntime.ts for Codex) says when it can't answer for a
 * reason another agent doesn't share: out of usage, signed out, or unable to
 * keep one of Rowan's guarantees on this host. The chat (coordinator.ts) then
 * asks the next agent the operator allows, and the reply says so in one line.
 */
import type { CoordinatorRuntime } from "./coordinator.ts";
import { saysUsageLimit, usageResetAt } from "../../../src/loop/harness/limits.ts";
import { untilWords } from "../../../src/loop/agents.ts";

/** Why an agent can't answer this turn, when another agent might. */
export type Unavailable = "usage" | "signed-out" | "cannot-run";

/** One coding agent Rowan can run on. `id` is the harness id the operator's Coding agents setting uses. */
export interface CoordinatorAgent {
  id: string;
  /** As the operator sees it ("Claude Code", "Codex"). */
  label: string;
  runtime: CoordinatorRuntime;
  /** Names its session file (coordinator-sessions.<name>.json), so one agent's session ids never go to another. */
  sessionName: string;
}

/** Where agents out of usage are set aside until it comes back: the loop's agent state, which workers read too. */
export interface AgentRest {
  until(id: string): Date | null;
  set(id: string, until: Date): void;
}

const SIGNED_OUT = /authentication_failed|not (?:logged|signed) in|(?:log|sign) ?in (?:again|first|to)|please (?:log|sign) ?in|unauthori[sz]ed|\b401\b|invalid (?:api key|x-api-key|bearer)|(?:oauth|access|refresh) token (?:has )?(?:expired|is invalid|was revoked)|credentials? (?:expired|missing|invalid)/i;
const USAGE = /rate_limit|billing_error|quota|insufficient_quota|credit balance is too low/i;

/** Whether an agent's error says it is out of usage or signed out; null for any other failure. */
export function unavailableOf(message: string): Exclude<Unavailable, "cannot-run"> | null {
  if (saysUsageLimit(message) || USAGE.test(message)) return "usage";
  if (SIGNED_OUT.test(message)) return "signed-out";
  return null;
}

/** An agent passed over this turn, and why. */
export interface Skipped {
  label: string;
  why: Unavailable;
  message: string;
  /** For usage: when it comes back, if the message or the rest record says. */
  until?: Date;
}

/** How long a "you're out of usage" message sets an agent aside: only a real usage-limit message, never a passing rate limit. */
export function restUntil(message: string, now: Date): Date | null {
  return saysUsageLimit(message) ? usageResetAt(message, now) : null;
}

function reason(skip: Skipped, now: Date, timeZone?: string): string {
  if (skip.why === "usage") return `${skip.label} is out of usage${skip.until ? ` until ${untilWords(skip.until, now, timeZone)}` : ""}`;
  if (skip.why === "signed-out") return `${skip.label} is signed out on this host`;
  // The runtime's own first sentence says which guarantee it can't keep.
  const first = skip.message.replace(/\s+/g, " ").trim().split(/(?<=\.)\s/)[0].replace(/\.$/, "").slice(0, 200);
  return `${skip.label} was refused (${first})`;
}

/** The one line a reply carries when another agent answered: "Answered on Codex: Claude Code is out of usage until 8:00 PM." */
export function switchLine(answeredOn: string, skipped: Skipped[], now: Date, timeZone?: string): string {
  return `Answered on ${answeredOn}: ${skipped.map((skip) => reason(skip, now, timeZone)).join("; ")}.`;
}

/** Why no agent could answer, for the system note. */
export function noneLine(skipped: Skipped[], now: Date, timeZone?: string): string {
  return `no allowed coding agent could answer (${skipped.map((skip) => reason(skip, now, timeZone)).join("; ")})`;
}
