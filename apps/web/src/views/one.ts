/**
 * The one calm screen's order and words: what stands in front, and the list of
 * everything else Arcadia is holding. Pure, so the same choices are tested and
 * drawn. It invents nothing: a row says only what the host's own records say,
 * and a time only where past runs give one (hearBack.ts).
 */
import { withoutCode } from "../design/titles.ts";
import type { About, DecisionCard, Portfolio, ProjectSummary, ProjectWorkStatus, RankedWork, Status, Trouble, WorkPriority } from "../contract/operator.ts";
import type { PrFlowView } from "../contract/prFlow.ts";
import type { SiteWaiting } from "../contract/projectSite.ts";
import { groupByCause, type Cause } from "../design/causes.ts";
import { ZEN_UNCHECKED, zenAsks, zenWords } from "./zen.ts";
import { hearBackWhileRunning } from "./hearBack.ts";

export type Front =
  | { kind: "cause"; key: string; cause: Cause }
  | { kind: "ask"; key: string; card: DecisionCard }
  /** Something the host ranks that isn't a request, such as an operator step. */
  | { kind: "work"; key: string; work: RankedWork; /** It stopped and nobody is on it. */ stopped?: Trouble }
  /** A broken setup, with its own card for putting it right. */
  | { kind: "fix"; key: string; card: DecisionCard }
  | { kind: "merge"; key: string; count: number }
  /** A project's site has a newer version, already built: look at it, then publish it. */
  | { kind: "site"; key: string; site: SiteWaiting };

