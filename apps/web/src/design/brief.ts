/**
 * The morning brief (docs/design/calm/README.md §3.6, §4.6, §4.7): what needs
 * the operator today and what happened overnight, in at most five lines. Pure
 * and deterministic, so the host, the fixtures, the screen and the voice share
 * one set of words: the voice says exactly what the screen shows.
 *
 * It is composed on demand from the loop's own records, so it is ready
 * whenever the operator opens it, every morning included. Its "since" is the
 * digest's (the last look, when the operator has been away 30 minutes),
 * otherwise the last twelve hours: overnight.
 */
import type { Brief, DecisionCard, DigestRow, LoopProject, VisitMarks, YourStep } from "../contract/operator.ts";
import { inWorkOrder, stepsNeedingYou } from "./attention.ts";
import { composeDigest, sinceClock, sinceOf } from "./digest.ts";

/** With no return to start from, the brief covers this much: the night. */
export const OVERNIGHT_MS = 12 * 3_600_000;
/** A title longer than this is cut at a word, so five lines stay about 25 seconds spoken. */
const TITLE_CHARS = 60;

/** Where the brief starts: the digest's since, or twelve hours ago. */
export function briefSince(marks: VisitMarks, now: Date): string {
  return sinceOf(marks, now) ?? new Date(now.getTime() - OVERNIGHT_MS).toISOString();
}

