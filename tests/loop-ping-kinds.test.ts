import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runPingPendingCommand, runPingSendCommand } from "../src/commands/ping.js";
import { LoopApi } from "../src/loop/api.js";
import { raiseCard } from "../src/loop/cards.js";
import { DEFAULT_PINGS, KEPT_IN_APP, pingChoices, projectStopped } from "../src/loop/pingKinds.js";
import { announce, escalate, type FlowLedger, type FlowPr } from "../src/loop/prFlow.js";
import { releaseReturnPings, takeReturnPings } from "../src/loop/returns.js";
import type { DecisionCard, LoopProject } from "../src/loop/types.js";
import { OPERATOR_PING_HOURLY_CAP } from "../src/ping/operatorPing.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

/** Only what the operator alone can move pings, once (docs/loop.md, "Pings"). */

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-pings-"));
  dirs.push(dir);
  return dir;
};
const START = new Date("2027-01-04T18:00:00Z");

describe("which cards ping", () => {
  function host() {
    let now = START;
    const api = new LoopApi(tempDir(), {}, () => now);
    api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0 });
    api.registerProject({ slug: "shop", title: "Corner Shop", repoPath: tempDir(), settings: {} });
    const sent: string[][] = [];
    const deps = {
      launcher: { start: async () => { throw new Error("not used"); }, poll: async () => null } as never,
      provider: "claude",
      notify: (_batch: unknown, cards: DecisionCard[]) => void sent.push(cards.map((card) => card.questionKey).sort())
    };
    const raise = (key: string, kind: DecisionCard["kind"]) => api.store.updateCards((file) => raiseCard(file, {
      project: "shop", taskId: null, kind, questionKey: key, title: key, body: "", recommended: null,
      options: kind === "done" ? [] : [{ id: "a", label: "A", consequence: "a" }, { id: "b", label: "B", consequence: "b" }]
    }, now));
    const plan = (title: string) => {
      const made = api.addPlan("shop", { title, outcome: "o" });
      const task = api.addTask("shop", { planId: made.id, title: `${title} task`, acceptance: ["x"] });
      api.setPlanStatus("shop", made.id, "approved");
      return task;
    };
    const check = async () => { now = new Date(now.getTime() + 60_000); await api.pollWorkers(deps); };
    return { api, sent, raise, plan, check };
  }

  it("keeps finished work, permission asks and questions that stop nothing in the app, and pings for a broken setup", async () => {
    const { api, sent, raise, plan, check } = host();
    plan("Opening hours");
    raise("finished", "done");
    raise("permit:one", "needs-you");
    raise("question", "needs-you");
    await check();
    expect(sent).toEqual([]);
    raise("setup", "fix-it");
    await check();
    expect(sent).toEqual([["setup"]]);
    expect(api.store.readCards().cards.filter((card) => card.batchId === KEPT_IN_APP).map((card) => card.questionKey).sort()).toEqual(["finished", "permit:one"]);

    // One that is still open was never asked by a ping, so the next break offers it as new.
    raise("permit:two", "needs-you");
    api.store.updateCards((file) => { file.cards.find((card) => card.questionKey === "permit:two")!.batchId = KEPT_IN_APP; });
    const gathered = api.decisionBreak();
    expect(gathered.decisions.map(({ title }) => title)).toContain("permit:two");
    expect(gathered.stillOpen).toEqual([]);

    // Every kind can be switched on; what was already kept stays quiet.
    api.updatePortfolioSettings({ pings: { questions: true, done: true } });
    await check();
    expect(sent.slice(1)).toEqual([["question"]]);
  });

  it("keeps an outage off the phone when the operator switched that off, a met goal included", async () => {
    const { api, sent, raise, check } = host();
    api.updatePortfolioSettings({ pings: { broken: false } });
    const { day } = api.dailyGoal();
    api.changeDailyGoal({ day, action: "set", title: "Open the shop" });
    api.changeDailyGoal({ day, action: "meet" });
    raise("down", "product-outage");
    await check();
    expect(sent).toEqual([]);
    api.updatePortfolioSettings({ pings: { broken: true } });
    await check();
    expect(sent).toEqual([["down"]]);
  });

  it("pings a question once its project has stopped", async () => {
    const { api, sent, raise, plan, check } = host();
    const task = plan("Opening hours");
    raise("question", "needs-you");
    await check();
    expect(sent).toEqual([]);
    api.store.updateProject("shop", (project) => { project.tasks.find(({ id }) => id === task.id)!.status = "needs-you"; });
    await check();
    await check();
    expect(sent).toEqual([["question"]]);
  });

  it("still sends the rest when one project can't be read", async () => {
    const { api, sent, raise, check } = host();
    raise("question", "needs-you");
    raise("setup", "fix-it");
    const read = api.store.readProject.bind(api.store);
    api.store.readProject = (slug: string) => { if (slug === "shop") throw new Error("unreadable"); return read(slug); };
    await check();
    expect(sent.flat()).toContain("setup");
  });

  it("calls a project stopped only when approved work is left and none of it can move", () => {
    const project = (tasks: object[], plans: object[] = [{ id: "p", status: "approved" }]) => ({ plans, tasks: tasks.map((task, n) => ({ id: `t${n}`, planId: "p", dependsOn: [], ...task })) }) as unknown as LoopProject;
    expect(projectStopped(project([]))).toBe(false);
    expect(projectStopped(project([{ status: "done" }]))).toBe(false);
    expect(projectStopped(project([{ status: "needs-you" }]))).toBe(true);
    expect(projectStopped(project([{ status: "failed" }, { status: "ready", dependsOn: ["t0"] }]))).toBe(true);
    expect(projectStopped(project([{ status: "needs-you" }, { status: "ready" }]))).toBe(false);
    expect(projectStopped(project([{ status: "needs-you" }, { status: "ready", onHold: true }]))).toBe(true);
    expect(projectStopped(project([{ status: "needs-you" }, { status: "running" }]))).toBe(false);
    expect(projectStopped(project([{ status: "needs-you" }], [{ id: "p", status: "draft" }]))).toBe(false);
  });

  it("saves one kind without touching the rest, and refuses one it doesn't know", () => {
    const { api } = host();
    expect(api.updatePortfolioSettings({ pings: { merge: false } }).pings).toEqual({ ...DEFAULT_PINGS, merge: false });
    expect(api.updatePortfolioSettings({ pings: { done: true } }).pings).toEqual({ ...DEFAULT_PINGS, merge: false, done: true });
    expect(() => api.updatePortfolioSettings({ pings: { loud: true } as never })).toThrow();
    expect(pingChoices({ pings: { merge: "yes" as never } })).toEqual(DEFAULT_PINGS);
  });
});

