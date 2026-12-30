import type { FocusSubject } from "./focusFirewall.js";

/**
 * What the operator last saw of a step or protected focus (F07), kept on the
 * host so a phone opened after the laptop compares with the later look. It
 * holds only what the host's records can't say again: when the look was, the
 * time-less keys it saw (kept drafts, pull request states) and the next action
 * it showed. The working record itself is derived from the host's records on
 * every read and is not stored here; the app keeps its own offline snapshot
 * on each device (apps/web/src/client/workingRecord.ts).
 *
 * A look only moves forward. A look older than (or as old as) the one kept is
 * refused and the kept one returned, so two devices open at once, a delayed
 * page-hide write or a device whose clock runs behind can't move it back. A
 * look stamped after the host's own clock is kept at the host's time.
 */
export interface LastLook {
  focus: Pick<FocusSubject, "kind" | "id" | "project">;
  /** When the operator last had it on screen. */
  at: string;
  /** Keys of things that carry no time of their own: kept drafts and pull request states. */
  seen: string[];
  /** The exact next action the look showed, or null when it was unknown. */
  nextAction: string | null;
}

export interface LastLooks {
  /** By lookKey. */
  [key: string]: LastLook;
}

/** Steps and foci kept at most; the oldest look goes first. */
export const MAX_LOOKS = 24;
export const MAX_SEEN = 2000;
const KINDS = new Set(["step", "task", "creative"]);

export function lookKey(focus: Pick<FocusSubject, "kind" | "id" | "project">): string {
  return `${focus.kind}:${focus.project}:${focus.id}`;
}

/** A look from the wire, checked; throws on anything malformed. */
export function checkLook(value: unknown): LastLook {
  const look = value as Partial<LastLook> | null;
  const focus = look?.focus as Partial<LastLook["focus"]> | undefined;
  if (!focus || typeof focus.kind !== "string" || !KINDS.has(focus.kind)) throw new Error("Say which step or focus was looked at.");
  for (const field of ["id", "project"] as const) {
    const text = focus[field];
    if (typeof text !== "string" || !text.trim() || text.length > 512) throw new Error(`The look's ${field} is invalid.`);
  }
  if (typeof look!.at !== "string" || !Number.isFinite(Date.parse(look!.at))) throw new Error("Say when the look was.");
  const seen = look!.seen;
  if (!Array.isArray(seen) || seen.length > MAX_SEEN || seen.some((key) => typeof key !== "string" || key.length > 1000)) throw new Error("The look's seen keys are invalid.");
  const next = look!.nextAction;
  if (next !== null && (typeof next !== "string" || next.length > 2000)) throw new Error("The look's next action is invalid.");
  return {
    focus: { kind: focus.kind, id: focus.id!, project: focus.project! },
    at: new Date(Date.parse(look!.at)).toISOString(),
    seen: [...seen],
    nextAction: next ?? null
  };
}

export function readLook(looks: LastLooks | undefined, focus: Pick<FocusSubject, "kind" | "id" | "project">): LastLook | null {
  return looks?.[lookKey(focus)] ?? null;
}

/**
 * Keep a look if it is later than the one kept; returns the look that stands.
 * Mutates `looks` in place.
 */
export function keepLook(looks: LastLooks, look: LastLook, now: Date): LastLook {
  const key = lookKey(look.focus);
  const at = Math.min(Date.parse(look.at), now.getTime());
  const kept = looks[key];
  if (kept && Date.parse(kept.at) >= at) return kept;
  const next: LastLook = { ...look, at: new Date(at).toISOString() };
  delete looks[key];
  looks[key] = next;
  const keys = Object.keys(looks);
  if (keys.length > MAX_LOOKS) {
    keys.sort((a, b) => Date.parse(looks[a].at) - Date.parse(looks[b].at));
    for (const old of keys.slice(0, keys.length - MAX_LOOKS)) delete looks[old];
  }
  return next;
}
