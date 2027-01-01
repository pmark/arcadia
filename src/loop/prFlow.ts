/**
 * PR flow: every open pull request is always moving toward merge, or is
 * archived. Nothing ready sits waiting quietly.
 *
 * Each sweep sorts every open pull request in the portfolio's repositories
 * into one stage, with the one move that advances it and who owns that move:
 *
 *   needs-fix     checks fail, it conflicts, or its review found a blocker  → Ellis (a fix worker)
 *   needs-review  no passing independent review of its current head         → Sage (the review gate); from a fork, the operator asks first
 *   reviewing     its review is running                                     → wait
 *   checking      checks are still running or GitHub is still deciding      → wait
 *   draft         still being written                                       → its author
 *   ready         reviewed, green, merges cleanly                           → the operator: merge
 *   stale         untouched for `staleDays`                                 → the operator: get it moving again, or archive it
 *                                                                             (close, branch kept) once its base is proven to have all of it
 *
 * When the operator is the blocker (ready, stale), the flow escalates: the
 * app's floating button counts them, and Discord pings climb a ladder as the
 * oldest one waits longer. The ledger remembers when each pull request
 * entered its stage, so "waiting 4h" is true across restarts.
 *
 * Pure apart from the ledger file: GitHub reads, reviews, merges and pings
 * are the host's (apps/web/server/prFlow.ts).
 */
import type { MergeAfter } from "./mergeAfter.js";
import { mergeHold, NOT_BUILT_FILE } from "./notBuilt.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { addPlan, addTask } from "./model.js";
import type { LoopProject } from "./types.js";

export type FlowStage = "needs-fix" | "needs-review" | "reviewing" | "checking" | "draft" | "ready" | "stale";
export type FlowOwner = "ellis" | "sage" | "author" | "operator" | "github" | "arcadia";
export type FlowMove = "fix" | "review" | "ready" | "wait" | "merge" | "archive";

/** One open pull request as GitHub reports it. */
export interface OpenPr {
  repo: string;
  number: number;
  url: string;
  title: string;
  author: string | null;
  draft: boolean;
  headSha: string;
  headRef: string;
  /** owner/name the head branch lives in; differs from repo for a fork's pull request. */
  headRepo: string | null;
  baseRef: string;
  createdAt: string;
  updatedAt: string;
  checks: "passing" | "failing" | "pending" | "none" | "unknown";
  /** Its failing checks never ran: GitHub refused to start them (the account's billing). No fix worker can help. */
  checksRefused?: boolean;
  /** GitHub's mergeable_state: clean, unstable, blocked, behind, dirty, draft, unknown, has_hooks. */
  mergeableState: string;
  /** Its labels' names; `arcadia:operator-merge` and `arcadia:auto-merge` steer who merges it. */
  labels?: string[];
  /** Sentences in its title or description that say it may be part of something bigger (notBuilt.ts); absent when none do. */
  partial?: string[];
  /** A draft's own sentence saying why it waits (notBuilt.ts draftHold); absent when it gives none. */
  hold?: string;
  /** Pull requests its description says must merge first (mergeAfter.ts); absent when it names none. */
  mergeAfter?: MergeAfter;
  /** Why its turn to merge hasn't come, as the last sweep found it; absent when nothing holds it back. */
  waitsFor?: string;
}

/** The latest independent review of exactly this head. */
export type FlowReview =
  | { state: "none" }
  | { state: "running"; startedAt: string }
  | { state: "pass" | "blocking" | "failed"; at: string; summary: string };

export interface FlowPr extends OpenPr {
  stage: FlowStage;
  owner: FlowOwner;
  move: FlowMove;
  /** One plain sentence: why it is in this stage. */
  why: string;
  review: FlowReview;
  /** When it entered this stage (from the ledger). */
  since: string;
  /** Minutes in this stage. */
  waitingMinutes: number;
  /** A fix worker is already on this head. */
  fixing?: boolean;
  /** Not ready yet, and its merge will be the operator's once it is. */
  forOperator?: boolean;
  /** Stale only: what archiving it would set aside. */
  archive?: ArchiveCase;
}

/** Whether archiving loses anything, and the one plain sentence that says so. Safe only when it is proven. */
export interface ArchiveCase {
  safe: boolean;
  why: string;
}

/**
 * Compares what a pull request changes with its base as it is now. `base` maps each path to its content id (null: it
 * couldn't be read whole). Age proves nothing: only a base that already ends up with every one of its files does.
 */
