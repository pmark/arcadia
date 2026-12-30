/**
 * Welcome side work without losing the commitment (F04). During a protected
 * focus (focusPeriod.ts) the operator can turn to something else: another of
 * their open steps, or an idea in their own words. The app says in one line
 * what that would set aside, then offers two choices, neither of which judges
 * the reason:
 *
 * - Keep it for later. The side work waits with a time or an event that
 *   brings it back. An idea is kept word for word on its project's back burner
 *   (the existing draft journal, drafts.ts); a step goes on the Focus Board's
 *   back burner (backBurner.ts).
 * - Switch now. The protection moves to the side step (or, for an idea, the
 *   protection ends with the usual recap). The displaced work goes on the back
 *   burner when it can, keeps its working record (the record the protected
 *   view last kept on the device, views/workingRecord.ts) and says when it
 *   returns.
 *
 * A return is either "when this focus ends" or a time. A time that passes
 * during a protected focus waits for its end: it comes back at a natural break,
 * like a decision put off (decisionBreak.ts). What came back is listed as
 * "Back as you asked" until the operator picks it up or puts it away.
 *
 * No store of its own: the record sits in the Cards journal beside the focus
 * (`sideWork`), every move is an ordinary park on the Focus Board, and ideas
 * are ordinary draft items.
 */
import type { CardsFile } from "./store.js";
import { activeFocus } from "./focusFirewall.js";

/** What brings set-aside work back. */
export type SideReturn = { kind: "focus-ends" } | { kind: "at"; at: string };

/** The work a side-work entry is about: a board step, a loop task (only as displaced work) or a kept idea. */
export interface SideWork {
  kind: "step" | "task" | "idea";
  /** The step's code, the task's id or the draft item's id. */
  id: string;
  project: string;
  /** The step's title, or the idea's words as kept. */
  title: string;
}

export interface SideEntry {
  id: string;
  /** kept: side work kept for later. displaced: the commitment a switch set aside. */
  role: "kept" | "displaced";
  work: SideWork;
  /** The other work: what was protected when it was kept, or what it was set aside for. */
  beside: string;
  at: string;
  /** The protected focus (its start time) it was set aside during. "focus-ends" waits for that focus to end. */
  since: string;
  returns: SideReturn;
  /** The working record the device last kept for the displaced work, as it was sent (views/workingRecord.ts KeptRecord). */
  record?: unknown;
  /** When the entry parked a board step, the park time it set; the return only brings back a step still parked by it. */
  parkedAt?: string;
  /** Why it stayed on the Focus Board instead of going on the back burner. */
  stayed?: string;
}

export interface SideWorkRecord {
  entries: SideEntry[];
}

export interface SideWorkView {
  /** Set aside and still waiting, each saying when it returns. */
  waiting: SideEntry[];
  /** Came back, as asked. */
  back: SideEntry[];
}

export type SideTarget =
  | { kind: "step"; code: string; project: string }
  | { kind: "idea"; project: string; text: string };

interface TurnAsideRequest {
  focus: Pick<SideWork, "id" | "project"> & { kind: "step" | "task"; since: string };
  target: SideTarget;
  returns: SideReturn;
}

export type SideWorkChange =
  | { keep: TurnAsideRequest }
  | { switch: TurnAsideRequest & { record?: unknown } }
  | { dismiss: string };

/** The longest a return may be set ahead. */
export const MAX_RETURN_DAYS = 30;
/** The most entries kept; the oldest come back-and-put-away ones go first. */
export const MAX_ENTRIES = 50;
/** The largest working record kept for displaced work. */
export const MAX_RECORD_BYTES = 64 * 1024;
/** The longest idea, as the draft journal takes it. */
export const MAX_IDEA_CHARS = 2000;

