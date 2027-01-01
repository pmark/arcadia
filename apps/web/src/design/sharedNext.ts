/**
 * The words of the shared next step that Project and Focus both draw
 * (components/SharedNext.tsx, docs/design/zen-work-snapshot.md "Project and
 * Focus"). Pure: the same host read and clock always give the same words.
 */
import type { ProjectWorkStatus, RankedWork, WorkCause, WorkPriority } from "../contract/operator.ts";

/** "45 minutes", "7 hours", "3 days". */
export function span(ms: number): string {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (min < 60) return `${min} ${min === 1 ? "minute" : "minutes"}`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} ${h === 1 ? "hour" : "hours"}`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"}`;
}

/** How long it has waited for the operator, from the host's wait clock. */
export function waitWords(work: RankedWork, now: number): string {
  const at = work.actionableAt ? Date.parse(work.actionableAt) : NaN;
  // An unreadable time, or one after this read, says nothing true about the wait.
  if (!Number.isFinite(at) || !Number.isFinite(now) || at > now) return "No record of when it became ready";
  return `Ready for ${span(now - at)}`;
}

/** The estimate and where it comes from, or null: with nothing to go on, the line is left out. */
export function effortWords(work: RankedWork): string | null {
  let minutes: number | null;
  switch (work.effort?.from) {
    case "instructions": minutes = work.effort.minutes; break;
    case "yes-no": return "Under a minute";
    case undefined: minutes = work.effortMinutes; break;
    default: return null; // Older payloads can still contain estimates made from answer delays.
  }
  if (minutes === null) return null;
  if (minutes === 0) return "Under a minute";
  return `About ${span(minutes * 60_000)}, by its instructions`;
}

/** What delay costs, when the record says when. */
export function consequenceWords(work: RankedWork, now: number): string {
  const at = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(now)) return "No deadline recorded";
  return at <= now ? `Consequence passed ${span(now - at)} ago` : `Consequence in ${span(at - now)}`;
}

/** The same, as a sentence for the operator; null when no time is on record. */
export function dueWords(work: RankedWork, now: number): string | null {
  const at = work.consequenceAt ? Date.parse(work.consequenceAt) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null;
  return at <= now ? `Due ${span(now - at)} ago.` : `Due in ${span(at - now)}.`;
}

/** The host's reason without the dates and time it ends with (src/loop/workPriority.ts): each has its own line already. Empty when that is all it says. */
export function plainReason(explanation: string): string {
  const reason = explanation.replace(/(^|, )(consequence due|ready since|about \d+ min|under a minute)\b.*$/i, "").trim();
  return !reason || /[.!?]$/.test(reason) ? reason : `${reason}.`;
}

/** What the primary control does. */
export function controlWords(work: RankedWork): string {
  if (work.target.kind === "card") return "Opens the request. Nothing is answered until you choose.";
  if (work.target.kind === "step") return "Opens the step. Nothing is marked until you do it.";
  return "Opens the step. Nothing starts until you press its button.";
}

const RULE = "Arcadia puts first the work that unblocks the most, then the earliest consequence, then what has been ready longest, then the shortest, then work you can do now. Projects take turns on a tie.";

/** "Why first?": the rule, this item's facts, and the first rule that put it before the next one. */
export function whyFirst(first: RankedWork, second: RankedWork | undefined): string[] {
  const lines = [RULE, ...(first.explanation ? [first.explanation] : [])];
  if (!second) return [...lines, "Nothing else is ready to compare it with."];
  const t = (at: string | null) => at === null ? Infinity : Date.parse(at);
  const name = `“${second.title}”`;
  const reason = (first.impact ?? 0) !== (second.impact ?? 0) ? `it unblocks more work than ${name}` :
    t(first.consequenceAt) !== t(second.consequenceAt) ? `its consequence is due sooner than ${name}'s` :
    t(first.actionableAt) !== t(second.actionableAt) ? `it has been ready longer than ${name}` :
    (first.effortMinutes ?? Infinity) !== (second.effortMinutes ?? Infinity) ? `it is shorter than ${name}` :
    `it ties with ${name} on those, and comes first on readiness or the projects' turns`;
  return [...lines, `It comes before ${name} because ${reason}.`];
}

/** Which cause leads when Focus speaks for the whole portfolio and nothing is ranked. */
const LEAD: WorkCause[] = ["stale", "failed", "action", "paused", "off", "capacity", "starts-off", "eligible-idle", "moving", "external", "waiting", "no-plan", "complete"];

export interface SharedView {
  revision: string;
  top: RankedWork | null;
  /** Up to three more ranked steps after the top one, in order. */
  batch: RankedWork[];
  /** A higher-impact step in another project (Project scope only). */
  elsewhere: RankedWork | null;
  /** Project scope: why the top step is next, as the opening list says it; null from an older host, or for work that list leaves out. */
  why: string | null;
  /** The step the shared order itself puts right after the top one; the record behind the order speaks only of that. */
  passed: RankedWork | undefined;
  status: ProjectWorkStatus | null;
  moving: { project: string; taskId: string; title: string }[];
  /** Focus: other projects that are stale, failed or off, one line each, so the top project's status hides none. */
  alerts: ProjectWorkStatus[];
  /** Project scope: what runs in other projects. */
  movingElsewhere: { project: string; taskId: string; title: string }[];
  rotationAvailable: boolean;
}

/** One project's slice of the shared order, or the whole portfolio's (`scope` null). */
export function sharedView(priority: WorkPriority, scope: string | null): SharedView {
  const statuses = priority.statuses ?? [];
  // One project leads with the same step as the opening list and the to-do list; the rest keep the shared order.
  const mine = scope ? (priority.next?.order ?? []).filter((step) => step.project === scope) : [];
  const place = (id: string) => mine.findIndex((step) => step.id === id) >>> 0;
  const ranked = scope ? priority.ranked.filter((item) => item.project === scope).sort((a, b) => place(a.id) - place(b.id)) : priority.ranked;
  const top = ranked[0] ?? null;
  const status = scope ? statuses.find((s) => s.project === scope) ?? null :
    (top && statuses.find((s) => s.project === top.project)) ||
    [...statuses].sort((a, b) => LEAD.indexOf(a.cause) - LEAD.indexOf(b.cause))[0] || null;
  const elsewhere = scope ? priority.ranked.find((item) => item.project !== scope && (item.impact ?? 0) > (top?.impact ?? 0)) ?? null : null;
  const movingIn = (here: boolean) => statuses.filter((s) => !scope || (s.project === scope) === here).flatMap((s) => s.moving.map((m) => ({ project: s.title, ...m })));
  return {
    revision: priority.revision, top, why: mine.find((step) => step.id === top?.id)?.why ?? null, passed: top && ranked[1] && priority.ranked.indexOf(ranked[1]) > priority.ranked.indexOf(top) ? ranked[1] : undefined, batch: ranked.slice(1, 4), elsewhere, status, moving: movingIn(true),
    movingElsewhere: scope ? movingIn(false) : [], rotationAvailable: priority.rotationAvailable,
    alerts: scope ? [] : statuses.filter((s) => s !== status && (s.cause === "stale" || s.cause === "failed" || s.cause === "off"))
  };
}
