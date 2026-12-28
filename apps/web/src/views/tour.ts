/**
 * The tour of the rover world (docs/design/zen/rover-world.md, "The tour"):
 * one short status report after another, round and round, while the view goes
 * to what each is about. Pure, apart from the clock that turns it. It goes in
 * the portfolio's own order, so it never says which matters most.
 */
import { useEffect, useState } from "react";
import type { Portfolio, ReleasesView } from "../contract/operator.ts";
import { sinceClock } from "../design/digest.ts";
import { handledLine, type Handled } from "../design/handled.ts";
import { inPlainWords } from "./one.ts";
import { BASE, botWords, isBot, ROVER, spotWords } from "./spots.ts";
import { worldWords, type Rover, type World } from "./world.ts";

export interface Stop {
  key: string;
  /** Where the view goes: a project, home base (""), or null for the whole plain. */
  look: string | null;
  /** What it looks at there: the base, the rover or one robot (views/spots.ts). */
  part?: string;
  title: string;
  said: string;
  /** One quieter line: how far along, who is working, when something last finished. */
  note?: string;
}

/** How long one report stays, long enough to read twice. */
export const STOP_MS = 9_000;
/** One robot of several: the view has only a step to go, and there is less to read. */
export const BOT_MS = 5_000;
export const stopMs = (part: string | undefined | null) => (part && isBot(part) ? BOT_MS : STOP_MS);
/** After the operator takes hold of the view, the tour waits this long before it goes on. */
export const HOLD_MS = 30_000;

export interface TourInput {
  world: World;
  /** Their names, so technical titles can be said plainly. */
  projects: Portfolio["projects"];
  /** The rovers the scene draws; the others are only counted. */
  drawn: readonly Rover[];
  handled: Handled;
  releases: ReleasesView | null;
  now: Date;
  timeZone?: string;
}

const list = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

const changes = (titles: readonly string[]) => (titles.length === 1 ? `“${titles[0]}”.` : `${titles.length} changes: ${titles.slice(0, 3).map((title) => title.replace(/[.\s]+$/, "")).join(" · ")}.`);

/** What merged while the sheet was open, one report for each project, without saying who merged it: everything landed that wasn't in `was`. */
export function launchedStops({ rovers, pad }: World, was: ReadonlySet<string>): Stop[] {
  const stop = (look: string, name: string | null, landed: Rover["pad"]["landed"]): Stop[] => {
    const news = landed.filter(({ key }) => !was.has(key));
    return news.length ? [{ key: `launched:${news[0].key}`, look, title: name ? `Liftoff at ${name}` : "Liftoff", said: `Merged: ${changes(news.map(({ title }) => title))}` }] : [];
  };
  return [...rovers.flatMap((rover) => stop(rover.slug, rover.name, rover.pad.landed)), ...stop("", null, pad.landed)];
}

/** A goal reached or a release this recent is still news in the tour. */
const NEWS_MS = 7 * 24 * 60 * 60_000;
/** The project's own achievement, right after its status: only what a record says happened. */
function honorOf({ slug, name, reached, released }: Rover, now: Date, timeZone?: string): Stop[] {
  const recent = (at: string) => { const ago = now.getTime() - Date.parse(at); return ago >= 0 && ago < NEWS_MS; };
  const goal = reached && recent(reached.at) ? reached : null;
  const release = released && recent(released.at) ? released : null;
  if (!goal && !release) return [];
  const said = [goal && `It finished ${goal.title ?? "every step"} (${sinceClock(goal.at, now, timeZone)}).`, release && `Its newest release reached customers (${sinceClock(release.at, now, timeZone)}).`].filter(Boolean).join(" ");
  return [{ key: `honor:${slug}`, look: slug, title: goal ? `${name} reached a goal` : `${name} reached its customers`, said, ...(reached ? { note: reached.count === 1 ? "Its first goal reached." : `${reached.count} goals reached so far.` } : {}) }];
}