/** Whether an entry has come back: its focus ended, or its time came while no focus is protected. */
export function isBack(entry: SideEntry, file: Pick<CardsFile, "focus">, now: Date): boolean {
  if (entry.returns.kind === "focus-ends") return file.focus?.since !== entry.since;
  return now.getTime() >= Date.parse(entry.returns.at) && !activeFocus(file.focus, now);
}

export function sideWorkView(file: Pick<CardsFile, "focus" | "sideWork">, now: Date): SideWorkView {
  const entries = file.sideWork?.entries ?? [];
  return {
    waiting: entries.filter((entry) => !isBack(entry, file, now)),
    back: entries.filter((entry) => isBack(entry, file, now)),
  };
}

/** Checks a return from a request body. */
export function checkReturn(value: unknown, now: Date): SideReturn {
  const r = value as { kind?: unknown; at?: unknown } | null;
  if (r?.kind === "focus-ends") return { kind: "focus-ends" };
  if (r?.kind === "at" && typeof r.at === "string" && Number.isFinite(Date.parse(r.at))) {
    const at = Date.parse(r.at);
    if (at <= now.getTime()) throw new Error("That time has passed; choose a later one.");
    if (at > now.getTime() + MAX_RETURN_DAYS * 86_400_000) throw new Error(`Choose a return within ${MAX_RETURN_DAYS} days.`);
    return { kind: "at", at: new Date(at).toISOString() };
  }
  throw new Error("Choose what brings it back: when this focus ends, or a time.");
}

/** Checks the side work from a request body. */
export function checkTarget(value: unknown): SideTarget {
  const t = value as Record<string, unknown> | null;
  const project = typeof t?.project === "string" && t.project ? t.project : null;
  if (t?.kind === "step" && project && typeof t.code === "string" && t.code) return { kind: "step", code: t.code, project };
  if (t?.kind === "idea" && project && typeof t.text === "string" && t.text.trim()) {
    if (t.text.length > MAX_IDEA_CHARS) throw new Error(`Keep the idea under ${MAX_IDEA_CHARS} characters.`);
    return { kind: "idea", project, text: t.text };
  }
  throw new Error("Say what you're turning to: one of your steps, or an idea in your words.");
}

/** Checks the kept working record's size; it is kept as sent. */
export function checkRecord(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object") throw new Error("The working record must be an object.");
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_RECORD_BYTES) throw new Error("The working record is too large to keep.");
  return value;
}

/** The plain words for when it returns. */
export function returnWords(returns: SideReturn, timeZone?: string): string {
  if (returns.kind === "focus-ends") return "when this focus ends";
  return `at ${new Date(returns.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) })}`;
}

/** The back-burner reason a parked step carries: what it was set aside for and when it returns. No motive is named. */
export function parkWhy(entry: Pick<SideEntry, "role" | "beside" | "returns">): string {
  const back = entry.returns.kind === "focus-ends" ? "Comes back when that focus ends." : "Comes back at the time you chose.";
  return entry.role === "displaced"
    ? `Set aside for “${entry.beside}” by your choice. ${back}`
    : `Kept for later during the focus on “${entry.beside}”. ${back.replace("that focus", "the focus")}`;
}

/** Adds an entry, dropping the oldest ones that came back when the list is full. Mutates the file. */
export function addEntry(file: CardsFile, entry: SideEntry, now: Date): void {
  const entries = [...(file.sideWork?.entries ?? []), entry];
  while (entries.length > MAX_ENTRIES) {
    const old = entries.findIndex((e) => isBack(e, file, now));
    entries.splice(old === -1 ? 0 : old, 1);
  }
  file.sideWork = { entries };
}

/** Puts entries away: picked up again, or dismissed. Mutates the file. */
export function removeEntries(file: CardsFile, keep: (entry: SideEntry) => boolean): SideEntry[] {
  const entries = file.sideWork?.entries ?? [];
  const removed = entries.filter((entry) => !keep(entry));
  if (removed.length) file.sideWork = { entries: entries.filter(keep) };
  return removed;
}
