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
import { worldWords, type Rover, type World } from "./world.ts";

export interface Stop {
  key: string;
  /** Where the view goes: a project, home base (""), or null for the whole plain. */
  look: string | null;
  title: string;
  said: string;
  /** One quieter line: how far along, who is working, when something last finished. */
  note?: string;
}

/** How long one report stays, long enough to read twice. */
export const STOP_MS = 9_000;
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

export function tourOf({ world, projects, drawn, handled, releases, now, timeZone }: TourInput): Stop[] {
  const left = world.rovers.length - drawn.length;
  const stops: Stop[] = [{ key: "all", look: null, title: worldWords(world), said: world.weather.said, ...(left > 0 ? { note: left === 1 ? "One more project is in Details." : `${left} more projects are in Details.` } : {}) }];
  for (const rover of drawn) {
    const note = [
      rover.total > 0 && `${rover.done} of ${rover.total} steps`,
      rover.bots > 0 && (rover.bots === 1 ? "one agent working" : `${rover.bots} agents working`),
      rover.lastDoneAt && `last finished something ${sinceClock(rover.lastDoneAt, now, timeZone)}`
    ].filter(Boolean).join(" · ");
    const goal = rover.goal && !rover.you && (rover.state === "drive" || rover.state === "still") ? ` ${rover.state === "drive" ? "On the way to" : "Next goal"}: ${rover.goal}` : "";
    stops.push({ key: `project:${rover.slug}`, look: rover.slug, title: rover.name, said: `${rover.said}${goal}`, ...(note ? { note: note[0].toUpperCase() + note.slice(1) } : {}) });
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
export function useTour(stops: readonly Stop[], running: boolean): { at: number; stop: Stop | null; move: (by: number) => void } {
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
      if (!document.hidden) timer = window.setTimeout(turn, STOP_MS);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [running, keys, at]);
  return { at, stop: stops[at] ?? null, move: (by) => go(at + by) };
}
