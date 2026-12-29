import type { ProtectedFocus } from "./protectedFocus.ts";
import type { KeptRecord } from "../views/workingRecord.ts";

/**
 * The last working record the open step or protected view drew (F07), kept
 * in this device's storage beside the protected focus. It is rewritten as the record
 * changes and once a minute while the view is on screen, never at exit, so an
 * abrupt close keeps the latest one. It is not rewritten while Pick up here is
 * shown, so a reload before Back on it still opens on the return. It only says what changed since; the
 * record itself is derived from the host's records on every read. Sample data
 * keeps its own key, like the focus.
 */
function key(): string {
  const samples = new URLSearchParams(window.location.search).get("source") === "fixtures";
  return samples ? "arcadia.focus.record.fixtures" : "arcadia.focus.record";
}

let fallback: string | null = null;

/** The kept record for this focus, or null when there is none or it was for another. */
export function keptRecord(focus: Pick<ProtectedFocus, "kind" | "id" | "project">): KeptRecord | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key());
  } catch {
    raw = fallback;
  }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as KeptRecord;
    if (!value || typeof value.at !== "string" || !value.record || !Array.isArray(value.seen) || !value.focus) return null;
    if (value.focus.kind !== focus.kind || value.focus.id !== focus.id || value.focus.project !== focus.project) return null;
    return value;
  } catch {
    return null;
  }
}

export function keepRecord(kept: KeptRecord): void {
  const raw = JSON.stringify(kept);
  fallback = raw;
  try {
    localStorage.setItem(key(), raw);
  } catch {
    // It still holds while this page is open.
  }
}

/** Ending the focus lets its record go. */
export function forgetRecord(): void {
  fallback = null;
  try {
    localStorage.removeItem(key());
  } catch {
    // Nothing kept.
  }
}
