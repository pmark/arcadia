/**
 * What the operator should do next, and how the rest gets smaller first
 * (docs/design/next-step/README.md). Everything that waits for the operator,
 * already ranked and verified by workPriority.ts, is sorted into:
 *
 * - `hand`: agents' work that only needs the operator's press to start;
 * - `prepare`: steps of theirs that say neither how long they take nor what
 *   Arcadia recommends, so an agent should prepare them first;
 * - `finished`: steps whose every part is ticked and only lack "done";
 * - `still`: hand-written groups nobody has touched for days: one question
 *   each, "Still yours?". Age only asks. It never recommends and never removes;
 * - `behind`: later steps of an ordered group, waiting for its first one;
 * - `order`: what is left, best first. The first is the next best step.
 *
 * Derived on every read from the records other modules own. Nothing here
 * starts, answers, sends or writes anything; selfStart.ts says which of `hand`
 * Arcadia starts without a press. Pure: no files, no clock.
 */
import { DEPLOY_GROUP, stepDeploys } from "./deployStep.js";
import { stepMinutes, stepNeedsDesk } from "./dayFit.js";
import { OPERATOR_GROUP } from "./operatorSteps.js";
import { asideKey, type AsideAnswer, type AsideAsk, type AsideProject, type AsideScope } from "./setAside.js";
import { hasRecommendation } from "./stepEstimate.js";
import type { BoardStep } from "./board.js";
import type { RankedWork } from "./workPriority.js";

/** A step that has waited this long is asked about, and comes before steps that could still wait. */
export const LONG_WAIT_DAYS = 5;
/** A consequence this close is urgent (mirrors triage.ts SOON_HOURS). */
const URGENT_MS = 12 * 3_600_000;
const DAY_MS = 86_400_000;

/** When a step the operator puts off comes back by itself, and why then. */
export interface ComesBack { days: number; why: string }

/** Why a step stands where it does, most pressing first. */
export type NextReason = "chosen" | "harm" | "due" | "unblocks" | "waited" | "opens" | "ready";

export interface NextStep {
  /** The ranked item's own id (workSnapshot.ts). */
  id: string;
  project: string;
  title: string;
  target: RankedWork["target"];
  reason: NextReason;
  /** One plain sentence on why now, from recorded facts only. */
  why: string;
  /** Minutes still to do as recorded, 0 for a plain yes or no, null when nobody said. */
  minutes: number | null;
  /** When it was first seen waiting for the operator, or null when no record says. */
  since: string | null;
  /** How many later steps of its group it opens. */
  opens: number;
  /** A part left to do has a command for the Mac. */
  desk: boolean;
  /** When it returns if it is put off now. Only on a step: a question waits for its answer. */
  back?: ComesBack;
  /** The step as read, so a press on words that changed is refused (board.ts stepSelectionRevision). */
  revision?: string;
}

/** An agent's step the operator can start with one press. */
export interface HandOver {
  code: string;
  project: string;
  title: string;
  /** Finished changes it puts live; 0 when it isn't a deploy. */
  deploys: number;
  /** The operator chose to leave it for now (task.onHold): offered, never ticked for them. */
  held?: true;
  /** Arcadia starts it by itself when an agent is free (selfStart.ts): nothing to press. */
  starts?: true;
  /** The step as read, so a press on words that changed is refused (board.ts stepSelectionRevision). */
  revision?: string;
}

/** A step of the operator's named for one tap. */
export interface NamedStep { code: string; project: string; title: string; revision?: string; /** On `prepare` only: when it returns if it is put off now. */ back?: ComesBack }

/** One group nobody has touched for days: is it still the operator's to do? */
export type StillYours = Pick<AsideAsk, "key" | "project" | "label" | "codes" | "titles" | "reason"> & { scope: AsideScope; since: string };

export interface NextSteps {
  order: NextStep[];
  hand: HandOver[];
  prepare: NamedStep[];
  finished: NamedStep[];
  still: StillYours[];
  /** Agents' steps Arcadia started by itself in the last day. */
  started?: NamedStep[];
  /** Later steps of an ordered group, each with the code it waits for. */
  behind: (NamedStep & { after: string })[];
}

