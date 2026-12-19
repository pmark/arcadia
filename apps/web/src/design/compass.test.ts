import { describe, expect, it } from "vitest";
import type { DecisionCard, LoopPlan, LoopProject, LoopTask, TaskStatus } from "../contract/operator.ts";
import { longAge, openPlans, projectCompass } from "./compass.ts";

const NOW = Date.parse("2026-12-19T20:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const plan = (id: string, over: Partial<LoopPlan> = {}): LoopPlan => ({
  id,
  moduleId: null,
  title: `Plan ${id}`,
  outcome: "Make it better",
  status: "approved",
  proposalId: null,
  priority: 1,
  approvedAt: hoursAgo(48),
  ...over,
});
const task = (planId: string, order: number, status: TaskStatus, over: Partial<LoopTask> = {}): LoopTask => ({
  id: `${planId}-${order}`,
  planId,
  title: `step ${order}`,
  acceptance: ["ok"],
  persona: "ellis",
  status,
  dependsOn: [],
  order,
  attempts: [],
  openCardId: null,
  ...over,
});
const project = (plans: LoopPlan[], tasks: LoopTask[], over: Partial<LoopProject> = {}): LoopProject => ({
  slug: "demo",
  title: "Demo",
  repoPath: "/tmp/demo",
  memoryIndex: "docs/INDEX.md",
  settings: { maxConcurrent: 1, maxStartsPerDay: 10, maxAttempts: 3, paused: false },
  modules: [],
  proposals: [],
  plans,
  tasks,
  ...over,
});
const card = (over: Partial<DecisionCard> = {}): DecisionCard => ({
  id: "c1",
  project: "demo",
  taskId: null,
  kind: "needs-you",
  questionKey: "q",
  title: "Pick the icon",
  body: "",
  links: [],
  options: [
    { id: "a", label: "The rover", consequence: "The rover icon ships." },
    { id: "b", label: "The star", consequence: "The star icon ships." },
  ],
  recommended: "b",
  createdAt: hoursAgo(7),
  batchId: null,
  answer: null,
  ...over,
});
const people = [{ id: "ellis", name: "Ellis", role: "implementer", title: "Builder", purpose: "" }] as const;

