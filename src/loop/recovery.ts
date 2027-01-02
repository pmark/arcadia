/**
 * What Arcadia does by itself about a failed task, before it asks the operator.
 *
 * Until now every first failure became the operator's card, and "Escalate"
 * only filed a proposal nobody worked on. Most of those failures were
 * Arcadia's own: a worker that never started, one whose last words couldn't be
 * read, a sandbox that refused a write, a fix for a pull request that had
 * already merged. This module names each such situation and how many fresh
 * tries it earns; tick.ts carries it out. The operator is asked once those
 * tries are used up, or at once when only they can act (money, a sign-in, a
 * wrong plan). docs/loop.md "When a task gets stuck" is the table for people.
 *
 * Pure: no files, no clock, no GitHub.
 */
import { isHostDeployTask, isOperatorTask, isVisionBoardProof } from "./model.js";
import { notYours } from "./notYours.js";
import { PERSONAS } from "./personas.js";
import type { DecisionCard, LoopPlan, LoopProject, LoopTask, TaskAttempt } from "./types.js";
import { sampleAttempt } from "./startupSample.js";

/** Set to 0 to put every failure back in front of the operator at once. */
export const RECOVERY_ENV = "ARCADIA_RECOVERY";

export const SITUATIONS = ["no-start", "no-outcome", "stalled", "code", "blocked", "wrong-role", "asked"] as const;
export type Situation = typeof SITUATIONS[number];

/** Fresh tries Arcadia makes by itself before the operator hears of it. */
const TRIES: Record<Situation, number> = { "no-start": 3, "no-outcome": 1, stalled: 1, code: 1, blocked: 1, "wrong-role": 1, asked: 1 };
/** Waits before each try at a worker that didn't start: what stopped it is usually passing. */
const NO_START_WAIT_MINUTES = [5, 30, 120];

export interface Recovery {
  situation: Situation;
  /** The earliest time to start. */
  notBefore: Date;
  /** Prefer another coding agent than the one that got stuck. */
  otherAgent: boolean;
  /** Hand the task to this persona: the one it had may not do the work it asks for. */
  persona?: LoopTask["persona"];
  /** What the operator wrote with "Try again" or "Escalate". */
  note?: string;
}