type Step = BoardStep & { selectionRevision?: string };

/** Hand-written groups are ordered lists. Deploys, plan steps and the operator's own additions only share a heading. */
const ordered = (step: BoardStep): boolean => step.group !== DEPLOY_GROUP && step.group !== OPERATOR_GROUP && !step.own && !step.planTask && !step.deploys?.length;
const allTicked = (step: BoardStep): boolean => !!step.instructions?.length && step.instructions.every((_, index) => step.checked?.includes(index));

/** Put off with no day to come back: the group goes on without it. */
const putOff = (step: BoardStep): boolean => !!step.parked && step.parked.wake.kind !== "date" && step.parked.wake.kind !== "after";

/** The first open step of this step's group that comes before it, or null. One put off without a day lets the operator's own steps past, never an agent's: it may have been the OK to start. A step with every part ticked no longer holds the list up; pass `ticked` as never for what must wait for its Done. */
export function before(step: BoardStep, steps: readonly BoardStep[], isOpen: (step: BoardStep) => boolean, ticked: (step: BoardStep) => boolean = allTicked): BoardStep | null {
  if (!ordered(step)) return null;
  const first = steps.find((other) => other.project === step.project && other.group === step.group && isOpen(other) && !ticked(other) && !(step.kind === "you" && putOff(other)));
  return first && first !== step && steps.indexOf(first) < steps.indexOf(step) ? first : null;
}

/** Written out in this many parts, a step is ready to follow even when nobody timed it. */
const WRITTEN_OUT = 3;

/** Nothing was prepared for the operator: no time or recommendation, its own or estimated, no links or words, and not written out or begun. */
function unprepared(step: BoardStep): boolean {
  // What the operator wrote themselves, they know how to do.
  if (step.own) return false;
  if (step.checked?.length || (step.instructions?.length ?? 0) >= WRITTEN_OUT) return false;
  return step.kind === "you" && stepMinutes(step) === null && !step.estimate?.minutes && !step.estimate?.recommendation &&
    !hasRecommendation(step.instructions ?? []) && !(step.instructions ?? []).some((line) => line.command || line.link || line.message);
}

const later = (...times: (string | null | undefined)[]): string | null =>
  times.filter((at): at is string => !!at && Number.isFinite(Date.parse(at))).reduce<string | null>((a, b) => (a && Date.parse(a) >= Date.parse(b) ? a : b), null);

/** Since when this step has waited, or null when no record says. Coming back from the back burner starts it again. */
function waiting(step: BoardStep, since: ReadonlyMap<string, string>): string | null {
  const at = since.get(`step:${step.project}:${step.code}`);
  return at ? later(at, step.cameBack?.at) : null;
}

/** A group is a question only while it is hand-written, untouched and every waiting step of it was seen days ago. */
export function stillYours(steps: readonly BoardStep[], projects: readonly AsideProject[], since: ReadonlyMap<string, string>, answers: readonly AsideAnswer[], now: Date): StillYours[] {
  const known = new Set(projects.map(({ slug }) => slug));
  const groups = new Map<string, BoardStep[]>();
  for (const step of steps) {
    if (step.kind !== "you" || !ordered(step) || step.doneAt || step.letGo || step.parked || !known.has(step.project) || allTicked(step)) continue;
    const key = asideKey(step.project, { kind: "launch", group: step.group });
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  return [...groups].flatMap(([key, members]) => {
    const seen = members.map((step) => waiting(step, since));
    if (members.some((step) => step.checked?.length) || seen.some((at) => !at || now.getTime() - Date.parse(at) < LONG_WAIT_DAYS * DAY_MS)) return [];
    const codes = members.map(({ code }) => code);
    if (answers.some((entry) => entry.key === key && codes.every((code) => entry.codes.includes(code)))) return [];
    const { project, group } = members[0];
    return [{ key, project, label: group, codes, titles: members.map(({ title }) => title), reason: "handled-elsewhere" as const,
      scope: { kind: "launch" as const, group }, since: (seen as string[]).reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) }];
  });
}

