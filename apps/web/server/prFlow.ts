/**
 * The PR flow on the host: sweeps every open pull request in the portfolio's
 * repositories on a timer, keeps each one moving, and puts the ones waiting
 * on the operator in front of them (src/loop/prFlow.ts has the stages).
 *
 * On a sweep it:
 *   - starts an independent review (the same review gate the merge verb uses)
 *     of any head that needs one, once per head, at most `maxReviews` at a time;
 *   - with `autoFix`, starts Ellis on one pull request that can't merge;
 *   - with `autoMerge`, merges each ready pull request itself unless its merge
 *     is consequential (src/loop/prFlow.ts operatorMergeReason): those, and
 *     only those, wait for the operator's Merge;
 *   - escalates when the operator is the blocker: the app's floating button
 *     counts them, and a Discord ping climbs a ladder as the oldest waits.
 *
 * The operator's presses (merge, review, fix, ready, archive) are their own act.
 * Merge goes through the same gates as the coordinator's merge verb: a
 * repository the host allows, a passing independent review of exactly the
 * head the operator saw, GitHub's clean mergeability with the head pinned.
 * Archive closes the pull request and keeps its branch; the sweep proposes it
 * only when the base already has everything in it. Nothing here pushes.
 *
 * Off unless the host sets ARCADIA_PR_FLOW=1 (serve.ts).
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_FLOW_SETTINGS,
  archiveCase,
  announce,
  escalate,
  type MergePings,
  holdEscalation,
  LEFT_DRAFT_HOLD,
  dropOldLanded,
  noteLanded,
  fixable,
  operatorMergeReason,
  placePrs,
  prKey,
  readyDraftReason,
  waitsOnOperator,
  FORK_HOLD,
  fromFork,
  type DraftAuthor,
  type FlowLedger,
  type FlowPing,
  type FlowPr,
  type FlowReview,
  type FlowSettings,
  type OpenPr,
  type PrFile
} from "../../../src/loop/prFlow.ts";
import type { SyncResult } from "../../../src/loop/syncMain.ts";
import type { ConversationMessage, FocusRecap } from "../src/contract/operator.ts";
import { onHold, PR_FLOW_OFF, type PrActInput, type PrActResult, type PrFlowView } from "../src/contract/prFlow.ts";
import { FixAlreadyOver } from "../../../src/loop/prCustody.ts";
import type { ConversationLog } from "./coordinator.ts";
import { mergeAfterHold, parseMergeAfter } from "../../../src/loop/mergeAfter.ts";
import { reviewBlocks, type PullRequests, type PullState } from "./coordinatorActions.ts";
import type { ReviewGate, ReviewRequest, ReviewStatus } from "./reviewGate.ts";

/** The slice of LoopApi the PR flow needs. */
export interface PrFlowApiLike {
  holdFocusNotices?(notices: FocusRecap["held"]): boolean;
  prFlowLedger(): FlowLedger;
  savePrFlowLedger(ledger: FlowLedger): void;
  prFixing(slug: string, pr: { repo: string; number: number; headSha: string }): boolean;
  /** This head already has a fix task in any state. */
  prFixTried(slug: string, pr: { repo: string; number: number; headSha: string }): boolean;
  /** Whether the worker that opened a draft is still on it; absent: unknown. */
  prDraftAuthor?(slug: string, pr: { headRef: string }): DraftAuthor;
  /** Why it waits for the operator because of what it leaves out (src/loop/notBuilt.ts). */
  prGapHolds?(slug: string, pr: { url: string; headRef: string }, listed?: readonly string[]): string[];
  launchPrFix(slug: string, pr: FlowPr, deps: never, by?: "loop" | "operator"): Promise<{ taskId: string; persona: string }>;
}

/** How many sweeps in a row ask what became of a pull request that left the list. */
const UNSAID_TRIES = 10;
/** How often GitHub is asked to run checks it refused to start. */
const RERUN_REFUSED_MS = 60 * 60_000;
/** How many sweeps in a row may fail to read a pull request named in a "Merge after" line before the operator decides. */
const ORDER_TRIES = 3;

