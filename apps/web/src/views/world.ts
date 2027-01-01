/**
 * The rover world's facts (docs/design/zen/rover-world.md): what each thing in
 * the scene stands for, read from the same records as the one calm screen.
 * Pure, so what is drawn and what the details say can't differ. It ranks
 * nothing: which requests are the operator's comes in as `fronts`, and every
 * rover that needs them says so alike.
 */
import { launchKey } from "../client/launches.ts";
import { PERSONA_IDS, type Brand, type DirectSessionView, type PersonaId, type Portfolio, type ProjectSummary, type ProjectWorkStatus, type RankedWork, type ReleasesView } from "../contract/operator.ts";
import { personaName } from "../contract/personaNames.ts";
import type { PrFlowView } from "../contract/prFlow.ts";
import { frontProject, frontTitle, inPlainWords, mergeWords, plainTitle, troublesIn, type Front } from "./one.ts";
import { zenWords } from "./zen.ts";
import { waitsOnWords } from "../../../../src/loop/requestWords.ts";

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

/** One finished change: a rocket. */
export interface Rocket {
  /** repo#number */
  key: string;
  title: string;
  /** Approved: `go` while its merge is sent, `wait` while GitHub hasn't confirmed it, `held` when it said no. */
  phase?: "go" | "wait" | "held";
}

/** A launch pad: the changes waiting for the operator's merge, and those merged since they last looked. */
export interface Pad {
  ready: Rocket[];
  landed: Rocket[];
}

/** One thing that needs the operator. */
export interface Ask {
  /** What opens on the one calm screen. */
  key: string;
  title: string;
  /** The words themselves, where they are too technical to show unasked. */
  exact?: string;
  later: boolean;
  /** Why it matters and how long it takes, from the shared order's own facts. Absent when no record says. */
  why?: string;
}

/** One coding agent's session under way: a small robot. */
export interface Bot {
  /** The task it is on, or the session's own key where no task here is known. */
  id: string;
  title: string;
  /** The words themselves, where they are too technical to show unasked. */
  exact?: string;
  who: string;
  /** Whose insignia it carries; null for a session that is none of the named agents. */
  persona: PersonaId | null;
  /** What it runs on, such as "Claude Code"; null when unknown. */
  agent: string | null;
  /** `quiet`: its worker hasn't been heard from; it isn't called working. */
  state: "working" | "quiet";
  startedAt: string | null;
  /** When it last did something. */
  activeAt: string | null;
  steps: { done: number; total: number; now: string | null } | null;
  /** Its last written words. */
  last: string | null;
  /** The task whose session can be opened here. */
  session: boolean;
  /** Opened by hand in a coding agent, so Arcadia only sees that it is there. */
  direct: boolean;
}

export type Stage = "camp" | "outpost" | "station" | "settlement" | "city";

export interface Base {
  stage: Stage;
  /** Files in each separate part of its code, biggest first: a building each. */
  parts: number[];
  /** False while the host hasn't measured it. */
  measured: boolean;
}

export interface Rover {
  slug: string;
  /** Its place in the portfolio, from 1: where its site lies, however many are drawn. */
  place: number;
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
  /** All of them, those put off last. The scene draws them as one. */
  asks: Ask[];
  /** Agents working now. */
  bots: number;
  /** Every session under way that is known by name, a robot each. An older host only counts them. */
  crew: Bot[];
  /** Steps ever finished here. */
  built: number;
  /** How developed it is: what its base looks like. */
  base: Base;
  /** Its plans: running, started and waiting their turn, and drafts the operator hasn't started. The host names three of the last two at most. */
  plans: { running: number; next: number; drafts: number };
  /** The plan that comes after what runs now. */
  upNext: string | null;
  /** The other projects the same request holds up. Nothing else on record ties two projects together. */
  tied: string[];
  pad: Pad;
  /** Goals it reached, ever, and the newest. Absent times are never guessed: an older host names none. */
  reached: { count: number; title: string | null; at: string } | null;
  /** Releases of its product that reached customers in the weeks the record holds, and the newest. */
  released: { count: number; version: string; at: string } | null;
  goal: string | null;
  done: number;
  total: number;
  /** Steps finished when the operator last looked: where the replay starts. */
  from: number;
  /** The goal was reached since then. The host names no goal once every step is done, so it is known by when the host says the last plan finished. */
  justArrived: boolean;
  said: string;
  exact?: string;
  /** The request in front: what waits on it and its minutes (`whyFor`). Absent when no record says. */
  why?: string;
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
  /** Everything that needs the operator and belongs to no one project, beside finished changes ready to merge. */
  asks: Ask[];
  /** Finished changes ready for the operator's merge. Each stands on its own project's pad, or at home base when no project here owns it. */
  launch: { title: string; later: boolean } | null;
  pad: Pad;
  /** Sessions under way that belong to no project here: listed, not drawn. */
  guests: Bot[];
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
  /** Launches since then are news; without it none are. */
  landedSince?: string | null;
  flow?: Pick<PrFlowView, "prs" | "landed"> | null;
  releases?: ReleasesView | null;
  /** Sessions opened by hand in coding agents, where the operator lets Arcadia see them. */
  sessions?: readonly DirectSessionView[];
  /** The shared order's items (`WorkPriority.ranked`): what waits on each request, and its minutes. */
  ranked?: readonly RankedWork[];
}