describe("merges", () => {
  const pr = (number: number, over: Partial<FlowPr> = {}) => ({ repo: "acme/shop", number, title: `Change ${number}`, owner: "operator", stage: "ready", waitingMinutes: 20, url: `https://github.com/acme/shop/pull/${number}`, ...over }) as FlowPr;
  const later = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

  it("says each one once, never a draft or a fresh one, and gathers what joins within the hour", () => {
    const ledger: FlowLedger = { prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null };
    expect(announce(ledger, [pr(1, { waitingMinutes: 5 }), pr(2, { stage: "draft" })], START)).toBeNull();
    expect(announce(ledger, [pr(1)], later(15), "http://host:5173/")).toMatchObject({ message: "Ready for you to merge: Change 1", link: "http://host:5173/#/merge", kind: "attention" });
    expect(announce(ledger, [pr(1, { waitingMinutes: 900 })], later(900))).toBeNull();
    expect(announce(ledger, [pr(1), pr(3)], later(901))?.message).toBe("Ready for you to merge: Change 3");
    expect(announce(ledger, [pr(1), pr(3), pr(4), pr(5)], later(930))).toBeNull();
    expect(announce(ledger, [pr(1), pr(3), pr(4), pr(5)], later(970))?.message).toBe("2 changes are ready for you to merge.");
    // Back in line after a new push: still the same change.
    expect(announce(ledger, [pr(1, { stage: "checks" as never })], later(1100))).toBeNull();
    expect(announce(ledger, [pr(1)], later(1200))).toBeNull();
    // A failed look at its repo leaves it out of the list, but the ledger still holds it.
    ledger.prs["acme/shop#1"] = { stage: "ready", headSha: "a", since: START.toISOString() };
    expect(announce(ledger, [], later(1300))).toBeNull();
    expect(announce(ledger, [pr(1)], later(1400))).toBeNull();
  });

  it("still says one the reminders had only noted when they were switched off", () => {
    const ledger: FlowLedger = { prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null };
    expect(escalate(ledger, [pr(1, { waitingMinutes: 2 })], START)).toBeNull();
    expect(announce(ledger, [pr(1)], later(20))?.message).toBe("Ready for you to merge: Change 1");
  });
});