export interface PrFlowOptions {
  api: PrFlowApiLike;
  /** Every open pull request of one repository (src/loop/github.ts githubOpenPrs). */
  list: (repo: string) => Promise<OpenPr[]>;
  /** The repositories to sweep: the registered Projects' own, plus any the host names. */
  repos: () => Promise<string[]>;
  /** The registered Project whose checkout is this repository, or null. */
  projectOf: (repo: string) => Promise<string | null>;
  reviews: ReviewGate;
  pulls: PullRequests & {
    close(repo: string, number: number): Promise<void>;
    /** Merges the base into the head on GitHub (no conflicts), pinned to the head seen; absent means a fix worker does it. */
    updateBranch?(repo: string, number: number, headSha: string): Promise<void>;
    /** Asks GitHub to run a head's failed jobs again, when it had refused to start them. */
    rerunChecks?(repo: string, headSha: string): Promise<void>;
  };
  /** Launch deps (ARCADIA_BOARD_LAUNCH=1); without them Fix is off. */
  launch?: unknown;
  /** Sends one escalation ping (Discord); absent means no pings. */
  ping?: (ping: FlowPing) => void | Promise<void>;
  /** Whether pings are held now (src/loop/quietNights.ts); absent means never. */
  quietNow?: (now: Date) => boolean;
  /** Which merges ping, as Settings has it now (src/loop/pingKinds.ts); absent means all, with reminders. */
  mergePings?: () => MergePings;
  /** Base URL of the app, for ping links. */
  appUrl?: string | null;
  /** Notes merges and archives in the owning Project's conversation. */
  log?: ConversationLog;
  /** Append-only record of every press, one JSON line each. */
  logFile: string;
  settings?: FlowSettings;
  /** Reviews the sweep may have running at once. */
  maxReviews?: number;
  /** Start Ellis on a pull request that can't merge without waiting for a press (one per sweep). */
  autoFix?: boolean;
  /**
   * Merge ready pull requests without the operator, unless the merge is consequential
   * (ARCADIA_PR_FLOW_AUTO_MERGE=1). Every merge still needs a passing independent review
   * of exactly its head, green checks and GitHub's clean mergeability.
   */
  autoMerge?: boolean;
  /** Projects whose Arcadia Way updates aren't getting through, one line each (src/loop/way.ts wayReport). */
  wayProblems?: () => Promise<{ slug: string | null; line: string }[]>;
  /** The files a pull request changes (src/loop/github.ts githubPrFiles), for deciding who merges it. */
  files?: (repo: string, number: number) => Promise<PrFile[]>;
  /** Every file on a branch now, path to content id (src/loop/github.ts githubBranchFiles), for telling what archiving would lose. */
  branchFiles?: (repo: string, branch: string) => Promise<ReadonlyMap<string, string>>;
  /**
   * Keeps each registered checkout's default branch at the latest merged code (fast-forward only,
   * src/loop/syncMain.ts), at the start of every sweep, so after every merge too.
   */
  syncCheckouts?: () => Promise<{ slug: string; result: SyncResult }[]>;
  /** After the sweep merges something, how soon to read GitHub again (default a minute). */
  resweepMs?: number;
  /** Merges the sweep may make at once. */
  maxAutoMerges?: number;
  /** How long to wait for GitHub to settle after republishing a review status (tests shorten it). */
  settleMs?: number;
  now?: () => Date;
  onLog?: (line: string) => void;
}

export interface PrFlow {
  view(): PrFlowView;
  /** A sweep is running. */
  busy(): boolean;
  sweep(): Promise<PrFlowView>;
  act(input: PrActInput): Promise<PrActResult>;
}