const SAID: Record<RoverState, string> = {
  crevasse: "It needs you.",
  hill: "Several tries haven't worked.",
  broken: "Something stopped here.",
  drive: "Moving.",
  short: "Ready to go. Arcadia starts it as soon as its limits allow.",
  still: "Nothing is running here right now.",
  parked: "Resting, because you paused it.",
  arrived: "Arrived. Every step is finished.",
  storm: "Arcadia can't read this one right now. It keeps trying, and starts nothing here until it can."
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
  if (front.kind === "work" && front.stopped) return (tries[front.stopped.taskId] ?? 0) >= HILL_TRIES ? "hill" : "broken";
  if (front.kind !== "ask" || front.card.kind !== "failed") return "crevasse";
  return (front.card.taskId ? tries[front.card.taskId] ?? 0 : 0) >= HILL_TRIES ? "hill" : "broken";
}

/** Where each kind of base begins, by the development it takes. */
const STAGES: readonly { stage: Stage; from: number }[] = [{ stage: "city", from: 110 }, { stage: "settlement", from: 45 }, { stage: "station", from: 18 }, { stage: "outpost", from: 6 }, { stage: "camp", from: 0 }];

/**
 * How developed a project is: every separate part of its code counts, a bigger
 * one more, but each doubling only as much as the last. So ten small systems
 * weigh more than one long pile of files. A project not measured yet goes by
 * the steps on record, and says so.
 */
export function baseOf({ size, counts }: Pick<ProjectSummary, "size" | "counts">): Base {
  const parts = size ? [...size.parts] : Array.from({ length: Math.floor(Math.log2((counts?.done ?? 0) + 1)) }, () => 4);
  const weight = parts.reduce((sum, files) => sum + Math.log2(files + 1), 0);
  return { stage: STAGES.find(({ from }) => weight >= from)!.stage, parts, measured: !!size };
}

/** One request in plain words. Work that stopped says so, instead of reading like work under way. */
function askWords(front: Front, projects: Portfolio["projects"], fallback: string): { title: string; exact?: string } {
  const words = inPlainWords(frontTitle(front), projects, fallback);
  return front.kind === "work" && front.stopped && !words.exact ? { title: `“${words.title.replace(/[.?!]+$/, "")}” stopped, and nobody is on it.` } : words;
}

type Facts = Pick<RankedWork, "waitsOn" | "effort">;

/** The shared order's facts for one request. A shared cause names what waits on any of its requests; its minutes are known only for one. */
function factsOf(front: Front, ranked: readonly RankedWork[]): Facts | null {
  const forCard = (id: string) => ranked.find((work) => work.target.kind === "card" && work.target.id === id) ?? null;
  if (front.kind === "work") return front.work;
  if (front.kind === "ask" || front.kind === "fix") return forCard(front.card.id);
  if (front.kind !== "cause") return null;
  const all = front.cause.members.map(({ card }) => forCard(card.id)).filter((work): work is RankedWork => !!work);
  const waits = all.every((work) => work.waitsOn === null) ? null : [...new Set(all.flatMap((work) => work.waitsOn ?? []))].sort();
  return { waitsOn: waits, effort: all.length === 1 && front.cause.members.length === 1 ? all[0].effort : null };
}