export function archiveCase(files: readonly PrFile[] | null, base: ReadonlyMap<string, string> | null, baseRef: string): ArchiveCase {
  if (!files || !base) return { safe: false, why: "Arcadia couldn't check what archiving it would set aside." };
  if (files.length === 0) return { safe: true, why: `Safe to archive: it changes nothing that ${baseRef} doesn't already have.` };
  const missing = files.filter((file) => !baseHas(file, base)).length;
  if (missing === 0) return { safe: true, why: `Safe to archive: ${baseRef} already has everything in it.` };
  return { safe: false, why: `Not safe to archive yet: ${missing} of its ${files.length} changed file${files.length === 1 ? "" : "s"} ${missing === 1 ? "differs" : "differ"} from ${baseRef}.` };
}

function baseHas(file: PrFile, base: ReadonlyMap<string, string>): boolean {
  if (file.status === "removed") return !base.has(file.filename);
  // A change of permissions alone leaves the content the same, so the content can't prove it arrived.
  if (file.status === "changed" || (file.status === "modified" && file.additions + file.deletions === 0)) return false;
  if (file.status === "renamed" && (!file.previousFilename || base.has(file.previousFilename))) return false;
  return !!file.sha && base.get(file.filename) === file.sha;
}

export interface FlowSettings {
  /** Untouched this long (days) is stale. */
  staleDays: number;
}

export const DEFAULT_FLOW_SETTINGS: FlowSettings = { staleDays: 7 };

const DAY = 24 * 60 * 60 * 1000;

/** Sorts one pull request into its stage. */
export function classifyPr(pr: OpenPr, review: FlowReview, now: Date, settings: FlowSettings = DEFAULT_FLOW_SETTINGS, known: DraftKnown = {}): Pick<FlowPr, "stage" | "owner" | "move" | "why"> {
  // A hold has no age: it stays a draft, with its reason shown, and never pings.
  if (heldDraft(pr)) return { stage: "draft", owner: "author", move: "wait", why: pr.hold ? `Held on purpose: “${pr.hold}”` : "Its title says to wait." };
  const quiet = quietDraft(pr, now, known);
  const sorted: Pick<FlowPr, "stage" | "owner" | "move" | "why"> = quiet ? { stage: "draft", owner: "author", move: "ready", why: draftWhy(pr, review) } : sortPr(pr, review);
  // Ready beats stale: a reviewed, green pull request is offered for merge however old it is.
  if (sorted.stage === "ready") return sorted;
  // Finished and waiting its turn: however long that takes, there is nothing here to revive or archive.
  if (sorted.owner === "arcadia") return sorted;
  // Ellis fixes only a branch in the same repository that isn't the base: never a fork's, never main.
  const next: typeof sorted = sorted.move === "fix" && !fixable(pr)
    ? { ...sorted, owner: "author", move: "wait", why: `${sorted.why} Its branch is ${pr.headRepo && pr.headRepo.toLowerCase() !== pr.repo.toLowerCase() ? "in a fork" : "not one a worker may push to"}, so its author must fix it.` }
    : sorted;
  const idle = now.getTime() - Date.parse(pr.updatedAt);
  if (Number.isFinite(idle) && idle >= settings.staleDays * DAY && next.stage !== "reviewing") {
    // Its move is what would get it going again; only the host, with proof that nothing is lost, makes it "archive".
    return { stage: "stale", owner: "operator", move: next.move, why: `Untouched for ${Math.floor(idle / DAY)} days. ${next.why}` };
  }
  return next;
}

/** Written outside the repository: only people who can push to it have branches in it. A deleted fork counts too. */
export const fromFork = (pr: Pick<OpenPr, "repo" | "headRepo">): boolean => pr.headRepo?.toLowerCase() !== pr.repo.toLowerCase();

/** The hold on merging one from a fork: anyone on the internet can open it, so a person always decides. No label clears it. */
export const FORK_HOLD = "it comes from a fork, so someone outside the project wrote it";

/** A branch name a worker may be told to push to: same repository, not the base, plain characters only. */
export function fixable(pr: Pick<OpenPr, "repo" | "headRepo" | "headRef" | "baseRef">): boolean {
  return (
    !!pr.headRepo &&
    pr.headRepo.toLowerCase() === pr.repo.toLowerCase() &&
    pr.headRef !== pr.baseRef &&
    !["main", "master", "trunk", "develop"].includes(pr.headRef) &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(pr.headRef) &&
    !pr.headRef.includes("..")
  );
}

/** What the loop knows about a draft's author: its worker is still on it, or finished and left it. */
export type DraftAuthor = "working" | "finished" | null;

