/**
 * Words for the releases view (views/Releases.tsx), pure so they are tested
 * on their own. They state what happened and who a finished thing waits on.
 * Nothing here compares weeks, counts a streak, scores anyone or reminds: a
 * week with none says none, as a fact.
 */
import type { FinishedWaiting, ReleaseLine, ReleaseWeek, ReleasesView, WaitsOn } from "../contract/operator.ts";

/** "Dec 21" in the view's time zone. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "Dec 21, 3:10 PM" in the view's time zone. */
export function momentWords(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/** "This week" for the first, then "Dec 7 – Dec 13". */
export function weekName(week: ReleaseWeek, index: number): string {
  return index === 0 ? "This week" : `${dayWords(week.from)} – ${dayWords(week.to)}`;
}

export function countWords(n: number): string {
  return n === 0 ? "No releases reached customers" : `${n} ${n === 1 ? "release" : "releases"} reached customers`;
}

/** The one sentence at the top: this week, by product, and what can't be counted. */
export function releasesSentence(view: ReleasesView): string {
  const week = view.weeks[0];
  if (!week || week.products.length === 0) {
    return view.notTracked.length > 0 ? "No product says how its releases are recognized yet, so none are counted." : "There are no products yet.";
  }
  const from = week.products.filter((product) => product.releases.length > 0).map((product) => `${product.title} ${product.releases.length}`);
  return `${countWords(week.count)} this week${from.length > 0 ? `: ${from.join(", ")}` : ""}.`;
}

/** A build's own code ("3c9f250cc78b", "page-3c9f250cc78b") or a bare date or time, which tells an operator nothing the time doesn't. */
const CODE = /^(?:page-)?(?=[0-9a-f]*[a-f])[0-9a-f]{6,40}$|^\d{4}-\d{2}-\d{2}[\dtz:._+-]*$/i;
/** Words that only say a release happened: two codes, a bare date, a merge. */
const EMPTY = [/^\S+ → \S+$/, /^Release \d{4}-\d{2}-\d{2}(?: \(\d+\))?$/, /^Merge (?:pull request|branch) /];

/**
 * What a release brought, in its own words when it has any: "Version 1.4:
 * calmer sounds", "Family Unlock screen on every platform". Build codes,
 * pull request numbers and file counts stay out; with nothing left to say,
 * it is an update.
 */
export function releaseName(release: Pick<ReleaseLine, "version" | "changes">): string {
  const numbered = CODE.test(release.version) || !/\d/.test(release.version) ? null : `Version ${release.version}`;
  const said = (release.changes ?? "").split("\n")[0].replace(/ \(\d+ of \d+ files changed since .*$/, "").replace(/ \(#\d+\)/g, "").trim();
  if (!said || EMPTY.some((empty) => empty.test(said))) return numbered ?? "Updated";
  const words = said.length > 140 ? `${said.slice(0, 139).trimEnd()}…` : said;
  return numbered && !words.startsWith("Version ") ? `${numbered}: ${words}` : words;
}

/** When it reached customers and what its check found: "Dec 31, 9:06 PM · check passed". */
export function releaseFacts(release: ReleaseLine, timeZone: string): string {
  const check = !release.health ? "not checked" : release.health.failures.length ? "check found a problem" : "check passed";
  return [momentWords(release.firstUsableAt, timeZone), release.addedLater ? "added later" : "", check].filter(Boolean).join(" · ");
}

/** Which products a week may be missing some of, or null when all were read. */
export function unreadWords(view: ReleasesView): string | null {
  if (!view.unread.length) return null;
  return `There may be more: ${new Intl.ListFormat("en-US").format(view.unread.map((product) => product.title))} couldn't be read last time.`;
}

export const WAITS_ON_WORDS: Readonly<Record<WaitsOn, string>> = Object.freeze({ operator: "Waits on you", arcadia: "Waits on Arcadia", outside: "Waits on someone outside" });

/** "Waits on you since Dec 20, 9:00 AM." */
export function waitWords(item: FinishedWaiting, timeZone: string): string {
  return `${WAITS_ON_WORDS[item.waitsOn]} ${item.since ? `since ${momentWords(item.since, timeZone)}` : "since a time nothing records"}.`;
}

/** The waiting list in three groups, in a fixed order (never by urgency): the operator, Arcadia, someone outside. */
export function waitingGroups(waiting: FinishedWaiting[]): { waitsOn: WaitsOn; items: FinishedWaiting[] }[] {
  return (["operator", "arcadia", "outside"] as const).map((waitsOn) => ({ waitsOn, items: waiting.filter((item) => item.waitsOn === waitsOn) })).filter((group) => group.items.length > 0);
}

/** "App Store" or the site's name, for a release's channel. */
export function channelWords(channel: string): string {
  if (channel.startsWith("app-store:")) return "App Store";
  try {
    return new URL(channel.replace(/^site:/, "")).hostname;
  } catch {
    return channel;
  }
}