/**
 * Why a request matters and how long it takes, in a few words: what waits on
 * it by name, and its minutes. The same facts Project, Focus and Zen read
 * (src/loop/workSnapshot.ts). With nothing on record it says nothing, never
 * "unknown". Names too technical to show are only counted.
 */
export function whyFor(front: Front, ranked: readonly RankedWork[], projects: Portfolio["projects"]): string | null {
  const facts = factsOf(front, ranked);
  if (!facts) return null;
  const own = inPlainWords(frontTitle(front), projects, "").title.replace(/[.?!]+$/, "");
  const names = facts.waitsOn ?? [];
  // Work that carries the request's own name is counted, so the line under it never repeats it.
  const plain = names.map((name) => zenWords(plainTitle(name), projects)).filter((name): name is string => !!name).map((name) => name.replace(/[.?!]+$/, "")).filter((name) => name !== own);
  const waits = waitsOnWords(plain, names.length - plain.length);
  const minutes = facts.effort ? (facts.effort.minutes < 1 ? "under a minute" : facts.effort.minutes === 1 ? "about a minute" : `about ${facts.effort.minutes} minutes`) : null;
  const said = [waits && `${waits}.`, minutes && `It takes ${minutes}.`].filter(Boolean).join(" ");
  return said || null;
}

/** A rover's words with why its request matters after them, as their own sentence. */
export const saidWithWhy = ({ said, why }: Pick<Rover, "said" | "why">): string =>
  why ? `${/[.?!…”"]$/.test(said.trim()) ? said.trim() : `${said.trim()}.`} ${why}` : said;

/** What is stuck here with nobody asking the operator about it: Arcadia has it, so the words say what it does next. */
function handled(project: ProjectSummary, status: ProjectWorkStatus | undefined, projects: Portfolio["projects"], now: number): { ids: string[]; said: string } | null {
  const troubles = troublesIn(project, status).filter(({ who }) => who === "arcadia");
  const quiet = (project.activeTasks ?? []).filter((task) => task.state === "stuck");
  const first = troubles[0] ?? quiet[0];
  if (!first) return null;
  const { title, exact } = inPlainWords(plainTitle(first.title), projects, "one step");
  const name = exact ? title : `“${title.replace(/[.?!]+$/, "")}”`;
  const next = troubles[0]?.nextAt;
  const when = next && Date.parse(next) > now ? `after ${new Date(next).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "as soon as it can";
  const said = troubles[0]
    ? `Arcadia has this. It tries ${name} again ${when}, and asks you only if that doesn't work.`
    : `Arcadia has this. The agent on ${name} went quiet, so Arcadia starts it over if it doesn't come back, and asks you only if that doesn't work.`;
  return { ids: [...troubles.map(({ taskId }) => taskId), ...quiet.map(({ id }) => id)], said };
}

function own(project: ProjectSummary, status: ProjectWorkStatus | undefined, bots: number, stuck: readonly string[]): RoverState {
  if (project.paused || status?.cause === "paused" || status?.cause === "off") return "parked";
  // Only what somebody has: what nobody is on is asked about instead (one.ts withStopped).
  if (stuck.length) return stuck.some((id) => (project.tries?.[id] ?? 0) >= HILL_TRIES) ? "hill" : "broken";
  if (bots > 0) return "drive";
  if (status?.cause === "capacity") return "short";
  if (status?.cause === "complete" || (status?.milestone && status.milestone.total > 0 && status.milestone.done >= status.milestone.total)) return "arrived";
  return "still";
}

/** The sessions on this project's own tasks. What waits for a merge has no agent on it any more. */
function crewOf(project: ProjectSummary, projects: Portfolio["projects"]): Bot[] {
  return (project.activeTasks ?? []).filter(({ state }) => state !== "review").map((task) => ({
    id: task.id,
    ...inPlainWords(plainTitle(task.title), projects, "A step of this project"),
    who: personaName(task.persona),
    persona: PERSONA_IDS.includes(task.persona) ? task.persona : null,
    agent: task.agent ?? null,
    state: task.state === "working" ? "working" : "quiet",
    startedAt: task.startedAt ?? null,
    activeAt: task.activeAt ?? null,
    steps: task.progress ?? null,
    last: task.lastOutput ?? null,
    session: !!task.session,
    direct: false
  }));
}