const clip = (title: string): string => {
  const t = title.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (t.length <= TITLE_CHARS) return t;
  const cut = t.slice(0, TITLE_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : TITLE_CHARS)}…`;
};

/** "Good morning", "Good afternoon" or "Good evening", by the hour where the operator is. */
export function greeting(now: Date, timeZone?: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  return hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening.";
}

const FIRST = "First for you";
const STOPPED = "has stopped at your step";
/** Whether a line is about what waits on the operator. The voice says that from the device's own list, which knows what was put off. */
export const waitsOnYou = (line: string): boolean => line.startsWith(FIRST) || (line.startsWith("“") && line.includes(` ${STOPPED} “`));

/** The first item in the host's shared work order (src/loop/workPriority.ts rankReadyWork), as the brief needs it. */
export type BriefFirst = { project: string; title: string; target?: { kind: string; id: string } };

/** "“Ship it” and 2 more steps wait on it", or that nothing else does. */
function waitWords(step: YourStep): string {
  const { count: n, next } = step.waiting;
  if (n === 0 || !next) return "nothing else in it waits";
  return n === 1 ? `“${clip(next)}” waits on it` : `“${clip(next)}” and ${n - 1} more ${n - 1 === 1 ? "step wait" : "steps wait"} on it`;
}

const sameStep = (first: BriefFirst, step: YourStep) =>
  first.project === step.project && (first.target ? first.target.id === step.taskId || first.target.id === step.code : first.title === step.title);

/**
 * The brief over the loop's projects and open cards, from `since`. Lines, in
 * order: what changed since (merged, stuck), up to two highlights (the first
 * thing for the operator, then a plan stopped at them, else the newest stuck
 * and newest merged), and what is next.
 *
 * `extra.steps` are the plans stopped at the operator's own step (the host's
 * stoppedAtYou); they count with the open cards by the one rule
 * (attention.ts). `extra.first` is the first item of the host's shared work
 * order: when given, it is the brief's first item, so the brief never ranks a
 * second time. Without it the first open card leads, as on Focus.
 * `extra.order` is that whole order: the stopped plans are named in it
 * (attention.ts inWorkOrder), so the one that frees the most leads here as it
 * does in the voice and Portfolio.
 */
export function composeBrief(
  projects: Pick<LoopProject, "slug" | "title" | "tasks">[], cards: DecisionCard[], since: string, now: Date, timeZone?: string,
  extra: { steps?: readonly YourStep[]; first?: BriefFirst | null; order?: readonly BriefFirst[] | null } = {}
): Brief {
  // Focus takes the first actionable card in server order, even when an older request ranks first.
  const digest = composeDigest(projects, cards, since, "source");
  const titleOf = (slug: string) => projects.find((p) => p.slug === slug)?.title ?? slug;
  const stopped = inWorkOrder(stepsNeedingYou(cards, extra.steps ?? []), (extra.order ?? []).filter((item): item is Required<BriefFirst> => !!item.target));
  const stepRows = stopped.map((s): DigestRow => ({ kind: "step", id: s.code, project: s.project, title: s.title, status: "attention", at: null, new: false }));
  const first = extra.first ?? null;
  // The work order's first comes first; then the cards in server order, then the stopped plans.
  const rows = [...digest.needYou, ...stepRows];
  const leads = (r: DigestRow, i: number) => !!first && r.project === first.project &&
    (r.kind === "step" ? sameStep(first, stopped[i - digest.needYou.length]) : first.target ? first.target.id === r.id : r.title === first.title);
  const lead = rows.findIndex(leads);
  const needYou = lead > 0 ? [rows[lead], ...rows.filter((_, i) => i !== lead)] : rows;
  // No count here: what was put off is kept on the operator's device, so only the device has the one count (views/one.ts needCount).
  const headline = greeting(now, timeZone);

  const when = `Since ${sinceClock(since, now, timeZone)}`;
  const changed =
    digest.merged.length + digest.stuck.length === 0 ? `${when}: nothing merged and nothing stuck.` : `${when}: ${digest.merged.length} merged, ${digest.stuck.length} stuck.`;

  const say = (r: Pick<DigestRow, "project" | "title">, word: string) => `${word} in ${titleOf(r.project)}: ${clip(r.title)}.`;
  const stopLine = (s: YourStep) => `“${clip(s.plan.title)}” in ${titleOf(s.project)} ${STOPPED} “${clip(s.title)}”; ${waitWords(s)}.`;
  const firstStep = first ? stopped.find((s) => sameStep(first, s)) : undefined;
  const firstLine = firstStep
    ? `${FIRST} in ${titleOf(firstStep.project)}: your step “${clip(firstStep.title)}”. “${clip(firstStep.plan.title)}” has stopped at it; ${waitWords(firstStep)}.`
    : first ? say(first, FIRST)
      : digest.needYou[0] ? say(digest.needYou[0], FIRST) : undefined;
  const otherStops = stopped.filter((s) => s !== firstStep);
  const firstFromStops = !firstLine && otherStops[0];
  const stopsLine = otherStops.length === 0 ? undefined
    : `${firstFromStops ? `${FIRST}: ` : ""}${stopLine(otherStops[0])}${otherStops.length > 1 ? ` ${otherStops.length - 1} more ${otherStops.length === 2 ? "plan has" : "plans have"} stopped at you.` : ""}`;
  const highlights = [
    firstLine,
    stopsLine,
    digest.stuck[0] && say(digest.stuck[0], "Stuck"),
    digest.merged[0] && say(digest.merged[0], "Merged")
  ].filter((l): l is string => Boolean(l));

  // The operator's own steps are theirs, and a plan stopped at one has nothing next up for the agents.
  const stoppedPlans = new Set((extra.steps ?? []).map((s) => `${s.project}\u0000${s.plan.id}`));
  const next = projects.flatMap((p) => p.tasks.filter((t) => t.status === "ready" && t.owner !== "operator" &&
    !stoppedPlans.has(`${p.slug}\u0000${t.planId}`)).map((t) => ({ p, t })))[0];
  const results = projects.flatMap((p) => p.tasks.flatMap((task) => {
    if (!task.scheduleId) return [];
    const run = task.attempts.at(-1);
    if (!run?.endedAt || run.endedAt <= since || run.quietSchedule || !run.summary ||
        (run.outcome !== "done" && !(run.outcome === "failed" && task.status === "skipped"))) return [];
    const title = run.summary === task.title ? "" : `${clip(task.title)} — `;
    const result = run.outcome === "failed" ? "Failed" : "Scheduled";
    return [{ at: run.endedAt, line: `${result} in ${p.title}: ${title}${clip(run.summary)}.` }];
  })).sort((a, b) => b.at.localeCompare(a.at));
  // Keep the spoken catch-up short even when many checks finished overnight.
  const [latest, ...moreScheduled] = results.map((r) => r.line);
  const scheduled = latest ? [latest + (moreScheduled.length ? ` Plus ${moreScheduled.length} more.` : "")] : [];
  const lines = [changed, ...highlights.slice(0, latest && next ? 1 : 2), ...scheduled, ...(next ? [`Next up in ${next.p.title}: ${clip(next.t.title)}.`] : [])];

  return { at: now.toISOString(), since, headline, lines, spoken: [headline, ...lines].join(" "), needYou, merged: digest.merged, stuck: digest.stuck,
    ...(moreScheduled.length ? { moreScheduled } : {}) };
}
