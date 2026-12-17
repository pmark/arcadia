/**
 * The morning brief (docs/design/calm/README.md §3.6, §4.6, §4.7): what needs
 * the operator today and what happened overnight, in at most five lines. Pure
 * and deterministic, so the host, the fixtures, the screen and the voice share
 * one set of words: the voice says exactly what the screen shows.
 *
 * It is composed on demand from the loop's own records, so it is ready
 * whenever the operator opens it, every morning included. Its "since" is the
 * digest's (the last look, when the operator has been away 30 minutes),
 * otherwise the last twelve hours: overnight.
 */
import type { Brief, DecisionCard, DigestRow, LoopProject, VisitMarks } from "../contract/operator.ts";
import { composeDigest, sinceClock, sinceOf } from "./digest.ts";

/** With no return to start from, the brief covers this much: the night. */
export const OVERNIGHT_MS = 12 * 3_600_000;
/** A title longer than this is cut at a word, so five lines stay about 25 seconds spoken. */
const TITLE_CHARS = 60;

/** Where the brief starts: the digest's since, or twelve hours ago. */
export function briefSince(marks: VisitMarks, now: Date): string {
  return sinceOf(marks, now) ?? new Date(now.getTime() - OVERNIGHT_MS).toISOString();
}

const clip = (title: string): string => {
  const t = title.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (t.length <= TITLE_CHARS) return t;
  const cut = t.slice(0, TITLE_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : TITLE_CHARS)}…`;
};

/** "Good morning", "Good afternoon" or "Good evening", by the hour where the operator is. */
export function greeting(now: Date, timeZone?: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  return hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening.";
}

const count = (n: number) => (n === 1 ? "1 thing needs you." : `${n} things need you.`);

/**
 * The brief over the loop's projects and open cards, from `since`. Lines, in
 * order: what changed since (merged, stuck), up to two highlights (the first
 * card that needs the operator, else the newest stuck and newest merged), and
 * what is next.
 */
export function composeBrief(projects: Pick<LoopProject, "slug" | "title" | "tasks">[], cards: DecisionCard[], since: string, now: Date, timeZone?: string): Brief {
  // Focus takes the first actionable card in server order, even when an older request ranks first.
  const digest = composeDigest(projects, cards, since, "source");
  const titleOf = (slug: string) => projects.find((p) => p.slug === slug)?.title ?? slug;
  const headline = `${greeting(now, timeZone)} ${digest.needYou.length === 0 ? "Nothing needs you." : count(digest.needYou.length)}`;

  const when = `Since ${sinceClock(since, now, timeZone)}`;
  const changed =
    digest.merged.length + digest.stuck.length === 0 ? `${when}: nothing merged and nothing stuck.` : `${when}: ${digest.merged.length} merged, ${digest.stuck.length} stuck.`;

  const say = (r: DigestRow, word: string) => `${word} in ${titleOf(r.project)}: ${clip(r.title)}.`;
  const highlights = [
    digest.needYou[0] && say(digest.needYou[0], "First for you"),
    digest.stuck[0] && say(digest.stuck[0], "Stuck"),
    digest.merged[0] && say(digest.merged[0], "Merged")
  ].filter((l): l is string => Boolean(l));

  const next = projects.flatMap((p) => p.tasks.filter((t) => t.status === "ready").map((t) => ({ p, t })))[0];
  const lines = [changed, ...highlights.slice(0, 2), ...(next ? [`Next up in ${next.p.title}: ${clip(next.t.title)}.`] : [])];

  return { at: now.toISOString(), since, headline, lines, spoken: [headline, ...lines].join(" "), needYou: digest.needYou, merged: digest.merged, stuck: digest.stuck };
}
