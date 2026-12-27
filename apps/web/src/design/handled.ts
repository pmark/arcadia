/**
 * What Arcadia finished by itself since the operator's last visit, in one
 * line (src/loop/triage.ts handledSince). Pure, so Catch me up, Activity and
 * the recap's snapshot say the same words.
 *
 * The count comes only from the triage record. When the record couldn't be
 * read the line says so; it never says zero over a record nobody read.
 * While triage is off there is no line at all.
 */
import type { TriageView } from "../contract/operator.ts";
import { sinceClock } from "./digest.ts";

export type HandledEntry = NonNullable<TriageView["handled"]>["entries"][number];

/** What the screens know: the record's count and list, that it couldn't be read, or nothing to say (triage off, still reading). */
export type Handled =
  | { state: "read"; since: string; count: number; entries: HandledEntry[] }
  | { state: "unread" }
  | { state: "none" };

/**
 * From one read of the triage view. `failed`: the read itself failed and
 * left nothing. Null view is triage switched off: nothing to say.
 */
export function handledOf(view: TriageView | null | undefined, failed = false): Handled {
  if (view === undefined) return failed ? { state: "unread" } : { state: "none" };
  if (view === null) return { state: "none" };
  if (!view.handled) return { state: "unread" };
  return { state: "read", since: view.handled.since, count: view.handled.count, entries: view.handled.entries };
}

const things = (count: number) => count === 1 ? "1 thing" : `${count} things`;

/** "Since 7:02 AM, Arcadia finished 3 things without you." Null when there is nothing to say. */
export function handledLine(handled: Handled, now: Date, timeZone?: string): string | null {
  if (handled.state === "none") return null;
  if (handled.state === "unread") return "Arcadia couldn't read its record of what it finished without you, so it can't say how many.";
  const when = `Since ${sinceClock(handled.since, now, timeZone)}`;
  return handled.count === 0 ? `${when}, Arcadia finished nothing without you.` : `${when}, Arcadia finished ${things(handled.count)} without you.`;
}

/** How many of the count the list doesn't carry (the host sends at most HANDLED_SHOWN). */
export const handledUnlisted = (handled: Handled): number =>
  handled.state === "read" ? Math.max(0, handled.count - handled.entries.length) : 0;
