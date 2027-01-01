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
 * starts, answers, sends or writes anything. Pure: no files, no clock.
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
}

/** An agent's step the operator can start with one press. */
export interface HandOver {
  code: string;
  project: string;
  title: string;
  /** Finished changes it puts live; 0 when it isn't a deploy. */
  deploys: number;
  /** The step as read, so a press on words that changed is refused (board.ts stepSelectionRevision). */
  revision?: string;
}

/** A step of the operator's named for one tap. */
export interface NamedStep { code: string; project: string; title: string; revision?: string }

/** One group nobody has touched for days: is it still the operator's to do? */
export type StillYours = Pick<AsideAsk, "key" | "project" | "label" | "codes" | "titles" | "reason"> & { scope: AsideScope; since: string };

export interface NextSteps {
  order: NextStep[];
  hand: HandOver[];
  prepare: NamedStep[];
  finished: NamedStep[];
  still: StillYours[];
  /** Later steps of an ordered group, by code, each with the code it waits for. */
  behind: { code: string; after: string }[];
}

type Step = BoardStep & { selectionRevision?: string };

/** Hand-written groups are ordered lists. Deploys and plan steps only share a heading. */
const ordered = (step: BoardStep): boolean => step.group !== DEPLOY_GROUP && step.group !== OPERATOR_GROUP && !step.planTask && !step.deploys?.length;
const isOpen = (step: BoardStep): boolean => !step.doneAt && !step.letGo;
const allTicked = (step: BoardStep): boolean => !!step.instructions?.length && step.instructions.every((_, index) => step.checked?.includes(index));

/** The first open step of this step's group that comes before it, or null. A parked one still holds what follows it. */
function before(step: BoardStep, steps: readonly BoardStep[]): BoardStep | null {
  if (!ordered(step)) return null;
  const first = steps.find((other) => other.project === step.project && other.group === step.group && isOpen(other) && !allTicked(other));
  return first && first !== step && steps.indexOf(first) < steps.indexOf(step) ? first : null;
}

/** Written out in this many parts, a step is ready to follow even when nobody timed it. */
const WRITTEN_OUT = 3;

/** Nothing was prepared for the operator: no time or recommendation, its own or estimated, no links or words, and not written out or begun. */
function unprepared(step: BoardStep): boolean {
  if (step.checked?.length || (step.instructions?.length ?? 0) >= WRITTEN_OUT) return false;
  return step.kind === "you" && stepMinutes(step) === null && !step.estimate?.minutes && !step.estimate?.recommendation &&
    !hasRecommendation(step.instructions ?? []) && !(step.instructions ?? []).some((line) => line.command || line.link || line.message);
}

/** A group is a question only while it is hand-written, untouched and every waiting step of it was seen days ago. */
export function stillYours(steps: readonly BoardStep[], projects: readonly AsideProject[], since: ReadonlyMap<string, string>, answers: readonly AsideAnswer[], now: Date): StillYours[] {
  const known = new Set(projects.map(({ slug }) => slug));
  const groups = new Map<string, BoardStep[]>();
  for (const step of steps) {
    if (step.kind !== "you" || !ordered(step) || !isOpen(step) || step.parked || !known.has(step.project) || allTicked(step)) continue;
    const key = asideKey(step.project, { kind: "launch", group: step.group });
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  return [...groups].flatMap(([key, members]) => {
    const seen = members.map((step) => since.get(`step:${step.project}:${step.code}`));
    if (members.some((step) => step.checked?.length) || seen.some((at) => !at || now.getTime() - Date.parse(at) < LONG_WAIT_DAYS * DAY_MS)) return [];
    const codes = members.map(({ code }) => code);
    if (answers.some((entry) => entry.key === key && codes.every((code) => entry.codes.includes(code)))) return [];
    const { project, group } = members[0];
    return [{ key, project, label: group, codes, titles: members.map(({ title }) => title), reason: "handled-elsewhere" as const,
      scope: { kind: "launch" as const, group }, since: (seen as string[]).reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) }];
  });
}