describe("dates", () => {
  it("pings the operator's own step once in the day before its date, and again only if the date moves", () => {
    let now = START;
    const api = new LoopApi(tempDir(), {}, () => now);
    api.registerProject({ slug: "shop", title: "Corner Shop", repoPath: tempDir(), settings: {} });
    const board = (date: string) => api.importBoard({ title: "Focus Board", projects: [{ slug: "shop", title: "Corner Shop" }], steps: [
      { code: "S-1", project: "shop", kind: "you", title: "Renew the domain", consequenceAt: date },
      { code: "S-2", project: "shop", kind: "agent", title: "Write the page", consequenceAt: date }
    ] });
    board("2027-01-06T20:00:00Z");
    expect(takeReturnPings(api.store, now, null)).toEqual([]);
    now = new Date("2027-01-05T21:00:00Z");
    const pings = takeReturnPings(api.store, now, null);
    expect(pings).toHaveLength(1);
    expect(pings[0].message).toMatch(/^Due Wednesday, .*in Corner Shop: "Renew the domain"\.$/);
    expect(takeReturnPings(api.store, now, null)).toEqual([]);
    // Not delivered: said at the next check.
    releaseReturnPings(api.store, pings, now);
    expect(takeReturnPings(api.store, now, null)).toHaveLength(1);
    // A refreshed board keeps what was said about the same date.
    board("2027-01-06T20:00:00Z");
    expect(takeReturnPings(api.store, now, null)).toEqual([]);
    board("2027-01-06T10:00:00Z");
    expect(takeReturnPings(api.store, now, null)).toHaveLength(1);
    // A late failure about the old date leaves what was said about the new one.
    releaseReturnPings(api.store, pings, now);
    expect(takeReturnPings(api.store, now, null)).toEqual([]);
  });
});

describe("arcadia ping", () => {
  function workspace(config?: object) {
    const dir = path.join(tempDir(), "workspace");
    initWorkspace(dir);
    if (config) {
      mkdirSync(path.join(dir, "loop"), { recursive: true });
      writeFileSync(path.join(dir, "loop", "config.json"), JSON.stringify(config));
    }
    return dir;
  }
  const pending = (dir: string) => runPingPendingCommand({ workspace: dir }).data.pings.map((ping) => ping.message);

  it("records agents' notes without sending them, and still sends a blocker", () => {
    const dir = workspace({});
    for (let n = 0; n <= OPERATOR_PING_HOURLY_CAP; n++) expect(runPingSendCommand({ workspace: dir, message: `Note ${n}` }).data).toMatchObject({ kept: true, ping: { status: "sent" } });
    expect(runPingSendCommand({ workspace: dir, message: "Session is long", kind: "attention", routine: true }).data.kept).toBe(true);
    // Kept notes never use up the hour's pings.
    expect(runPingSendCommand({ workspace: dir, message: "The sign-in expired", kind: "attention" }).data.kept).toBeUndefined();
    expect(pending(dir)).toEqual(["The sign-in expired"]);
    // A repeat says again that it was kept, and never swallows the same words as a blocker.
    expect(runPingSendCommand({ workspace: dir, message: "Note 1" }).data).toMatchObject({ deduplicated: true, kept: true });
    expect(runPingSendCommand({ workspace: dir, message: "Note 1", kind: "attention" }).data).toMatchObject({ deduplicated: false, ping: { status: "pending" } });
  });

  it("sends the morning report, and never lets a kept note stand in for one that should go out", () => {
    const dir = workspace({});
    expect(runPingSendCommand({ workspace: dir, message: "Overnight: 3 merged", kind: "fyi", report: true }).data.kept).toBeUndefined();
    const page = { workspace: dir, message: "Budget page one", kind: "attention", agent: "Budget", episodeKey: "page one" };
    expect(runPingSendCommand({ ...page, routine: true }).data.kept).toBe(true);
    expect(runPingSendCommand({ ...page, routine: true }).data).toMatchObject({ kept: true, deduplicated: true });
    expect(runPingSendCommand(page).data).toMatchObject({ deduplicated: false, ping: { status: "pending" } });
    expect(pending(dir)).toEqual(["Overnight: 3 merged", "Budget page one"]);
  });

  it("sends them where the operator asked for them, or where no loop is set up", () => {
    const asked = workspace({ pings: { agents: true } });
    runPingSendCommand({ workspace: asked, message: "Note" });
    expect(pending(asked)).toEqual(["Note"]);
    // The hour's limit is on what is sent: a note that is only kept is still recorded.
    for (let n = 1; n < OPERATOR_PING_HOURLY_CAP; n++) runPingSendCommand({ workspace: asked, message: `Note ${n}` });
    writeFileSync(path.join(asked, "loop", "config.json"), "{}");
    expect(runPingSendCommand({ workspace: asked, message: "One more" }).data.kept).toBe(true);
    const bare = workspace();
    runPingSendCommand({ workspace: bare, message: "Note" });
    expect(pending(bare)).toEqual(["Note"]);
  });
});
