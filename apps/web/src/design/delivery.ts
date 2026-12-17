/**
 * Who a message goes to, said before it is sent, and what happened to it,
 * said only from the host's own answer (plan "One conversation with Rowan
 * across Operator").
 *
 * Three different recipients share the word "send":
 * - the coordinator (Rowan), through a Project's room, thread or companion;
 * - a running worker, directly: a note it reads after its current step;
 * - a stopped worker session: Resume starts a new attempt on it.
 *
 * Every outcome is read from a record, never inferred: the coordinator
 * status lookup (live, or stored only), the task the host hands back from a
 * resume (a new attempt means started; the same attempts mean a note was
 * queued), and the session's notes (delivered or missed). A refusal is shown
 * as blocked, in the host's words.
 *
 * Pure, so each case is tested without a browser.
 */
import type { LoopTask } from "../contract/operator.ts";

export type Recipient =
  /** `reach`: from the host's status lookup; "unknown" until it answers. `project` null: the host works it out. */
  | { kind: "coordinator"; name: string; project: string | null; reach: "live" | "stored" | "unknown" }
  /** A running worker, told directly. `coordinator` names who it is not. */
  | { kind: "worker"; name: string; coordinator: string }
  /** A stopped worker session, picked back up as a new attempt. */
  | { kind: "resume"; name: string; coordinator: string }
  /** Nothing can be sent: the host's refusal, word for word. */
  | { kind: "blocked"; name: string; why: string };

/** The line shown with the field, before anything is sent. */
export function recipientWords(r: Recipient): string {
  switch (r.kind) {
    case "coordinator": {
      const to = `To ${r.name}${r.project ? ` · ${r.project}` : "; it works out the Project"}.`;
      return r.reach === "stored" ? `${to} ${r.name} isn't running here, so this is saved for later, not answered now.` : to;
    }
    case "worker":
      return `To ${r.name} directly, not ${r.coordinator}: a note ${r.name} reads after the current step. Nothing new starts.`;
    case "resume":
      return `Resumes ${r.name}'s stopped session as a new attempt. Not a message to ${r.coordinator}.`;
    case "blocked":
      return `Blocked: ${r.why}`;
  }
}

/** The coordinator's reach, from the status lookup (client/coordinator.ts). */
export function reachOf(status: { live: boolean; known?: boolean }): "live" | "stored" | "unknown" {
  if (status.live) return "live";
  return status.known === false ? "unknown" : "stored";
}

/** What a send to a worker did, read from the task the host handed back. */
export type WorkerOutcome = { kind: "started"; attemptId: string; n: number } | { kind: "queued" };

/**
 * A new attempt on the returned task means the session started again; no new
 * attempt means the host left a note for the running worker. The local idea
 * of "running" never decides it: the host may have seen the worker stop, or
 * start, since the page last looked.
 */
export function workerOutcome(before: Pick<LoopTask, "attempts">, after: Pick<LoopTask, "attempts">): WorkerOutcome {
  const known = new Set(before.attempts.map((a) => a.id));
  const i = after.attempts.findIndex((a) => !known.has(a.id));
  return i < 0 ? { kind: "queued" } : { kind: "started", attemptId: after.attempts[i].id, n: i + 1 };
}

export function workerOutcomeWords(o: WorkerOutcome, name: string): string {
  return o.kind === "started" ? `Started attempt ${o.n}: ${name} picked its session back up with your words.` : `Queued for ${name}, who reads it after the current step.`;
}

/** After a message to the coordinator was stored with no live coordinator. */
export function storedOnlyWords(name: string, project: string): string {
  return `Saved only, in ${project}. ${name} isn't running here, so nobody has read it yet.`;
}
