import { createHash } from "node:crypto";
import type { FocusProjectStatus } from "./focusCommitment.js";
import type { RankedWork, WorkPriority } from "./workPriority.js";
import type { projectWorkSnapshot } from "./workSnapshot.js";

type SnapshotProject = ReturnType<typeof projectWorkSnapshot>["projects"][number];

/**
 * Why a project is where it is, in the order a reader needs it. "action" means
 * the shared order has a move for the operator here; every other kind explains
 * why nothing is offered, or what is already moving.
 */
export type WorkCause =
  | "stale" | "paused" | "off" | "failed" | "action" | "moving" | "capacity" | "starts-off"
  | "eligible-idle" | "external" | "no-plan" | "waiting" | "complete";

/**
 * One permitted move or next check. Each maps to an existing operator
 * operation or a read: `refresh` reads again, `resume` is the project's own
 * Resume, the rest open a place. None starts, restarts or answers anything.
 */
export type WorkNext =
  | { kind: "refresh"; label: string; consequence: string }
  | { kind: "resume"; label: string; consequence: string }
  | { kind: "open-task"; taskId: string; label: string; consequence: string }
  | { kind: "open-link"; url: string; label: string; consequence: string }
  | { kind: "open-plans"; label: string; consequence: string };

export interface ProjectWorkStatus {
  project: string;
  title: string;
  cause: WorkCause;
  /** The cause in one plain sentence. */
  text: string;
  next: WorkNext;
  paused: boolean;
  milestone: { planId: string; title: string; done: number; total: number } | null;
  moving: { taskId: string; title: string }[];
  /** The protected focus status read. Absent on older hosts. */
  focus?: FocusProjectStatus;
  /** With `complete`: when the last step of its plans ended (bookkeeping plans aside), or null when unknown. Absent from older hosts. */
  finishedAt?: string | null;
}

export type SharedWorkPriority = WorkPriority & { observedAt: string; uncertain: boolean; /** A record behind this order couldn't be read or trusted, so nothing built on it may say all clear. */ unread: boolean; statuses: ProjectWorkStatus[] };

const CHECK = { kind: "refresh", label: "Check again", consequence: "Reads the host again. Nothing starts or restarts." } as const;
const list = (items: { title: string }[]) => items.length === 1 ? `“${items[0].title}”` : `“${items[0].title}” and ${items.length - 1} more`;

function prWords(url: string): string {
  const n = /\/pull\/(\d+)/.exec(url)?.[1];
  return n ? `pull request ${n}` : "a pull request";
}

/**
 * Project-wide stale evidence: a source read that isn't fresh, or a running
 * attempt the host can't confirm. Then nothing in the project is offered. A
 * single contradictory item leaves the project `uncertain` too, but that item
 * already can't rank, so the project's other verified work stays actionable.
 */
export function staleEvidence(p: Pick<SnapshotProject, "evidence" | "activity">): boolean {
  return p.evidence.some((source) => source.state !== "fresh") || p.activity.some((entry) => entry.execution === "unverified");
}

/**
 * The project's cause, first match wins. Stale evidence comes first and only
 * offers a fresh read: nothing restarts on old evidence. Pure: the same
 * snapshot and order always give the same status.
 */