export function createPrFlow(opts: PrFlowOptions): PrFlow {
  const now = opts.now ?? (() => new Date());
  const settings = opts.settings ?? DEFAULT_FLOW_SETTINGS;
  const maxReviews = opts.maxReviews ?? 2;
  /** Heads the sweep has already started a review of, so a failing review isn't restarted forever. */
  const autoReviewed = new Set<string>();
  /** Heads the sweep has already tried to fix, so a failing or unfixable one isn't retried every sweep. */
  const autoFixed = new Set<string>();
  /** Pull problems already noted in a conversation. */
  const toldPull = new Set<string>();
  /** Way update problems already noted in a conversation. */
  const toldWay = new Set<string>();
  /** Heads the sweep has asked GitHub to update from their base. */
  const updated = new Set<string>();
  /** Failed reads of a pull request that left the list, by key. */
  const unsaid = new Map<string, number>();
  /** When the sweep last asked GitHub to run a head's refused checks again. */
  const reran = new Map<string, number>();
  /** Sweeps in a row that couldn't read what a pull request waits for. */
  const orderUnread = new Map<string, number>();
  /** Drafts the sweep has marked ready, and quiet ones it has mentioned, by head. */
  const drafted = new Set<string>();
  /** Refusals to mark a head ready; after three it is mentioned once and left. */
  const draftRefusals = new Map<string, number>();
  /** Heads the sweep has told GitHub are waiting for a reviewer. */
  const announced = new Set<string>();
  /** Heads whose pass the sweep has republished as a GitHub status (passes recorded before statuses were published). */
  const republished = new Set<string>();
  /** The files an unfinished head changes, by repo#number@sha: only to say whose merge it will be, never to merge. */
  const filesAhead = new Map<string, PrFile[]>();
  /** Failed automatic merges per head; after three the operator gets it, with the reason. */
  const autoMergeFailures = new Map<string, number>();
  let current: PrFlowView = { ...PR_FLOW_OFF, on: true, canFix: !!opts.launch, autoMerge: !!opts.autoMerge };
  let inFlight: Promise<PrFlowView> | null = null;
  let seq = 0;

  const record = (entry: Record<string, unknown>) => {
    try {
      mkdirSync(dirname(opts.logFile), { recursive: true });
      appendFileSync(opts.logFile, `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`, "utf8");
    } catch {
      // The press still happened; its note in the conversation carries it.
    }
  };
  const note = async (slug: string | null, text: string) => {
    if (!slug || !opts.log) return;
    const message: ConversationMessage = {
      id: `pr-flow-${now().getTime().toString(36)}-${(seq += 1).toString(36)}`,
      project: slug,
      at: now().toISOString(),
      from: { kind: "system" },
      parts: [{ kind: "text", text }]
    };
    await Promise.resolve().then(() => opts.log!.append(message)).catch(() => {});
  };
  const requestFor = (slug: string, pr: Pick<OpenPr, "repo" | "number" | "headSha" | "title" | "baseRef">): ReviewRequest => ({
    slug,
    repo: pr.repo,
    number: pr.number,
    headSha: pr.headSha,
    title: pr.title,
    baseRef: pr.baseRef
  });

  const summarize = (prs: FlowPr[], problems: string[], repos: string[], unreadRepos: string[], rung: number): PrFlowView => {
    const waiting = prs.filter(waitsOnOperator);
    return {
      on: true,
      sweptAt: now().toISOString(),
      prs,
      waiting: waiting.length,
      oldestMinutes: waiting.length ? Math.max(...waiting.map((pr) => pr.waitingMinutes)) : 0,
      rung,
      canFix: !!opts.launch,
      autoMerge: !!opts.autoMerge,
      repos,
      problems,
      unreadRepos,
      landed: opts.api.prFlowLedger().landed ?? []
    };
  };
  const landed = (repo: string, number: number, title: string, project: string | null) => {
    const ledger = opts.api.prFlowLedger();
    noteLanded(ledger, { repo, number, title, project, at: now().toISOString() });
    opts.api.savePrFlowLedger(ledger);
  };

  async function sweepOnce(): Promise<PrFlowView> {
    const at = now();
    const repos = await opts.repos();
    const problems: string[] = [];
    if (opts.syncCheckouts) {
      try {
        for (const { slug, result } of await opts.syncCheckouts()) {
          if (result.state === "updated") {
            record({ move: "pull", by: "arcadia", slug, branch: result.branch, from: result.from, to: result.to, outcome: "done" });
            opts.onLog?.(`PR flow: ${slug}'s local ${result.branch} moved forward ${result.from.slice(0, 7)} → ${result.to.slice(0, 7)}.`);
          } else if (result.state === "skipped") {
            const line = `${slug}: local ${result.branch ?? "default branch"} wasn't updated, because ${result.why}.`;
            problems.push(line);
            // Said once in the Project's conversation; the sheet repeats it every sweep until it clears.
            if (!toldPull.has(line)) {
              toldPull.add(line);
              await note(slug, `${line} Arcadia only ever fast-forwards it, so it left it for you.`);
            }
          }
        }
      } catch (error) {
        problems.push(`Keeping local branches current failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    try {
      for (const { slug, line } of await opts.wayProblems?.() ?? []) {
        problems.push(line);
        if (toldWay.has(line)) continue;
        toldWay.add(line);
        await note(slug, line);
      }
    } catch (error) {
      problems.push(`Checking Arcadia Way updates failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const unread: string[] = [];
    const found: { pr: OpenPr; review: FlowReview; fixing: boolean; working: boolean; slug: string | null }[] = [];
    for (const repo of repos) {
      let open: OpenPr[];
      try {
        open = await opts.list(repo);
      } catch (error) {
        problems.push(`${repo}: ${error instanceof Error ? error.message : String(error)}`);
        unread.push(repo);
        continue;
      }
      const slug = await opts.projectOf(repo).catch(() => null);
      for (const pr of open) {
        const review = toFlowReview(opts.reviews.status(requestFor(slug ?? "", pr)));
        const fixing = slug ? opts.api.prFixing(slug, pr) : false;
        found.push({ pr, review, fixing, working: !!slug && pr.draft && opts.api.prDraftAuthor?.(slug, pr) === "working", slug });
      }
    }
    // What left the list was merged or closed somewhere else, such as on GitHub: only a merge read back counts as one.
    // The kept record says what was listed, so a restart or a repository that couldn't be read loses none.
    const listed = new Set(found.map(({ pr }) => prKey(pr)));
    const readable = new Map(repos.filter((repo) => !unread.includes(repo)).map((repo) => [repo.toLowerCase(), repo]));
    const askAgain = new Set<string>();
    for (const key of Object.keys(opts.api.prFlowLedger().prs)) {
      const cut = key.lastIndexOf("#");
      const repo = readable.get(key.slice(0, cut));
      if (!repo || listed.has(key)) continue;
      const number = Number(key.slice(cut + 1));
      try {
        const after = await opts.pulls.read(repo, number);
        unsaid.delete(key);
        if (after.merged) landed(repo, number, after.title, await opts.projectOf(repo).catch(() => null));
        // Reopened since the list was read: the next sweep lists it, or asks again.
        else if (after.state === "open") askAgain.add(key);
      } catch (error) {
        const tries = (unsaid.get(key) ?? 0) + 1;
        unsaid.set(key, tries);
        // One that never can be read, such as a deleted one, isn't asked about for good.
        if (tries < UNSAID_TRIES) askAgain.add(key);
        else unsaid.delete(key);
        problems.push(`${repo}#${number} left the list, and GitHub couldn't say whether it merged: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // Whose turn to merge hasn't come. Each named pull request is read once a sweep.
    const named = new Map<string, Promise<PullState>>();
    const readNamed = (repo: string, number: number) => {
      const key = prKey({ repo, number });
      if (!named.has(key)) named.set(key, opts.pulls.read(repo, number));
      return named.get(key)!;
    };
    const orderAsks = new Map<string, string>();
    for (const one of found) {
      const key = prKey(one.pr);
      const hold = await mergeAfterHold(one.pr, one.pr.mergeAfter, readNamed);
      const tries = hold?.kind === "unread" ? (orderUnread.get(key) ?? 0) + 1 : 0;
      if (tries) orderUnread.set(key, tries);
      else orderUnread.delete(key);
      if (!hold) continue;
      // One that can't be read for a while, such as a mistyped number, would otherwise wait for good.
      if (hold.kind === "ask" || tries >= ORDER_TRIES) orderAsks.set(key, hold.line);
      else one.pr = { ...one.pr, waitsFor: hold.line };
    }
    const ledger = opts.api.prFlowLedger();
    const asked = Object.entries(ledger.prs).filter(([key]) => askAgain.has(key));
    let resweepSoon = false;
    let prs = placePrs(ledger, found, at, settings, unread);
    const slugOf = new Map(found.map((f) => [prKey(f.pr), f.slug]));

    const refused = new Set([...prs.filter((pr) => pr.checksRefused).map((pr) => pr.repo), ...(ledger.checksRefused ?? []).filter((repo) => unread.includes(repo))]);
    if (refused.size) ledger.checksRefused = [...refused].sort();
    else delete ledger.checksRefused;
    for (const pr of prs) {
      const slug = slugOf.get(prKey(pr)) ?? null;
      const once = `${prKey(pr)}@${pr.headSha}`;
      // GitHub refused these checks before they started: ask again, so they run as soon as it allows it.
      if (pr.checksRefused && slug && opts.pulls.rerunChecks && at.getTime() - (reran.get(once) ?? -Infinity) >= RERUN_REFUSED_MS) {
        reran.set(once, at.getTime());
        await opts.pulls.rerunChecks(pr.repo, pr.headSha).catch((error: unknown) => opts.onLog?.(`PR flow: couldn't re-run checks on ${pr.repo}#${pr.number}: ${error instanceof Error ? error.message : String(error)}`));
      }
      if (!pr.draft || !slug || drafted.has(once)) continue;
      // One Arcadia marked ready before and that is a draft again was put back on purpose.
      const why = ledger.readied?.includes(prKey(pr)) ? null : readyDraftReason(pr, opts.api.prDraftAuthor?.(slug, pr) ?? null);
      if (!why) continue;
      try {
        await opts.pulls.markReady(pr.repo, pr.number);
        drafted.add(once);
        ledger.readied = [...(ledger.readied ?? []), prKey(pr)];
        resweepSoon = true;
        record({ move: "ready", by: "arcadia", repo: pr.repo, number: pr.number, headSha: pr.headSha, outcome: "done" });
        await note(slug, `Marked ${pr.repo}#${pr.number} “${pr.title}” ready for review, because ${why}. It now gets its fixes, review and checks like any other.`);
      } catch (error) {
        opts.onLog?.(`PR flow: couldn't mark ${pr.repo}#${pr.number} ready: ${error instanceof Error ? error.message : String(error)}`);
        const refusals = (draftRefusals.get(once) ?? 0) + 1;
        draftRefusals.set(once, refusals);
        if (refusals >= 3) {
          drafted.add(once);
          await note(slug, `${pr.repo}#${pr.number} “${pr.title}” is still a draft: ${why}, but GitHub refused three times to mark it ready. Mark it ready there, or close it.`);
        }
      }
    }

    // Keep review moving: start one per head that needs it, a few at a time.
    let reviewing = prs.filter((pr) => pr.review.state === "running").length;
    for (const pr of prs) {
      // A quiet draft is reviewed as it is, so the operator decides on it with the review in hand.
      const quiet = pr.draft && pr.move === "ready" && pr.review.state === "none";
      if ((pr.stage !== "needs-review" && !quiet) || fromFork(pr) || reviewing >= maxReviews) continue;
      const slug = slugOf.get(prKey(pr));
      const once = `${prKey(pr)}@${pr.headSha}`;
      if (!slug || autoReviewed.has(once)) continue;
      autoReviewed.add(once);
      opts.reviews.start(requestFor(slug, pr));
      reviewing += 1;
      opts.onLog?.(`PR flow: started an independent review of ${pr.repo}#${pr.number} at ${pr.headSha.slice(0, 7)}.`);
    }
    // Heads still waiting for a reviewer say so on GitHub, so a green pull request doesn't look ready.
    for (const pr of prs) {
      const slug = slugOf.get(prKey(pr));
      const once = `${prKey(pr)}@${pr.headSha}`;
      if (pr.stage !== "needs-review" || fromFork(pr) || !slug || autoReviewed.has(once) || announced.has(once) || !opts.reviews.queued) continue;
      announced.add(once);
      const why = pr.review.state === "failed" ? "The last review didn't finish; another starts when a reviewer is free." : `${maxReviews} reviews are already running; this one starts when a reviewer is free.`;
      void opts.reviews.queued(requestFor(slug, pr), why).catch(() => announced.delete(once));
    }
    if (reviewing) prs = placePrs(ledger, found.map((f) => ({ ...f, review: toFlowReview(opts.reviews.status(requestFor(f.slug ?? "", f.pr))) })), at, settings, unread);

    // A pass from before review statuses were published leaves a required review check unmet: send it once per head.
    for (const pr of prs) {
      const slug = slugOf.get(prKey(pr));
      const once = `${prKey(pr)}@${pr.headSha}`;
      if (pr.review.state !== "pass" || pr.mergeableState !== "blocked" || !slug || republished.has(once)) continue;
      republished.add(once);
      void opts.reviews.republish(requestFor(slug, pr)).then(
        (sent) => {
          if (sent) opts.onLog?.(`PR flow: republished the passing review of ${pr.repo}#${pr.number} at ${pr.headSha.slice(0, 7)}.`);
          // Not sent (GitHub refused, or statuses are off): a later sweep tries again.
          else republished.delete(once);
        },
        () => republished.delete(once)
      );
    }

    const holdsOf = (slug: string | null | undefined, pr: FlowPr, files: PrFile[] | null | undefined) => [
      ...(fromFork(pr) ? [FORK_HOLD] : []),
      ...(orderAsks.has(prKey(pr)) ? [orderAsks.get(prKey(pr))!] : []),
      ...((slug && opts.api.prGapHolds?.(slug, pr, files?.flatMap((file) => file.addsOpenGaps ?? []))) || []),
      ...(ledger.leftDrafts?.includes(prKey(pr)) ? [LEFT_DRAFT_HOLD] : []),
      ...(pr.partial ?? []).map((line) => `it may leave out part of what you asked for: “${line}”`)
    ];

    // Whose merge an unfinished one will be, so the app can say that it's coming. Only a word ahead of time:
    // the merge itself is decided below, from files read afresh.
    for (const pr of prs) {
      if (pr.stage === "ready" || pr.stage === "stale" || (pr.draft && !onHold(pr))) continue;
      const slug = slugOf.get(prKey(pr));
      if (!opts.autoMerge || !slug) {
        pr.forOperator = true;
        continue;
      }
      const head = `${prKey(pr)}@${pr.headSha}`;
      if (opts.files && !filesAhead.has(head)) {
        const files = await opts.files(pr.repo, pr.number).catch(() => null);
        if (files) filesAhead.set(head, files);
      }
      // Files that couldn't be read say nothing yet, unlike at the merge.
      if (operatorMergeReason(filesAhead.get(head) ?? [], pr.labels, pr.headRef, holdsOf(slug, pr, filesAhead.get(head)))) pr.forOperator = true;
    }
    const heads = new Set(prs.map((pr) => `${prKey(pr)}@${pr.headSha}`));
    for (const head of filesAhead.keys()) if (!heads.has(head)) filesAhead.delete(head);

    // An old one is offered for archive only when its base already has everything in it; anything else says what would be lost.
    const bases = new Map<string, ReadonlyMap<string, string> | null>();
    for (const pr of prs) {
      if (pr.stage !== "stale") continue;
      const files = (await opts.files?.(pr.repo, pr.number).catch(() => null)) ?? null;
      const key = `${pr.repo}\n${pr.baseRef}`;
      if (files?.length && !bases.has(key)) bases.set(key, (await opts.branchFiles?.(pr.repo, pr.baseRef).catch(() => null)) ?? null);
      pr.archive = archiveCase(files, files?.length === 0 ? new Map() : bases.get(key) ?? null, pr.baseRef);
      if (pr.archive.safe) pr.move = "archive";
    }

    // Who merges: Arcadia merges a ready pull request itself unless the merge is consequential.
    if (opts.autoMerge) {
      for (const pr of prs) {
        if (pr.stage !== "ready") continue;
        const once = `${prKey(pr)}@${pr.headSha}`;
        // Files and labels are read afresh every sweep, so a list read while the head moved is never reused
        // for another head; the merge itself is pinned to pr.headSha, so GitHub refuses it if the head moved.
        let files: PrFile[] | null = null;
        if (opts.files) {
          try {
            files = await opts.files(pr.repo, pr.number);
          } catch {
            files = null;
          }
        }
        const owned = slugOf.get(prKey(pr));
        const holds = holdsOf(owned, pr, files);
        const reason = operatorMergeReason(files, pr.labels, pr.headRef, holds);
        const failed = autoMergeFailures.get(once) ?? 0;
        // Arcadia merges only where it knows the Project; anything else stays the operator's.
        if (!slugOf.get(prKey(pr))) pr.why = `Reviewed, green and merges cleanly. It needs your merge because no registered Project owns ${pr.repo}.`;
        else if (reason) pr.why = `Reviewed, green and merges cleanly. It needs your merge because ${reason}.`;
        else if (failed >= 3) pr.why = `Reviewed and green, but Arcadia couldn't merge it ${failed} times. ${pr.why}`;
        else Object.assign(pr, { owner: "arcadia", move: "merge", why: "Reviewed, green, merges cleanly and nothing in it is consequential. Arcadia merges it." });
      }
      let merges = 0;

      for (const pr of [...prs]) {
        if (pr.owner !== "arcadia" || merges >= (opts.maxAutoMerges ?? 3)) continue;
        const slug = slugOf.get(prKey(pr));
        if (!slug) continue;
        merges += 1;
        const once = `${prKey(pr)}@${pr.headSha}`;
        const outcome = await mergeAt(slug, pr.repo, pr.number, pr.headSha, "arcadia").catch((error: unknown) => ({ ok: false, line: error instanceof Error ? error.message : String(error) }));
        if (outcome.ok) {
          prs = prs.filter((p) => p !== pr);
          noteLanded(ledger, { repo: pr.repo, number: pr.number, title: pr.title, project: slug, at: now().toISOString() });
          resweepSoon = true;
          record({ move: "merge", by: "arcadia", repo: pr.repo, number: pr.number, headSha: pr.headSha, outcome: "done" });
          await note(slug, `${outcome.line} (Arcadia merged it: reviewed, green and nothing in it needed your call.)`);
          opts.onLog?.(`PR flow: ${outcome.line} (automatic)`);
        } else {
          const failed = (autoMergeFailures.get(once) ?? 0) + 1;
          autoMergeFailures.set(once, failed);
          record({ move: "merge", by: "arcadia", repo: pr.repo, number: pr.number, headSha: pr.headSha, outcome: "refused", reason: outcome.line });
          opts.onLog?.(`PR flow: couldn't merge ${pr.repo}#${pr.number} automatically (${failed}/3): ${outcome.line}`);
          pr.why = `Arcadia's merge didn't go through: ${outcome.line}`;
          // Three failures on one head: hand it to the operator rather than retry quietly forever.
          if (failed >= 3) Object.assign(pr, { owner: "operator", move: "merge" });
        }
      }
    }

    // A merge moves the base under every other pull request: read GitHub again once it has recomputed, rather than show them ready for ten minutes.
    if (resweepSoon) setTimeout(() => void sweep().catch(() => {}), opts.resweepMs ?? 60_000).unref?.();

    // A branch that is only behind its base needs no worker: GitHub merges the base in, and the new head gets its own review.
    if (opts.pulls.updateBranch) {
      for (const pr of prs) {
        const once = `${prKey(pr)}@${pr.headSha}`;
        // Never move a head a fix worker is working on: its push would be refused.
        if (pr.mergeableState !== "behind" || pr.draft || pr.fixing || !fixable(pr) || updated.has(once)) continue;
        updated.add(once);
        try {
          await opts.pulls.updateBranch(pr.repo, pr.number, pr.headSha);
          Object.assign(pr, { owner: "arcadia", move: "wait", why: `It was behind ${pr.baseRef}; Arcadia merged ${pr.baseRef} into it. Its new head gets a fresh review.` });
          record({ move: "update-branch", by: "arcadia", repo: pr.repo, number: pr.number, headSha: pr.headSha, outcome: "done" });
          opts.onLog?.(`PR flow: updated ${pr.repo}#${pr.number} from ${pr.baseRef}.`);
        } catch (error) {
          // A conflict GitHub can't merge on its own goes to a fix worker, like any other.
          opts.onLog?.(`PR flow: couldn't update ${pr.repo}#${pr.number} from ${pr.baseRef}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    // Optionally keep fixes moving too: one fix worker per sweep.
    if (opts.autoFix && opts.launch) {
      // Once per head: a failed, finished or refused fix waits for a new head or the operator's press.
      const next = prs.find((pr) => {
        const slug = slugOf.get(prKey(pr));
        return pr.stage === "needs-fix" && pr.move === "fix" && slug && !autoFixed.has(`${prKey(pr)}@${pr.headSha}`) && !opts.api.prFixTried(slug, pr);
      });
      if (next) {
        const slug = slugOf.get(prKey(next))!;
        autoFixed.add(`${prKey(next)}@${next.headSha}`);
        try {
          const started = await opts.api.launchPrFix(slug, next, opts.launch as never, "loop");
          next.fixing = true;
          next.move = "wait";
          record({ move: "fix", by: "sweep", repo: next.repo, number: next.number, headSha: next.headSha, outcome: "done", task: started.taskId });
          opts.onLog?.(`PR flow: Ellis started on ${next.repo}#${next.number}.`);
        } catch (error) {
          // Refused before a task was made (a cap, a pause, another start under way): the next sweep tries again.
          if (!opts.api.prFixTried(slug, next)) autoFixed.delete(`${prKey(next)}@${next.headSha}`);
          if (error instanceof FixAlreadyOver) opts.onLog?.(error.message);
          else opts.onLog?.(`PR flow: couldn't start Ellis on ${next.repo}#${next.number}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    // A merge pressed while this sweep ran is kept, and no longer waits.
    for (const one of opts.api.prFlowLedger().landed ?? []) noteLanded(ledger, one);
    dropOldLanded(ledger, now());
    const unmerged = (all: FlowPr[]) => {
      const merged = new Set(opts.api.prFlowLedger().landed?.map(prKey));
      return all.filter((pr) => !merged.has(prKey(pr)));
    };
    prs = unmerged(prs);
    const nextEscalation = { ...ledger, escalation: { ...ledger.escalation } };
    const pings = opts.mergePings?.() ?? { merge: true, reminders: true };
    // Reminders climb the ladder; without them each change is mentioned once.
    const ping = !pings.merge ? null : pings.reminders ? escalate(nextEscalation, prs, at, opts.appUrl) : announce(nextEscalation, prs, at, opts.appUrl);
    const held = ping && opts.ping && opts.api.holdFocusNotices?.(prs.filter(waitsOnOperator).map((pr) => ({
      id: `pr:${prKey(pr)}`, title: pr.title, project: slugOf.get(prKey(pr)) ?? pr.repo
    })));
    const quiet = held || opts.quietNow?.(at) === true;
    // Without reminders a quiet night changes nothing: what was mentioned stays so, and the rest is mentioned after it.
    const before = ledger.escalation;
    if (!quiet && (pings.reminders || !ping || opts.ping)) ledger.escalation = nextEscalation.escalation;
    else if (quiet && pings.reminders) holdEscalation(ledger, prs);
    // Kept to ask about again; placing the open ones lets go of the rest.
    for (const [key, was] of asked) ledger.prs[key] = was;
    const left = ledger.leftDrafts?.filter((key) => key in ledger.prs);
    if (left?.length) ledger.leftDrafts = left;
    else delete ledger.leftDrafts;
    const readied = ledger.readied?.filter((key) => key in ledger.prs);
    if (readied?.length) ledger.readied = readied;
    else delete ledger.readied;
    opts.api.savePrFlowLedger(ledger);
    if (ping && !quiet && opts.ping) {
      try {
        await opts.ping(ping);
        opts.onLog?.(`PR flow: pinged (rung ${ping.rung}): ${ping.message}`);
      } catch (error) {
        problems.push(`The ping wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
        // Said only once, so one that reached nobody is said at the next sweep. Read again: a merge may have been noted meanwhile.
        if (!pings.reminders) opts.api.savePrFlowLedger({ ...opts.api.prFlowLedger(), escalation: before });
      }
    }
    // Once more: a merge can be pressed while the ping is on its way.
    current = summarize(unmerged(prs).map((pr) => ({ ...pr, project: slugOf.get(prKey(pr)) ?? null })), problems, repos, unread, ledger.escalation.rung);
    return current;
  }

  const sweep = () => {
    inFlight ??= sweepOnce().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  /** The view with one pull request changed in place, until the next sweep reads GitHub again. */
  const patch = (repo: string, number: number, change: ((pr: FlowPr) => FlowPr) | null): PrFlowView => {
    const prs = current.prs.flatMap((pr) => (pr.repo === repo && pr.number === number ? (change ? [change(pr)] : []) : [pr]));
    current = summarize(prs, current.problems, current.repos, current.unreadRepos ?? [], current.rung);
    return current;
  };

  /**
   * Merges at exactly headSha through every gate: still open at that head, not a draft, a passing
   * independent review of that head, and GitHub's clean mergeability (republishing an old pass first).
   */
  async function mergeAt(slug: string, repo: string, number: number, headSha: string, by: "arcadia" | "operator" = "operator"): Promise<{ ok: boolean; line: string }> {
    const pr = await opts.pulls.read(repo, number);
    if (pr.merged) return { ok: false, line: `#${number} is already merged.` };
    if (pr.state !== "open") return { ok: false, line: `#${number} is closed.` };
    if (pr.headSha !== headSha && !pr.headSha.startsWith(headSha)) return { ok: false, line: `#${number} changed since you looked (now ${pr.headSha.slice(0, 7)}). Its new head needs its own review; nothing merged.` };
    if (pr.draft) return { ok: false, line: `#${number} is still a draft.` };
    // Read again here: the description or the other pull request may have changed since the sweep. What only a person can settle, their press settles.
    const hold = await mergeAfterHold({ repo, number }, parseMergeAfter(repo, pr.body), (at, n) => opts.pulls.read(at, n));
    if (hold && (by === "arcadia" || hold.kind === "open")) return { ok: false, line: `#${number} can't merge yet: ${hold.line}. To merge it sooner, take the “Merge after” line out of its description.` };
    const reviewed = requestFor(slug, { repo, number, headSha: pr.headSha, title: pr.title, baseRef: pr.baseRef ?? "" });
    const unreviewed = reviewBlocks(opts.reviews, reviewed);
    if (unreviewed) return { ok: false, line: unreviewed };
    let mergeable = pr.mergeableState;
    // The pass may predate published statuses: send it again, so a required review check sees it.
    if (mergeable !== "clean" && (await opts.reviews.republish(reviewed).catch(() => false))) {
      for (let i = 0; i < 4 && mergeable !== "clean"; i += 1) {
        await new Promise((r) => setTimeout(r, opts.settleMs ?? 2000));
        const again = await opts.pulls.read(repo, number);
        if (again.headSha !== pr.headSha) return { ok: false, line: `#${number} changed since you looked (now ${again.headSha.slice(0, 7)}). Its new head needs its own review; nothing merged.` };
        mergeable = again.mergeableState;
      }
    }
    if (mergeable !== "clean") return { ok: false, line: `#${number} can't merge yet: GitHub says ${mergeable}.` };
    await opts.pulls.merge(repo, number, pr.headSha);
    return { ok: true, line: `Merged ${repo}#${number} “${pr.title}” at ${pr.headSha.slice(0, 7)}.` };
  }

  async function act(input: PrActInput): Promise<PrActResult> {
    if (input.move === "sweep") {
      const view = await sweep();
      return { ok: true, line: `Read ${view.prs.length} open pull request${view.prs.length === 1 ? "" : "s"}.`, view };
    }
    const repo = input.repo!.toLowerCase();
    const number = input.number!;
    const headSha = input.headSha!;
    const refuse = (line: string): PrActResult => {
      record({ move: input.move, repo, number, headSha, outcome: "refused", reason: line });
      return { ok: false, line, view: current };
    };
    const allowed = await opts.repos();
    if (!allowed.includes(repo)) return refuse(`${repo} isn't one of this host's Project repositories.`);
    const slug = await opts.projectOf(repo).catch(() => null);
    record({ move: input.move, repo, number, headSha, outcome: "attempt" });
    try {
      const pr = await opts.pulls.read(repo, number);
      if (pr.merged) {
        landed(repo, number, pr.title, slug);
        return { ok: true, line: `#${number} is already merged.`, view: patch(repo, number, null) };
      }
      if (pr.state !== "open") {
        const view = patch(repo, number, null);
        const line = `#${number} is already closed.`;
        return input.move === "merge" ? refuse(line) : { ok: true, line, view };
      }
      const moved = pr.headSha !== headSha && !pr.headSha.startsWith(headSha);
      switch (input.move) {
        case "merge": {
          if (moved) return refuse(`#${number} changed since you looked (now ${pr.headSha.slice(0, 7)}). Its new head needs its own review; nothing merged.`);
          if (!slug) return refuse(`${repo} has no registered Project checkout on this host, so it can't be reviewed here, and nothing merges unreviewed.`);
          const outcome = await mergeAt(slug, repo, number, headSha);
          if (!outcome.ok) return refuse(outcome.line);
          record({ move: "merge", repo, number, headSha, outcome: "done" });
          landed(repo, number, pr.title, slug);
          await note(slug, `${outcome.line} (You pressed Merge.)`);
          void sweep().catch(() => {});
          return { ok: true, line: outcome.line, view: patch(repo, number, null) };
        }
        case "ready": {
          if (moved) return refuse(`#${number} changed since you looked (now ${pr.headSha.slice(0, 7)}); sweep again first.`);
          const seen = current.prs.find((p) => p.repo === repo && p.number === number);
          if (seen?.move !== "ready") return refuse(`#${number} isn't a draft Arcadia can take over${seen ? ` (${seen.why})` : "; sweep again first"}.`);
          if (pr.draft) await opts.pulls.markReady(repo, number);
          record({ move: "ready", repo, number, headSha, outcome: "done" });
          await note(slug, `Marked ${repo}#${number} “${pr.title}” ready for review. (You pressed Get it moving.)`);
          const view = patch(repo, number, ({ archive: _, ...p }) => ({ ...p, draft: false, stage: "checking", owner: "github", move: "wait", why: "Marked ready. Arcadia reads it again in a moment.", waitingMinutes: 0 }));
          // GitHub works out whether it merges cleanly only now, so give it a moment.
          setTimeout(() => void sweep().catch(() => {}), opts.resweepMs ?? 60_000).unref?.();
          return { ok: true, line: `#${number} is ready for review. Arcadia takes it from here.`, view };
        }
        case "archive": {
          // Whatever it said about losing nothing was about the head on the screen.
          if (moved) return refuse(`#${number} changed since you looked (now ${pr.headSha.slice(0, 7)}), so it isn't abandoned. Nothing was archived.`);
          await opts.pulls.close(repo, number);
          const line = `Archived ${repo}#${number} “${pr.title}”: closed, its branch kept. Reopen it on GitHub to bring it back.`;
          record({ move: "archive", repo, number, headSha, outcome: "done" });
          await note(slug, `${line} (You pressed Archive.)`);
          return { ok: true, line, view: patch(repo, number, null) };
        }
        case "review": {
          if (!slug) return refuse(`${repo} has no registered Project checkout on this host, so it can't be reviewed here.`);
          const request = requestFor(slug, { repo, number, headSha: pr.headSha, title: pr.title, baseRef: pr.baseRef ?? "" });
          const before = opts.reviews.status(request);
          if (before.state === "done" && before.receipt.verdict !== "failed") return { ok: true, line: `#${number} at ${pr.headSha.slice(0, 7)} was already reviewed: ${before.receipt.verdict}.`, view: current };
          opts.reviews.start(request);
          autoReviewed.add(`${prKey({ repo, number })}@${pr.headSha}`);
          record({ move: "review", repo, number, headSha: pr.headSha, outcome: "done" });
          const view = patch(repo, number, (p) => ({ ...p, stage: "reviewing", owner: "sage", move: "wait", why: "Its independent review is running.", review: { state: "running", startedAt: now().toISOString() } }));
          return { ok: true, line: `Review of #${number} at ${pr.headSha.slice(0, 7)} started. It takes a few minutes.`, view };
        }
        case "fix": {
          if (!opts.launch) return refuse("Fix workers are off on this host (set ARCADIA_BOARD_LAUNCH=1).");
          if (!slug) return refuse(`${repo} has no registered Project on this host, so no worker can start there.`);
          const seen = current.prs.find((p) => p.repo === repo && p.number === number);
          if (!seen) return refuse(`#${number} isn't in the last sweep; sweep again first.`);
          if (moved || seen.headSha !== pr.headSha) return refuse(`#${number} changed since you looked (now ${pr.headSha.slice(0, 7)}); sweep again first.`);
          if (seen.move !== "fix") return refuse(`#${number} isn't waiting for a fix (${seen.why})`);
          const started = await opts.api.launchPrFix(slug, seen, opts.launch as never);
          record({ move: "fix", repo, number, headSha, outcome: "done", task: started.taskId });
          await note(slug, `Ellis started on ${repo}#${number} “${pr.title}” to fix: ${seen.why} (You pressed Fix.)`);
          const view = patch(repo, number, (p) => ({ ...p, fixing: true, move: "wait", why: `${p.why} Ellis is on it.` }));
          return { ok: true, line: `Ellis is on #${number}.`, view };
        }
      }
    } catch (error) {
      if (input.move === "fix" && error instanceof FixAlreadyOver) return { ok: true, line: error.message, view: current };
      const why = error instanceof Error ? error.message : String(error);
      record({ move: input.move, repo, number, headSha, outcome: "failed", reason: why });
      return { ok: false, line: `Not done: ${why}`, view: current };
    }
    return refuse("Unknown move.");
  }

  return { view: () => current, busy: () => inFlight !== null, sweep, act };
}

function toFlowReview(status: ReviewStatus): FlowReview {
  if (status.state === "none") return { state: "none" };
  if (status.state === "running") return { state: "running", startedAt: status.startedAt };
  const r = status.receipt;
  const summary =
    r.verdict === "failed"
      ? (r.reason ?? "the review didn't finish")
      : r.verdict === "blocking"
        ? (r.findings.find((f) => f.severity === "blocking")?.summary ?? "a blocking finding")
        : `passed${r.findings.length ? ` with ${r.findings.length} minor note${r.findings.length === 1 ? "" : "s"}` : ""}`;
  return { state: r.verdict, at: r.endedAt, summary };
}