/** What nothing waits for comes back this much later each time it is put off, and never later than the longest. */
const QUIET_BACK_DAYS = 7;
const LONGEST_BACK_DAYS = 28;

/**
 * When a step that is put off comes back: sooner the more it matters. Harm or
 * a time that is here brings it back tomorrow, a date ahead of time, work that
 * waits for it in two days, a project that is moving in three, and the rest in
 * a week, twice as long each time it was put off before.
 */
export function comesBack({ reason, opens = 0, due = Infinity, moving = false, times = 0, now }: { reason: NextReason; /** Later steps that start after it. */ opens?: number; /** When delay starts to cost, in ms. */ due?: number; moving?: boolean; /** How often it was put off before. */ times?: number; now: Date }): ComesBack {
  const left = (due - now.getTime()) / DAY_MS;
  if (reason === "harm") return { days: 1, why: "Customers or money are affected." };
  if (reason === "due" || left < 2) return { days: 1, why: "Its time is nearly up." };
  const quiet = Math.min(LONGEST_BACK_DAYS, QUIET_BACK_DAYS * 2 ** Math.min(times, 2));
  const back = reason === "chosen" ? { days: 2, why: "You had put it first." }
    : reason === "unblocks" || opens > 0 ? { days: 2, why: "Other work waits for it." }
    : moving && times === 0 ? { days: 3, why: "Its project is moving now." }
    : { days: quiet, why: times ? "Nothing waits for it, and you put it off before." : "Nothing waits for it." };
  const before = Math.floor(left) - 1;
  return before < back.days ? { days: Math.max(1, before), why: "That's ahead of its date." } : back;
}

const RANK: Record<NextReason, number> = { chosen: -1, harm: 0, due: 1, unblocks: 2, waited: 3, opens: 4, ready: 5 };
const pieces = (n: number, one: string, many: string) => (n === 1 ? `One ${one}` : `${n} ${many}`);

export interface NextInput {
  /** The shared order (workPriority.ts rankReadyWork). */
  ranked: readonly RankedWork[];
  /** The Focus Board's steps, in its order. */
  steps: readonly Step[];
  /** Codes of steps that are finished by the loop's own rule, an agent's finished task with nothing to merge included. */
  done?: ReadonlySet<string>;
  /** Codes of agents' steps the operator chose to leave for now. */
  held?: ReadonlySet<string>;
  /** Codes of agents' steps that start by themselves (selfStart.ts). */
  starts?: ReadonlySet<string>;
  /** Codes of agents' steps Arcadia started by itself in the last day. */
  started?: ReadonlySet<string>;
  projects: readonly AsideProject[];
  /** Since when each item has been the operator's to act on, by its id (triage.ts operatorSince). */
  since: ReadonlyMap<string, string>;
  answers?: readonly AsideAnswer[];
  /** Projects with an agent at work now. */
  moving?: ReadonlySet<string>;
  /** The item the operator chose to keep first (focusCommitment.ts), which nothing here outranks. */
  choice?: string | null;
  now: Date;
}

