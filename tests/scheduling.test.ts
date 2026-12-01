import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withDatabase, withReadOnlyDatabase } from "../src/db/connection.js";
import { getProjectBySlug, listActionableReviewItems, updateReviewItemStatus } from "../src/db/repositories.js";
import { loadActionOrder } from "../src/dispatch/order.js";
import { activateProduction, deactivateProduction, fingerprintProductionScope, normalizeProductionScope } from "../src/production/policy.js";
import { discoverDocs } from "../src/docs/discover.js";
import { ensureCandidatePreservationTable, findOutstandingCandidate } from "../src/sessions/candidatePreservation.js";
import { DISCOVERY_LIMITS, recordDiscovery } from "../src/scheduling/discovery.js";
import { projectScheduleToBoard, reconcileBoard, type BoardItem, type BoardPush, type BoardStatus, type SchedulingBoard } from "../src/scheduling/github.js";
import { ensureProductionTickTables, recordOperatorEscalation } from "../src/production/tick.js";
import { buildPortfolioSchedule, buildProjectSchedule, writeProjectOrder } from "../src/scheduling/schedule.js";
import {
  DEFAULT_BOARD_POLL_INTERVAL_MS,
  MAX_BOARD_ERROR_BACKOFF_MS,
  MAX_FAILED_RUNS_PER_MILESTONE,
  resetBoardErrorBackoff,
  recordFailedRun,
  resumeProjectScheduling,
  runSchedulingPass
} from "../src/scheduling/scheduler.js";
import { getSchedulingProject, listSchedulingLog, upsertSchedulingAction, upsertSchedulingProject } from "../src/scheduling/store.js";
import { gitIn as git, schedulingFixture, type ProjectSpec } from "./schedulingFixture.js";
import { useSyncTerminalProofs } from "./helpers/syncTerminalProofs.js";

// The landing proof runs in the background in production (#3264); a single-threaded fixture answers it at once.
useSyncTerminalProofs();

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(projects: ProjectSpec[]) {
  const created = schedulingFixture(projects);
  roots.push(created.root);
  return created;
}

function schedule(workspace: string, slug: string) {
  return withDatabase(workspace, (db) => buildProjectSchedule(db, getProjectBySlug(db, slug)!));
}

class FakeBoard implements SchedulingBoard {
  items: Array<BoardItem & { url: string }> = [];
  nextIssue = 100;
  nextItem = 1;
  calls: string[] = [];
  /** Mirrors the gh-backed board: present by default, so the push projection runs. */
  pushField: { id: string } | null = { id: "PUSH_FIELD" };
  listItems(): BoardItem[] {
    return this.items.map(({ itemId, issueNumber, title, status, push }) => ({ itemId, issueNumber, title, status, push }));
  }
  createIssue(_input: { title: string; body: string }) {
    const number = this.nextIssue++;
    this.calls.push(`createIssue:${number}`);
    return { number, url: `https://github.com/example/repo/issues/${number}` };
  }
  addIssue(input: { number: number; url: string }) {
    const itemId = `ITEM_${this.nextItem++}`;
    this.items.push({ itemId, issueNumber: input.number, title: `#${input.number}`, status: null, push: null, url: input.url });
    this.calls.push(`addIssue:${input.number}`);
    return itemId;
  }
  setStatus(itemId: string, status: BoardStatus) {
    this.items.find((item) => item.itemId === itemId)!.status = status;
    this.calls.push(`setStatus:${itemId}:${status}`);
  }
  setPush(itemId: string, push: BoardPush) {
    this.items.find((item) => item.itemId === itemId)!.push = push;
    this.calls.push(`setPush:${itemId}:${push}`);
  }
  moveItem(itemId: string, afterItemId: string | null) {
    const item = this.items.find((entry) => entry.itemId === itemId)!;
    this.items = this.items.filter((entry) => entry.itemId !== itemId);
    const index = afterItemId ? this.items.findIndex((entry) => entry.itemId === afterItemId) + 1 : 0;
    this.items.splice(index, 0, item);
    this.calls.push(`moveItem:${itemId}:${afterItemId ?? "top"}`);
  }
  /** Simulate the operator dragging cards into this order (by issue number). */
  drag(issueNumbers: number[]) {
    const byNumber = new Map(this.items.map((item) => [item.issueNumber, item]));
    const dragged = issueNumbers.map((number) => byNumber.get(number)!);
    this.items = [...dragged, ...this.items.filter((item) => !issueNumbers.includes(item.issueNumber!))];
  }
  order(): number[] {
    return this.items.map((item) => item.issueNumber!);
  }
}

describe("project schedule", () => {
  it("derives status, tier and canonical order for the active Plan and selects the next runnable Action", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c" }, { id: "z", status: "done" }] }]);
    const result = schedule(fx.workspace, "alpha");
    expect(result.blockers).toEqual([]);
    expect(result.milestone).toBe("alpha milestone");
    expect(result.actions.map((action) => [action.actionId, action.status, action.schedulingClass])).toEqual([
      ["a", "ready", "planned"], ["b", "blocked", "planned"], ["c", "ready", "planned"], ["z", "done", "planned"]
    ]);
    expect(result.queue).toEqual(["alpha/a", "alpha/b", "alpha/c"]);
    expect(result.next).toBe("alpha/a");
    expect(result.currentAction).toBe("a");
  });

  it("scans Projects in the configured priority order and picks the first with runnable work", () => {
    const fx = fixture([
      { slug: "alpha", current: "a", actions: [{ id: "a" }] },
      { slug: "beta", current: "b", actions: [{ id: "b" }] }
    ]);
    withDatabase(fx.workspace, (db) => {
      upsertSchedulingProject(db, "beta", { priority: 1 });
      upsertSchedulingProject(db, "alpha", { priority: 2 });
    });
    const portfolio = withReadOnlyDatabase(fx.workspace, (db) => buildPortfolioSchedule(db));
    expect(portfolio.projects.map((project) => project.projectSlug)).toEqual(["beta", "alpha"]);
    expect(portfolio.selection).toEqual({ projectSlug: "beta", actionKey: "beta/b" });
  });

  it("writes one Project's order into the shared queue without disturbing another Project's slots", () => {
    const fx = fixture([
      { slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "c" }] },
      { slug: "beta", current: "b", actions: [{ id: "b" }] }
    ]);
    withDatabase(fx.workspace, (db) => {
      writeProjectOrder(db, "beta", ["beta/b"], { requestId: "w1", source: "arcadia", reason: "seed beta" });
      writeProjectOrder(db, "alpha", ["alpha/a", "alpha/c"], { requestId: "w2", source: "arcadia", reason: "seed alpha" });
      expect([...loadActionOrder(db).positions.keys()]).toEqual(["beta/b", "alpha/a", "alpha/c"]);
      const write = writeProjectOrder(db, "alpha", ["alpha/c", "alpha/a"], { requestId: "w3", source: "github_operator", reason: "operator moved c up" });
      expect(write.changed).toBe(true);
      expect([...loadActionOrder(db).positions.keys()]).toEqual(["beta/b", "alpha/c", "alpha/a"]);
      expect(loadActionOrder(db).revision).toBe(3);
      const unchanged = writeProjectOrder(db, "alpha", ["alpha/c", "alpha/a"], { requestId: "w4", source: "arcadia", reason: "noop" });
      expect(unchanged.changed).toBe(false);
      expect(loadActionOrder(db).revision).toBe(3);
    });
    // Newest first, and the three writes above land inside the same
    // millisecond, so this also pins the Log's insertion-order tiebreak.
    const log = withReadOnlyDatabase(fx.workspace, (db) => listSchedulingLog(db, { projectSlug: "alpha" }));
    expect(log.map((entry) => entry.source)).toEqual(["github_operator", "arcadia"]);
    expect(log[0]?.previous).toEqual({ order: ["alpha/a", "alpha/c"], revision: 2 });
    expect(log[0]?.next).toEqual({ order: ["alpha/c", "alpha/a"], revision: 3 });
  });
});

