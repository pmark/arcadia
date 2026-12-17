/**
 * Words for sessions opened directly in coding agents (src/loop/directSessions.ts)
 * on Activity. Deterministic: from the host's record and the clock only. What
 * isn't known is said to be unknown; a quiet session is uncertain, never done.
 */
import type { DirectSessionView, SessionState, Status } from "../contract/operator.ts";
import { spanWords } from "./activity.ts";

export const SESSION_STATUS: Record<SessionState, Status> = { active: "working", uncertain: "blocked", ended: "done" };
export const SESSION_HEADING: Record<SessionState, string> = { active: "Active", uncertain: "Uncertain", ended: "Ended" };

const ago = (iso: string | null, now: number) => {
  const span = spanWords(iso, now);
  return !span ? "at an unknown time" : span === "under a minute" ? "under a minute ago" : `${span} ago`;
};

/** "Active 3 min ago", "Uncertain: no sign of it for 40 min; it may have closed or be waiting", "Ended 2 h ago". */
export function sessionStateWords(s: Pick<DirectSessionView, "state" | "lastEvidenceAt" | "endedAt">, now: number): string {
  if (s.state === "ended") return `Ended ${ago(s.endedAt, now)}`;
  if (s.state === "active") return `Active ${ago(s.lastEvidenceAt, now)}`;
  const span = spanWords(s.lastEvidenceAt, now);
  return `Uncertain: no sign of it for ${span ?? "an unknown time"}; it may have closed or be waiting for someone`;
}

/** "Last evidence: Reported: testing, 4 min ago". */
export function evidenceWords(s: Pick<DirectSessionView, "lastEvidence" | "lastEvidenceAt">, now: number): string {
  return `Last evidence: ${s.lastEvidence}, ${ago(s.lastEvidenceAt, now)}`;
}

/** The section's first sentence: "2 sessions open in coding agents, 1 uncertain." */
export function sessionsSentence(sessions: Pick<DirectSessionView, "state">[]): string {
  const open = sessions.filter((s) => s.state !== "ended").length;
  const uncertain = sessions.filter((s) => s.state === "uncertain").length;
  const ended = sessions.length - open;
  if (!open) return ended ? `No session open in a coding agent; ${ended} ended in the last 24 hours.` : "No session open in a coding agent.";
  return `${open} ${open === 1 ? "session" : "sessions"} open in coding agents${uncertain ? `, ${uncertain} uncertain` : ""}.`;
}

/** Rows shown at once: active sessions and those with evidence in the last two hours. The rest of the day folds away. */
export const SESSION_RECENT_HOURS = 2;

export function splitRecent<T extends Pick<DirectSessionView, "state" | "lastEvidenceAt">>(sessions: T[], now: number): { recent: T[]; earlier: T[] } {
  const recent: T[] = [];
  const earlier: T[] = [];
  for (const s of sessions) {
    const at = Date.parse(s.lastEvidenceAt);
    (s.state === "active" || (Number.isFinite(at) && now - at <= SESSION_RECENT_HOURS * 3_600_000) ? recent : earlier).push(s);
  }
  return { recent, earlier };
}

/** "3 more went quiet or ended earlier in the last 24 hours". */
export function earlierWords(n: number): string {
  return `${n} more ${n === 1 ? "session" : "sessions"} went quiet or ended earlier in the last 24 hours`;
}
