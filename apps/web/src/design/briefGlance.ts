/**
 * The brief's first view (views/Brief.tsx): which projects need the operator
 * soon, which are moving and what was set aside a while ago. Only names at
 * first; each row opens into a few plain sentences. Pure, from records the
 * other screens already read, so it never ranks or counts a second way.
 */
import type { NextStep, NextSteps } from "../../../../src/loop/nextStep.ts";
import type { Board, ProjectSummary } from "../contract/operator.ts";

const DAY = 86_400_000;
/** Set aside this long with no day to return, it is worth a look. */
export const ASIDE_DAYS = 7;
/** Each row names at most this many things. */
const NAMED = 3;

export interface UrgentRow { project: string; step: NextStep; says: string[]; more: number }
export interface MovingRow { project: string; now: string[]; done: string[] }
export interface AsideRow { project: string; titles: string[]; more: number; days: number }
export interface Glance {
  /** Null when the list couldn't be read: unknown is never told as "nothing". */
  urgent: UrgentRow[] | null;
  moving: MovingRow[];
  aside: AsideRow[] | null;
}

/** Harm, a date, or work held up: waiting for it now, or behind it for days. */
const presses = ({ reason, opens }: NextStep): boolean => reason === "harm" || reason === "due" || reason === "unblocks" || (reason === "waited" && opens > 0);

/** What it is for, how long it takes and what happens after, each a sentence. */
function says(step: NextStep): string[] {
  return [
    step.why,
    step.minutes !== null && `It takes ${step.minutes < 1 ? "under a minute" : step.minutes === 1 ? "about a minute" : `about ${step.minutes} minutes`}${step.desk ? ", at your Mac" : ""}.`,
    // A long wait's own reason says it already.
    step.opens > 0 && step.reason !== "waited" && (step.opens === 1 ? "When you're done, the next step can start." : `When you're done, ${step.opens} later steps can start.`)
  ].filter((line): line is string => !!line);
}

export function briefGlance({ projects, next, board, since, now }: { projects: readonly ProjectSummary[]; next: Pick<NextSteps, "order"> | null; board: Pick<Board, "steps" | "asides"> | null; since: string; now: Date }): Glance {
  const known = new Set(projects.map(({ slug }) => slug));
  const urgent = new Map<string, UrgentRow>();
  for (const step of next?.order ?? []) {
    if (!known.has(step.project) || !presses(step)) continue;
    const row = urgent.get(step.project);
    if (row) row.more++;
    else urgent.set(step.project, { project: step.project, step, says: says(step), more: 0 });
  }
  const moving = projects.flatMap((project): MovingRow[] => {
    if (urgent.has(project.slug)) return [];
    const working = (project.activeTasks ?? []).filter(({ state }) => state === "working").map(({ title }) => title);
    const done = (project.recentTasks ?? []).filter((task) => task.outcome === "done" && task.endedAt > since && !working.includes(task.title)).map(({ title }) => title);
    return working.length + done.length ? [{ project: project.slug, now: working.slice(0, NAMED), done: done.slice(0, NAMED) }] : [];
  });
  const old = (at: string) => now.getTime() - Date.parse(at) >= ASIDE_DAYS * DAY;
  const put = new Map<string, { titles: string[]; at: string }>();
  const add = (project: string, titles: readonly string[], at: string) => {
    if (!known.has(project) || !old(at)) return;
    const row = put.get(project);
    put.set(project, { titles: [...(row?.titles ?? []), ...titles], at: row && row.at < at ? row.at : at });
  };
  for (const { project, title, doneAt, letGo, parked } of board?.steps ?? []) {
    // One with a day, or waiting for someone's reply, returns by itself.
    if (parked && !parked.waitingOn && !doneAt && !letGo && (parked.wake.kind === "someday" || parked.wake.kind === "room")) add(project, [title], parked.at);
  }
  // A launch or project handled elsewhere, or a replaced plan, is settled. A plan that was only set aside isn't.
  for (const group of board?.asides ?? []) if (group.reason === "plan-set-aside") add(group.project, [group.label], group.at);
  const aside = [...put].map(([project, { titles, at }]): AsideRow => ({ project, titles: titles.slice(0, NAMED), more: Math.max(0, titles.length - NAMED), days: Math.floor((now.getTime() - Date.parse(at)) / DAY) }))
    .sort((a, b) => b.days - a.days);
  return { urgent: next ? [...urgent.values()] : null, moving, aside: board ? aside : null };
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const word = (n: number) => WORDS[n] ?? String(n);
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The day in one sentence. */
export function glanceWords({ urgent, moving }: Glance): string {
  const go = moving.length;
  const going = go === 1 ? "one is moving" : `${word(go)} are moving`;
  if (!urgent) return go ? `Arcadia can't tell what's urgent right now, but ${going.replace(/^one/, "one project").replace(/ are/, " projects are")}.` : "Arcadia can't tell what's urgent right now.";
  const n = urgent.length;
  if (n === 0) return go ? `Nothing is urgent. ${capital(word(go))} ${go === 1 ? "project is" : "projects are"} moving.` : "Nothing is urgent, and no agent is at work.";
  const need = `${capital(word(n))} ${n === 1 ? "project needs" : "projects need"} you soon`;
  return go ? `${need}, and ${going}.` : `${need}.`;
}