describe("discovery", () => {
  it("records a blocker in the Plan, makes the origin depend on it, queues it first, commits and logs", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "c" }] }]);
    const headBefore = git(fx.repos.alpha, ["rev-parse", "HEAD"]).trim();
    const result = withDatabase(fx.workspace, (db) => recordDiscovery(db, {
      originActionKey: "alpha/a",
      kind: "blocker",
      title: "Fix the broken migration",
      acceptance: ["Running the migration twice exits zero."],
      requestId: "disc-1"
    }));
    expect(result.outcome).toBe("queued");
    expect(result.actionKey).toBe("alpha/fix-the-broken-migration");
    expect(result.commitError).toBeNull();
    expect(git(fx.repos.alpha, ["rev-parse", "HEAD"]).trim()).not.toBe(headBefore);
    expect(git(fx.repos.alpha, ["status", "--porcelain"]).trim()).toBe("");
    const plan = readFileSync(path.join(fx.repos.alpha, "docs/plans/alpha-plan.md"), "utf8");
    expect(plan).toContain("  - id: fix-the-broken-migration");
    expect(plan).toMatch(/- id: a\n[\s\S]*?depends_on: \[fix-the-broken-migration\]/);

    const after = schedule(fx.workspace, "alpha");
    expect(after.queue).toEqual(["alpha/fix-the-broken-migration", "alpha/a", "alpha/c"]);
    expect(after.actions.find((action) => action.actionId === "a")?.status).toBe("blocked");
    expect(after.actions.find((action) => action.actionId === "fix-the-broken-migration")).toMatchObject({ schedulingClass: "blocker", status: "ready", discoveredByActionKey: "alpha/a", discoveryDepth: 1 });
    expect(after.next).toBe("alpha/fix-the-broken-migration");

    // Replay returns the same receipt without writing again.
    const replay = withDatabase(fx.workspace, (db) => recordDiscovery(db, { originActionKey: "alpha/a", kind: "blocker", title: "Fix the broken migration", acceptance: ["The corrective receipt exists."], requestId: "disc-1" }));
    expect(replay).toEqual(result);
    const log = withReadOnlyDatabase(fx.workspace, (db) => listSchedulingLog(db, { projectSlug: "alpha" }));
    expect(log.some((entry) => entry.source === "coding_run" && entry.reason.includes("Blocker"))).toBe(true);
  });

  it("queues a corrective ahead of planned work, FIFO behind earlier correctives, without touching the current Action", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "c" }] }]);
    withDatabase(fx.workspace, (db) => {
      recordDiscovery(db, { originActionKey: "alpha/a", kind: "corrective", title: "First corrective", acceptance: ["The first corrective receipt exists."], requestId: "c-1" });
      recordDiscovery(db, { originActionKey: "alpha/a", kind: "corrective", title: "Second corrective", acceptance: ["The second corrective receipt exists."], requestId: "c-2" });
    });
    const after = schedule(fx.workspace, "alpha");
    expect(after.queue).toEqual(["alpha/first-corrective", "alpha/second-corrective", "alpha/a", "alpha/b", "alpha/c"]);
    expect(after.currentAction).toBe("a");
    expect(after.actions.find((action) => action.actionId === "a")?.status).toBe("ready");
  });

  it("puts a follow-up in the backlog and leaves the queue alone", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
    const before = schedule(fx.workspace, "alpha").queue;
    const result = withDatabase(fx.workspace, (db) => recordDiscovery(db, { originActionKey: "alpha/a", kind: "follow_up", title: "Tidy the docs later", acceptance: [], requestId: "f-1" }));
    expect(result.outcome).toBe("backlogged");
    const after = schedule(fx.workspace, "alpha");
    expect(after.queue).toEqual(before);
    expect(after.backlog).toEqual(["alpha/tidy-the-docs-later"]);
    expect(after.actions.find((action) => action.actionId === "tidy-the-docs-later")?.status).toBe("deferred");
  });

  it("stops at discovery depth 2 and opens a Decision instead of expanding further", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }] }]);
    const results = withDatabase(fx.workspace, (db) => {
      const first = recordDiscovery(db, { originActionKey: "alpha/a", kind: "blocker", title: "Depth one", acceptance: ["The depth-one receipt exists."], requestId: "d-1" });
      const second = recordDiscovery(db, { originActionKey: first.actionKey!, kind: "blocker", title: "Depth two", acceptance: ["The depth-two receipt exists."], requestId: "d-2" });
      const third = recordDiscovery(db, { originActionKey: second.actionKey!, kind: "blocker", title: "Depth three", acceptance: ["The depth-three receipt exists."], requestId: "d-3" });
      return { first, second, third };
    });
    expect(results.second.outcome).toBe("queued");
    expect(results.third.outcome).toBe("needs_operator");
    expect(results.third.reason).toContain(`above the limit of ${DISCOVERY_LIMITS.maxDepth}`);
    expect(results.third.decisionId).not.toBeNull();
    const decisions = withReadOnlyDatabase(fx.workspace, (db) => listActionableReviewItems(db));
    expect(decisions.some((decision) => decision.id === results.third.decisionId)).toBe(true);
    expect(schedule(fx.workspace, "alpha").queue).toEqual(["alpha/depth-two", "alpha/depth-one", "alpha/a"]);
  });

  it("caps corrective descendants per root Action", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }] }]);
    const outcomes = withDatabase(fx.workspace, (db) =>
      Array.from({ length: DISCOVERY_LIMITS.maxCorrectiveDescendantsPerRoot + 1 }, (_, index) =>
        recordDiscovery(db, { originActionKey: "alpha/a", kind: "corrective", title: `Corrective ${index + 1}`, acceptance: ["The corrective receipt exists."], requestId: `r-${index}` }).outcome
      )
    );
    expect(outcomes).toEqual(["queued", "queued", "queued", "needs_operator"]);
  });

  it("caps discovered correctives per Milestone", () => {
    const actions = Array.from({ length: 4 }, (_, index) => ({ id: `root${index}` }));
    const fx = fixture([{ slug: "alpha", current: "root0", actions }]);
    const outcomes = withDatabase(fx.workspace, (db) =>
      Array.from({ length: DISCOVERY_LIMITS.maxCorrectivesPerMilestone + 1 }, (_, index) =>
        recordDiscovery(db, { originActionKey: `alpha/root${index % 4}`, kind: "corrective", title: `Milestone corrective ${index + 1}`, acceptance: ["The corrective receipt exists."], requestId: `m-${index}` }).outcome
      )
    );
    expect(outcomes.filter((outcome) => outcome === "queued")).toHaveLength(DISCOVERY_LIMITS.maxCorrectivesPerMilestone);
    expect(outcomes.at(-1)).toBe("needs_operator");
  });
});

