/**
 * The since-you-were-away digest (docs/design/calm/README.md §3.3, §3.4, §4.3).
 * Pure, so the host, the fixtures, the screen and the voice share one set of
 * numbers and words.
 *
 * - **Seen:** Focus in the foreground moves `lastSeenAt` (the host keeps it,
 *   so the phone and the laptop share one visit).
 * - **Return:** a look 30 or more minutes after `lastSeenAt`. Its digest
 *   starts at that `lastSeenAt` and is frozen as `digestSince`, so moving
 *   `lastSeenAt` while the operator reads never makes it vanish; "Got it"
 *   folds it away until the next return.
 * - **Counts:** merged is what happened since; stuck and need you are where
 *   things stand now (need you is the badge's number), with rows that
 *   arrived after `since` marked new.
 */
import type { DecisionCard, Digest, DigestRow, LoopProject, Status, VisitMarks } from "../contract/operator.ts";
import { needsYouNow } from "./attention.ts";

/** Away at least this long makes a return. */
export const AWAY_MS = 30 * 60_000;
/** Rows shown before "Show N more". */
export const DIGEST_ROWS = 12;

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/**
 * Where this look's digest starts. A look 30 minutes after the last one is a
 * return and starts at the last look; otherwise the frozen `digestSince`
 * holds (null once folded or when there was no return). The same answer
 * before and after `markSeen` records the look, so reads never race it.
 */
export function sinceOf(marks: VisitMarks, now: Date): string | null {
  const last = ms(marks.lastSeenAt);
  if (last === null) return null;
  if (now.getTime() - last >= AWAY_MS) return marks.lastSeenAt;
  return marks.digestSince;
}

/** The marks after a look at `now`; `ack` ("Got it") folds the digest away. */
export function markSeen(marks: VisitMarks, now: Date, ack = false): VisitMarks {
  return { lastSeenAt: now.toISOString(), digestSince: ack ? null : sinceOf(marks, now) };
}

const after = (at: string | null, since: number) => {
  const t = ms(at);
  return t !== null && t > since;
};
const newestFirst = (a: DigestRow, b: DigestRow) => (ms(b.at) ?? -Infinity) - (ms(a.at) ?? -Infinity);
const NEEDS_YOU: Status = "attention";

/** The digest since `since` over the loop's projects and the open cards. Empty lists when there is no `since`. */
export function composeDigest(projects: Pick<LoopProject, "slug" | "tasks">[], cards: DecisionCard[], since: string | null, order: "newest" | "source" = "newest"): Digest {
  const from = ms(since);
  if (since === null || from === null) return { since: null, merged: [], stuck: [], needYou: [] };
  const asking = cards.filter(needsYouNow);
  const askingIds = new Set(asking.map((c) => c.id));
  const needYou = asking.map((c): DigestRow => ({ kind: "card", id: c.id, project: c.project, title: c.title, status: NEEDS_YOU, at: c.createdAt, new: after(c.createdAt, from) }));
  const merged: DigestRow[] = [];
  const stuck: DigestRow[] = [];
  for (const p of projects) {
    for (const t of p.tasks) {
      if (t.mergedAt && after(t.mergedAt, from)) merged.push({ kind: "task", id: t.id, project: p.slug, title: t.title, status: "done", at: t.mergedAt, new: true });
      // A task that gave up and raised a card is counted once, under need you.
      if (t.status === "failed" && !t.withdrawn && !(t.openCardId && askingIds.has(t.openCardId))) {
        const at = t.attempts.at(-1)?.endedAt ?? t.updatedAt ?? null;
        stuck.push({ kind: "task", id: t.id, project: p.slug, title: t.title, status: "failed", at, new: after(at, from) });
      }
    }
  }
  return { since, merged: merged.sort(newestFirst), stuck: stuck.sort(newestFirst), needYou: order === "source" ? needYou : needYou.sort(newestFirst) };
}

/** Rows in the order the open line lists them: need you, then stuck, then merged. */
export const digestRows = (d: Digest): DigestRow[] => [...d.needYou, ...d.stuck, ...d.merged];

/** "7:02 AM", "yesterday 6:40 PM", "Mon 6:40 PM" or "Dec 3": a clock time, never "3 hours ago" (§3.5). `timeZone` absent: the device's. */
export function sinceClock(iso: string, now: Date, timeZone?: string): string {
  const at = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = at.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  const days = Math.round((Date.parse(day(now)) - Date.parse(day(at))) / 86_400_000);
  if (days <= 0) return time;
  if (days === 1) return `yesterday ${time}`;
  if (days < 7) return `${at.toLocaleDateString("en-US", { timeZone, weekday: "short" })} ${time}`;
  return at.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" });
}

/** The folded line as one sentence: "Since 7:02 AM: 4 merged, 1 stuck, 0 need you." Shown, announced and spoken alike. */
export function digestSentence(d: Digest, now: Date, timeZone?: string): string | null {
  if (!d.since) return null;
  const when = `Since ${sinceClock(d.since, now, timeZone)}`;
  if (digestRows(d).length === 0) return `${when}: no changes.`;
  return `${when}: ${d.merged.length} merged, ${d.stuck.length} stuck, ${d.needYou.length} need you.`;
}
