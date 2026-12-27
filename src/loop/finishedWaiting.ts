/**
 * Finished work that hasn't reached customers yet, and who it waits on.
 * The other half of the North Star's measure (releases.ts counts what did
 * reach them). Read-only and deterministic: the Focus Board, the projects'
 * tasks and the release record, no network and no model.
 *
 * Two kinds of finished work wait:
 *
 * - A merged change in a "Deploys waiting" step (deployStep.ts). Merged is
 *   not shipped. It waits on the operator when its deploy hasn't been
 *   launched, asks on a card, failed in a way only he can settle, or he put
 *   it on the back burner; on someone outside when he sent a message and
 *   parked it for their reply; otherwise on Arcadia (deploying, queued,
 *   retrying a failure that isn't his, or checking that it went live). A
 *   change whose pull request hasn't merged isn't finished yet: the PR flow
 *   shows it, not this list.
 * - An app version sent to the App Store that the store's public listing
 *   doesn't show yet: an app still in review waits on Apple, someone
 *   outside. Only a project whose app the release record watches can say
 *   so, and it stops waiting as soon as the record has a release from that
 *   app usable after it was sent.
 *
 * "Since" is when the work was finished: the change's merge, or the
 * submission. It states facts; it never reminds, scores or ranks anyone.
 */
import { askedRelease } from "./appStore.js";
import type { BoardFile, BoardStep } from "./board.js";
import { isDeployStep, stepDeploys } from "./deployStep.js";
import { notYours } from "./notYours.js";
import type { ReleaseEntry } from "./releases.js";
import type { LoopProject, LoopTask } from "./types.js";

export type WaitsOn = "operator" | "arcadia" | "outside";

export interface FinishedWaiting {
  project: string;
  product: string;
  /** What was finished, in the task's own words. */
  title: string;
  waitsOn: WaitsOn;
  /** One plain sentence on what it waits for. */
  why: string;
  /** When it was finished (merged or sent), or null when nothing says. */
  since: string | null;
  /** The Focus Board step that carries it. */
  step: string;
  /** Its pull request, when there is one. */
  link: string | null;
}

// A deploy that sends an app version to Apple for review.
const TO_APP_STORE = /\bapp store\b|\bfastlane\b.*\b(?:deliver|release|submit|appstore)\b|\b(?:deliver|submit)\b.*\bfor review\b/i;

const lastEnd = (task: LoopTask | undefined) => task?.attempts.at(-1)?.endedAt ?? null;
const finishedAt = (task: LoopTask | undefined) => task?.mergedAt ?? lastEnd(task);

/** What a waiting deploy step's state says about who moves next. */
function deployWait(step: BoardStep, deploy: LoopTask | undefined): { waitsOn: WaitsOn; why: string } {
  if (step.parked?.waitingOn) return { waitsOn: "outside", why: `Waiting for ${step.parked.waitingOn.who}'s reply.` };
  if (step.parked) return step.parked.by === "arcadia"
    ? { waitsOn: "arcadia", why: "Arcadia put its deploy on the back burner; it comes back by itself." }
    : { waitsOn: "operator", why: "You put its deploy on the back burner." };
  if (!deploy) return { waitsOn: "operator", why: "Its deploy hasn't been launched." };
  switch (deploy.status) {
    case "running": return { waitsOn: "arcadia", why: "Deploying now." };
    case "needs-you": return { waitsOn: "operator", why: "Its deploy is asking you on a card." };
    case "failed": return notYours(deploy.attempts.at(-1))
      ? { waitsOn: "arcadia", why: "Its deploy stopped; Arcadia is handling it." }
      : { waitsOn: "operator", why: "Its deploy failed and needs you." };
    case "done": return { waitsOn: "arcadia", why: "Deployed; Arcadia is checking that it is live." };
    default: return { waitsOn: "arcadia", why: "Its deploy is queued." };
  }
}

/** Whether a change counts as finished: its task is done with nothing left to merge, or (no task found) the board saw its pull requests merge. */
function merged(task: LoopTask | undefined, prs: string[], step: BoardStep): boolean {
  if (task) return task.status === "done" && !(task.pendingMerges?.length);
  const seen = step.live?.prs ?? [];
  return prs.length === 0 || prs.every((url) => seen.find((pr) => pr.url === url)?.state === "merged");
}

/**
 * Everything finished that customers can't use yet, oldest first. `appWatched`:
 * the projects whose App Store app the release record watches.
 */
export function finishedWaiting(input: {
  board: BoardFile | null;
  projects: ReadonlyMap<string, LoopProject>;
  record: readonly ReleaseEntry[];
  appWatched: ReadonlySet<string>;
}): FinishedWaiting[] {
  const { board, projects, record, appWatched } = input;
  if (!board) return [];
  const out: FinishedWaiting[] = [];
  const product = (slug: string) => projects.get(slug)?.title ?? board.projects.find((entry) => entry.slug === slug)?.title ?? slug;
  const taskIn = (slug: string, id: string | null | undefined) => id ? projects.get(slug)?.tasks.find((task) => task.id === id) : undefined;
  // An app version is in review until the record has a release from the project's app usable after it was sent.
  const reachedSince = (slug: string, at: string) => record.some((entry) => entry.kind === "release" && entry.project === slug
    && entry.channel.startsWith("app-store:") && Date.parse(entry.firstUsableAt ?? entry.recordedAt) >= Date.parse(at));
  const inReview = (step: BoardStep, title: string, sentAt: string | null, link: string | null) => {
    if (!appWatched.has(step.project) || !sentAt || reachedSince(step.project, sentAt)) return;
    out.push({ project: step.project, product: product(step.project), title, waitsOn: "outside", why: "Sent to the App Store; Apple's public listing doesn't show it yet (in review).", since: sentAt, step: step.code, link });
  };
  for (const step of board.steps) {
    if (step.letGo || !projects.has(step.project)) continue;
    const deploy = taskIn(step.project, step.taskId);
    if (isDeployStep(step)) {
      const changes = stepDeploys(step);
      if (!step.doneAt) {
        const wait = deployWait(step, deploy);
        for (const change of changes) {
          const task = taskIn(step.project, change.taskId);
          if (!merged(task, change.prs, step)) continue;
          const mergedAt = finishedAt(task) ?? step.live?.prs.filter((pr) => change.prs.includes(pr.url)).map((pr) => pr.mergedAt).filter((at): at is string => !!at).sort().at(-1) ?? null;
          out.push({ project: step.project, product: product(step.project), title: change.title, ...wait, since: mergedAt, step: step.code, link: change.prs[0] ?? null });
        }
      } else if (step.doneBy === "deployed" && deploy?.status === "done" && changes.some((change) => TO_APP_STORE.test(change.ship))) {
        // Its deploy ran and sent the app to Apple: done for Arcadia, not yet for customers.
        inReview(step, changes.map((change) => change.title).join("; "), lastEnd(deploy), changes[0]?.prs[0] ?? null);
      }
      continue;
    }
    // A step that asks only for an App Store release, whose task finished: the version was sent.
    if (deploy?.status === "done" && !(deploy.pendingMerges?.length) && askedRelease(step.title, product(step.project))) {
      inReview(step, step.title, lastEnd(deploy), null);
    }
  }
  return out.sort((a, b) => (a.since === null ? 1 : b.since === null ? -1 : Date.parse(a.since) - Date.parse(b.since)));
}
