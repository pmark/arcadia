/**
 * The rover world's facts (docs/design/zen/rover-world.md): what each thing in
 * the scene stands for, read from the same records as the one calm screen.
 * Pure, so what is drawn and what the details say can't differ. It ranks
 * nothing: which requests are the operator's comes in as `fronts`, and every
 * rover that needs them says so alike.
 */
import type { Brand, Portfolio, ProjectSummary, ProjectWorkStatus } from "../contract/operator.ts";
import { frontProject, frontTitle, inPlainWords, type Front } from "./one.ts";
import { zenWords } from "./zen.ts";

export type RoverState =
  /** It needs an answer or a step from the operator. */
  | "crevasse"
  /** The same work has failed HILL_TRIES times or more. */
  | "hill"
  /** Something broke. */
  | "broken"
  | "drive"
  /** Ready, but held by a limit: every agent here is busy, or the day's starts are used up. */
  | "short"
  /** Nothing is running, and nothing is wrong. */
  | "still"
  /** The operator paused it. */
  | "parked"
  | "arrived"
  /** Arcadia can't read it, so it claims nothing else. */
  | "storm";

/** Tries at one piece of work before it is a hill rather than a breakdown. */
export const HILL_TRIES = 3;

export interface Rover {
  slug: string;
  name: string;
  brand: Brand | null;
  state: RoverState;
  /** Only the operator can help. This, and nothing else, lights a beacon. */
  you: boolean;
  /** They put all of it off: the beacon is a small lantern. */
  later: boolean;
  /** What a tap opens, on the one calm screen. */
  front: string | null;
  /** Other requests here besides that one. */
  more: number;
  /** Agents working now. */
  bots: number;
  /** Steps ever finished here: how much its base has grown. */
  built: number;
  /** Its plans: running, started and waiting their turn, and drafts the operator hasn't started. The host names three of the last two at most. */
  plans: { running: number; next: number; drafts: number };
  /** The plan that comes after what runs now. */
  upNext: string | null;
  /** The other projects the same request holds up. Nothing else on record ties two projects together. */
  tied: string[];
  goal: string | null;
  done: number;
  total: number;
  /** Steps finished when the operator last looked: where the replay starts. */
  from: number;
  /** The goal was reached since then. The host names no goal once every step is done, so it is known by when the host says the last plan finished. */
  justArrived: boolean;
  said: string;
  exact?: string;
  lastDoneAt: string | null;
}

/**
 * The air over the whole plain. It says how Arcadia's own work is going and
 * how well Arcadia can see it. What needs the operator never darkens it: that
 * is what gold is for.
 */
export interface Air {
  kind: "clear" | "dust" | "storm";
  /** How dusty it looks, 0 to 1. */
  dust: number;
  said: string;
}

export interface World {
  rovers: Rover[];
  weather: Air;
  /** What needs the operator and belongs to no one project, such as finished changes to merge: lit at home base. */
  home: { front: string; title: string; later: boolean } | null;
  /** Something behind this couldn't be read, so nothing here may look like all is well. */
  unchecked: boolean;
}

export interface WorldInput {
  portfolio: Portfolio;
  statuses: readonly ProjectWorkStatus[];
  fronts: readonly Front[];
  later: ReadonlySet<string>;
  /** When the operator last looked; null shows no replay. */
  since: string | null;
  unchecked: boolean;
}

const SAID: Record<RoverState, string> = {
  crevasse: "It needs you.",
  hill: "Several tries haven't worked.",
  broken: "It broke down.",
  drive: "Moving.",
  short: "Ready to go. Arcadia starts it as soon as its limits allow.",
  still: "Nothing is running here right now.",
  parked: "Resting, because you paused it.",
  arrived: "Arrived. Every step is finished.",
  storm: "Arcadia can't see this one right now."
};

const slugsOf = (front: Front): string[] => {
  if (front.kind === "cause") return [...new Set(front.cause.members.map(({ card }) => card.project))];
  const slug = frontProject(front);
  return slug ? [slug] : [];
};

/** What a state alone would get wrong: work held back by a setting is neither paused here nor simply quiet. */
function saidOf(state: RoverState, project: ProjectSummary, status: ProjectWorkStatus | undefined): string {
  if (state === "parked" && !project.paused && status?.cause === "off") return "Resting, because Arcadia's own work is switched off.";
  if (state === "still" && status?.cause === "starts-off") return "Ready to go. Starting by itself is switched off.";
  return SAID[state];
}

/** How stuck a request leaves its project. A shared outside cause is the operator's step, however often it was tried. */
function yours(front: Front, tries: Record<string, number>): RoverState {
  if (front.kind === "fix") return "broken";
  if (front.kind !== "ask" || front.card.kind !== "failed") return "crevasse";
  return (front.card.taskId ? tries[front.card.taskId] ?? 0 : 0) >= HILL_TRIES ? "hill" : "broken";
}