export function projectWorkStatus(p: SnapshotProject, ranked: readonly RankedWork[]): ProjectWorkStatus {
  const s = p.status;
  const top = ranked.find((item) => item.project === p.slug);
  // The milestone is the plan the top action belongs to, else the plan leading the project.
  const topTasks = new Set(p.items.find((item) => item.id === top?.id)?.tasks.map((task) => task.id) ?? []);
  const lead = s.milestones.find((m) => m.taskIds.some((id) => topTasks.has(id))) ?? s.milestones[0];
  const milestone = lead ? { planId: lead.planId, title: lead.title, done: lead.done, total: lead.total } : null;
  const base = { project: p.slug, title: s.title, paused: s.paused, milestone, moving: s.moving, focus: p.focus };
  const of = (cause: WorkCause, text: string, next: WorkNext): ProjectWorkStatus => ({ ...base, cause, text, next });
  const stale = () => of("stale", "Arcadia couldn't verify this project's records just now, so it offers nothing to start or restart.", CHECK);
  if (staleEvidence(p)) return stale();
  if (s.paused) return of("paused", "You paused this project. Nothing new starts here.", { kind: "resume", label: "Resume", consequence: "New steps can start again, within the project's limits." });
  if (s.killed) return of("off", "The loop's OFF switch is set. Nothing starts.", { ...CHECK, consequence: "Reads the host again. Turning the switch back on stays your call." });
  if (s.failed.length) {
    return of("failed", `${list(s.failed)} failed. Nothing restarts by itself.`, {
      kind: "open-task", taskId: s.failed[0].taskId, label: "Review the failed step", consequence: "Opens it, where you can start it again or set it aside."
    });
  }
  if (top) return of("action", `“${top.title}” is waiting for you.`, CHECK);
  // A record that contradicts another needs a fresh read before anything else here is offered.
  if (p.uncertain) return stale();
  if (s.moving.length) {
    return of("moving", `${list(s.moving)} ${s.moving.length === 1 ? "is" : "are"} running.`, {
      kind: "open-task", taskId: s.moving[0].taskId, label: "Watch it", consequence: "Opens the running step. Nothing changes."
    });
  }
  if (s.nextTask && s.capacity) {
    return of("capacity", `“${s.nextTask.title}” is ready but can't start: ${s.capacity}.`, { ...CHECK, consequence: "It starts when capacity frees. Nothing is forced." });
  }
  if (s.nextTask && s.startsOff) {
    return of("starts-off", `“${s.nextTask.title}” is ready, but automatic starts are off: ${s.startsOff}.`, CHECK);
  }
  if (s.nextTask) {
    return of("eligible-idle", `“${s.nextTask.title}” is ready and waits for the loop's next start.`, {
      kind: "open-task", taskId: s.nextTask.id, label: "See the ready step", consequence: "Opens it. The loop starts it on its next pass, within limits."
    });
  }
  if (p.waits.length) {
    return of("external", `Later steps wait for ${prWords(p.waits[0].url)} to merge.`, {
      kind: "open-link", url: p.waits[0].url, label: "Open the pull request", consequence: "Opens it on GitHub. Arcadia merges nothing."
    });
  }
  const plans = { kind: "open-plans", label: "See plans", consequence: "Opens this project's plans. Nothing is approved until you approve it." } as const;
  if (!milestone) return s.finished ? { ...of("complete", "Every plan here is finished.", plans), finishedAt: s.finishedAt } : of("no-plan", "No plan is in motion here.", plans);
  return of("waiting", "The remaining steps wait for earlier work.", CHECK);
}

/** The shared order plus each project's status, under one revision both devices can compare. */
export function withWorkStatus(rank: WorkPriority, snapshot: Pick<ReturnType<typeof projectWorkSnapshot>, "projects" | "observedAt" | "uncertain" | "evidence">): SharedWorkPriority {
  // A project whose records couldn't be verified offers nothing: its work leaves the shared order Zen, Project and Focus all read.
  const stale = new Set(snapshot.projects.filter(staleEvidence).map((project) => project.slug));
  const ranked = rank.ranked.filter((item) => !stale.has(item.project));
  const statuses = snapshot.projects.map((project) => projectWorkStatus(project, ranked));
  // "missing" is no failure: a board may list a project that isn't set up here yet.
  const unread = [snapshot, ...snapshot.projects].some(({ evidence }) => evidence.some(({ state }) => state === "unverified" || state === "contradictory")) ||
    snapshot.projects.some((project) => project.items.some((item) => item.withheld) ||
      // An attempt nobody can confirm takes its whole project out of the order: work that was ready there is hidden, not gone.
      (project.activity.some(({ execution }) => execution === "unverified") && rank.ranked.some((item) => item.project === project.slug)));
  const revision = createHash("sha256").update(JSON.stringify([rank.revision, ranked, statuses])).digest("hex");
  return { ...rank, ranked, revision, observedAt: snapshot.observedAt, uncertain: snapshot.uncertain, unread, statuses };
}

/** What a host answers: older hosts send the order alone. */
export type HostWorkPriority = WorkPriority & Partial<Pick<SharedWorkPriority, "observedAt" | "uncertain" | "unread" | "statuses">> & {
  focusChoice?: import("./focusCommitment.js").FocusChoice | null;
  /** The next best step and what can leave the list first (nextStep.ts). Absent on older hosts, or when it couldn't be read. */
  next?: import("./nextStep.js").NextSteps;
};
