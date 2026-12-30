import type { FocusSubject } from "../contract/operator.ts";
import type { KeptRecord } from "../views/workingRecord.ts";

/**
 * The last working record the open step or protected view drew (F07), kept
 * in this device's storage beside the protected focus. It is rewritten as the record
 * changes, once a minute while the view is on screen, and when it goes out of
 * view. It is not rewritten while Pick up here is
 * shown, so a reload before Back on it still opens on the return. It is this
 * device's offline snapshot, for when the host can't be reached: what the
 * operator last saw on any device is kept on the host (src/loop/lastLook.ts),
 * and the record itself is derived from the host's records on every read.
 * Sample data keeps its own key, like the focus.
 */
function key(ordinary: boolean): string {
  const samples = new URLSearchParams(window.location.search).get("source") === "fixtures";
  return `arcadia.focus.record${ordinary ? ".ordinary" : ""}${samples ? ".fixtures" : ""}`;
}

const fallback = new Map<string, string>();

/** The kept record for this focus, or null when there is none or it was for another. */
export function keptRecord(focus: Pick<FocusSubject, "kind" | "id" | "project">, ordinary = false): KeptRecord | null {
  const storageKey = key(ordinary);
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    raw = fallback.get(storageKey) ?? null;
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

export function keepRecord(kept: KeptRecord, ordinary = false): void {
  const storageKey = key(ordinary);
  const raw = JSON.stringify(kept);
  fallback.set(storageKey, raw);
  try {
    localStorage.setItem(storageKey, raw);
  } catch {
    // It still holds while this page is open.
  }
}

/** Ending the focus lets its record go. */
export function forgetRecord(): void {
  const storageKey = key(false);
  fallback.delete(storageKey);
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Nothing kept.
  }
}