/** Words in a title that say to wait. A draft that carries them is on hold: nothing here marks it ready or merges it. */
export const HOLD_WORDS = /\b(?:wip|do not merge|don't merge|not ready|on hold|preview only)\b/i;

/** How long after its worker finished a draft counts as left behind: its last push and its task settle minutes apart. */
export const DRAFT_LEFT_MS = 2 * 60 * 60_000;
/** A draft nobody has touched for this long, and that doesn't say why it waits, is reviewed and shown to the operator. */
export const DRAFT_QUIET_MS = DAY;

/**
 * Why Arcadia should mark a draft ready itself, or null to leave it alone. Only
 * a draft its own worker left behind when it finished: any other draft is
 * somebody's statement that it waits, whether or not it says why, so quiet
 * ones go to the operator instead (quietDraft). On 2026-12-29 marking them
 * ready by age took two off a deliberate hold.
 */
export function readyDraftReason(pr: OpenPr, author: DraftAuthor): string | null {
  if (!pr.draft || !fixable(pr) || author !== "finished" || heldDraft(pr)) return null;
  return "the worker that wrote it has finished";
}

/** A draft that says it waits, in its title or its description. */
export const heldDraft = (pr: Pick<OpenPr, "draft" | "title" | "hold">): boolean => pr.draft && (!!pr.hold || HOLD_WORDS.test(pr.title));

/** A draft nobody is working on that gives no reason to wait: reviewed as it is, and the operator says whether it is finished. */
const quietDraft = (pr: OpenPr, now: Date, known: DraftKnown): boolean =>
  pr.draft && !known.working && !heldDraft(pr) && fixable(pr) && (!!known.left || now.getTime() - Date.parse(pr.updatedAt) >= DRAFT_QUIET_MS);

/** What the sweep knows about a draft beyond GitHub: its worker is still on it, or it already went quiet at this head (a review's comment touches it again). */
export interface DraftKnown {
  working?: boolean;
  left?: boolean;
}

/** The hold on the merge of one that waited as a draft: whoever marks it ready, the operator merges it, because merging may publish it. */
export const LEFT_DRAFT_HOLD = "it waited as a draft first";

function draftWhy(pr: OpenPr, review: FlowReview): string {
  const quiet = "Nobody is working on this draft, and it doesn't say why it waits.";
  if (review.state === "pass") return `${quiet} It passed its review. Recommended: get it moving.`;
  if (review.state === "blocking") return `${quiet} Its review found a blocker: ${review.summary} Recommended: get it moving only if you still want it; that gets fixed first.`;
  if (review.state === "failed") return `${quiet} Its review didn't finish. Recommended: get it moving if you still want it.`;
  return `${quiet} Arcadia reviews it first, so it's ready when you look.`;
}

/** Why a pull request the loop's own worker made waits for the operator: its plan or its report leaves something out (notBuilt.ts). */
export function prGapHolds(project: LoopProject | null, pr: { url: string; headRef: string }, listed: readonly string[] = []): string[] {
  const plain = (link: string) => link.toLowerCase().replace(/\/$/, "");
  return (project?.tasks ?? [])
    .filter((task) => pr.headRef.startsWith(`loop/${task.id}-`) || task.attempts.some((attempt) => attempt.links.some((link) => plain(link) === plain(pr.url))))
    .flatMap((task) => {
      const plan = project!.plans.find((item) => item.id === task.planId);
      return (plan && mergeHold(plan, task, listed)) ?? [];
    });
}

/** The loop task whose worker opened this branch (loop/<task>-<attempt>), or null. */
export function draftAuthor(project: LoopProject | null, headRef: string, now: Date): DraftAuthor {
  const task = project?.tasks.find((item) => headRef.startsWith(`loop/${item.id}-`));
  if (!task) return null;
  if (task.status !== "done" && task.status !== "skipped") return "working";
  const ended = Date.parse(task.attempts.at(-1)?.endedAt ?? task.updatedAt);
  return now.getTime() - ended >= DRAFT_LEFT_MS ? "finished" : "working";
}

function sortPr(pr: OpenPr, review: FlowReview): Pick<FlowPr, "stage" | "owner" | "move" | "why"> {
  if (pr.draft) return { stage: "draft", owner: "author", move: "wait", why: "Still a draft." };
  if (pr.mergeableState === "dirty") return { stage: "needs-fix", owner: "ellis", move: "fix", why: "It has merge conflicts with its base branch." };
  if (pr.checks === "failing" && pr.checksRefused) {
    return { stage: "checking", owner: "github", move: "wait", why: "GitHub isn't starting this repository's checks because of the account's billing. Its code isn't at fault, and Arcadia asks for them again every hour." };
  }
  if (pr.checks === "failing") return { stage: "needs-fix", owner: "ellis", move: "fix", why: "A check is failing." };
  if (pr.mergeableState === "behind") return { stage: "needs-fix", owner: "ellis", move: "fix", why: "It is behind its base branch and must be updated." };
  if (review.state === "blocking") return { stage: "needs-fix", owner: "ellis", move: "fix", why: `Its review found a blocker: ${review.summary}` };
  if (review.state === "running") return { stage: "reviewing", owner: "sage", move: "wait", why: "Its independent review is running." };
  if (review.state === "none" || review.state === "failed") {
    // Reviewing runs an agent on this computer, on the operator's plan: not for whoever opens a pull request, unasked.
    if (fromFork(pr)) {
      return { stage: "needs-review", owner: "operator", move: "review", why: `${pr.author ? `@${pr.author}` : "Someone"} sent it from a fork. ${review.state === "failed" ? "Its last review didn't finish." : "Arcadia reviews it only when you ask."}` };
    }
    return { stage: "needs-review", owner: "sage", move: "review", why: review.state === "failed" ? "Its last review didn't finish; it needs another." : "No independent review of its current head yet." };
  }
  // Ready only once CI has finished green: still running, not yet started, or unreadable all wait.
  // "none" means the repository runs no CI on this head (queued workflow runs count as pending).
  if (pr.checks === "pending" || pr.checks === "unknown" || pr.mergeableState === "unknown" || pr.mergeableState === "unstable") {
    const why = pr.checks === "unknown" ? "Arcadia couldn't read its checks; it reads them again next sweep." : "Checks are still running.";
    return { stage: "checking", owner: "github", move: "wait", why };
  }
  if (pr.mergeableState === "clean") {
    if (pr.waitsFor) return { stage: "checking", owner: "arcadia", move: "wait", why: `Reviewed and green, but ${pr.waitsFor}. Nothing is needed from you for this one.` };
    return { stage: "ready", owner: "operator", move: "merge", why: "Reviewed, green and merges cleanly. Only your merge is missing." };
  }
  // blocked (a required rule such as an approval isn't met), has_hooks, or anything new: no code fix will do.
  return { stage: "needs-fix", owner: "author", move: "wait", why: `GitHub won't merge it yet (${pr.mergeableState}): a rule on the repository isn't met.` };
}

// ---- who merges: Arcadia, unless the merge is consequential ----

/** One changed file of a pull request, as GitHub lists it. */
export interface PrFile {
  filename: string;
  /** For a rename, the path it had before: the rules check both. */
  previousFilename?: string;
  additions: number;
  deletions: number;
  /** GitHub's word for the change: added, modified, removed, renamed, changed (permissions only)… */
  status?: string;
  /** The content id (git blob) it has in the pull request. */
  sha?: string;
  /** docs/not-built.json only: what its new entries asked for, set when adding open entries is all the change does to it (addedOpenGaps). */
  addsOpenGaps?: string[];
}

/** A label that always leaves the merge to the operator. */
export const OPERATOR_MERGE_LABEL = "arcadia:operator-merge";
/** A label that lets Arcadia merge it even where the path rules below would ask the operator (not past the size limit). */
export const AUTO_MERGE_LABEL = "arcadia:auto-merge";

/**
 * Changed paths no label hands to Arcadia: a release can go ahead on them (scripts/check-not-built.mjs), so the operator always merges them.
 * One exception (operator, 2026-12-30): a change that only adds open entries to the list, which can only hold a release back.
 */
const ALWAYS_OPERATOR: { test: RegExp; why: string }[] = [
  { test: /^docs\/decisions\//, why: "it changes a Decision" },
  { test: /^docs\/not-built\.json$/, why: "it changes the list of what you asked for that isn't built" },
  { test: /^scripts\/check-not-built\.mjs$/, why: "it changes the check that stops a release" }
];

/** Changed paths whose merge is consequential: the operator merges these himself. */
const CONSEQUENTIAL: { test: RegExp; why: string }[] = [
  { test: /^\.github\//, why: "it changes CI or the repository's own rules" },
  { test: /(^|\/)(CONSTITUTION|AGENTS|CLAUDE)\.md$/, why: "it changes the rules agents work by" },
  { test: /^docs\/strategy\//, why: "it changes the strategy" },
  { test: /(^|\/)migrations?\/|\.sql$/i, why: "it changes a database schema" },
  { test: /(^|[/._-])(auth|billing|payments?|secrets?|credentials?|paddle|stripe)([/._-]|$)/i, why: "it touches sign-in, payments or secrets" },
  { test: /(^|\/)(Dockerfile|fly\.toml|vercel\.json|netlify\.toml|wrangler\.toml)$|(^|\/)(infra|deploy|terraform)\/|\.tf$/i, why: "it changes how the app deploys" },
  { test: /\.(entitlements|xcconfig)$|(^|\/)(fastlane\/|ExportOptions\.plist$)/i, why: "it changes app signing or release" }
];

/** An Arcadia Way update changes what agents may do in a project, so a person always merges it (Decision 0024). */
export const WAY_UPDATE_BRANCH = /^arcadia-way\//;

/** Changed lines past which a merge is consequential by size alone. */
export const LARGE_PR_LINES = 1500;

/**
 * Why the operator should merge this pull request himself, or null when
 * Arcadia may merge it once it is reviewed, green and clean. Deterministic:
 * labels first, then the paths it changes, then its size. Files that couldn't
 * be read (null) leave the merge to the operator.
 */
export function operatorMergeReason(files: PrFile[] | null, labels: string[] = [], headRef = "", holds: string[] = []): string | null {
  const names = labels.map((l) => l.toLowerCase());
  if (WAY_UPDATE_BRANCH.test(headRef)) return "it updates the rules agents work by";
  if (names.includes(OPERATOR_MERGE_LABEL)) return `it is labelled ${OPERATOR_MERGE_LABEL}`;
  // What it leaves out (notBuilt.ts), known from its plan and worker or suggested by its own words: no label clears it.
  if (holds.length > 0) return holds[0];
  if (!files) return "Arcadia couldn't read which files it changes";
  // arcadia:auto-merge overrides the path rules only; unreadable files and size still leave it to the operator.
  for (const rule of [...ALWAYS_OPERATOR, ...(names.includes(AUTO_MERGE_LABEL) ? [] : CONSEQUENTIAL)]) {
    for (const f of files) {
      if (f.addsOpenGaps?.length && f.filename === NOT_BUILT_FILE && f.previousFilename === undefined) continue;
      const path = [f.filename, f.previousFilename].find((name) => name !== undefined && rule.test.test(name));
      if (path) return `${rule.why} (${path})`;
    }
  }
  const lines = files.reduce((n, f) => n + f.additions + f.deletions, 0);
  if (lines > LARGE_PR_LINES) return `it is large (${lines} lines changed)`;
  return null;
}

/** True when the operator is the one holding this pull request up. */
export const waitsOnOperator = (pr: Pick<FlowPr, "owner">): boolean => pr.owner === "operator";

// ---- ledger: when each pull request entered its stage, and what was pinged ----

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

/** Merges kept for a screen that was closed meanwhile. */
export const LANDED_KEPT = 40;
const LANDED_FOR_MS = 7 * DAY;

/** Notes one merge, once, and lets the old ones go. */
export function noteLanded(ledger: FlowLedger, one: FlowLanded): void {
  const kept = ledger.landed ?? [];
  const all = (kept.some((was) => prKey(was) === prKey(one)) ? [...kept] : [one, ...kept]).sort((a, b) => b.at.localeCompare(a.at));
  ledger.landed = all.filter(({ at }) => Date.parse(all[0].at) - Date.parse(at) < LANDED_FOR_MS).slice(0, LANDED_KEPT);
}

/** Lets go of merges older than a week, also when nothing new merged. */
export function dropOldLanded(ledger: FlowLedger, now: Date): void {
  const kept = ledger.landed?.filter(({ at }) => now.getTime() - Date.parse(at) < LANDED_FOR_MS);
  if (kept?.length) ledger.landed = kept;
  else delete ledger.landed;
}

export interface FlowLedger {
  /** key repo#number → the stage, the head it was seen at, and when it entered the stage. */
  prs: Record<string, { stage: FlowStage; headSha: string; since: string }>;
  /** The escalation rung last pinged, and when; reset when nothing waits on the operator. */
  escalation: { rung: number; at: string | null; keys: string[] };
  sweptAt: string | null;
  /** The repositories whose checks GitHub refuses to start (the account's billing); its setup card reads this (fixIt.ts). */
  checksRefused?: string[];
  /** What merged in the last week, newest first. */
  landed?: FlowLanded[];
  /** Drafts that went quiet or said why they wait, by key. Whoever marks one ready, its merge stays the operator's. */
  leftDrafts?: string[];
  /** Drafts Arcadia has marked ready, by key: one that is a draft again was put back on purpose. */
  readied?: string[];
}

const EMPTY_LEDGER: FlowLedger = { prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null };

export const ledgerFile = (stateDir: string) => path.join(stateDir, "pr-flow.json");

export function readLedger(stateDir: string): FlowLedger {
  const file = ledgerFile(stateDir);
  if (!existsSync(file)) return structuredClone(EMPTY_LEDGER);
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<FlowLedger>;
    return { prs: raw.prs ?? {}, escalation: raw.escalation ?? { rung: 0, at: null, keys: [] }, sweptAt: raw.sweptAt ?? null, ...(raw.checksRefused?.length ? { checksRefused: raw.checksRefused } : {}), ...(Array.isArray(raw.landed) && raw.landed.length ? { landed: raw.landed } : {}), ...(Array.isArray(raw.leftDrafts) && raw.leftDrafts.length ? { leftDrafts: raw.leftDrafts } : {}), ...(Array.isArray(raw.readied) && raw.readied.length ? { readied: raw.readied } : {}) };
  } catch {
    // A torn file starts the clocks again; it never stops the sweep.
    return structuredClone(EMPTY_LEDGER);
  }
}

export function writeLedger(stateDir: string, ledger: FlowLedger): void {
  const file = ledgerFile(stateDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

export const prKey = (pr: { repo: string; number: number }) => `${pr.repo.toLowerCase()}#${pr.number}`;

/**
 * Classifies every open pull request and stamps its time in stage. A stage
 * clock restarts when the stage changes or, for "ready", when the head moves
 * (a new head is new work to look at). Closed pull requests leave the ledger.
 */
export function placePrs(
  ledger: FlowLedger,
  open: readonly { pr: OpenPr; review: FlowReview; fixing?: boolean; working?: boolean }[],
  now: Date,
  settings: FlowSettings = DEFAULT_FLOW_SETTINGS,
  /** Repositories this sweep couldn't read: their entries stay, so their clocks don't restart. */
  unread: readonly string[] = []
): FlowPr[] {
  const seen = new Set<string>();
  const stamp = now.toISOString();
  const placed = open.map(({ pr, review, fixing, working }) => {
    const key = prKey(pr);
    seen.add(key);
    const left = !!ledger.leftDrafts?.includes(key) && ledger.prs[key]?.headSha === pr.headSha;
    let sorted = classifyPr(pr, review, now, settings, { working, left });
    // On record while it is still a draft, so it holds whoever marks it ready.
    if (pr.draft && (heldDraft(pr) || sorted.move === "ready") && !ledger.leftDrafts?.includes(key)) ledger.leftDrafts = [...(ledger.leftDrafts ?? []), key];
    if (fixing && (sorted.stage === "needs-fix" || (sorted.stage === "stale" && sorted.move === "fix"))) sorted = { stage: "needs-fix", owner: "ellis", move: "wait", why: `${sorted.why} Ellis is on it.` };
    const before = ledger.prs[key];
    const same = before && before.stage === sorted.stage && (sorted.stage !== "ready" || before.headSha === pr.headSha);
    const since = same ? before.since : stamp;
    ledger.prs[key] = { stage: sorted.stage, headSha: pr.headSha, since };
    const waitingMinutes = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / 60_000));
    return { ...pr, ...sorted, review, since, waitingMinutes, ...(fixing ? { fixing: true } : {}) };
  });
  const keep = new Set(unread.map((repo) => repo.toLowerCase()));
  for (const key of Object.keys(ledger.prs)) if (!seen.has(key) && !keep.has(key.slice(0, key.lastIndexOf("#")))) delete ledger.prs[key];
  ledger.sweptAt = stamp;
  return placed.sort(byUrgency);
}

const STAGE_ORDER: Record<FlowStage, number> = { ready: 0, stale: 1, "needs-fix": 2, "needs-review": 3, reviewing: 4, checking: 5, draft: 6 };

function byUrgency(a: FlowPr, b: FlowPr): number {
  return STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || b.waitingMinutes - a.waitingMinutes || a.repo.localeCompare(b.repo) || a.number - b.number;
}

// ---- escalation ----

/**
 * Minutes the oldest operator-blocked pull request has waited before each
 * rung. Rung 1 is a nudge; each rung after is louder in words, and past the
 * last rung the ping repeats every `repeatMinutes`.
 */
export const ESCALATION_LADDER = [15, 60, 240, 720] as const;
export const ESCALATION_REPEAT_MINUTES = 720;
/** Pull requests that join a wait already pinged share one ping: at most one an hour, however many arrive. */
export const JOINED_PING_MINUTES = 60;

export interface FlowPing {
  message: string;
  /** The app's merge sheet, or the oldest pull request when the host has no app URL. */
  link: string | null;
  kind: "attention";
  rung: number;
}

/** The rung the oldest wait has reached: 0 below the first, then 1..n, counting repeats past the top. */
export function rungFor(minutes: number): number {
  let rung = 0;
  for (const at of ESCALATION_LADDER) if (minutes >= at) rung += 1;
  if (rung === ESCALATION_LADDER.length) rung += Math.floor((minutes - ESCALATION_LADDER.at(-1)!) / ESCALATION_REPEAT_MINUTES);
  return rung;
}

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

/**
 * The one ping this sweep owes, or null. It pings only when the oldest wait
 * climbs to a new rung, or when a pull request has joined the waiting set at
 * the same rung and the last ping is an hour old, so a quiet operator hears
 * more as time passes, never the same line twice, and once when several join
 * together. Updates the ledger's escalation.
 */
export function escalate(ledger: FlowLedger, prs: readonly FlowPr[], now: Date, appUrl?: string | null): FlowPing | null {
  const waiting = prs.filter(waitsOnOperator);
  if (waiting.length === 0) {
    ledger.escalation = { rung: 0, at: null, keys: [] };
    return null;
  }
  const oldest = Math.max(...waiting.map((pr) => pr.waitingMinutes));
  const rung = rungFor(oldest);
  const keys = waiting.map(prKey).sort();
  const added = keys.some((key) => !ledger.escalation.keys.includes(key));
  const climbed = rung > ledger.escalation.rung;
  // A merge or archive lowers the rung only when the oldest wait does; keep the keys current either way.
  const previous = ledger.escalation;
  ledger.escalation = { rung, at: previous.at, keys };
  const joined = added && rung >= previous.rung && previous.rung > 0;
  if (rung > 0 && !climbed && joined && previous.at && now.getTime() - Date.parse(previous.at) < JOINED_PING_MINUTES * 60_000) {
    // Too soon after the last ping: only what was already mentioned stays known, so the first sweep after the hour mentions the rest.
    ledger.escalation.keys = keys.filter((key) => previous.keys.includes(key));
    return null;
  }
  if (rung === 0 || !(climbed || joined)) return null;
  ledger.escalation.at = now.toISOString();
  const ready = waiting.filter((pr) => pr.stage === "ready").length;
  const archive = waiting.filter((pr) => pr.move === "archive").length;
  const stuck = waiting.length - ready - archive;
  const what = [ready ? `${ready} PR${ready === 1 ? "" : "s"} ready to merge` : null, archive ? `${archive} safe to archive` : null, stuck ? `${stuck} stuck, needing your call` : null].filter(Boolean).join(", ");
  const loud = rung >= 4 ? "Still waiting on you: " : rung === 3 ? "Waiting on you: " : "";
  const tail = rung >= 2 ? ` Oldest waiting ${formatWait(oldest)}.` : "";
  const base = appUrl?.trim().replace(/\/+$/, "");
  const link = base ? `${base}/#/merge` : (waiting.find((pr) => pr.waitingMinutes === oldest)?.url ?? null);
  return { message: `Arcadia: ${loud}${what}.${tail}`, link, kind: "attention", rung };
}

/** What the operator chose to hear about merges (pingKinds.ts). */
export interface MergePings { merge: boolean; reminders: boolean }

/**
 * Each change that is ready for the operator to merge, said once: after a
 * quarter of an hour, so a quick merge never pings, and at most one ping an
 * hour. One already mentioned stays so while it is open, even if it leaves
 * the line for a while. What is stuck or safe to archive waits in the app.
 * The sweep (apps/web/server/prFlow.ts) sends it, or `escalate` with reminders on.
 */
export function announce(ledger: FlowLedger, prs: readonly FlowPr[], now: Date, appUrl?: string | null): FlowPing | null {
  const previous = ledger.escalation;
  const open = new Set(prs.map(prKey));
  // The ledger still holds what a failed look at its repo left out. Below the first rung, `escalate` only noted the keys: nobody was told.
  const told = previous.rung > 0 ? previous.keys.filter((key) => open.has(key) || key in ledger.prs) : [];
  ledger.escalation = { rung: told.length ? 1 : 0, at: previous.at, keys: told };
  const fresh = prs.filter((pr) => waitsOnOperator(pr) && pr.stage === "ready" && pr.waitingMinutes >= ESCALATION_LADDER[0] && !told.includes(prKey(pr)));
  if (!fresh.length || (previous.at && now.getTime() - Date.parse(previous.at) < JOINED_PING_MINUTES * 60_000)) return null;
  ledger.escalation = { rung: 1, at: now.toISOString(), keys: [...told, ...fresh.map(prKey)].sort() };
  const base = appUrl?.trim().replace(/\/+$/, "");
  const title = fresh[0].title.trim().replace(/\s+/g, " ");
  const what = fresh.length === 1 ? `Ready for you to merge: ${title.length > 100 ? `${title.slice(0, 99).trimEnd()}…` : title}` : `${fresh.length} changes are ready for you to merge.`;
  return { message: what, link: base ? `${base}/#/merge` : fresh[0].url, kind: "attention", rung: 1 };
}

/**
 * Quiet nights (quietNights.ts): no ping, and the ladder isn't climbed, so the first sweep after it sends one ping for the
 * rung reached by then. The rung still comes down when the oldest wait does, or a pull request that joined overnight could
 * stay below an old rung and never be mentioned.
 */
export function holdEscalation(ledger: FlowLedger, prs: readonly FlowPr[]): void {
  const waiting = prs.filter(waitsOnOperator);
  if (waiting.length === 0) {
    ledger.escalation = { rung: 0, at: null, keys: [] };
    return;
  }
  const rung = rungFor(Math.max(...waiting.map((pr) => pr.waitingMinutes)));
  ledger.escalation = { ...ledger.escalation, rung: Math.min(ledger.escalation.rung, rung) };
}

// ---- the fix worker's task ----

export const FLOW_PLAN_TITLE = "PR flow";

/** The task a fix worker gets: fix this pull request on its own branch, never a new one. */
/** What a failing-CI fix worker may run beyond the default list: read runs and logs, re-run failed jobs. Never gh api, which reaches merge. */
export const FIX_CI_ALLOW = ["Bash(gh run list:*)", "Bash(gh run view:*)", "Bash(gh run rerun:*)"];

export function fixTask(pr: FlowPr): { title: string; acceptance: string[]; allowTools?: string[] } {
  return {
    title: `Fix PR #${pr.number}: ${pr.title}`.slice(0, 200),
    acceptance: [
      `Check ${pr.url} before editing and again before pushing. If it merged, closed or no longer needs this fix, finish with one line giving the reason and any unpushed files or commits.`,
      `Work on the pull request's own head: git fetch origin pull/${pr.number}/head && git checkout --detach FETCH_HEAD. Push only with git push origin HEAD:refs/heads/${pr.headRef}, never force; open no new pull request.`,
      `Fix why it can't merge: ${pr.why}`,
      ...(pr.checks === "failing"
        ? [
            `Read why CI fails before changing anything: list the head's runs (gh run list --repo ${pr.repo} --commit ${pr.headSha}) and read each failed run's log (gh run view <run id> --repo ${pr.repo} --log-failed). Fix the cause in the code or tests and run the failing tests locally first. Never skip, weaken or delete a test or check to get green. A job that was only cancelled or failed for infrastructure (runner lost, network) gets a re-run instead: gh run rerun <run id> --repo ${pr.repo} --failed.`
          ]
        : []),
      `${pr.url} has passing checks and merges cleanly with ${pr.baseRef} (update it from ${pr.baseRef} with a merge commit when it is behind or conflicts).`,
      "Report the pull request link when done; its new head gets a fresh independent review."
    ],
    ...(pr.checks === "failing" ? { allowTools: FIX_CI_ALLOW } : {})
  };
}

/** The id a fix task carries, so one head of one pull request gets one fix task. */
export const fixSourceId = (pr: { repo: string; number: number; headSha: string }) => `pr-flow:${prKey(pr)}@${pr.headSha}`;

/**
 * Makes sure this head of this pull request has a ready fix task in the
 * project's paused "PR flow" plan (the loop's own ticks never start it; only
 * the operator's press or the sweep's own launch does). Returns the task id.
 * Refuses when a worker is already on it. Mutates the project; the caller writes it.
 */
export function prepareFixTask(project: LoopProject, pr: FlowPr, now: Date): string {
  if (!fixable(pr)) throw new Error(`#${pr.number}'s branch isn't one a worker may push to (a fork, the base branch, or an unusual name).`);
  const sourceId = fixSourceId(pr);
  const existing = project.tasks.find((task) => task.sourceId === sourceId && !task.withdrawn);
  if (existing) {
    if (existing.status === "running" || existing.status === "needs-you") throw new Error(`Ellis is already on #${pr.number} at ${pr.headSha.slice(0, 7)}.`);
    if (existing.status === "done") throw new Error(`Ellis already finished #${pr.number} at ${pr.headSha.slice(0, 7)}; wait for the new head.`);
    existing.status = "ready";
    existing.openCardId = null;
    existing.updatedAt = now.toISOString();
    return existing.id;
  }
  let plan = project.plans.find((item) => item.source?.kind === "pr-flow");
  if (!plan) {
    plan = addPlan(project, { title: FLOW_PLAN_TITLE, outcome: "Every open pull request merges or is archived; none waits." }, now);
    plan.source = { kind: "pr-flow" };
    plan.priority = 0;
  }
  plan.status = "paused";
  plan.updatedAt = now.toISOString();
  const { title, acceptance, allowTools } = fixTask(pr);
  const task = addTask(project, { planId: plan.id, title, acceptance, persona: "ellis", sourceId }, now);
  if (allowTools) task.allowTools = allowTools;
  return task.id;
}

/** True when this head already has a fix task in any state (the sweep starts at most one per head). */
export function hasFixTask(project: LoopProject | null, pr: { repo: string; number: number; headSha: string }): boolean {
  const sourceId = fixSourceId(pr);
  return !!project?.tasks.some((task) => task.sourceId === sourceId && !task.withdrawn);
}

/** True when a fix worker has custody of this pull request, even after its head changes. */
export function isFixing(project: LoopProject | null, pr: { repo: string; number: number; headSha: string }): boolean {
  const prefix = `pr-flow:${prKey(pr)}@`;
  return !!project?.tasks.some((task) => task.sourceId?.startsWith(prefix) &&
    (task.status === "running" || (task.sourceId === fixSourceId(pr) && !task.withdrawn &&
      (task.status === "needs-you" || task.attempts.at(-1)?.recovering === true))));
}