function guestOf(session: DirectSessionView, projects: Portfolio["projects"]): Bot {
  return {
    id: session.key,
    ...inPlainWords(session.purpose ?? "", projects, "A session you opened"),
    who: session.name,
    persona: null,
    agent: session.name,
    state: "working",
    startedAt: session.startedAt,
    activeAt: session.lastEvidenceAt,
    steps: null,
    last: null,
    session: false,
    direct: true
  };
}

const staleWords = (count: number) => (count === 1 ? "One old change needs your attention. Open it to see what you can do." : `${count} old changes need your attention. Open them to see what you can do.`);

/** The key of the one request that holds every finished change. */
export const MERGE = "merge";

/** A release's own newest first, over the weeks on record. */
function releasedOf(releases: ReleasesView | null | undefined, slug: string): Rover["released"] {
  const all = (releases?.weeks ?? []).flatMap((week) => week.products.filter((product) => product.slug === slug).flatMap((product) => product.releases)).sort((a, b) => b.firstUsableAt.localeCompare(a.firstUsableAt));
  return all.length ? { count: all.length, version: all[0].version, at: all[0].firstUsableAt } : null;
}

export function worldOf({ portfolio, statuses, fronts: asked, later, since, unchecked, landedSince, flow, releases, sessions = [], ranked = [] }: WorldInput): World {
  const merge = asked.find((front) => front.kind === "merge");
  const fronts = asked.filter((front) => front !== merge);
  const slugs = new Set(portfolio.projects.map((project) => project.slug));
  const rocket = ({ repo, number, title }: { repo: string; number: number; title: string }): Rocket => ({ key: launchKey({ repo, number }), title: inPlainWords(title, portfolio.projects, `Change ${number}`).title });
  const waiting = merge ? (flow?.prs ?? []).filter((pr) => pr.owner === "operator" && pr.stage === "ready") : [];
  const landed = landedSince ? (flow?.landed ?? []).filter(({ at }) => Date.parse(at) > Date.parse(landedSince)) : [];
  /** `slug` null: home base, for what no project here owns. */
  const padOf = (slug: string | null): Pad => {
    const here = ({ project }: { project?: string | null }) => (project && slugs.has(project) ? project : null) === slug;
    return { ready: waiting.filter(here).map(rocket), landed: landed.filter(here).map(rocket) };
  };
  const asksOf = (from: readonly Front[], fallback: string): Ask[] =>
    from.map((front): Ask => {
      const why = whyFor(front, ranked, portfolio.projects);
      return { key: front.key, ...askWords(front, portfolio.projects, fallback), later: later.has(front.key), ...(why ? { why } : {}) };
    }).sort((a, b) => Number(a.later) - Number(b.later));
  const statusOf = new Map(statuses.map((status) => [status.project, status]));
  const known = slugs;
  // One already shown as its task isn't shown twice.
  const tasks = new Set(portfolio.projects.flatMap((project) => (project.activeTasks ?? []).filter(({ state }) => state !== "review").map(({ id }) => id)));
  const direct = sessions.filter(({ state, taskId }) => state === "active" && !(taskId && tasks.has(taskId)));
  const rovers = portfolio.projects.map((project, order): Rover => {
    const status = statusOf.get(project.slug);
    const here = fronts.filter((front) => slugsOf(front).includes(project.slug));
    const now = here.filter((front) => !later.has(front.key));
    const front = now[0] ?? here[0] ?? null;
    const unread = !!project.unavailable || status?.cause === "stale";
    const bots = unread ? 0 : (project.activeTasks ?? []).filter((task) => task.state === "working").length || (project.counts?.running ?? 0);
    const has = handled(project, status, portfolio.projects, Date.now());
    const state = unread ? "storm" : front ? yours(front, project.tries ?? {}) : own(project, status, bots, has?.ids ?? []);
    const goal = status?.milestone ?? null;
    const done = goal ? Math.min(goal.done, goal.total) : 0;
    // Work still waiting to merge isn't a finished step yet.
    const pending = new Set((project.activeTasks ?? []).map((task) => task.id));
    const finished = since ? (project.recentTasks ?? []).filter((task) => task.outcome === "done" && !pending.has(task.id) && Date.parse(task.endedAt) > Date.parse(since)) : [];
    // Only this goal's own finished steps move its rover; on an older host, which doesn't say, nothing replays.
    const lately = goal ? finished.filter((task) => task.planId === goal.planId).length : 0;
    const why = front && !unread ? whyFor(front, ranked, portfolio.projects) : null;
    const words = front ? askWords(front, portfolio.projects, SAID[state]) : { title: has && (state === "broken" || state === "hill") ? has.said : saidOf(state, project, status) };
    return {
      slug: project.slug,
      place: order + 1,
      name: project.title,
      brand: project.brand,
      state,
      you: !!front,
      later: !!front && now.length === 0,
      front: front?.key ?? null,
      more: Math.max(0, here.length - 1),
      asks: asksOf(here, state === "storm" ? SAID.crevasse : SAID[state]),
      bots,
      crew: unread ? [] : [...crewOf(project, portfolio.projects), ...direct.filter((one) => one.project === project.slug).map((one) => guestOf(one, portfolio.projects))],
      built: project.counts?.done ?? 0,
      base: baseOf(project),
      plans: { running: project.plans?.running ?? 0, next: project.plans?.next?.length ?? 0, drafts: project.plans?.toStart.length ?? 0 },
      upNext: project.plans?.next?.[0] ? zenWords(project.plans.next[0].title, portfolio.projects) : null,
      tied: [...new Set(here.flatMap(slugsOf))].filter((slug) => slug !== project.slug && known.has(slug)),
      pad: padOf(project.slug),
      reached: project.plans?.finished?.count ? { count: project.plans.finished.count, title: zenWords(project.plans.finished.latest[0].title, portfolio.projects), at: project.plans.finished.latest[0].at } : null,
      released: releasedOf(releases, project.slug),
      goal: goal ? zenWords(goal.title, portfolio.projects) : null,
      done,
      total: goal?.total ?? 0,
      from: Math.max(0, done - lately),
      // The host says when the last plan's last step ended; a later step of a bookkeeping plan is no arrival. An older host doesn't say, so nothing replays.
      justArrived: state === "arrived" && !goal && !!since && !!status?.finishedAt && Date.parse(status.finishedAt) > Date.parse(since),
      // A project Arcadia can't see says so, also when an older request of its own is still open.
      said: unread && front ? `${SAID.storm} ${words.title}` : words.title,
      ...("exact" in words && words.exact ? { exact: words.exact } : {}),
      ...(why ? { why } : {}),
      lastDoneAt: project.lastDone?.at ?? null
    };
  });
  // Nothing that needs the operator goes undrawn because its project isn't in the portfolio.
  const loose = fronts.filter((front) => !slugsOf(front).some((slug) => known.has(slug)));
  const pad = padOf(null);
  const stale = merge ? merge.count - waiting.length : 0;
  const asks = [...asksOf(loose, "Something needs you."), ...(merge && stale > 0 ? [{ key: merge.key, title: staleWords(stale), later: later.has(merge.key) }] : [])];
  // Merging has its own place in the scene. It is home base's only for what stands there: a change no project owns, or an old one to put away.
  if (merge && (pad.ready.length > 0 || merge.count > waiting.length)) loose.push(merge);
  const first = loose.find((front) => !later.has(front.key)) ?? loose[0];
  return {
    rovers,
    weather: airOf(rovers, unchecked),
    home: first ? { front: first.key, title: first === merge ? (pad.ready.length ? mergeWords(waiting.length) : staleWords(stale)) : inPlainWords(frontTitle(first), portfolio.projects, "Something needs you.").title, later: later.has(first.key) } : null,
    launch: merge && waiting.length ? { title: mergeWords(waiting.length), later: later.has(merge.key) } : null,
    pad,
    asks,
    guests: direct.filter((one) => !one.project || !known.has(one.project)).map((one) => guestOf(one, portfolio.projects)),
    unchecked: unchecked || rovers.some((rover) => rover.state === "storm")
  };
}