function own(project: ProjectSummary, status: ProjectWorkStatus | undefined, bots: number): RoverState {
  if (project.paused || status?.cause === "paused" || status?.cause === "off") return "parked";
  // Tries of the work that is stuck; of any work here when the host names none.
  const named = (project.activeTasks ?? []).filter((task) => task.state === "stuck").map((task) => project.tries?.[task.id] ?? 0);
  const stuck = named.length ? named : Object.values(project.tries ?? {});
  if (status?.cause === "failed" || project.health === "failed" || (project.activeTasks ?? []).some((task) => task.state === "stuck")) return stuck.some((n) => n >= HILL_TRIES) ? "hill" : "broken";
  if (bots > 0) return "drive";
  if (status?.cause === "capacity") return "short";
  if (status?.cause === "complete" || (status?.milestone && status.milestone.total > 0 && status.milestone.done >= status.milestone.total)) return "arrived";
  return "still";
}

export function worldOf({ portfolio, statuses, fronts, later, since, unchecked }: WorldInput): World {
  const statusOf = new Map(statuses.map((status) => [status.project, status]));
  const known = new Set(portfolio.projects.map((project) => project.slug));
  const rovers = portfolio.projects.map((project): Rover => {
    const status = statusOf.get(project.slug);
    const here = fronts.filter((front) => slugsOf(front).includes(project.slug));
    const now = here.filter((front) => !later.has(front.key));
    const front = now[0] ?? here[0] ?? null;
    const unread = !!project.unavailable || status?.cause === "stale";
    const bots = unread ? 0 : (project.activeTasks ?? []).filter((task) => task.state === "working").length || (project.counts?.running ?? 0);
    const state = unread ? "storm" : front ? yours(front, project.tries ?? {}) : own(project, status, bots);
    const goal = status?.milestone ?? null;
    const done = goal ? Math.min(goal.done, goal.total) : 0;
    // Work still waiting to merge isn't a finished step yet.
    const pending = new Set((project.activeTasks ?? []).map((task) => task.id));
    const finished = since ? (project.recentTasks ?? []).filter((task) => task.outcome === "done" && !pending.has(task.id) && Date.parse(task.endedAt) > Date.parse(since)) : [];
    // Only this goal's own finished steps move its rover; on an older host, which doesn't say, nothing replays.
    const lately = goal ? finished.filter((task) => task.planId === goal.planId).length : 0;
    const words = front ? inPlainWords(frontTitle(front), portfolio.projects, SAID[state]) : { title: saidOf(state, project, status) };
    return {
      slug: project.slug,
      name: project.title,
      brand: project.brand,
      state,
      you: !!front,
      later: !!front && now.length === 0,
      front: front?.key ?? null,
      more: Math.max(0, here.length - 1),
      bots,
      built: project.counts?.done ?? 0,
      plans: { running: project.plans?.running ?? 0, next: project.plans?.next?.length ?? 0, drafts: project.plans?.toStart.length ?? 0 },
      upNext: project.plans?.next?.[0] ? zenWords(project.plans.next[0].title, portfolio.projects) : null,
      tied: [...new Set(here.flatMap(slugsOf))].filter((slug) => slug !== project.slug && known.has(slug)),
      goal: goal ? zenWords(goal.title, portfolio.projects) : null,
      done,
      total: goal?.total ?? 0,
      from: Math.max(0, done - lately),
      // The host says when the last plan's last step ended; a later step of a bookkeeping plan is no arrival. An older host doesn't say, so nothing replays.
      justArrived: state === "arrived" && !goal && !!since && !!status?.finishedAt && Date.parse(status.finishedAt) > Date.parse(since),
      // A project Arcadia can't see says so, also when an older request of its own is still open.
      said: unread && front ? `${SAID.storm} ${words.title}` : words.title,
      ...("exact" in words && words.exact ? { exact: words.exact } : {}),
      lastDoneAt: project.lastDone?.at ?? null
    };
  });
  // Nothing that needs the operator goes undrawn because its project isn't in the portfolio.
  const loose = fronts.filter((front) => !slugsOf(front).some((slug) => known.has(slug)));
  const first = loose.find((front) => !later.has(front.key)) ?? loose[0];
  return {
    rovers,
    weather: airOf(rovers, unchecked),
    home: first ? { front: first.key, title: inPlainWords(frontTitle(first), portfolio.projects, "Something needs you.").title, later: later.has(first.key) } : null,
    unchecked: unchecked || rovers.some((rover) => rover.state === "storm")
  };
}