export function nextSteps({ ranked, steps, done = new Set(), held = new Set(), starts = new Set(), started = new Set(), projects, since, answers = [], moving = new Set(), choice, now }: NextInput): NextSteps {
  const out: NextSteps = { order: [], hand: [], prepare: [], finished: [], still: stillYours(steps, projects, since, answers, now), behind: [] };
  // One that is about to carry on is told once, as starting.
  const recent = steps.filter(({ code }) => started.has(code) && !starts.has(code));
  if (recent.length) out.started = recent.map(({ code, project, title }) => ({ code, project, title }));
  const byCode = new Map(steps.map((step) => [step.code, step]));
  const placed = new Map(ranked.map((work, index) => [work.id, { index, impact: work.waitsOn?.length || work.impact || 0, due: work.consequenceAt ? Date.parse(work.consequenceAt) : Infinity }]));
  const isOpen = (step: BoardStep) => !step.doneAt && !step.letGo && !done.has(step.code);
  for (const work of ranked) {
    const step = work.target.kind === "step" ? byCode.get(work.target.id) : undefined;
    const named = step && { code: step.code, project: step.project, title: step.title, ...(step.selectionRevision ? { revision: step.selectionRevision } : {}) };
    const { impact: waits, due } = placed.get(work.id)!;
    const harm = work.outage || work.customerHarm;
    const pressing: NextReason | null = work.id === choice ? "chosen" : harm || work.level === 1 ? "harm" : due - now.getTime() <= URGENT_MS ? "due" : null;
    if (step && named) {
      // Every part is ticked: whatever comes before it, it only wants a yes.
      if (step.kind === "you" && allTicked(step)) {
        out.finished.push(named);
        continue;
      }
      // What the operator put first, and what is urgent of their own, is never kept waiting by the order of its group.
      const first = pressing === "chosen" || (pressing && step.kind === "you") ? null : before(step, steps, isOpen);
      if (first) {
        out.behind.push({ ...named, after: first.code });
        continue;
      }
      if (step.kind !== "you") {
        out.hand.push({ ...named, deploys: step.deploys?.length || step.group === DEPLOY_GROUP ? Math.max(1, stepDeploys(step).length) : 0, ...(held.has(step.code) ? { held: true as const } : starts.has(step.code) ? { starts: true as const } : {}) });
        continue;
      }
    } else if (work.launchUnchecked) continue;
    // The later of what the records say: a step counts from when it became the operator's, never from before.
    const known = later(work.actionableAt, (step && waiting(step, since)) ?? since.get(work.id));
    const from = known && Date.parse(known) <= now.getTime() ? known : null;
    const opens = step && ordered(step) ? steps.filter((other) => other !== step && isOpen(other) && before(other, steps, isOpen) === step).length : 0;
    const days = from ? Math.floor((now.getTime() - Date.parse(from)) / DAY_MS) : 0;
    const reason: NextReason = pressing ?? (waits ? "unblocks" : days >= LONG_WAIT_DAYS ? "waited" : opens ? "opens" : "ready");
    const waited = days >= LONG_WAIT_DAYS ? `It has waited ${days} days.` : "";
    const opening = opens ? `${pieces(opens, "later step starts", "later steps start")} after it.` : "";
    const why = {
      chosen: "You chose to do this first.",
      harm: harm || "Customers or money are affected now.",
      due: due <= now.getTime() ? "Its time has passed." : "It runs out within hours.",
      unblocks: [`${pieces(waits, "piece of work waits", "pieces of work wait")} for it.`, waited].filter(Boolean).join(" "),
      waited: [waited, opening].filter(Boolean).join(" "),
      opens: opening,
      ready: "It's ready, and nothing else is waiting on it."
    }[reason];
    const back = step && comesBack({ reason, opens, due, moving: moving.has(step.project), times: step.parkedTimes ?? 0, now });
    // Urgent things are shown as they are. Anything else that arrived bare goes to an agent first.
    if (named && !pressing && unprepared(step)) {
      out.prepare.push({ ...named, ...(back ? { back } : {}) });
      continue;
    }
    out.order.push({
      id: work.id, project: work.project, title: work.title, target: work.target, reason, why,
      minutes: step ? stepMinutes(step) ?? step.estimate?.minutes?.value ?? null : work.effortMinutes, since: from, opens, desk: step ? stepNeedsDesk(step) : false,
      ...(back ? { back } : {}),
      ...(named?.revision ? { revision: named.revision } : {})
    });
  }
  const day = (step: NextStep) => (step.since ? Math.floor(Date.parse(step.since) / DAY_MS) : Infinity);
  const byNumber = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  out.order.sort((a, b) => {
    const [x, y] = [placed.get(a.id)!, placed.get(b.id)!];
    return RANK[a.reason] - RANK[b.reason] || (a.reason === "due" ? byNumber(x.due, y.due) : 0) || y.impact - x.impact || b.opens - a.opens ||
      byNumber(day(a), day(b)) || byNumber(a.minutes ?? Infinity, b.minutes ?? Infinity) || x.index - y.index;
  });
  return out;
}
