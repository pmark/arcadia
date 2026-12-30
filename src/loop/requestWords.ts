/**
 * The words for a request's own facts (workSnapshot.ts): what waits on it, by name, and its minutes.
 * Pure, with no Node imports, so the host's order and the operator app say the same thing.
 */
import type { WorkItem } from "./workSnapshot.js";

const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`);

/**
 * What waits on it, by name. Null when nothing is named: either the plans behind it disagree, or no record
 * names anything, which is not proof that nothing waits (Issues 3876 to 3880). Nothing is then said.
 * `hidden` counts names the caller won't show, so they are only counted.
 */
export function waitsOnWords(waitsOn: readonly string[] | null | undefined, hidden = 0): string | null {
  const total = (waitsOn?.length ?? 0) + hidden;
  if (!waitsOn || total === 0) return null;
  const shown = quoted(waitsOn.slice(0, 3));
  const rest = total - shown.length;
  const list = !shown.length ? (rest === 1 ? "One step" : `${rest} steps`) : rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length === 1 ? shown[0] :
    `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
  return `${list} ${total === 1 ? "waits" : "wait"} on it`;
}

/** The estimate and where it comes from, or null: with nothing to go on, say nothing. */
export function effortLine(effort: WorkItem["effort"]): string | null {
  if (!effort) return null;
  if (effort.from === "yes-no") return "under a minute";
  return `about ${effort.minutes} min, by its instructions`;
}