/** Strip the loop's own labels and generated deploy codes. Other codes may be part of a title. */
export function plainTitle(title: string): string {
  const bare = withoutCode(title).replace(/^(?:(?:Failed|Blocked|Stuck):\s*|Fix PR #\d+:\s*)+/i, "").trim();
  return bare || title;
}

const stuckTitle = (title: string): string => `This is stuck: ${plainTitle(title).replace(/[.?!]*$/, "")}`;

/** The one step a page leads with. A request about stopped work says it is stuck, as the home screen does: its bare name reads as a job for the operator. */
export const leadTitle = ({ title, target }: Pick<RankedWork, "title" | "target">): string =>
  target.kind === "card" && /^(?:Failed|Blocked|Stuck):/i.test(title) ? stuckTitle(title) : plainTitle(title);

/** A stopped task's request, titled by the work instead of the loop's prefixes. Its options and its answer are unchanged. */
export function askedPlainly(card: DecisionCard): DecisionCard {
  if (card.kind !== "failed") return card;
  return { ...card, title: stuckTitle(card.title) };
}

/**
 * Everything that needs the operator, most useful first: the host's shared
 * order when it has one, else questions before failures. Requests with one
 * cause come together, where the first of them stood. Requests the host is
 * holding back are left out here and counted by `held`.
 */
export function frontsOf(open: readonly DecisionCard[], priority: WorkPriority | null, flow: Pick<PrFlowView, "on" | "waiting">): { fronts: Front[]; held: DecisionCard[] } {
  const { causes, rest } = groupByCause(open);
  const causeOf = new Map(causes.flatMap((cause) => cause.members.map(({ card }) => [card.id, cause] as const)));
  const byId = new Map(rest.map((card) => [card.id, card]));
  const fronts: Front[] = [];
  const placed = new Set<string>();
  const place = (front: Front) => {
    if (placed.has(front.key)) return;
    placed.add(front.key);
    fronts.push(front);
  };
  const placeCard = (id: string) => {
    const cause = causeOf.get(id);
    const card = byId.get(id);
    if (cause) place({ kind: "cause", key: `cause:${cause.id}`, cause });
    else if (card) place({ kind: card.kind === "fix-it" ? "fix" : "ask", key: `card:${card.id}`, card });
  };
  if (priority) {
    // The first is the one Zen and the next step screen name too (src/loop/nextStep.ts); what an agent can do or a later step follows.
    const first = new Map((priority.next?.order ?? []).map(({ id }, index) => [id, index]));
    const at = ({ id }: RankedWork) => first.get(id) ?? first.size;
    for (const work of [...priority.ranked].sort((a, b) => at(a) - at(b))) {
      if (work.target.kind === "card") placeCard(work.target.id);
      else place({ kind: "work", key: `${work.target.kind}:${work.target.id}`, work });
    }
  } else for (const card of zenAsks(open)) placeCard(card.id);
  // A shared cause is certain and only the operator can clear it, so it is asked even while its requests are held back.
  for (const cause of causes) place({ kind: "cause", key: `cause:${cause.id}`, cause });
  if (flow.on && flow.waiting > 0) place({ kind: "merge", key: "merge", count: flow.waiting });
  return { fronts, held: rest.filter((card) => !placed.has(`card:${card.id}`)) };
}

/** How many things need the operator: what wasn't put off, with each finished change its own OK to give. The one count (Everything, the header, the home list). */
export const needCount = (fronts: readonly Front[], later: ReadonlySet<string>): number =>
  fronts.filter(({ key }) => !later.has(key)).reduce((n, item) => n + (item.kind === "merge" ? item.count : 1), 0);

/** What needs the operator, as the home screen has it, for a screen or a voice that only tells it. */
export interface Needs {
  /** Null when it can't say: nothing read yet, or a zero it isn't sure of. */
  count: number | null;
  /** Everything behind the count was read, so a zero, now or after an answer, is a real one. */
  sure: boolean;
  /** What stands first on the home screen; null when nothing does. */
  first: Front | null;
  /** Something was put off on this device, so a zero is "nothing else". */
  putOff: boolean;
  /** The keys of what isn't put off ("card:…", "step:…"), each finished change apart. */
  keys: ReadonlySet<string>;
  /** The cards known to be asked elsewhere or later: put off, held back by the host, or answered with their shared cause. */
  aside: ReadonlySet<string>;
}

export const NEEDS_UNKNOWN: Needs = { count: null, sure: false, first: null, putOff: false, keys: new Set(), aside: new Set() };

export function needsOf(fronts: readonly Front[], later: ReadonlySet<string>, sure: boolean, held: readonly DecisionCard[] = []): Needs {
  const count = needCount(fronts, later);
  const now = fronts.filter(({ key }) => !later.has(key));
  const causes = fronts.flatMap((front) => (front.kind === "cause" ? front.cause.members.map(({ card }) => card) : []));
  return {
    count: count > 0 || sure ? count : null, sure, first: now[0] ?? null, putOff: now.length < fronts.length,
    keys: new Set(now.map(({ key }) => key)),
    aside: new Set([...fronts.filter(({ key }) => later.has(key)).map(({ key }) => key), ...[...held, ...causes].map(({ id }) => `card:${id}`)])
  };
}

/** The count in a sentence: the same words wherever it is said. */
export function needsSentence({ count, putOff }: Pick<Needs, "count" | "putOff">): string {
  if (count === null) return "Arcadia can't tell yet whether anything needs you.";
  if (count === 0) return putOff ? "Nothing else needs you." : "Nothing needs you.";
  return count === 1 ? "1 thing needs you." : `${count} things need you.`;
}

/**
 * The requests, with each site that has something new. A version ready to
 * publish comes first: it is what the last merge was for, and takes a look and
 * a press. A deploy step that publishing covers isn't asked as well.
 */
export function withSites(fronts: readonly Front[], sites: readonly SiteWaiting[]): Front[] {
  const covered = new Set(sites.flatMap((site) => site.steps));
  const of = (ready: boolean) => sites.filter((site) => (site.state === "ready") === ready)
    .map((site): Front => ({ kind: "site", key: `site:${site.project}:${site.state}:${site.sha.slice(0, 7)}`, site }));
  return [...of(true), ...fronts.filter((front) => !(front.kind === "work" && front.work.target.kind === "step" && covered.has(front.work.target.id))), ...of(false)];
}

/** Stopped work in a project and who has it. An older host names only what failed, never who is on it, so then nobody is known to be. */
export function troublesIn(project: ProjectSummary, status: ProjectWorkStatus | undefined): Trouble[] {
  if (project.troubles) return project.troubles;
  return status?.cause === "failed" && status.next.kind === "open-task" ? [{ taskId: status.next.taskId, title: status.text.match(/“(.+?)”/)?.[1] ?? "One step", who: "nobody", canRetry: false }] : [];
}

/**
 * The requests, with every piece of stopped work nobody is on among them:
 * nothing may look broken without somebody having it, so what Arcadia isn't
 * trying again is the operator's to say yes to.
 */
export function withStopped(fronts: readonly Front[], portfolio: Portfolio, statuses: readonly ProjectWorkStatus[]): Front[] {
  const statusOf = new Map(statuses.map((status) => [status.project, status]));
  const all = [...fronts];
  for (const project of portfolio.projects) {
    const status = statusOf.get(project.slug);
    if (project.paused || project.unavailable || status?.cause === "off" || status?.cause === "stale") continue;
    for (const stopped of troublesIn(project, status)) {
      if (stopped.who !== "nobody") continue;
      // Its own card already asks: one request, not two.
      if (all.some((front) => (front.kind === "ask" || front.kind === "fix") && front.card.project === project.slug && front.card.taskId === stopped.taskId)) continue;
      const id = `task:${project.slug}:${stopped.taskId}`;
      const at = all.findIndex((front) => front.kind === "work" && front.work.id === id);
      if (at >= 0) all[at] = { ...(all[at] as Extract<Front, { kind: "work" }>), stopped };
      else all.push({ kind: "work", key: `task:${stopped.taskId}`, stopped, work: { id, project: project.slug, title: stopped.title, target: { kind: "task", id: stopped.taskId }, explanation: "", impact: null, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: null, changes: null } });
    }
  }
  return all;
}

/**
 * Which one stands in front. What the operator is already looking at stays put
 * while it still needs them, whatever arrives; things put off for later wait
 * in the list and never come forward by themselves.
 */
export function pickFront<F extends Front>(fronts: readonly F[], showing: string | null, later: ReadonlySet<string>): F | null {
  return fronts.find((front) => front.key === showing) ?? fronts.find((front) => !later.has(front.key)) ?? null;
}

export function frontProject(front: Front): string | null {
  if (front.kind === "ask" || front.kind === "fix") return front.card.project;
  if (front.kind === "work") return front.work.project;
  if (front.kind === "site") return front.site.project;
  return null;
}

/** A site's request when its own words are too technical to show. */
export const SITE_WORDS = "A site has something new for you.";

/** What the screen says when nothing stands in front. Never calm about a project, or a record behind the order (`unchecked`), it can't read. */
export function restWords(portfolio: Portfolio, putOff: number, held: number, unchecked = false): string {
  const unread = portfolio.projects.filter((project) => project.unavailable).length;
  if (unread > 0) return unread === 1 ? "One project can't be read right now." : `${unread} projects can't be read right now.`;
  if (unchecked) return ZEN_UNCHECKED;
  return putOff > 0 ? "Nothing else needs you." : held > 0 ? "Nothing needs you yet." : "Nothing needs you.";
}

/**
 * A title in plain words (Zen design §6): the text when it is safe to show,
 * else what kind of thing it is, with the text itself kept for "Exact words",
 * so nothing is lost and nothing technical is in the way.
 */
export function inPlainWords(text: string, projects: Portfolio["projects"], fallback: string): { title: string; exact?: string } {
  const title = zenWords(text, projects);
  return title ? { title } : { title: fallback, exact: text };
}

export function mergeWords(count: number): string {
  return count === 1 ? "One finished change is ready for your OK." : `${count} finished changes are ready for your OK.`;
}

export function frontTitle(front: Front): string {
  if (front.kind === "cause") return front.cause.title;
  if (front.kind === "ask" || front.kind === "fix") return plainTitle(front.card.plain?.request ? front.card.plain.sentence : front.card.title);
  if (front.kind === "work") return plainTitle(front.work.title);
  if (front.kind === "site") return front.site.title;
  return mergeWords(front.count);
}

export interface HeldRow {
  key: string;
  project: string | null;
  title: string;
  status: Status;
  glance: string;
  /** What the open row says, one line each. */
  said: string[];
  /** The words this row stands for, where they are too technical to show unasked. */
  exact?: string;
  about?: About;
  /** The row is something for the operator: opening it brings it to the front. */
  front?: string;
  /** The request itself, for one the host is holding back. */
  card?: string;
}

/** "12 min", "3 h", "2 days": whole units only (DESIGN.md §5a). */
export function shortSince(at: string | undefined, now: number): string {
  const ms = at ? now - Date.parse(at) : NaN;
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

function oneLine(text: string | null | undefined): string {
  const line = (text ?? "").trim().split("\n")[0]?.trim() ?? "";
  return line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line;
}

function projectRows(project: ProjectSummary, asked: ReadonlySet<string>, now: number): { moving: HeldRow[]; next: HeldRow[]; done: HeldRow[] } {
  const row = (id: string, title: string, rest: Omit<HeldRow, "key" | "project" | "title">): HeldRow => ({ key: `${project.slug}:${id}`, project: project.slug, title: plainTitle(title), ...rest });
  const moving = (project.activeTasks ?? [])
    .filter((task) => !asked.has(task.id))
    .map((task) => {
      const about: About = { kind: "task", id: task.id };
      const since = shortSince(task.startedAt, now);
      if (task.state === "review") return row(task.id, task.title, { status: "waiting", glance: "Being checked", said: ["The work is done. It goes out once it has been checked and merged.", "No time is known for that yet."], about });
      if (task.state === "stuck") return row(task.id, task.title, { status: "blocked", glance: "Stuck", said: [oneLine(task.lastOutput) || "It stopped before it finished."], about });
      // Who has it and when to expect news, from past runs; once that time passes the row says it is late and what Arcadia does.
      const hear = hearBackWhileRunning(task, project, now);
      const said = [oneLine(task.lastOutput) || "Being worked on now.", hear.who, hear.when, ...(hear.late ? [hear.late] : [])];
      return row(task.id, task.title, { status: "working", glance: hear.late ? "Late" : since === "now" ? "Just started" : since || "Working", said, about });
    });
  const next = [
    ...(project.plans?.next ?? []).map((plan) =>
      row(`plan:${plan.id}`, plan.title, {
        status: "idle",
        glance: plan.paused || project.paused ? "Paused" : "Up next",
        said: [plan.paused || project.paused ? "It waits until you start it again." : "Arcadia starts it when there's room."]
      })
    ),
    ...(project.plans?.toStart ?? []).map((plan) => row(`plan:${plan.id}`, plan.title, { status: "idle", glance: "Draft", said: ["Nothing starts until you say so."] }))
  ];
  const done = (project.recentTasks ?? [])
    .filter((task) => task.outcome === "done")
    .map((task) => row(`done:${task.id}`, task.title, { status: "done", glance: "Done", said: [oneLine(task.summary) || "Finished."], about: { kind: "task", id: task.id } }));
  return { moving, next, done };
}

/** What a row says when its own words are too technical. */
const UNSAID: Partial<Record<Status, { title: string; said: string }>> = {
  working: { title: "A piece of work", said: "Being worked on now." },
  blocked: { title: "A piece of work", said: "It stopped before it finished." },
  idle: { title: "A plan", said: "" },
  done: { title: "Finished work", said: "Finished." },
  unknown: { title: "A project", said: "Its record can't be read." }
};

/** Everything Arcadia is holding besides the front: what waits for the operator, what is moving, what comes next, what finished today. */
export function heldRows(portfolio: Portfolio, open: readonly DecisionCard[], fronts: readonly Front[], showing: Front | null, held: readonly DecisionCard[], now: number): HeldRow[] {
  const asked = new Set(open.flatMap((card) => (card.taskId && !card.answer && card.options.length > 0 ? [card.taskId] : [])));
  const waiting: HeldRow[] = fronts
    .filter((front) => front.key !== showing?.key)
    .map((front) => ({ key: front.key, project: frontProject(front), title: frontTitle(front), status: "waiting", glance: "For you", said: [], front: front.key }));
  const back: HeldRow[] = held.map((card) => ({
    key: `card:${card.id}`,
    project: card.project,
    title: plainTitle(card.title),
    status: "waiting",
    glance: "Not yet",
    said: ["Arcadia is holding this back until something else finishes or it has been checked again."],
    card: card.id,
    about: { kind: "card", id: card.id }
  }));
  const each = portfolio.projects.map((project) => projectRows(project, asked, now));
  const unread: HeldRow[] = portfolio.projects
    .filter((project) => project.unavailable)
    .map((project) => ({ key: `${project.slug}:unavailable`, project: null, title: project.title, status: "unknown", glance: "Can't be read", said: [oneLine(project.unavailable)] }));
  const rows = [...waiting, ...unread, ...each.flatMap((rows) => rows.moving), ...back, ...each.flatMap((rows) => rows.next), ...each.flatMap((rows) => rows.done)];
  return rows.map((row) => {
    const unsaid = UNSAID[row.status] ?? { title: "Something for you", said: "" };
    const { title, exact } = inPlainWords(row.title, portfolio.projects, row.about?.kind === "task" && row.status === "waiting" ? "A piece of work" : unsaid.title);
    const said = row.said.map((line) => zenWords(line, portfolio.projects) ?? unsaid.said);
    const hidden = [exact, ...row.said.filter((line, i) => line !== said[i])].filter(Boolean).join("\n");
    return { ...row, title, said: said.filter(Boolean), ...(hidden ? { exact: hidden } : {}) };
  });
}

/*
 * While the operator is writing (docs/design/OPERATOR-VISION.md: nothing pulls
 * them out of a message): requests that arrive after they began wait behind a
 * count beside the box. Only an urgent one is named there, and it is still
 * not shown over the words or put in front.
 */

/** Mirrors src/loop/triage.ts SOON_HOURS: harm landing this soon is told at once. */
export const URGENT_WITHIN_MS = 12 * 3_600_000;

/**
 * Urgent on the host's own evidence only: triage says a customer or money is
 * being harmed now (level 1), or a consequence is due within twelve hours or
 * has passed. Nothing else is guessed up to urgent.
 */
export function urgentWork(work: Pick<RankedWork, "level" | "consequenceAt">, now: number): boolean {
  if (work.level === 1) return true;
  const due = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
  return Number.isFinite(due) && due - now <= URGENT_WITHIN_MS;
}

/** Whether a request on the calm screen is urgent, from the host's order (none without one). */
export function frontUrgent(front: Front, priority: Pick<WorkPriority, "ranked"> | null, now: number): boolean {
  if (front.kind === "merge" || front.kind === "site" || !priority) return false;
  if (front.kind === "work") return urgentWork(front.work, now);
  const cards = new Set(front.kind === "cause" ? front.cause.members.map(({ card }) => card.id) : [front.card.id]);
  return priority.ranked.some((work) => work.target.kind === "card" && cards.has(work.target.id) && urgentWork(work, now));
}

/** The keys a request is known by on this screen: in front or in the list, and held back by the host. */
export function requestKeys(fronts: readonly Front[], held: readonly DecisionCard[]): string[] {
  return [...fronts.map((front) => front.key), ...held.map((card) => `card:${card.id}`)];
}

/**
 * What arrived since the operator began writing (`known` is what was there
 * then; null while they aren't writing). Those wait: left out of the front and
 * the list until the operator has finished or asks to see them.
 */
export function arrivals(fronts: readonly Front[], held: readonly DecisionCard[], known: ReadonlySet<string> | null): { fronts: Front[]; held: DecisionCard[]; waiting: Front[]; waitingHeld: DecisionCard[] } {
  if (!known) return { fronts: [...fronts], held: [...held], waiting: [], waitingHeld: [] };
  return {
    fronts: fronts.filter((front) => known.has(front.key)),
    held: held.filter((card) => known.has(`card:${card.id}`)),
    waiting: fronts.filter((front) => !known.has(front.key)),
    waitingHeld: held.filter((card) => !known.has(`card:${card.id}`))
  };
}

/** The small count beside the box. */
export function waitingWords(count: number): string {
  return count === 1 ? "1 new request" : `${count} new requests`;
}

/** The one warning beside the box, for an urgent arrival. */
export function urgentWords(title: string): string {
  const said = title.trim();
  return `Urgent: ${/[.?!]$/.test(said) ? said : `${said}.`}`;
}

/** What the front says when nothing known stands there but new requests wait: never calm over them. */
export const WAITING_BELOW = "Something new is waiting.";
export const WAITING_BELOW_LINE = "It's beside your message, and comes here when you send it or look.";
