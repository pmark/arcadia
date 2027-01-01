/**
 * The PR flow's HTTP shape, shared by server/prFlow.ts and the browser.
 * Shapes copy src/loop/prFlow.ts (the app doesn't import the loop).
 *
 *   GET  /prs        the latest sweep: every open pull request, its stage and its one move
 *   POST /prs/act    the operator's press: merge, review, fix, ready, archive, or sweep now
 */

export const PR_FLOW_PATH = "/prs" as const;
export const PR_FLOW_ACT_PATH = "/prs/act" as const;

export type FlowStage = "needs-fix" | "needs-review" | "reviewing" | "checking" | "draft" | "ready" | "stale";
export type FlowOwner = "ellis" | "sage" | "author" | "operator" | "github" | "arcadia";
export type FlowMove = "fix" | "review" | "ready" | "wait" | "merge" | "archive";

export type FlowReview =
  | { state: "none" }
  | { state: "running"; startedAt: string }
  | { state: "pass" | "blocking" | "failed"; at: string; summary: string };

/** A change that was merged: read back from GitHub, or merged here. Never guessed from a pull request leaving the list. */
export interface FlowLanded {
  repo: string;
  number: number;
  title: string;
  /** The Project it belongs to, or null when none here owns its repository. */
  project: string | null;
  /** When Arcadia merged it or first saw it merged. */
  at: string;
}

export interface FlowPr {
  repo: string;
  number: number;
  url: string;
  title: string;
  author: string | null;
  draft: boolean;
  headSha: string;
  headRef: string;
  headRepo: string | null;
  labels?: string[];
  /** A draft's own sentence saying why it waits; absent when it gives none, and from older hosts. */
  hold?: string;
  /** Finished, but it merges after another pull request: which, in words. Absent from older hosts. */
  waitsFor?: string;
  baseRef: string;
  createdAt: string;
  updatedAt: string;
  checks: "passing" | "failing" | "pending" | "none" | "unknown";
  mergeableState: string;
  stage: FlowStage;
  owner: FlowOwner;
  move: FlowMove;
  why: string;
  review: FlowReview;
  since: string;
  waitingMinutes: number;
  fixing?: boolean;
  /** Not ready yet, and its merge will be the operator's once it is. Absent when Arcadia merges it, or can't tell. */
  forOperator?: boolean;
  /** Stale only: whether archiving it loses anything, and the sentence that says so. Absent from older hosts. */
  archive?: { safe: boolean; why: string };
  /** The Project whose repository this is, or null when none here owns it. Absent from older hosts. */
  project?: string | null;
}

export interface PrFlowView {
  /** False when the host runs without the PR flow (ARCADIA_PR_FLOW unset); nothing else is filled. */
  on: boolean;
  sweptAt: string | null;
  prs: FlowPr[];
  /** How many wait on the operator (ready to merge, or stale). */
  waiting: number;
  /** The oldest of those, in minutes. */
  oldestMinutes: number;
  /** The escalation rung reached (0 none, 1 nudge … 4+ loudest). */
  rung: number;
  /** The host can start fix workers (ARCADIA_BOARD_LAUNCH=1). */
  canFix: boolean;
  /** Arcadia merges ready pull requests itself, all but consequential ones (ARCADIA_PR_FLOW_AUTO_MERGE=1). */
  autoMerge?: boolean;
  /** Repositories it sweeps. */
  repos: string[];
  /** Warnings from the last sweep, including checkout, GitHub and notification failures. */
  problems: string[];
  /** Repositories whose open PRs couldn't be listed. A partial sweep only returns PRs from readable repositories. Absent from older hosts. */
  unreadRepos?: string[];
  /** What merged in the last week, newest first. Absent from older hosts. */
  landed?: FlowLanded[];
}

export const PR_FLOW_OFF: PrFlowView = { on: false, sweptAt: null, prs: [], waiting: 0, oldestMinutes: 0, rung: 0, canFix: false, autoMerge: false, repos: [], problems: [] };

export type PrMove = "merge" | "review" | "fix" | "ready" | "archive";

export interface PrActInput {
  move: PrMove | "sweep";
  repo?: string;
  number?: number;
  /** The head the operator saw. A merge refuses when the head has moved since. */
  headSha?: string;
}

export interface PrActResult {
  ok: boolean;
  /** One plain sentence: what happened, or why not. */
  line: string;
  view: PrFlowView;
}