/** Only the operator can change these, so a fresh worker would only hit them again. */
const OPERATOR_ONLY = new RegExp([
  /\b(?:billing|payments? (?:have |has )?(?:failed|method|is due)|spending limit|past due|subscription|purchase)\b/,
  /\b(?:sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|2fa|two-factor|passkeys?|passwords?|credentials?|api keys?|secrets?)\b[^.\n]{0,60}\b(?:needed|required|missing|expired|invalid|absent|not (?:set|available|configured|present))\b/,
  /\b(?:needs?|requires?|missing|without|expired|provide|no)\b[^.\n]{0,40}\b(?:sign[- ]?in|log[- ]?in|2fa|passkey|password|credentials?|api key|secret|access to)\b/,
  /\boperator(?:'s)? (?:approval|decision|permission|must|needs to|has to)\b/,
  /\bwaiting (?:on|for) the operator\b/
].map((part) => part.source).join("|"), "i");

const NO_OUTCOME = /^Worker exited (?:with code \d+|without a code) and no outcome line\b|\bstopped without an exit code\b/;
const READ_ONLY_ROLE = /\b(?:read-only|report-only|may not|not allowed to|role|brief)\b[^.\n]{0,80}\b(?:push|commit|edit|change code|pull request)\b/i;

/** Plans whose tasks start by hand (the Focus Board, a conversation, a pull request fix) and stay paused, so the queue never starts them. */
const HAND_PLANS = new Set(["board", "conversation", "pr-flow"]);
export const isHandPlan = (plan: Pick<LoopPlan, "source">): boolean => !!plan.source && HAND_PLANS.has(plan.source.kind);

export const recoveryOn = (env: NodeJS.ProcessEnv = process.env): boolean => env[RECOVERY_ENV] !== "0";

/** Which known situation a failed attempt is, or null when it isn't one a fresh worker can help with. */
export function situationOf(task: LoopTask, attempt: TaskAttempt): Situation | null {
  // A stopped handoff had its own retry, and its one message is already with the operator.
  if (attempt.outcome !== "failed" || attempt.usageLimited || attempt.hostDeploy || attempt.handoffFailed) return null;
  const summary = attempt.summary ?? "";
  if (attempt.workerId === null || /\bnever started its process\b/.test(summary)) return "no-start";
  if (NO_OUTCOME.test(summary)) return "no-outcome";
  if (attempt.stalled) return "stalled";
  if (attempt.cause && !PERSONAS[task.persona].mutates && READ_ONLY_ROLE.test(summary)) return "wrong-role";
  if (attempt.cause === "blocked") return "blocked";
  // spec and intent need the step or the plan changed first, and a worker that says another try won't help is believed.
  return attempt.cause === "spec" || attempt.cause === "intent" || attempt.final ? null : "code";
}

/** Arcadia's own tries at the end of this task's history: the operator's own launch starts the count again. */
function triesSpent(task: LoopTask, situation: Situation): number {
  let spent = 0;
  for (let i = task.attempts.length - 1; i >= 0 && task.attempts[i].recovery; i -= 1) {
    const attempt = task.attempts[i];
    if (attempt.usageLimited) continue;
    const neverRan = situationOf(task, attempt) === "no-start";
    // A try that never got a worker, or the first one to run after those, isn't yet a second go at the work.
    if (situation === "no-start" ? neverRan : !neverRan && attempt.recovery!.situation !== "no-start") spent += 1;
  }
  return spent;
}

/**
 * What Arcadia does next about this task, or null when it is the operator's
 * (or nothing is wrong). `card` is the failed card of the last attempt.
 */
export function recoveryFor(project: LoopProject, task: LoopTask, card: DecisionCard | null, env: NodeJS.ProcessEnv = process.env): Recovery | null {
  const attempt = task.attempts.at(-1);
  const plan = project.plans.find((item) => item.id === task.planId);
  if (!attempt?.endedAt || !plan || plan.parked || task.withdrawn || task.acceptance.length === 0) return null;
  if (plan.status !== "approved" && !isHandPlan(plan)) return null;
  if (task.onHold || isOperatorTask(task) || isHostDeployTask(project, task, env) || task.boardCode?.startsWith("DEPLOY-")) return null;
  // Help over time's grant covers one attempt, and the vision proof is only as good as an unprompted run.
  if (attempt.launchedBy === "help" || sampleAttempt(attempt) || attempt.resetByOperator || isVisionBoardProof(project.slug, plan.title, task)) return null;
  // The same ceiling the loop puts on a question that keeps coming back.
  if (task.attempts.filter((item) => !item.usageLimited).length >= project.settings.maxAttempts * 3) return null;

  const answer = card?.answer ?? null;
  const said = answer?.by === "operator" ? answer.optionId : null;
  const notYet = notYours(attempt);
  if (notYet === "accepted" || notYet === "stood-down") return null;
  const situation = situationOf(task, attempt);

  // The operator's own word on this failure outranks the count: "try again" and "escalate" each start one fresh worker.
  if (said) {
    const note = answer?.note ? { note: answer.note } : {};
    if (task.status === "ready" && (said === "retry" || said === "unblocked") && isHandPlan(plan)) return { ...plain("asked"), ...note };
    if (task.status === "failed" && said === "escalate") return { ...plain(situation ?? "blocked"), otherAgent: true, ...note };
    return null;
  }
  if (!situation || (task.status !== "needs-you" && task.status !== "failed")) return null;
  // Answered by nobody and not taken over by Arcadia: only an open card, or one Arcadia closed to try again, counts.
  if (answer && !attempt.recovering) return null;
  if (!answer && !card) return null;
  if (situation === "blocked" && OPERATOR_ONLY.test(attempt.summary ?? "")) return null;
  const spent = triesSpent(task, situation);
  if (spent >= TRIES[situation]) return null;
  if (situation === "no-start") {
    const wait = NO_START_WAIT_MINUTES[Math.min(spent, NO_START_WAIT_MINUTES.length - 1)];
    return { situation, notBefore: new Date(Date.parse(attempt.endedAt) + wait * 60_000), otherAgent: spent > 0 };
  }
  return {
    ...plain(situation),
    otherAgent: situation === "blocked" || situation === "no-outcome",
    ...(situation === "wrong-role" ? { persona: "ellis" as const } : {})
  };

  function plain(kind: Situation): Recovery {
    return { situation: kind, notBefore: new Date(0), otherAgent: false };
  }
}

const WHAT_HAPPENED: Record<Situation, string> = {
  "no-start": "The last worker never started, so nothing was tried yet.",
  "no-outcome": "The last worker stopped without a readable last line, so its work may be finished, half done or not begun.",
  stalled: "The last worker went quiet twice and was stopped. Run anything that can hang in the background with a timeout.",
  code: "The last worker's change didn't meet the criteria yet.",
  blocked: "Something outside the work stopped the last worker.",
  "wrong-role": "The last worker's role may not change code, and this task needs it. Yours may.",
  asked: "The operator asked for another try."
};

/** What a recovery worker is told on top of the usual brief. */
export function recoveryNote({ situation, note }: Pick<Recovery, "situation" | "note">): string {
  return [
    "## You are clearing a stuck task",
    "",
    `${WHAT_HAPPENED[situation]} Arcadia sent you before bothering the operator. The earlier attempts are under "Earlier on this task".`,
    ...(note ? ["The operator wrote about it:", ...note.split("\n").map((line) => `> ${line}`)] : []),
    "1. Check first whether the task is already done or no longer needed: look at the branches, pull requests and live state it names. If it is, finish done and give the evidence.",
    "2. Otherwise find another way to the same criteria. Repeating the step that failed, unchanged, isn't one. Stay inside your permissions: never work around a refusal, a guard or an approval.",
    "3. If one step really is only the operator's (paying, signing in, approving, publishing), finish everything around it and end needs-you with that one step, ready to do: the exact link or command, and how to tell it worked.",
    "4. If you learned something that would stop the next worker too, record it in a project skill or the project's notes in the same pull request."
  ].join("\n");
}

/** The note on a card Arcadia closed because it is trying again. */
export const RECOVERING_NOTE = "Arcadia is trying this again by itself. It asks you only if that doesn't work.";

/** The pull request a "Fix PR #N" task is about, from the id it carries (prFlow.ts fixSourceId). */
export function fixTarget(task: Pick<LoopTask, "sourceId">): { repo: string; number: number; url: string; head: string } | null {
  const match = /^pr-flow:([a-z0-9_.-]+\/[a-z0-9_.-]+)#(\d+)@([0-9a-f]+)$/i.exec(task.sourceId ?? "");
  return match ? { repo: match[1], number: Number(match[2]), url: `https://github.com/${match[1]}/pull/${match[2]}`, head: match[3] } : null;
}