/** Something went wrong in its own work, or Arcadia can't see it. */
export const inTrouble = ({ state }: Rover) => state === "broken" || state === "hill" || state === "storm";

/**
 * Clear only when Arcadia could read everything and nothing has broken down.
 * Each project in trouble thickens the dust. A storm is Arcadia unable to see:
 * the record behind it all, or at least half of the projects.
 */
export function airOf(rovers: readonly Rover[], unchecked: boolean): Air {
  const hidden = rovers.filter(({ state }) => state === "storm").length;
  if (unchecked || (hidden > 0 && hidden * 2 >= rovers.length)) return { kind: "storm", dust: 1, said: "The dust storm clears when Arcadia can see everything again." };
  const stuck = rovers.filter(inTrouble).length - hidden;
  if (!stuck && !hidden) return { kind: "clear", dust: 0, said: "Clear skies: Arcadia can see everything, and nothing has broken down." };
  const count = (n: number) => (n === 1 ? "one project" : `${n} projects`);
  const why = [stuck && `${count(stuck)} broke down or ${stuck === 1 ? "is" : "are"} stuck`, hidden && `Arcadia can't see ${count(hidden)}`].filter(Boolean).join(", and ");
  return { kind: "dust", dust: 0.3 + 0.4 * ((stuck + hidden) / rovers.length), said: `Dust in the air: ${why}.` };
}

/** The whole scene in one sentence: its accessible name, and the first line of the details. */
export function worldWords({ rovers, home, unchecked }: World): string {
  const now = rovers.filter((rover) => rover.you && !rover.later).length;
  const waiting = rovers.some((rover) => rover.later) || !!home?.later;
  const base = home && !home.later;
  if (now === 0 && !base) return unchecked ? "Arcadia couldn't check everything." : waiting ? "Nothing needs you now. Something you put off can wait." : "Nothing needs you.";
  const said = now === 0 ? home!.title : `${now} ${now === 1 ? "project needs" : "projects need"} you.${base ? ` ${home.title}` : ""}`;
  return unchecked ? `${said} Arcadia couldn't check everything.` : said;
}

/** The links to draw: one road from each project to the next one the same request holds up, never one twice. */
export function linksOf(rovers: readonly Rover[]): [string, string][] {
  const order = rovers.map(({ slug }) => slug);
  return rovers.flatMap((rover, i) => {
    const next = order.findIndex((slug, j) => j > i && rover.tied.includes(slug));
    return next < 0 ? [] : [[rover.slug, order[next]] as [string, string]];
  });
}

/** How many places the scene has room for. More are made only for projects that need the operator now. */
export const DRAWN = 12;

/**
 * The rovers that are drawn, in the portfolio's order. With more projects than
 * places, the quietest are left to the details. `kept` is what the scene
 * already draws on this visit: each keeps its place, so answering one never
 * takes a rover away or moves the others (its ground closes where it stands).
 * Only a new request where no place is left adds one.
 */
export function drawnRovers(rovers: readonly Rover[], kept: ReadonlySet<string> = new Set()): Rover[] {
  const must = new Set(rovers.filter((rover) => (rover.you && !rover.later) || kept.has(rover.slug)));
  const room = Math.max(DRAWN, must.size);
  if (rovers.length <= room) return [...rovers];
  const quiet: RoverState[] = ["still", "arrived", "parked"];
  const rank = (rover: Rover) => (must.has(rover) ? 0 : rover.you ? 2 : quiet.includes(rover.state) ? 4 : rover.state === "drive" ? 3 : 1);
  const chosen = new Set([...rovers].sort((a, b) => rank(a) - rank(b)).slice(0, room));
  return rovers.filter((rover) => chosen.has(rover));
}

export type WorldGroup = { name: string; rovers: Rover[] };

/** The details, grouped by what the operator would ask first. Every rover is in exactly one group. */
export function worldGroups(rovers: readonly Rover[]): WorldGroup[] {
  const groups: [string, (rover: Rover) => boolean][] = [
    ["Needs you", (rover) => rover.you && !rover.later],
    ["Can't be seen right now", (rover) => rover.state === "storm"],
    ["Broken or stuck", (rover) => !rover.you && (rover.state === "broken" || rover.state === "hill")],
    ["Waiting for room to start", (rover) => !rover.you && rover.state === "short"],
    ["Moving", (rover) => !rover.you && rover.state === "drive"],
    ["You put it off", (rover) => rover.later],
    ["Arrived", (rover) => !rover.you && rover.state === "arrived"],
    ["Quiet", () => true]
  ];
  const left = new Set(rovers);
  return groups.flatMap(([name, is]) => {
    const here = [...left].filter(is);
    here.forEach((rover) => left.delete(rover));
    return here.length ? [{ name, rovers: here }] : [];
  });
}