describe("GitHub board projection and reconciliation", () => {
  it("creates one Issue and item per Action, sets statuses, orders queued cards, and records the projected revision", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c" }, { id: "z", status: "done" }] }]);
    const board = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      upsertSchedulingProject(db, "alpha", { githubOwner: "example", githubProjectNumber: 7, githubRepository: "example/repo" });
      const first = projectScheduleToBoard(db, buildProjectSchedule(db, getProjectBySlug(db, "alpha")!), board);
      expect(first.issuesCreated).toEqual(["alpha/a", "alpha/b", "alpha/c", "alpha/z"]);
      expect(first.statusChanges.map((change) => change.to)).toEqual(["Ready", "Blocked", "Ready", "Done"]);
      expect(board.items.map((item) => item.status)).toEqual(["Ready", "Blocked", "Ready", "Done"]);
      const again = projectScheduleToBoard(db, buildProjectSchedule(db, getProjectBySlug(db, "alpha")!), board);
      expect(again.changed).toBe(false);
      const record = buildProjectSchedule(db, getProjectBySlug(db, "alpha")!).record;
      expect(record.lastProjectedRevision).toBe(0);
      expect(record.lastProjectedOrder).toEqual(["alpha/a", "alpha/b", "alpha/c"]);
    });
  });

  it("reads an operator drag of two ordinary Ready cards back into the canonical queue and re-projects", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "c" }] }]);
    const board = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      const project = getProjectBySlug(db, "alpha")!;
      projectScheduleToBoard(db, buildProjectSchedule(db, project), board);
      expect(board.order()).toEqual([100, 101, 102]);

      board.drag([102, 100, 101]); // operator moves c to the top
      const result = reconcileBoard(db, buildProjectSchedule(db, project), board, { requestId: "rec-1", rebuild: () => buildProjectSchedule(db, project) });
      expect(result.operatorMoved).toBe(true);
      expect(result.accepted).toBe(true);
      expect(result.normalized).toBe(false);
      expect(result.canonical).toEqual(["alpha/c", "alpha/a", "alpha/b"]);
      expect(buildProjectSchedule(db, project).queue).toEqual(["alpha/c", "alpha/a", "alpha/b"]);
      expect(buildProjectSchedule(db, project).next).toBe("alpha/c");
      expect(board.order()).toEqual([102, 100, 101]);
      expect(buildProjectSchedule(db, project).record.lastProjectedRevision).toBe(loadActionOrder(db).revision);

      // A second pass with no further drag is a no-op.
      const quiet = reconcileBoard(db, buildProjectSchedule(db, project), board, { requestId: "rec-2", rebuild: () => buildProjectSchedule(db, project) });
      expect(quiet.operatorMoved).toBe(false);
      expect(quiet.projection).toBeNull();
    });
    const log = withReadOnlyDatabase(fx.workspace, (db) => listSchedulingLog(db, { projectSlug: "alpha" }));
    expect(log.some((entry) => entry.source === "github_operator" && entry.reason.includes("moved alpha/c"))).toBe(true);
  });

  it("restores canonical order on the board when a drag breaks a dependency or a tier, and logs why without a Decision", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c" }] }]);
    const board = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      const project = getProjectBySlug(db, "alpha")!;
      upsertSchedulingAction(db, "alpha/c", { schedulingClass: "corrective" });
      projectScheduleToBoard(db, buildProjectSchedule(db, project), board);
      expect(board.order()).toEqual([102, 100, 101]); // c (corrective) first

      board.drag([101, 100, 102]); // b above a (dependency) and planned above corrective
      const result = reconcileBoard(db, buildProjectSchedule(db, project), board, { requestId: "rec-3", rebuild: () => buildProjectSchedule(db, project) });
      expect(result.operatorMoved).toBe(true);
      expect(result.normalized).toBe(true);
      expect(result.canonical).toEqual(["alpha/c", "alpha/a", "alpha/b"]);
      expect(board.order()).toEqual([102, 100, 101]);
      expect(listActionableReviewItems(db)).toHaveLength(0);
    });
    const log = withReadOnlyDatabase(fx.workspace, (db) => listSchedulingLog(db, { projectSlug: "alpha" }));
    const normalization = log.find((entry) => entry.reason.startsWith("Board order normalized"));
    expect(normalization?.reason).toContain("alpha/b depends on alpha/a");
    expect(normalization?.reason).toContain("cannot move ahead of alpha/c (corrective)");
  });

  it("projects Arcadia-side queue changes (a discovered blocker) onto the board on the next pass", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
    const board = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      const project = getProjectBySlug(db, "alpha")!;
      projectScheduleToBoard(db, buildProjectSchedule(db, project), board);
      recordDiscovery(db, { originActionKey: "alpha/a", kind: "blocker", title: "Unblock a", acceptance: ["The blocker receipt exists."], requestId: "gb-1" });
      const result = reconcileBoard(db, buildProjectSchedule(db, project), board, { requestId: "rec-4", rebuild: () => buildProjectSchedule(db, project) });
      expect(result.operatorMoved).toBe(false);
      expect(result.projection?.issuesCreated).toEqual(["alpha/unblock-a"]);
      expect(board.order()).toEqual([102, 100, 101]);
      expect(board.items.map((item) => item.status)).toEqual(["Ready", "Blocked", "Ready"]);
    });
  });
});