/** Checks a press's body; returns the input or why it's refused. */
export function checkPrAct(body: unknown): PrActInput | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const move = b.move;
  if (move === "sweep") return { move };
  if (move !== "merge" && move !== "review" && move !== "fix" && move !== "ready" && move !== "archive") return "move must be merge, review, fix, ready, archive or sweep";
  if (typeof b.repo !== "string" || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(b.repo)) return "repo must be owner/name";
  if (typeof b.number !== "number" || !Number.isInteger(b.number) || b.number < 1) return "number must be a pull request number";
  if (typeof b.headSha !== "string" || !/^[0-9a-f]{7,64}$/i.test(b.headSha)) return "headSha must be the head commit you saw";
  return { move, repo: b.repo.toLowerCase(), number: b.number, headSha: b.headSha };
}

/** How a hold is put on record: a draft with "on hold" in its title. Arcadia leaves it a draft (src/loop/prFlow.ts HOLD_WORDS); an unfinished one is only a draft. */
export const onHold = (pr: Pick<FlowPr, "draft" | "title">): boolean => pr.draft && /\bon hold\b/i.test(pr.title);

export const STAGE_WORD: Record<FlowStage, string> = {
  ready: "ready to merge",
  stale: "stale",
  "needs-fix": "needs a fix",
  "needs-review": "waiting for review",
  reviewing: "in review",
  checking: "checks running",
  draft: "draft"
};

/**
 * Who moves next, in one spoken line that ends with who merges. With
 * `autoMerge` Arcadia merges everything but consequential pull requests;
 * without it, every road ends at the operator's Merge.
 */
export function nextStep(pr: FlowPr, autoMerge = false, canFix = true): string {
  // A fork's pull request is never merged for the operator (src/loop/prFlow.ts FORK_HOLD).
  const fork = !!pr.headRepo && pr.headRepo.toLowerCase() !== pr.repo.toLowerCase();
  const then = autoMerge && !fork ? "Then Arcadia merges it, unless it's consequential." : "Then your Merge.";
  if (pr.stage === "ready") return pr.owner === "arcadia" ? "Next: Arcadia merges it at the next sweep." : "Next: your Merge.";
  if (pr.waitsFor && pr.owner === "arcadia" && pr.stage === "checking") return `Next: the one it waits for merges. ${then}`;
  if (pr.owner === "arcadia" && pr.move === "wait") return `Next: Arcadia reads the updated branch and reviews it. ${then}`;
  if (pr.stage === "stale") return staleStep(pr, canFix);
  if (pr.stage === "draft" && pr.move === "ready") return "Get it moving marks it ready. Its merge stays yours.";
  if (pr.stage === "draft" && pr.hold) return "Next: nothing, until whoever holds it takes it off hold. Its merge stays yours.";
  if (pr.stage === "draft") return `Next: its author marks it ready. Then review. ${then}`;
  if (pr.stage === "checking") return `Next: GitHub finishes its checks. ${then}`;
  if (pr.stage === "reviewing") return `Next: Sage finishes the review. ${then}`;
  if (pr.stage === "needs-review" && pr.owner === "operator") return "Next: read it, then press Review, or Archive it. Its merge stays yours.";
  if (pr.stage === "needs-review") return `Next: an independent review starts. ${then}`;
  if (pr.fixing) return `Next: Ellis finishes the fix. Then review again. ${then}`;
  if (pr.owner === "author") return `Next: its author fixes it. Then review. ${then}`;
  if (pr.move === "wait") return `Next: Arcadia reads the updated branch and reviews it. ${then}`;
  if (!canFix) return `Next: a fix on its branch (fix workers are off in this app). Then review. ${then}`;
  return `Next: a fix (press Fix to send Ellis). Then review. ${then}`;
}

/** What to do with an old one: archive it only with proof that nothing is lost, else what would get it moving. */
function staleStep(pr: FlowPr, canFix: boolean): string {
  const lost = pr.archive?.why ?? "Arcadia couldn't check what archiving it would set aside.";
  if (pr.archive?.safe) return lost;
  if (pr.move === "ready") return `${lost} Get it moving: Arcadia fixes and reviews it.`;
  if (pr.move === "fix" && canFix) return `${lost} Fix sends Ellis.`;
  if (pr.move === "review") return `${lost} A review gets it moving.`;
  return `${lost} Archive it only if you no longer want it.`;
}

/** The sheet's merge-everything button, worded as said aloud: "Merge both", "Merge all 3". */
export function mergeAllWords(count: number, armed = false, verb: "Merge" | "Launch" = "Merge"): string {
  const which = count === 2 ? "both" : `all ${count}`;
  return armed ? `Tap again to ${verb.toLowerCase()} ${which}` : `${verb} ${which}`;
}

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}