/** Something went wrong in its own work, or Arcadia can't see it. */
export const inTrouble = ({ state }: Rover) => state === "broken" || state === "hill" || state === "storm";

/**
 * Whether any dust is drawn: haze, dust devils, storms, smoke and what wheels
 * throw up. Off since 2026-12-27, when the operator said the dark dust "just
 * looks weird" and to disable it all for now. The words say the same facts.
 */
export const DUST_ON: boolean = false;

/** Names in a sentence: "A", "A and B", "A, B and C". */
export const and = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const named = (rovers: readonly Rover[]) => and(rovers.map(({ name }) => name));

/**
 * Clear only when Arcadia could read everything and nothing has broken down.
 * Each project in trouble thickens the dust. A storm is Arcadia unable to see:
 * the record behind it all, or at least half of the projects. The words name
 * each project the dust is about, and who has it.
 */
export function airOf(rovers: readonly Rover[], unchecked: boolean): Air {
  const hidden = rovers.filter(({ state }) => state === "storm");
  if (unchecked || (hidden.length > 0 && hidden.length * 2 >= rovers.length)) return { kind: "storm", dust: DUST_ON ? 1 : 0, said: `Arcadia can't read everything right now.${hidden.length ? ` It can't read ${named(hidden)}.` : ""} It keeps trying.` };
  const stuck = rovers.filter((rover) => inTrouble(rover) && rover.state !== "storm");
  if (!stuck.length && !hidden.length) return { kind: "clear", dust: 0, said: "Every project was read, and nothing has broken down." };
  const theirs = stuck.filter((rover) => !rover.you);
  const asked = stuck.filter((rover) => rover.you);
  const who = !stuck.length ? "" : !asked.length ? " Arcadia has it in hand." : theirs.length ? ` Arcadia has ${named(theirs)} in hand, and ${named(asked)} ${asked.length === 1 ? "needs" : "need"} your answer.` : " It needs your answer.";
  const why = [stuck.length && `Work stopped at ${named(stuck)}`, hidden.length && `Arcadia can't read ${named(hidden)} and keeps trying`].filter(Boolean).join(", and ");
  return { kind: "dust", dust: DUST_ON ? 0.3 + 0.4 * ((stuck.length + hidden.length) / rovers.length) : 0, said: `${why}.${who}` };
}

/**
 * The whole scene in one sentence, naming each project that needs the
 * operator: its accessible name, the first line of the details and part of
 * the tour's opening. `waiting`: they said Not now, so nothing is asked yet.
 */
export function worldWords({ rovers, home, launch, pad, unchecked }: World, { waiting = false }: { waiting?: boolean } = {}): string {
  const now = rovers.filter((rover) => rover.you && !rover.later);
  // Finished changes are said once, wherever they stand, with the projects they belong to.
  const pads = launch && !launch.later ? [...rovers.filter((rover) => rover.pad.ready.length > 0).map(({ name }) => name), ...(pad.ready.length ? ["home base"] : [])] : [];
  const merging = launch && !launch.later ? `${launch.title.replace(/[.\s]+$/, "")}${pads.length ? `, at ${and(pads)}` : ""}.` : "";
  const loose = home && !home.later && home.title !== launch?.title ? home.title : "";
  const others = [loose, merging].filter(Boolean).join(" ");
  const put = rovers.some((rover) => rover.later) || !!home?.later || !!launch?.later;
  if (now.length === 0 && !others) return unchecked ? "Arcadia couldn't check everything." : put ? "Nothing needs you now. Something you put off can wait." : "Nothing needs you.";
  const one = now.length === 1;
  const said = now.length === 0 ? others : `${named(now)} ${waiting ? `${one ? "has" : "have"} something for you when you're ready.` : `${one ? "needs" : "need"} you.`}${others && ` ${others}`}`;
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
  const must = new Set(rovers.filter((rover) => (rover.you && !rover.later) || rover.pad.ready.length > 0 || kept.has(rover.slug)));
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
    ["Ready to launch", (rover) => !rover.you && rover.pad.ready.length > 0],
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