describe("scheduling pass", () => {
  it("moves the governed pointer to the canonical next Action and commits it, reconciling the board first", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "c" }] }]);
    const board = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      upsertSchedulingProject(db, "alpha", { githubOwner: "example", githubProjectNumber: 7, githubRepository: "example/repo" });
      const first = runSchedulingPass(db, { boardFactory: () => board, now: new Date("2026-09-17T10:00:00.000Z") });
      expect(first.projects[0]?.pointer.moved).toBe(false);
      expect(first.selection).toEqual({ projectSlug: "alpha", actionKey: "alpha/a" });

      board.drag([102, 100, 101]);
      const second = runSchedulingPass(db, { boardFactory: () => board, now: new Date("2026-09-17T10:01:00.000Z") });
      expect(second.projects[0]?.reconcile?.accepted).toBe(true);
      expect(second.projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "c" });
      expect(second.selection).toEqual({ projectSlug: "alpha", actionKey: "alpha/c" });
    });
    expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: c");
    expect(git(fx.repos.alpha, ["log", "-1", "--format=%s"]).trim()).toBe("chore(arcadia): point at c");
    expect(git(fx.repos.alpha, ["status", "--porcelain"]).trim()).toBe("");
  });

  it("keeps a deferred Action out of the queue and off the needs-operator column", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "parked", status: "deferred" }, { id: "c" }] }]);
    const result = schedule(fx.workspace, "alpha");

    // A deferral is an answered Decision, not a pending question. Showing it as
    // "needs operator" would contradict the one column that means Arcadia is
    // actually waiting on someone.
    const parked = result.actions.find((action) => action.actionId === "parked");
    expect(parked?.status).toBe("deferred");
    expect(parked?.reason).toMatch(/deferred/i);
    expect(result.queue).toEqual(["alpha/a", "alpha/c"]);
    expect(result.backlog).toEqual(["alpha/parked"]);
    expect(result.next).toBe("alpha/a");
    expect(result.actions.filter((action) => action.status === "needs_operator")).toEqual([]);
  });

  it("leaves a settled board alone between polls, and reads it at once when the queue moves", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
    const board = new FakeBoard();
    let boardsOpened = 0;
    const boardFactory = () => {
      boardsOpened += 1;
      return board;
    };
    const start = new Date("2026-09-18T10:00:00.000Z");
    const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);

    withDatabase(fx.workspace, (db) => {
      upsertSchedulingProject(db, "alpha", { githubOwner: "example", githubProjectNumber: 7, githubRepository: "example/repo" });

      // First pass has cards to create, so it must read.
      runSchedulingPass(db, { boardFactory, now: at(0) });
      expect(boardsOpened).toBe(1);

      // The worker ticks every 2s. Nothing changed, so none of these touch
      // GitHub at all -- this is the difference between tens of calls an hour
      // and thousands.
      for (let tick = 1; tick <= 20; tick += 1) {
        const pass = runSchedulingPass(db, { boardFactory, now: at(tick * 2) });
        expect(pass.projects[0]?.boardSkipped).toContain("Board is settled");
        expect(pass.projects[0]?.reconcile).toBeNull();
      }
      expect(boardsOpened).toBe(1);

      // Past the poll interval, one read to notice any drag.
      runSchedulingPass(db, { boardFactory, now: new Date(start.getTime() + DEFAULT_BOARD_POLL_INTERVAL_MS) });
      expect(boardsOpened).toBe(2);

      // An Arcadia-side queue change is published immediately, not at the next
      // poll: the throttle governs polling for drags, never publishing.
      const queue = buildProjectSchedule(db, getProjectBySlug(db, "alpha")!).queue;
      writeProjectOrder(db, "alpha", [queue[1], queue[0]], {
        requestId: "revision-bump",
        source: "arcadia",
        reason: "Operator reprioritized through advance queue."
      });
      const published = runSchedulingPass(db, { boardFactory, now: new Date(start.getTime() + DEFAULT_BOARD_POLL_INTERVAL_MS + 2000) });
      expect(boardsOpened).toBe(3);
      expect(published.projects[0]?.boardSkipped).toBeNull();
      expect(published.projects[0]?.reconcile?.projection?.moves.length).toBeGreaterThan(0);
    });
  });

  it("backs off exponentially after a board error instead of retrying every tick, and recovers on success", () => {
    resetBoardErrorBackoff();
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
    const board = new FakeBoard();
    let attempts = 0;
    let failing = true;
    const boardFactory = () => {
      attempts += 1;
      if (failing) throw new Error("your authentication token is missing required scopes [project]");
      return board;
    };
    const start = new Date("2026-09-18T10:00:00.000Z");
    const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);

    withDatabase(fx.workspace, (db) => {
      upsertSchedulingProject(db, "alpha", { githubOwner: "example", githubProjectNumber: 7, githubRepository: "example/repo" });
      const first = runSchedulingPass(db, { boardFactory, now: at(0) });
      expect(first.projects[0]?.reconcileError).toMatch(/missing required scopes/);
      expect(attempts).toBe(1);

      // Two-second worker ticks inside the backoff window never reach GitHub.
      for (let tick = 1; tick <= 20; tick += 1) {
        const pass = runSchedulingPass(db, { boardFactory, now: at(tick * 2) });
        expect(pass.projects[0]?.reconcileError).toBeNull();
        expect(pass.projects[0]?.boardSkipped).toMatch(/failed 1 time/);
      }
      expect(attempts).toBe(1);

      // Past the first window (60s plus at most 20% jitter) it retries once, and the delay doubles.
      runSchedulingPass(db, { boardFactory, now: at(73) });
      expect(attempts).toBe(2);
      runSchedulingPass(db, { boardFactory, now: at(73 + 100) });
      expect(attempts).toBe(2);

      // The delay is capped, and a success clears it.
      failing = false;
      const recovered = runSchedulingPass(db, { boardFactory, now: at(73 + MAX_BOARD_ERROR_BACKOFF_MS / 1000 * 1.3) });
      expect(attempts).toBe(3);
      expect(recovered.projects[0]?.reconcileError).toBeNull();
      expect(recovered.projects[0]?.reconcile).not.toBeNull();
    });
  });

  it("points at the first ready in-scope queued Action while an Action-scoped policy is Active, and at the queue head once it is Off (Issue #1512)", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "c" }] }]);
    const at = (minute: number) => new Date(`2026-10-17T10:0${minute}:00.000Z`);
    const activate = (db: Parameters<typeof activateProduction>[0], requestId: string, actions: string[]) => {
      const scope = normalizeProductionScope({
        intent: "Run only the scoped Action.", projects: ["alpha"], plans: ["alpha/alpha-plan"], actions,
        providers: ["claude-code-cli"], maxConcurrentSessions: 1, mechanicalTransitions: ["pointer"]
      });
      activateProduction(db, { requestId, scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" });
    };
    withDatabase(fx.workspace, (db) => {
      // Queue [a (ready, out of scope), b (ready, in scope), c]: the scheduler
      // points at b, never back at the queue head a.
      activate(db, "grant-scoped-b", ["alpha/b"]);
      expect(buildProjectSchedule(db, getProjectBySlug(db, "alpha")!)).toMatchObject({ next: "alpha/b", actionScoped: true });
      const first = runSchedulingPass(db, { now: at(0) });
      expect(first.projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
      expect(first.selection).toEqual({ projectSlug: "alpha", actionKey: "alpha/b" });
      const again = runSchedulingPass(db, { now: at(1) });
      expect(again.projects[0]?.pointer).toMatchObject({ moved: false, to: "b" });
    });
    expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: b");
    expect(git(fx.repos.alpha, ["log", "-1", "--format=%s"]).trim()).toBe("chore(arcadia): point at b");

    withDatabase(fx.workspace, (db) => {
      // A scope naming no Action of this Project leaves the pointer alone
      // rather than re-pointing at an out-of-scope head.
      activate(db, "grant-elsewhere", ["alpha/not-in-plan"]);
      const held = runSchedulingPass(db, { now: at(2) });
      expect(held.projects[0]?.next).toBeNull();
      expect(held.projects[0]?.pointer).toMatchObject({ moved: false, from: "b", to: "b" });
      expect(held.projects[0]?.pointer.reason).toContain("inside the Active production scope");

      // Off: no Action scope applies, so today's queue-head behavior returns.
      deactivateProduction(db, { requestId: "off-1" });
      expect(buildProjectSchedule(db, getProjectBySlug(db, "alpha")!)).toMatchObject({ next: "alpha/a", actionScoped: false });
      const off = runSchedulingPass(db, { now: at(3) });
      expect(off.projects[0]?.pointer).toMatchObject({ moved: true, from: "b", to: "a" });
    });
    expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: a");
  });

  describe("an Action held by an operator review-repair escalation (operator decision 2026-10-21)", () => {
    const hold = (db: Parameters<typeof activateProduction>[0], key: string) => db.prepare(
      `INSERT OR REPLACE INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
       VALUES (?, 'review_repair_rounds_exhausted', 'held', 'operator', '2026-10-21T00:00:00.000Z', '2026-10-21T00:00:00.000Z')`).run(key);
    const holdRows = (db: Parameters<typeof activateProduction>[0]) => db.prepare("SELECT action_key FROM production_operator_escalations").all();
    const scoped = (db: Parameters<typeof activateProduction>[0], actions: string[]) => {
      const scope = normalizeProductionScope({
        intent: "Run the scoped Actions.", projects: ["alpha"], plans: ["alpha/alpha-plan"], actions,
        providers: ["claude-code-cli"], maxConcurrentSessions: 1, mechanicalTransitions: ["pointer"]
      });
      activateProduction(db, { requestId: `grant-${actions.join("-")}`, scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" });
    };
    const nextOf = (db: Parameters<typeof activateProduction>[0]) => buildProjectSchedule(db, getProjectBySlug(db, "alpha")!).next;

    it("is passed over by an Active scope covering both Actions, skipping direct, transitive and cross-Plan dependents", () => {
      const fx = fixture([{ slug: "alpha", current: "a", actions: [
        { id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c", dependsOn: ["b"] }, { id: "d", dependsOn: ["plan/alpha-plan#a"] }, { id: "e" }
      ] }]);
      withDatabase(fx.workspace, (db) => {
        scoped(db, ["alpha/a", "alpha/b", "alpha/c", "alpha/d", "alpha/e"]);
        hold(db, "alpha/a");
        expect(nextOf(db)).toBe("alpha/e");
        expect(runSchedulingPass(db, { now: new Date("2026-10-21T10:00:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "e" });
      });
    });

    it("keeps the held Action next when every other ready Action is out of scope or depends on it", () => {
      const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c" }] }]);
      withDatabase(fx.workspace, (db) => {
        scoped(db, ["alpha/a", "alpha/b"]);
        hold(db, "alpha/a");
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-10-21T10:00:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
      });
    });

    it("is never passed over without an Active Action-scoped policy that names it (none, Off, empty scope, rescoped)", () => {
      const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
      withDatabase(fx.workspace, (db) => {
        hold(db, "alpha/a");
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-10-21T10:00:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
        scoped(db, []);
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-10-21T10:01:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
        scoped(db, ["alpha/b"]);
        deactivateProduction(db, { requestId: "off-held" });
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-10-21T10:02:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
      });
      expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: a");
    });

    it("drops the held row once its Action is done", () => {
      const fx = fixture([{ slug: "alpha", current: "b", actions: [{ id: "a", status: "done" }, { id: "b" }] }]);
      withDatabase(fx.workspace, (db) => {
        hold(db, "alpha/a");
        runSchedulingPass(db, { now: new Date("2026-10-21T10:00:00.000Z") });
        expect(holdRows(db)).toEqual([]);
      });
    });
  });

  describe("Decision 0223 (D1, answer A): held Action-local stop classes skip to independent work", () => {
    const at = "2026-11-12T10:00:00.000Z";
    const hold = (db: Parameters<typeof activateProduction>[0], key: string, kind: string) => db.prepare(
      `INSERT OR REPLACE INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
       VALUES (?, ?, 'held', 'operator', ?, ?)`).run(key, kind, at, at);
    /** The recorded cause of an Action's repair attempts: `local` of `total` attempts were explicitly Action-local. */
    const spend = (db: Parameters<typeof activateProduction>[0], key: string, total: number, local: number) => {
      ensureProductionTickTables(db);
      db.prepare(
        `INSERT OR REPLACE INTO production_repair_attempts (action_key, attempts, last_error, last_attempt_at, updated_at, local_attempts)
         VALUES (?, ?, 'e', ?, ?, ?)`).run(key, total, at, at, local);
    };
    const holdRow = (db: Parameters<typeof activateProduction>[0], key: string) => db.prepare(
      "SELECT kind, first_detected_at FROM production_operator_escalations WHERE action_key = ?").get(key);
    const scoped = (db: Parameters<typeof activateProduction>[0], actions: string[]) => {
      const scope = normalizeProductionScope({
        intent: "Run the scoped Actions.", projects: ["alpha"], plans: ["alpha/alpha-plan"], actions,
        providers: ["claude-code-cli"], maxConcurrentSessions: 1, mechanicalTransitions: ["pointer"]
      });
      activateProduction(db, { requestId: `d1-grant-${actions.join("-")}`, scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" });
    };
    const nextOf = (db: Parameters<typeof activateProduction>[0]) => buildProjectSchedule(db, getProjectBySlug(db, "alpha")!).next;
    const actions = ["alpha/a", "alpha/b", "alpha/c"];
    const shape = () => fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "c", dependsOn: ["a"] }] }]);

    it.each([
      "review_repair_rounds_exhausted",
      "review_repair_gated",
      "review_repair_gate_defect",
      "completion_loopback_denied",
      "completion_validation_unavailable"
    ])("passes over held Action A (%s), selects independent B, never dependent C, and keeps A's escalation row", (kind) => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        hold(db, "alpha/a", kind);
        expect(nextOf(db)).toBe("alpha/b");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
        expect(holdRow(db, "alpha/a")).toEqual({ kind, first_detected_at: at });
      });
      expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: b");
    });

    it("repair_budget_exhausted from an explicitly Action-local cause: A held, independent B lands, dependent C never launches, A keeps candidate and counters", () => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", "repair_budget_exhausted");
        expect(nextOf(db)).toBe("alpha/b");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
        expect(holdRow(db, "alpha/a")).toEqual({ kind: "repair_budget_exhausted", first_detected_at: at });
        expect(db.prepare("SELECT attempts, local_attempts FROM production_repair_attempts WHERE action_key = 'alpha/a'").get()).toEqual({ attempts: 3, local_attempts: 3 });
      });
      // A is not marked done and dependent C was never made current.
      const project = readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8");
      expect(project).toContain("current_action: b");
      expect(project).not.toContain("current_action: c");
    });

    it.each([
      ["a tmux, worktree or launch failure (shared)", 3, 0],
      ["a mix of Action-local and shared attempts", 3, 2],
      ["a legacy row recorded before causes were named", 3, 0]
    ])("repair_budget_exhausted from %s is a global stop: A still holds the scope", (_name, total, local) => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        spend(db, "alpha/a", total, local);
        hold(db, "alpha/a", "repair_budget_exhausted");
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
      });
      expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: a");
    });

    it("repair_budget_exhausted with no attempts row (unknown cause) fails safe to global", () => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        ensureProductionTickTables(db);
        db.prepare("DELETE FROM production_repair_attempts WHERE action_key = 'alpha/a'").run();
        hold(db, "alpha/a", "repair_budget_exhausted");
        expect(nextOf(db)).toBe("alpha/a");
      });
    });

    it("an Action-local repair budget exhaustion never replaces an open global escalation; review-repair rows and shared causes still upsert as before", () => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", "provider_sign_in_failed");
        recordOperatorEscalation(db, { actionKey: "alpha/a", kind: "repair_budget_exhausted", message: "budget", remedy: null, now: new Date(at) });
        expect(holdRow(db, "alpha/a")).toEqual({ kind: "provider_sign_in_failed", first_detected_at: at });
        expect(nextOf(db)).toBe("alpha/a");
        hold(db, "alpha/a", "review_repair_gated");
        recordOperatorEscalation(db, { actionKey: "alpha/a", kind: "repair_budget_exhausted", message: "budget", remedy: null, now: new Date(at) });
        expect(holdRow(db, "alpha/a")).toMatchObject({ kind: "repair_budget_exhausted" });
        spend(db, "alpha/a", 3, 1);
        hold(db, "alpha/a", "provider_sign_in_failed");
        recordOperatorEscalation(db, { actionKey: "alpha/a", kind: "repair_budget_exhausted", message: "budget", remedy: null, now: new Date(at) });
        expect(holdRow(db, "alpha/a")).toMatchObject({ kind: "repair_budget_exhausted" });
      });
    });

    it("keeps A next, so the scope idles rather than advancing, when only dependent C remains", () => {
      const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "c", dependsOn: ["a"] }] }]);
      withDatabase(fx.workspace, (db) => {
        scoped(db, ["alpha/a", "alpha/c"]);
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", "repair_budget_exhausted");
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
      });
    });

    it.each(["repair_budget_exhausted", "completion_loopback_denied", "completion_validation_unavailable"])("refuses to pass over a %s hold without an Active scope naming A", (kind) => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", kind);
        expect(nextOf(db)).toBe("alpha/a");
        scoped(db, []);
        expect(nextOf(db)).toBe("alpha/a");
        scoped(db, ["alpha/b"]);
        deactivateProduction(db, { requestId: "d1-off" });
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:06:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
      });
      expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: a");
    });

    it("a held kind never replaces an open global escalation on the same Action", () => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        hold(db, "alpha/a", "storage_unavailable");
        recordOperatorEscalation(db, { actionKey: "alpha/a", kind: "completion_loopback_denied", message: "loopback", remedy: null, now: new Date(at) });
        expect(holdRow(db, "alpha/a")).toEqual({ kind: "storage_unavailable", first_detected_at: at });
        expect(nextOf(db)).toBe("alpha/a");
      });
    });

    it.each(["storage_unavailable", "provider_sign_in_failed", "authority_denied"])("a global or shared stop (%s) on A still holds the scope", (kind) => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        hold(db, "alpha/a", kind);
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
        expect(holdRow(db, "alpha/a")).toEqual({ kind, first_detected_at: at });
      });
      expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: a");
    });

    it.each([
      ["a sign-in failure that is dead", "provider_sign_in_dead"],
      ["an environment wall", "environment_wall"],
      ["a terminal candidate that cannot integrate (candidate custody, owned by terminal recovery)", "terminal_candidate_not_integrable"],
      ["a budget exhaustion", "budget_exhausted"],
      ["a STOP (no dedicated escalation kind exists; an unknown kind fails safe to global)", "stop_the_line"]
    ])("STOP and custody class: %s on A stops the scope, so B is not passed over and C never launches", (_name, kind) => {
      const fx = shape();
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", kind);
        expect(nextOf(db)).toBe("alpha/a");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
        expect(holdRow(db, "alpha/a")).toEqual({ kind, first_detected_at: at });
      });
      const project = readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8");
      expect(project).toContain("current_action: a");
      expect(project).not.toContain("current_action: b");
      expect(project).not.toContain("current_action: c");
    });

    /** Lands one Action's completion on main, as its settled candidate does: the Plan records it done. */
    const landDone = (repo: string, id: string, message: string) => {
      const file = path.join(repo, "docs", "plans", "alpha-plan.md");
      const text = readFileSync(file, "utf8");
      const next = text.replace(new RegExp(`(  - id: ${id}\\n    title: [^\\n]*\\n    status: )open`), "$1done");
      if (next === text) throw new Error(`no open Action ${id} to land`);
      writeFileSync(file, next);
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-qm", message]);
    };
    const counters = (db: Parameters<typeof activateProduction>[0]) => db.prepare(
      "SELECT attempts, local_attempts FROM production_repair_attempts WHERE action_key = 'alpha/a'").get();

    it("revival: after B lands and the pointer moves, held A is revived and completes with its candidate and counters intact", () => {
      const fx = shape();
      const repo = fx.repos.alpha;
      // A's Session finished: its candidate sits in pull request #42, unmerged, on its own branch.
      git(repo, ["checkout", "-q", "-b", "candidate/a"]);
      writeFileSync(path.join(repo, "candidate-a.md"), "A's output\n");
      git(repo, ["add", "candidate-a.md"]);
      git(repo, ["commit", "-qm", "chore(arcadia): settle complete-a"]);
      const candidateSha = git(repo, ["rev-parse", "HEAD"]).trim();
      git(repo, ["checkout", "-q", "main"]);
      const outstanding = () => withReadOnlyDatabase(fx.workspace, (db) => findOutstandingCandidate(db, { repositoryPath: repo, actionId: "a" }));

      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        ensureCandidatePreservationTable(db);
        db.prepare(
          `INSERT INTO candidate_preservation_receipts (
             id, request_id, repository_path, candidate_worktree_path, branch, base_branch, base_revision,
             action_id, packet_sha256, policy_epoch, policy_revision, candidate_fingerprint, commit_sha,
             preservation_state, pushed_remote, pull_request_number, pull_request_url, retry_action,
             receipt_json, created_at
           ) VALUES (
             'cp_revival', 'req_revival', @repo, @repo, 'candidate/a', 'main', 'base', 'a', 'sha', 1, 1, 'fp', @sha,
             'IN PR', 'origin', 42, 'https://github.com/example/repo/pull/42', NULL, '{}', '2026-11-12T10:00:00.000Z'
           )`
        ).run({ repo, sha: candidateSha });
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", "repair_budget_exhausted");
      });

      // 1. B is independent: the pointer passes held A, which keeps its hold, counters and candidate.
      withDatabase(fx.workspace, (db) => {
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
        expect(holdRow(db, "alpha/a")).toEqual({ kind: "repair_budget_exhausted", first_detected_at: at });
        expect(counters(db)).toEqual({ attempts: 3, local_attempts: 3 });
      });
      expect(outstanding()).toMatchObject({ pullRequestNumber: 42 });

      // 2. B lands and settles on main. Dependent C still waits on A, so the held A is next again.
      landDone(repo, "b", "chore(arcadia): settle complete-b");
      withDatabase(fx.workspace, (db) => {
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:10:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "b", to: "a" });
        expect(nextOf(db)).toBe("alpha/a");
        expect(counters(db)).toEqual({ attempts: 3, local_attempts: 3 });
      });

      // 3. The operator revives A by clearing its hold. Nothing else about A changes: the candidate and counters stay.
      withDatabase(fx.workspace, (db) => {
        db.prepare("DELETE FROM production_operator_escalations WHERE action_key = 'alpha/a'").run();
        expect(nextOf(db)).toBe("alpha/a");
        expect(counters(db)).toEqual({ attempts: 3, local_attempts: 3 });
      });
      expect(outstanding()).toMatchObject({ pullRequestNumber: 42 });

      // 4. A's candidate lands (PR #42 merges) and its completion settles. The candidate is no longer outstanding, C is ready, and the pointer moves to it.
      git(repo, ["merge", "--no-ff", "-q", "candidate/a", "-m", "Merge pull request #42"]);
      landDone(repo, "a", "chore(arcadia): settle complete-a");
      withDatabase(fx.workspace, (db) => {
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:20:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "c" });
        expect(counters(db)).toEqual({ attempts: 3, local_attempts: 3 });
        expect(holdRow(db, "alpha/a")).toBeUndefined();
      });
      expect(outstanding()).toBeNull();
      expect(readFileSync(path.join(repo, "PROJECT.md"), "utf8")).toContain("current_action: c");
      expect(readFileSync(path.join(repo, "candidate-a.md"), "utf8")).toBe("A's output\n");
    });

    it("discovery status: held A and dependent C stay unfinished in the Plan, so a run with parked work never reads as all merged", () => {
      const fx = shape();
      const repo = fx.repos.alpha;
      withDatabase(fx.workspace, (db) => {
        scoped(db, actions);
        spend(db, "alpha/a", 3, 3);
        hold(db, "alpha/a", "repair_budget_exhausted");
        expect(runSchedulingPass(db, { now: new Date("2026-11-12T10:05:00.000Z") }).projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
      });
      landDone(repo, "b", "chore(arcadia): settle complete-b");

      // Copy of the replay's all_merged predicate (scripts/production-replay.ts:1546-1558) minus its pinned-scope filter; it can drift from that script.
      // The replay stops with `all_merged` only when no pinned Action of the Plan is other than done.
      const unmergedPinned = (): string[] | null => {
        const plan = discoverDocs(repo).docs.find((doc) => doc.type === "plan" && doc.project === "alpha" && doc.slug === "alpha-plan") as
          { actions: Array<{ id: string; status: string }> } | undefined;
        return plan ? plan.actions.filter((action) => action.status !== "done").map((action) => action.id) : null;
      };
      // Held A and dependent C are parked: the run is not all merged, and the report names them.
      expect(unmergedPinned()).toEqual(["a", "c"]);
      withDatabase(fx.workspace, (db) => expect(nextOf(db)).toBe("alpha/a"));

      // Control: only when every pinned Action is done does the predicate report all merged.
      landDone(repo, "a", "chore(arcadia): settle complete-a");
      landDone(repo, "c", "chore(arcadia): settle complete-c");
      expect(unmergedPinned()).toEqual([]);
    });
  });

  it("keeps queue-head selection under an Active policy whose scope lists no Actions", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] }]);
    withDatabase(fx.workspace, (db) => {
      const scope = normalizeProductionScope({
        intent: "Run the whole Plan.", projects: ["alpha"], plans: ["alpha/alpha-plan"], actions: [],
        providers: ["claude-code-cli"], maxConcurrentSessions: 1, mechanicalTransitions: ["pointer"]
      });
      activateProduction(db, { requestId: "grant-whole-plan", scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" });
      expect(buildProjectSchedule(db, getProjectBySlug(db, "alpha")!)).toMatchObject({ next: "alpha/a", actionScoped: false });
      expect(runSchedulingPass(db, { now: new Date("2026-10-17T11:00:00.000Z") }).projects[0]?.pointer.moved).toBe(false);
    });
  });

  it("confines a Project-scoped pass to that Project, leaving another Project's board and pointer untouched", () => {
    const fx = fixture([
      { slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }] },
      { slug: "beta", current: "b1", actions: [{ id: "b1" }, { id: "b2" }] }
    ]);
    const alphaBoard = new FakeBoard();
    const betaBoard = new FakeBoard();
    withDatabase(fx.workspace, (db) => {
      for (const slug of ["alpha", "beta"]) {
        upsertSchedulingProject(db, slug, { githubOwner: "example", githubProjectNumber: 7, githubRepository: "example/repo" });
      }
      const boards: Record<string, FakeBoard> = { alpha: alphaBoard, beta: betaBoard };
      const boardFactory = (schedule: { projectSlug: string }) => boards[schedule.projectSlug] ?? null;
      runSchedulingPass(db, { boardFactory, now: new Date("2026-09-18T10:00:00.000Z") });

      // Both Projects now want their pointer moved: each board is dragged so
      // the second Action leads.
      alphaBoard.drag([101, 100]);
      betaBoard.drag([101, 100]);

      const scoped = runSchedulingPass(db, { boardFactory, projectSlugs: ["alpha"], now: new Date("2026-09-18T10:01:00.000Z") });
      expect(scoped.projects.map((project) => project.projectSlug)).toEqual(["alpha"]);
      expect(scoped.projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "b" });
    });
    // Alpha moved; beta was never read, reordered, or committed.
    expect(readFileSync(path.join(fx.repos.alpha, "PROJECT.md"), "utf8")).toContain("current_action: b");
    expect(readFileSync(path.join(fx.repos.beta, "PROJECT.md"), "utf8")).toContain("current_action: b1");
    expect(git(fx.repos.beta, ["log", "-1", "--format=%s"]).trim()).toBe("initial");
    expect(betaBoard.order()).toEqual([101, 100]);
    const betaQueue = withReadOnlyDatabase(fx.workspace, (db) => buildProjectSchedule(db, getProjectBySlug(db, "beta")!).queue);
    expect(betaQueue).toEqual(["beta/b1", "beta/b2"]);
  });

  it("holds the pointer while the finished Action's candidate is still unmerged, and releases it once that lands", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }, { id: "b" }, { id: "urgent" }] }]);
    const repo = fx.repos.alpha;

    // The Session for `a` finished. Its completion settlement lives on the
    // candidate branch, which has not been merged; on base, `a` still reads as
    // unfinished and the repository lease is already released.
    git(repo, ["checkout", "-q", "-b", "candidate/a"]);
    writeFileSync(path.join(repo, "candidate-work.md"), "the finished Action's output\n");
    git(repo, ["add", "candidate-work.md"]);
    git(repo, ["commit", "-qm", "chore(arcadia): settle complete-a"]);
    const candidateSha = git(repo, ["rev-parse", "HEAD"]).trim();
    git(repo, ["checkout", "-q", "main"]);

    withDatabase(fx.workspace, (db) => {
      ensureCandidatePreservationTable(db);
      db.prepare(
        `INSERT INTO candidate_preservation_receipts (
           id, request_id, repository_path, candidate_worktree_path, branch, base_branch, base_revision,
           action_id, packet_sha256, policy_epoch, policy_revision, candidate_fingerprint, commit_sha,
           preservation_state, pushed_remote, pull_request_number, pull_request_url, retry_action,
           receipt_json, created_at
         ) VALUES (
           'cp_1', 'req_1', @repo, @repo, 'candidate/a', 'main', 'base', 'a', 'sha', 1, 1, 'fp', @sha,
           'IN PR', 'origin', 42, 'https://github.com/example/repo/pull/42', NULL, '{}', '2026-09-18T10:00:00.000Z'
         )`
      ).run({ repo, sha: candidateSha });

      // Something outranks `a`, so without the hold the scheduler would commit
      // a pointer move to base and collide with the candidate's own settlement.
      upsertSchedulingAction(db, "alpha/urgent", { schedulingClass: "blocker" });

      const held = runSchedulingPass(db, { boardFactory: () => null, now: new Date("2026-09-18T11:00:00.000Z") });
      expect(held.projects[0]?.pointer.moved).toBe(false);
      expect(held.projects[0]?.pointer.reason).toContain("pull request #42");
    });

    expect(readFileSync(path.join(repo, "PROJECT.md"), "utf8")).toContain("current_action: a");
    expect(git(repo, ["log", "-1", "--format=%s"]).trim()).toBe("initial");

    // The operator merges the pull request. The hold clears itself.
    git(repo, ["merge", "--no-ff", "-q", "candidate/a", "-m", "Merge pull request #42"]);

    withDatabase(fx.workspace, (db) => {
      const released = runSchedulingPass(db, { boardFactory: () => null, now: new Date("2026-09-18T12:00:00.000Z") });
      expect(released.projects[0]?.pointer).toMatchObject({ moved: true, from: "a", to: "urgent" });
    });
    expect(readFileSync(path.join(repo, "PROJECT.md"), "utf8")).toContain("current_action: urgent");
  });

  it("pauses a Project and opens a Decision when the failed-Run budget is exceeded, and resumes on operator say-so", () => {
    const fx = fixture([{ slug: "alpha", current: "a", actions: [{ id: "a" }] }]);
    withDatabase(fx.workspace, (db) => {
      let last = recordFailedRun(db, "alpha", { reason: "boom", actionKey: "alpha/a" });
      for (let index = 1; index < MAX_FAILED_RUNS_PER_MILESTONE; index += 1) {
        last = recordFailedRun(db, "alpha", { reason: "boom", actionKey: "alpha/a" });
      }
      expect(last).toMatchObject({ failedRuns: MAX_FAILED_RUNS_PER_MILESTONE, paused: false, decisionId: null });
      const over = recordFailedRun(db, "alpha", { reason: "boom again", actionKey: "alpha/a" });
      expect(over.paused).toBe(true);
      expect(over.decisionId).not.toBeNull();
      const project = getProjectBySlug(db, "alpha")!;
      expect(buildProjectSchedule(db, project).next).toBeNull();
      expect(buildProjectSchedule(db, project).pausedReason).toContain("Failed-Run budget exceeded");
      expect(runSchedulingPass(db, { boardFactory: () => null }).selection).toBeNull();

      // Resume cannot stand in for the judgment the pause exists to force.
      expect(() => resumeProjectScheduling(db, "alpha", "Just keep going.")).toThrow(/still unanswered/);
      expect(buildProjectSchedule(db, project).pausedReason).toContain("Failed-Run budget exceeded");
      expect(getSchedulingProject(db, "alpha").pausedDecisionId).toBe(over.decisionId);

      // Answering it is what makes resuming possible.
      updateReviewItemStatus(db, over.decisionId!, { status: "approved", decisionNote: "Two more attempts approved." });
      resumeProjectScheduling(db, "alpha", "Decision answered: continue.");
      expect(buildProjectSchedule(db, project).next).toBe("alpha/a");
      expect(buildProjectSchedule(db, project).record.failedRuns).toBe(0);
      expect(getSchedulingProject(db, "alpha").pausedDecisionId).toBeNull();
    });
    const log = withReadOnlyDatabase(fx.workspace, (db) => listSchedulingLog(db, { projectSlug: "alpha", limit: 100 }));
    expect(log.some((entry) => entry.reason.includes("Milestone paused because the failed-Run budget was exceeded"))).toBe(true);
    expect(log[0]?.source).toBe("decision");
  });
});