const RANK: Record<NextReason, number> = { chosen: -1, harm: 0, due: 1, unblocks: 2, waited: 3, opens: 4, ready: 5 };
const pieces = (n: number, one: string, many: string) => (n === 1 ? `One ${one}` : `${n} ${many}`);

export interface NextInput {
  /** The shared order (workPriority.ts rankReadyWork). */
  ranked: readonly RankedWork[];
  /** The Focus Board's steps, in its order. */
  steps: readonly Step[];
  projects: readonly AsideProject[];
  /** When each item was first seen open, by its id (the triage record). */
  since: ReadonlyMap<string, string>;
  answers?: readonly AsideAnswer[];
  /** The item the operator chose to keep first (focusCommitment.ts), which nothing here outranks. */
  choice?: string | null;
  now: Date;
}

export function nextSteps({ ranked, steps, projects, since, answers = [], choice, now }: NextInput): NextSteps {
  const out: NextSteps = { order: [], hand: [], prepare: [], finished: [], still: stillYours(steps, projects, since, answers, now), behind: [] };
  const byCode = new Map(steps.map((step) => [step.code, step]));
  const placed = new Map<string, number>();
  ranked.forEach((work, index) => {
    const step = work.target.kind === "step" ? byCode.get(work.target.id) : undefined;
    const named = step && { code: step.code, project: step.project, title: step.title, ...(step.selectionRevision ? { revision: step.selectionRevision } : {}) };
    if (step && named) {
      const first = before(step, steps);
      if (first) return void out.behind.push({ code: step.code, after: first.code });
      if (step.kind !== "you") return void out.hand.push({ ...named, deploys: step.deploys?.length || step.group === DEPLOY_GROUP ? Math.max(1, stepDeploys(step).length) : 0 });
      if (allTicked(step)) return void out.finished.push(named);
    } else if (work.launchUnchecked) return;
    const seen = [work.actionableAt, since.get(work.id)].filter((at): at is string => !!at && Number.isFinite(Date.parse(at)) && Date.parse(at) <= now.getTime());
    const first = seen.length ? seen.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) : null;
    const opens = step && ordered(step) ? steps.filter((other) => other !== step && isOpen(other) && before(other, steps) === step).length : 0;
    const due = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
    const waits = work.waitsOn?.length || work.impact || 0;
    const days = first ? Math.floor((now.getTime() - Date.parse(first)) / DAY_MS) : 0;
    const harm = work.outage || work.customerHarm;
    const reason: NextReason = work.id === choice ? "chosen" : harm || work.level === 1 ? "harm" : Number.isFinite(due) && due - now.getTime() <= URGENT_MS ? "due" :
      waits ? "unblocks" : days >= LONG_WAIT_DAYS ? "waited" : opens ? "opens" : "ready";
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
    // Urgent things are shown as they are. Anything else that arrived bare goes to an agent first.
    if (step && named && RANK[reason] > RANK.due && unprepared(step)) return void out.prepare.push(named);
    placed.set(work.id, index);
    out.order.push({
      id: work.id, project: work.project, title: work.title, target: work.target, reason, why,
      minutes: step ? stepMinutes(step) ?? step.estimate?.minutes?.value ?? null : work.effortMinutes, since: first, opens, desk: step ? stepNeedsDesk(step) : false
    });
  });
  const at = (step: NextStep) => (step.since ? Date.parse(step.since) : Infinity);
  const byNumber = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  const impact = new Map(ranked.map((work) => [work.id, work.waitsOn?.length || work.impact || 0]));
  out.order.sort((a, b) => RANK[a.reason] - RANK[b.reason] || impact.get(b.id)! - impact.get(a.id)! || b.opens - a.opens ||
    byNumber(Math.floor(at(a) / DAY_MS), Math.floor(at(b) / DAY_MS)) || byNumber(a.minutes ?? Infinity, b.minutes ?? Infinity) || placed.get(a.id)! - placed.get(b.id)!);
  return out;
}
