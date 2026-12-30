/**
 * Finding the way round the rover world (docs/design/zen/rover-world.md,
 * "Getting around"): each project is its base, then its rover, then each of
 * its robots. Pure: where a step leads, and the few words said there. More
 * comes only when it is asked for.
 */
import { spanWords } from "../design/activity.ts";
import { href } from "../client/router.ts";
import { saidWithWhy, type Bot, type Rover } from "./world.ts";
import { factOf } from "./worldRows.ts";

export const BASE = "base";
export const ROVER = "rover";

/** One place to stop at. `part` is "base", "rover" or a robot's id. */
export interface Spot {
  slug: string;
  part: string;
}

export const partsOf = (rover: Rover): string[] => [BASE, ROVER, ...rover.crew.map(({ id }) => id)];
export const isBot = (part: string) => part !== BASE && part !== ROVER;

export const spotsOf = (rovers: readonly Rover[], botsOnly = false): Spot[] =>
  rovers.flatMap((rover) => partsOf(rover).filter((part) => !botsOnly || isBot(part)).map((part) => ({ slug: rover.slug, part })));

/** The next or the previous stop, round and round. From nowhere, the first or the last. A robot that has gone gives its place to its project. */
export function stepFrom(spots: readonly Spot[], from: Spot | null, by: 1 | -1): Spot | null {
  if (!spots.length) return null;
  let at = from ? spots.findIndex(({ slug, part }) => slug === from.slug && part === from.part) : -1;
  if (at < 0 && from) {
    const here = spots.filter(({ slug }) => slug === from.slug);
    if (here.length) return here[by > 0 ? 0 : here.length - 1];
  }
  if (at < 0) at = by > 0 ? -1 : 0;
  return spots[(at + by + spots.length) % spots.length];
}

/** What comes by itself after this part of a visit; null after the last. */
export function afterPart(rover: Rover, part: string): string | null {
  const parts = partsOf(rover);
  const at = parts.indexOf(part);
  return at < 0 ? null : parts[at + 1] ?? null;
}

export interface SpotWords {
  title: string;
  said: string;
  /** Behind "More". */
  facts: [name: string, value: string][];
  link: { to: string; words: string } | null;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Its last words, cut where a glance ends. */
const short = (text: string, most = 220) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);

export function botWords(bot: Bot, slug: string | null, now: number): SpotWords {
  const since = spanWords(bot.startedAt, now);
  const seen = spanWords(bot.activeAt, now);
  const facts: [string, string | null | undefined | false][] = [
    ["Right now", bot.steps?.now],
    ["Steps", bot.steps && bot.steps.total > 0 && `${bot.steps.done} of ${bot.steps.total}`],
    ["Last words", bot.last && short(bot.last)],
    ["Last seen", seen && `${seen} ago`],
    ["Runs on", bot.agent !== bot.who && bot.agent],
    ["Exact words", bot.exact]
  ];
  return {
    title: bot.title,
    said: bot.direct ? `You opened this in ${bot.who}${since ? ` ${since} ago` : ""}.`
      : bot.state === "quiet" ? `${bot.who} has gone quiet. Arcadia is watching it.`
      : `${bot.who} is on it${since ? `, for ${since} now` : ""}.`,
    facts: facts.filter((fact): fact is [string, string] => !!fact[1]),
    link: bot.direct || !slug ? { to: href({ name: "activity" }), words: "See it in Activity" }
      : { to: href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: bot.id, ...(bot.session ? { session: true } : {}) } }), words: bot.session ? "Open the session" : "Open the task" }
  };
}

/** What stands at one stop. A robot that isn't there any more is answered by its rover. */
export function spotWords(rover: Rover, part: string, now: Date, timeZone?: string): SpotWords {
  const bot = rover.crew.find(({ id }) => id === part);
  if (bot) return botWords(bot, rover.slug, now.getTime());
  const project = { to: href({ name: "project", slug: rover.slug, tab: "map", sheet: null }), words: "Open the project" };
  const fact = (name: string, key: Parameters<typeof factOf>[1]): [string, string] => [name, factOf(rover, key, now, timeZone).join(" · ")];
  if (part === BASE) {
    const [size, code] = factOf(rover, "size", now, timeZone);
    const { running, next } = rover.plans;
    const building = running + next === 0 ? "" : running ? ` ${count(running, "plan")} being built.` : ` ${count(next, "plan")} up next.`;
    return {
      title: rover.name,
      said: `${size}.${building}`,
      facts: ([["Its code", code ?? ""], fact("Plans", "plans"), fact("Goals reached", "reached"), fact("Releases in five weeks", "released"), fact("Steps finished, ever", "steps")] as [string, string][]).filter(([, value]) => value),
      link: project
    };
  }
  return {
    title: rover.name,
    // Why its request matters and how long it takes, where a record says.
    said: saidWithWhy(rover),
    facts: ([fact("Goal", "goal"), fact("Finished changes", "merge"), ["Agents", rover.crew.length ? "" : factOf(rover, "agents", now, timeZone).join(" · ")], fact("Last finished", "last"), ["Exact words", rover.exact ?? ""]] as [string, string][]).filter(([, value]) => value),
    link: project
  };
}

/** How many sessions are under way: those known by name, and what an older host only counts. */
export const sessionCount = (rovers: readonly Rover[], guests: readonly Bot[] = []) => rovers.reduce((n, { crew, bots }) => n + Math.max(crew.length, bots), guests.length);