describe("the plan in focus", () => {
  it("is the first approved, unparked plan with work left, by priority", () => {
    const p = project(
      [plan("done-one", { priority: 0 }), plan("b", { priority: 2 }), plan("a", { priority: 1 }), plan("parked", { priority: 0, parked: { until: null } as never })],
      [task("done-one", 1, "done"), task("b", 1, "ready"), task("a", 1, "ready"), task("parked", 1, "ready")],
    );
    expect(openPlans(p).map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("counts a step awaiting merge as not finished", () => {
    const p = project([plan("a")], [task("a", 1, "done", { pendingMerges: ["https://github.com/o/r/pull/9"] }), task("a", 2, "ready")]);
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.heading).toMatchObject({ done: 0, total: 2 });
  });
});

describe("Arcadia's read", () => {
  it("puts the operator's open question first, with its options as the menu and the recommended one leading", () => {
    const p = project([plan("a")], [task("a", 1, "needs-you")]);
    const c = projectCompass({ project: p, cards: [card({ taskId: "a-1" })], now: NOW });
    expect(c.state).toBe("you");
    expect(c.operatorHolds).toBe(true);
    expect(c.read).toBe("This project is waiting on you: Pick the icon.");
    expect(c.why[0]).toBe("One question waits for you, the oldest for 7 hours.");
    expect(c.why[1]).toBe("It holds “step 1”.");
    expect(c.moves.map((m) => m.label)).toEqual(["The star", "The rover", "Show me the whole question"]);
    expect(c.moves[0]).toMatchObject({ recommended: true, action: { kind: "answer", cardId: "c1", optionId: "b" } });
  });

  it("never invents a recommendation: with none, opening the question is the best move", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready")]), cards: [card({ recommended: null })], now: NOW });
    expect(c.moves.filter((m) => m.recommended).map((m) => m.action.kind)).toEqual(["open-card"]);
  });

  it("stars the card's own safe pick when it has everyday words", () => {
    const plain = { sentence: "Pick the icon.", request: true, tier: "check", safe: { label: "The rover", optionId: "a" } } as never;
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready")]), cards: [card({ plain })], now: NOW });
    expect(c.moves[0]).toMatchObject({ recommended: true, action: { kind: "answer", optionId: "a" } });
  });

  it("only opens a deliberate permission ask, never answers it in one tap", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready")]), cards: [card({ questionKey: "permit:git push --force", recommended: "a" })], now: NOW });
    expect(c.moves.map((m) => m.action.kind)).toEqual(["open-card"]);
    expect(c.moves[0].recommended).toBe(true);
  });

  it("ignores answered cards and cards of other projects", () => {
    const p = project([plan("a")], [task("a", 1, "ready")]);
    const c = projectCompass({ project: p, cards: [card({ answer: { optionId: "a", note: null, answeredAt: hoursAgo(1), by: "operator" } }), card({ id: "c2", project: "other" })], now: NOW });
    expect(c.state).not.toBe("you");
  });

  it("says when the operator's own step is next", () => {
    const p = project([plan("a")], [task("a", 1, "done"), task("a", 2, "ready", { owner: "operator", title: "Test on the phone" }), task("a", 3, "ready")]);
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.state).toBe("your-step");
    expect(c.read).toBe("Your step is next: Test on the phone.");
    expect(c.moves[0].action).toEqual({ kind: "open-task", taskId: "a-2" });
  });

  it("offers Resume first when paused, naming what starts next", () => {
    const p = project([plan("a")], [task("a", 1, "ready", { title: "Build it" })], { settings: { maxConcurrent: 1, maxStartsPerDay: 10, maxAttempts: 3, paused: true } });
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.state).toBe("paused");
    expect(c.moves[0]).toMatchObject({ label: "Resume", recommended: true, consequence: "Autopilot can start “Build it” again." });
  });

  it("explains a failure and asks Rowan to find the cause before retrying blindly", () => {
    const failed = task("a", 1, "failed", { attempts: [{ id: "x", persona: "ellis", startedAt: hoursAgo(3), endedAt: hoursAgo(2), outcome: "failed", summary: "Tests time out.", links: [] }] });
    const c = projectCompass({ project: project([plan("a")], [failed]), cards: [], now: NOW });
    expect(c.state).toBe("failed");
    expect(c.read).toBe("“step 1” failed 2 hours ago, and the plan stopped there.");
    expect(c.why).toEqual(["Tests time out.", "1 try so far."]);
    expect(c.moves[0].action.kind).toBe("ask");
    expect(c.moves.map((m) => m.action.kind)).toEqual(["ask", "restart", "open-task"]);
  });

  it("is moving while a step runs and says who is on it", () => {
    const running = task("a", 1, "running", { activeAt: new Date(NOW - 60_000).toISOString(), attempts: [{ id: "x", persona: "ellis", startedAt: hoursAgo(1), endedAt: null, outcome: null, summary: null, links: [] }], progress: { done: 2, total: 5, now: "Writing tests" } });
    const c = projectCompass({ project: project([plan("a")], [running, task("a", 2, "ready", { dependsOn: ["a-1"] })]), cards: [], people: [...people], now: NOW });
    expect(c.state).toBe("moving");
    expect(c.read).toBe("Ellis is working on “step 1”.");
    expect(c.why).toContain("2 of 5 done, now Writing tests.");
    expect(c.wonder).toBeNull();
  });

  it("is curious when a running step goes quiet", () => {
    const running = task("a", 1, "running", { activeAt: new Date(NOW - 40 * 60_000).toISOString(), attempts: [{ id: "x", persona: "ellis", startedAt: hoursAgo(1), endedAt: null, outcome: null, summary: null, links: [] }] });
    const c = projectCompass({ project: project([plan("a")], [running]), cards: [], people: [...people], now: NOW });
    expect(c.state).toBe("quiet");
    expect(c.wonder).not.toBeNull();
    expect(c.moves[0].label).toBe("Check on it");
  });

  it("finds the one unmerged pull request a whole plan waits on", () => {
    const holder = task("a", 2, "done", { title: "Track the wait", pendingMerges: ["https://github.com/o/r/pull/3709"], attempts: [{ id: "x", persona: "ellis", startedAt: hoursAgo(12), endedAt: hoursAgo(11), outcome: "done", summary: "ok", links: [] }] });
    const fix = task("pr", 1, "failed", { title: "Fix PR #3709: Track the wait" });
    const tasks = [task("a", 1, "done"), holder, task("a", 3, "ready", { dependsOn: ["a-2"], title: "Rank work" }), task("a", 4, "ready", { dependsOn: ["a-2"] }), fix];
    const c = projectCompass({ project: project([plan("a", { title: "Zen" }), plan("pr", { priority: 50 })], tasks), cards: [], now: NOW });
    expect(c.state).toBe("merge-held");
    expect(c.read).toBe("“Zen” is held up: “Track the wait” is finished but its pull request 3709 hasn't merged.");
    expect(c.why).toEqual(["2 steps can't start until it merges, starting with “Rank work”.", "It has been waiting 11 hours.", "An attempt to fix it failed: “Fix PR #3709: Track the wait”."]);
    expect(c.wonder).toMatch(/Why hasn't it merged/);
    expect(c.moves.map((m) => m.action.kind)).toEqual(["ask", "open-link", "open-task"]);
    expect(c.heading).toMatchObject({ title: "Zen", done: 1, total: 4 });
  });

  it("leads with the plan closest to moving and lists other stalled plans as Also", () => {
    const stale = task("old", 1, "failed", { attempts: [{ id: "x", persona: "ellis", startedAt: hoursAgo(50), endedAt: hoursAgo(48), outcome: "failed", summary: "Blocked.", links: [] }] });
    const holder = task("zen", 1, "done", { pendingMerges: ["https://github.com/o/r/pull/12"] });
    const p = project([plan("old", { priority: 5, title: "Old" }), plan("zen", { priority: 100, title: "Zen" })], [stale, holder, task("zen", 2, "ready", { dependsOn: ["zen-1"] })]);
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.state).toBe("merge-held");
    expect(c.heading?.title).toBe("Zen");
    expect(c.also).toEqual(["Also: “Old” stopped on a failed step 2 days ago."]);
  });

  it("leaves the loop's own bookkeeping plans out of the direction", () => {
    const p = project([plan("flow", { source: { kind: "pr-flow" } }), plan("board", { status: "paused", source: { kind: "board" } })], [task("flow", 1, "ready"), task("board", 1, "ready")]);
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.heading).toBeNull();
    expect(c.state).toBe("empty");
  });

  it("offers to start a paused plan that still has work", () => {
    const p = project([plan("a", { status: "paused", title: "Release" })], [task("a", 1, "done"), task("a", 2, "ready")]);
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.state).toBe("plan-paused");
    expect(c.read).toBe("“Release” is paused with 1 step left.");
    expect(c.moves[0].action).toEqual({ kind: "start-plan", planId: "a" });
  });

  it("hands a due deploy step to the operator instead of asking Rowan to start it", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "done"), task("a", 2, "ready", { boardCode: "DEPLOY-1234", title: "Deploy: the compass" })], { slug: "arcadia" }), cards: [{ ...card(), project: "x" }], now: NOW });
    expect(c.state).toBe("your-step");
    expect(c.operatorHolds).toBe(true);
    expect(c.moves[0].action).toEqual({ kind: "open-board", code: "DEPLOY-1234" });
  });

  it("leaves a deploy step on another project to the loop, as the loop does", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready", { boardCode: "DEPLOY-1", title: "Deploy" })]), cards: [], now: NOW });
    expect(c.state).toBe("ready-idle");
  });

  it("says the operator holds a plan whose next step waits for an answer", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "needs-you")]), cards: [], now: NOW });
    expect(c.state).toBe("held");
    expect(c.operatorHolds).toBe(true);
  });

  it("asks why ready work is not starting", () => {
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready", { title: "Build it" })]), cards: [], now: NOW });
    expect(c.state).toBe("ready-idle");
    expect(c.read).toBe("“Build it” is ready, but nothing is running.");
  });

  it("offers a next direction when nothing is planned: think with Rowan, approve a draft, plan an idea", () => {
    const p = project([plan("d", { status: "draft", title: "Faster builds" })], [], {
      proposals: [{ id: "prop1", moduleId: null, title: "Voice everywhere", body: "", status: "exploring", planId: null } as never],
    });
    const c = projectCompass({ project: p, cards: [], now: NOW });
    expect(c.state).toBe("no-plan");
    expect(c.moves.map((m) => m.action.kind)).toEqual(["ask", "approve", "promote"]);
    expect(c.moves[0].recommended).toBe(true);
    expect(c.moves.length).toBeLessThanOrEqual(4);
  });

  it("celebrates a finished project and still asks what is next", () => {
    const c = projectCompass({ project: project([plan("a", { status: "done" })], [task("a", 1, "done")]), cards: [], now: NOW });
    expect(c.state).toBe("complete");
    expect(c.read).toBe("Everything planned here is done.");
  });

  it("never offers more than four moves and always recommends exactly one", () => {
    const many = card({ options: ["a", "b", "c", "d", "e"].map((id) => ({ id, label: id, consequence: id })), recommended: null });
    const c = projectCompass({ project: project([plan("a")], [task("a", 1, "ready")]), cards: [many], now: NOW });
    expect(c.moves.length).toBe(4);
    expect(c.moves.filter((m) => m.recommended).length).toBe(1);
  });
});

describe("long ages", () => {
  it("reads minutes, hours and days, and unknown as null", () => {
    expect(longAge(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5 minutes");
    expect(longAge(hoursAgo(1), NOW)).toBe("1 hour");
    expect(longAge(hoursAgo(72), NOW)).toBe("3 days");
    expect(longAge(null, NOW)).toBeNull();
    expect(longAge("not a time", NOW)).toBeNull();
  });
});
