/**
 * Words for the releases view (views/Releases.tsx), pure so they are tested
 * on their own. They state what happened and who a finished thing waits on.
 * Nothing here compares weeks, counts a streak, scores anyone or reminds: a
 * week with none says none, as a fact.
 */
import type { FinishedWaiting, ReleaseWeek, ReleasesView, WaitsOn } from "../contract/operator.ts";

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

export const WAITS_ON_WORDS: Readonly<Record<WaitsOn, string>> = Object.freeze({ operator: "You", arcadia: "Arcadia", outside: "Someone outside" });

/** "Waits on you since Dec 20, 9:00 AM." */
export function waitWords(item: FinishedWaiting, timeZone: string): string {
  const who = item.waitsOn === "operator" ? "you" : item.waitsOn === "arcadia" ? "Arcadia" : "someone outside";
  return `Waits on ${who} ${item.since ? `since ${momentWords(item.since, timeZone)}` : "since a time nothing records"}.`;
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
