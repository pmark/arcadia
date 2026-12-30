/**
 * The since-you-were-away digest (docs/design/calm/README.md §3.3, §3.4, §4.3).
 * Pure, so the host, the fixtures, the screen and the voice share one set of
 * numbers and words.
 *
 * - **Seen:** only the operator's deliberate "Got it" moves `lastSeenAt` (the
 *   host keeps it, so the phone and the laptop share one visit). Having Focus
 *   open, visible, paired, scrolled or idle on a timer records nothing.
 * - **Got it:** acknowledges the recap that was shown, through the time it was
 *   composed (`Digest.at`), and nothing newer: a row that arrived after that
 *   stays unread on every device until the next "Got it". It resolves nothing.
 * - **Return:** a look 30 or more minutes after `lastSeenAt`. Its digest
 *   starts at that `lastSeenAt` and is frozen as `digestSince`, so moving
 *   `lastSeenAt` while the operator reads never makes it vanish; "Got it"
 *   folds it away until the next return.
 * - **Counts:** merged is what happened since; stuck and need you are where
 *   things stand now (need you is the badge's number), with rows that
 *   arrived after `since` marked new.
 */
import { notYours } from "../../../../src/loop/notYours.ts";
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

/**
 * The marks after a look at `now`. `ack` ("Got it") acknowledges the recap as
 * it was shown, through `through` (its `Digest.at`; `now` when absent, never
 * later than `now`): what arrived after that stays in the next digest.
 */
export function markSeen(marks: VisitMarks, now: Date, ack = false, through?: string | null): VisitMarks {
  const kept = marks.ackedThrough ? { ackedThrough: marks.ackedThrough } : {};
  if (!ack) return { lastSeenAt: now.toISOString(), digestSince: sinceOf(marks, now), ...kept };
  const asked = ms(through ?? null);
  let at = Math.min(asked ?? now.getTime(), now.getTime());
  const before = ms(marks.ackedThrough ?? null);
  if (before !== null && before > at) at = before;
  const iso = new Date(at).toISOString();
  return { lastSeenAt: iso, digestSince: iso, ackedThrough: iso };
}

/** With nothing ever acknowledged, the first recap covers this much, read-only. */
export const FIRST_WINDOW_MS = 12 * 3_600_000;

/**
 * Where the digest for these marks starts. A host where nothing was ever
 * acknowledged gets a read-only first window, so its first recap shows and can
 * be acknowledged without any read seeding a mark.
 */
export function digestStart(marks: VisitMarks, now: Date): string | null {
  if (marks.lastSeenAt === null && !marks.ackedThrough) return new Date(now.getTime() - FIRST_WINDOW_MS).toISOString();
  return sinceOf(marks, now);
}

/**
 * The digest for the kept marks at `now`, stamped with when it was composed
 * (`at`, what its "Got it" acknowledges). Rows at or before the last "Got it"
 * were acknowledged and drop out; when none is left the digest is folded.
 */
export function digestFor(marks: VisitMarks, projects: Pick<LoopProject, "slug" | "tasks">[], cards: DecisionCard[], now: Date): Digest {
  const at = now.toISOString();
  const since = digestStart(marks, now);
  const digest = composeDigest(since === null ? [] : projects, since === null ? [] : cards, since);
  const acked = ms(marks.ackedThrough ?? null);
  if (acked === null || digest.since === null) return { ...digest, at };
  const unread = (rows: DigestRow[]) => rows.filter((r) => after(r.at, acked));
  const left = { merged: unread(digest.merged), stuck: unread(digest.stuck), needYou: unread(digest.needYou) };
  if (left.merged.length + left.stuck.length + left.needYou.length === 0) return { since: null, merged: [], stuck: [], needYou: [], at };
  return { since: digest.since, ...left, at };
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
      // A scheduled check isn't a merge. Real pull requests still count.
      if (t.scheduleId && !t.attempts.some((a) => a.links.some((link) => link.includes("/pull/")))) continue;
      if (t.mergedAt && after(t.mergedAt, from)) merged.push({ kind: "task", id: t.id, project: p.slug, title: t.title, status: "done", at: t.mergedAt, new: true });
      // A task that gave up and raised a card is counted once, under need you.
      // A failure Arcadia's sandbox caused, or one stood down or already accepted, isn't stuck on the operator (notYours.ts).
      if (t.status === "failed" && !t.withdrawn && !notYours(t.attempts.at(-1)) && !(t.openCardId && askingIds.has(t.openCardId))) {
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

/**
 * The folded line as one sentence: "Since 7:02 AM: 4 merged, 1 stuck, 0 need you." Shown, announced and spoken alike.
 * `needsYou`: the one number (design/attention.ts), the Focus badge's, which also counts plans stopped at the
 * operator; the digest's own rows are only the requests. Focus passes it, so "need you" is one number there (issue 3990).
 */
export function digestSentence(d: Digest, now: Date, timeZone?: string, needsYou: number = d.needYou.length): string | null {
  if (!d.since) return null;
  const when = `Since ${sinceClock(d.since, now, timeZone)}`;
  if (digestRows(d).length === 0) return `${when}: no changes.`;
  return `${when}: ${d.merged.length} merged, ${d.stuck.length} stuck, ${needsYou} need you.`;
}