export function tourOf({ world, projects, drawn, handled, releases, now, timeZone }: TourInput): Stop[] {
  const left = world.rovers.length - drawn.length;
  const stops: Stop[] = [{ key: "all", look: null, title: worldWords(world), said: world.weather.said, ...(left > 0 ? { note: left === 1 ? "One more project is in the list." : `${left} more projects are in the list.` } : {}) }];
  for (const rover of drawn) {
    const ready = rover.pad.ready.filter(({ phase }) => !phase).length;
    const note = [
      ready > 0 && (ready === 1 ? "one change ready to launch" : `${ready} changes ready to launch`),
      rover.pad.landed.length > 0 && (rover.pad.landed.length === 1 ? "one change merged lately" : `${rover.pad.landed.length} changes merged lately`),
      rover.total > 0 && `${rover.done} of ${rover.total} steps`,
      rover.bots > 0 && (rover.bots === 1 ? "one agent working" : `${rover.bots} agents working`),
      rover.lastDoneAt && `last finished something ${sinceClock(rover.lastDoneAt, now, timeZone)}`
    ].filter(Boolean).join(" · ");
    const goal = rover.goal && !rover.you && (rover.state === "drive" || rover.state === "still") ? ` ${rover.state === "drive" ? "On the way to" : "Next goal"}: ${rover.goal}` : "";
    // Its base first, all of it; then the rover; then each robot.
    const base = spotWords(rover, BASE, now, timeZone);
    stops.push({ key: `base:${rover.slug}`, look: rover.slug, part: BASE, title: base.title, said: base.said });
    stops.push({ key: `project:${rover.slug}`, look: rover.slug, part: ROVER, title: rover.name, said: `${rover.said}${goal}`, ...(note ? { note: note[0].toUpperCase() + note.slice(1) } : {}) }, ...honorOf(rover, now, timeZone));
    for (const bot of rover.crew) {
      const { title, said } = botWords(bot, rover.slug, now.getTime());
      stops.push({ key: `bot:${rover.slug}:${bot.id}`, look: rover.slug, part: bot.id, title, said });
    }
  }
  const line = handled.state === "read" && handled.count === 0 ? null : handledLine(handled, now, timeZone);
  if (line) {
    const done = handled.state === "read" ? handled.entries.slice(0, 3).map(({ title }) => inPlainWords(title, projects, "").title).filter(Boolean) : [];
    stops.push({ key: "handled", look: "", title: line, said: done.map((title) => title.replace(/[.\s]+$/, "")).join(" · ") });
  }
  const week = releases?.weeks[0];
  if (week && week.count > 0) {
    const products = week.products.filter((product) => product.releases.length > 0).map((product) => (product.releases.length > 1 ? `${product.title} (${product.releases.length})` : product.title));
    stops.push({ key: "releases", look: "", title: week.count === 1 ? "One release reached customers this week." : `${week.count} releases reached customers this week.`, said: products.length ? `${list(products)}.` : "", ...(releases.unread.length ? { note: "Some places couldn't be read, so there may be more." } : {}) });
  }
  return stops;
}

/**
 * Which report is showing. It goes on by itself while `running`, starts again
 * after the last, and waits while the page is hidden. A report whose project
 * went away gives its turn to the next.
 */
export function useTour(stops: readonly Stop[], running: boolean): { at: number; stop: Stop | null; move: (by: number) => void; first: () => void } {
  const [{ key, place }, setShown] = useState({ key: "all", place: 0 });
  const found = stops.findIndex((stop) => stop.key === key);
  const at = found >= 0 ? found : Math.min(place, Math.max(0, stops.length - 1));
  const go = (to: number) => {
    if (!stops.length) return;
    const next = (to + stops.length) % stops.length;
    setShown({ key: stops[next].key, place: next });
  };
  // The keys, not the reports: new words for a report never restart its time.
  const keys = stops.map((stop) => stop.key).join("\n");
  const brief = stopMs(stops[at]?.part) === BOT_MS;
  useEffect(() => {
    if (!running || !keys) return;
    const all = keys.split("\n");
    let timer = 0;
    const turn = () => {
      const next = (at + 1) % all.length;
      setShown({ key: all[next], place: next });
    };
    const arm = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(turn, brief ? BOT_MS : STOP_MS);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [running, keys, at, brief]);
  return { at, stop: stops[at] ?? null, move: (by) => go(at + by), first: () => go(0) };
}
