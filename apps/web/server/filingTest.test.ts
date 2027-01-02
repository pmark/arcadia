import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFilingTest, FILING_TEST_LIMIT, type ReplayRun } from "./filingTest.ts";
import { filingModel } from "./host.ts";
import { leaveBillingOut } from "./routeReplay.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "filing-test-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const side = { scored: 10, right: 6, wrongButSure: 1, asked: 3, modelFailures: 1 };
const totals = JSON.stringify({ window: 10, passes: false, projects: side, threads: { ...side, manuallyMoved: 2 }, extra: "not kept" });
const settle = () => new Promise((r) => setTimeout(r, 10));

function make() {
  const sent: unknown[][] = [];
  let finish!: (r: ReplayRun) => void;
  const file = join(dir, "web", "filing-test.json");
  const test = createFilingTest({ stateDir: dir, file, model: "haiku", run: (...args) => (sent.push(args), new Promise((r) => (finish = r))) });
  return { test, sent, file, finish: (r: ReplayRun) => finish(r) };
}

describe("the filing test", () => {
  it("runs once per press, refuses a second while it runs, and keeps only the totals", async () => {
    const { test, sent, file, finish } = make();
    expect(test.view()).toEqual({ state: "never", limit: FILING_TEST_LIMIT, model: "haiku" });
    expect(test.start().state).toBe("running");
    expect(() => test.start()).toThrow(/already running/);
    await settle();
    expect(sent).toEqual([[dir, "haiku", FILING_TEST_LIMIT]]);
    finish({ out: totals });
    await settle();
    expect(test.running()).toBe(false);
    expect(test.view()).toMatchObject({ state: "done", messages: 10, projects: { right: 6, wrongButSure: 1, asked: 3 }, threadsConfirmed: 2, unanswered: 2, passes: false });
    expect(readFileSync(file, "utf8")).not.toContain("not kept");
  });

  it("says why nothing was sent, and can be pressed again", async () => {
    const { test, finish } = make();
    test.start();
    await settle();
    finish({ problem: "Nothing was sent. It could cost extra." });
    await settle();
    expect(test.view()).toMatchObject({ state: "failed", problem: "Nothing was sent. It could cost extra." });
    expect(test.start().state).toBe("running");
    await settle();
    finish({ out: "not json" });
    await settle();
    expect(test.view()).toMatchObject({ state: "failed" });
  });

  it("still shows a result it couldn't save", async () => {
    const { test, file, finish } = make();
    test.start();
    await settle();
    rmSync(join(dir, "web"), { recursive: true });
    writeFileSync(join(dir, "web"), "in the way");
    finish({ out: totals });
    await settle();
    expect(() => readFileSync(file)).toThrow();
    expect(test.view()).toMatchObject({ state: "done", messages: 10 });
  });

  it("leaves billing names out of what the model calls inherit", () => {
    const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: "invented", HOME: "/home/x" };
    leaveBillingOut(env);
    expect(env).toEqual({ HOME: "/home/x" });
  });

  it("says so when the app restarted while it ran", () => {
    const { test, file } = make();
    mkdirSync(join(dir, "web"));
    writeFileSync(file, JSON.stringify({ state: "running", startedAt: "2027-01-02T10:00:00.000Z" }));
    expect(test.view()).toMatchObject({ state: "failed", problem: expect.stringContaining("restarted") });
  });

  it("is offered only where a live coordinator could file messages", () => {
    for (const mode of [undefined, "0", "off", "echo"]) expect(filingModel({ ARCADIA_COORDINATOR_CHAT: mode })).toBeNull();
    expect(filingModel({ ARCADIA_COORDINATOR_CHAT: "1" })).toBeTruthy();
  });
});
