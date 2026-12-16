import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withDatabase } from "../src/db/connection.js";
import { LoopApi } from "../src/loop/api.js";
import { digestPing, discordDigestNotifier } from "../src/loop/notify.js";
import { runLoopTimer, summarizeTick, watchCode } from "../src/loop/timer.js";
import type { TickReport } from "../src/loop/tick.js";
import type { CardBatch, DecisionCard } from "../src/loop/types.js";
import { listPendingOperatorPings } from "../src/ping/operatorPing.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-loop3-"));
  temporary.push(dir);
  return dir;
}

function card(partial: Partial<DecisionCard>): DecisionCard {
  return {
    id: "card_1", project: "ppn", taskId: "task_1", kind: "done", questionKey: "k", title: "Done: A", body: "", links: [],
    options: [], recommended: null, createdAt: "2026-12-10T00:00:00Z", batchId: "batch_1", answer: null, ...partial
  };
}
const batch = (headline: string, ids: string[]): CardBatch => ({ id: "batch_1", createdAt: "2026-12-10T00:00:00Z", cardIds: ids, headline });

describe("Discord digest", () => {
  it("is one short line with one link into the app", () => {
    const one = digestPing(batch("Arcadia: 1 needs you", ["card_1"]), [card({ kind: "needs-you", options: [{ id: "a", label: "A", consequence: "" }, { id: "b", label: "B", consequence: "" }] })], "http://arcadia.local:5173/");
    expect(one).toEqual({ message: "Arcadia needs you in ppn: Done: A", link: "http://arcadia.local:5173/#/p/ppn/task/task_1", kind: "attention" });
    const project = digestPing(batch("Arcadia: 2 done", ["card_1", "card_2"]), [card({}), card({ id: "card_2", taskId: "task_2" })], "http://h");
    expect(project).toMatchObject({ link: "http://h/#/p/ppn", kind: "fyi" });
    const portfolio = digestPing(batch("Arcadia: 2 done", ["card_1", "card_2"]), [card({}), card({ id: "card_2", project: "numbertrek" })], "http://h");
    expect(portfolio).toMatchObject({ message: "Arcadia: 2 done across 2 projects.", link: "http://h/#/" });
  });

  it("says one ask's everyday sentence when it has one (Zen Mode)", () => {
    const plain = { sentence: "The builder wants to test its work on PPN", happens: "", undo: "", cost: "", seenBy: "", tier: "routine" as const, safe: { label: "Allow once", optionId: "allow" }, request: "pnpm test" };
    const ping = digestPing(batch("Arcadia: 1 needs you", ["card_1"]), [card({ kind: "needs-you", plain })], "http://h");
    expect(ping.message).toBe("The builder wants to test its work on PPN.");
    const { request: _request, ...old } = plain;
    expect(digestPing(batch("Arcadia: 1 needs you", ["card_1"]), [card({ kind: "needs-you", plain: old })], "http://h").message).toBe("Arcadia needs you in ppn: Done: A");
    // A failed card keeps the headline: the builder doesn't "want" a failure.
    expect(digestPing(batch("Arcadia: 1 failed", ["card_1"]), [card({ kind: "failed", plain })], "http://h").message).toBe("Arcadia: 1 failed in ppn.");
  });

  it("names the question, so two decisions close together are two pings", () => {
    const ask = (id: string, title: string) => card({ id, kind: "needs-you", title, taskId: null });
    const a = digestPing(batch("Arcadia: 1 needs you", ["a"]), [ask("a", "Ship it?")], "http://h");
    const b = digestPing(batch("Arcadia: 1 needs you", ["b"]), [ask("b", "Rename it?")], "http://h");
    expect(a.message).toBe("Arcadia needs you in ppn: Ship it?");
    expect(b.message).not.toBe(a.message);
    const two = digestPing(batch("Arcadia: 2 need you", ["a", "b"]), [ask("a", "Ship it?"), ask("b", "Rename it?")], "http://h");
    expect(two.message).toBe("Arcadia: 2 need you in ppn. First: Ship it?");
    expect(digestPing(batch("Arcadia: 1 needs you", ["a"]), [ask("a", "x".repeat(300))], "http://h").message.length).toBeLessThan(170);
  });

  it("sends a failed card as attention, since it waits on a retry or skip", () => {
    const ping = digestPing(batch("Arcadia: 1 failed", ["card_1"]), [card({ kind: "failed" })], "http://h");
    expect(ping.kind).toBe("attention");
    const answered = digestPing(batch("Arcadia: 1 failed", ["card_1"]), [card({ kind: "failed", answer: { optionId: "skip", note: null, answeredAt: "2026-12-10T00:00:00Z" } as DecisionCard["answer"] })], "http://h");
    expect(answered.kind).toBe("fyi");
  });

  it("falls back to the first card's own link without an app URL", () => {
    const ping = digestPing(batch("Arcadia: 1 done", ["card_1"]), [card({ links: ["not a url", "https://github.com/a/b/pull/1"] })], null);
    expect(ping.link).toBe("https://github.com/a/b/pull/1");
  });

  it("queues into the bot's outbox only when switched on", () => {
    const workspace = tempDir();
    initWorkspace(workspace);
    const cards = [card({})];
    discordDigestNotifier(workspace, { enabled: false })(batch("Arcadia: 1 done", ["card_1"]), cards);
    expect(withDatabase(workspace, (db) => {
      try {
        return listPendingOperatorPings(db).length;
      } catch {
        return 0;
      }
    })).toBe(0);
    discordDigestNotifier(workspace, { enabled: true, channel: "arcadia" }, "http://h")(batch("Arcadia: 1 done", ["card_1"]), cards);
    const pings = withDatabase(workspace, (db) => listPendingOperatorPings(db));
    expect(pings).toHaveLength(1);
    expect(pings[0]).toMatchObject({ message: "Arcadia: 1 done in ppn.", link: "http://h/#/p/ppn/task/task_1", kind: "fyi", channel: "arcadia", agent: "arcadia-loop" });
  });

  it("is off in a fresh config", () => {
    const api = new LoopApi(tempDir(), {});
    expect(api.store.readConfig()).toMatchObject({ discord: { enabled: false }, appUrl: null, enabled: false });
  });
});

describe("loop timer", () => {
  const report = (gate: TickReport["gate"]): TickReport => ({ gate, reason: gate === "disabled" ? "ARCADIA_LOOP is not set to 1." : null, projects: [], batch: null });

  it("ticks on its interval until stopped, and survives a failing tick", async () => {
    const controller = new AbortController();
    const sleeps: number[] = [];
    const lines: string[] = [];
    let calls = 0;
    const ticks = await runLoopTimer({
      intervalMinutes: 5,
      signal: controller.signal,
      log: (line) => lines.push(line),
      now: () => new Date("2026-12-10T08:00:00Z"),
      sleep: async (ms) => {
        sleeps.push(ms);
        if (sleeps.length === 3) controller.abort();
      },
      tick: async () => {
        calls += 1;
        if (calls === 2) throw new Error("disk full");
        return report("disabled");
      }
    });
    expect(ticks).toBe(3);
    expect(sleeps).toEqual([300_000, 300_000, 300_000]);
    expect(lines[0]).toBe("2026-12-10T08:00:00.000Z off (ARCADIA_LOOP is not set to 1.)");
    expect(lines[1]).toContain("tick failed: disk full");
  });

  it("ends between ticks when its checkout has newer code, so a merged fix takes effect", async () => {
    const answers = [null, "abcdef1234"];
    const lines: string[] = [];
    const ended: string[] = [];
    const ticks = await runLoopTimer({
      intervalMinutes: 5,
      signal: new AbortController().signal,
      log: (line) => lines.push(line),
      sleep: async () => {},
      tick: async () => report("on"),
      newCode: async () => answers.shift() ?? null,
      onNewCode: (commit) => ended.push(commit)
    });
    expect(ticks).toBe(2);
    expect(ended).toEqual(["abcdef1234"]);
    expect(lines.at(-1)).toContain("starting again to run abcdef1");
  });

  it("calls code newer only when the checkout moved and the move touched what the timer runs", async () => {
    let head: string | null = "aaa";
    let changed: string | null = "";
    const newer = await watchCode("/repo", async (args) => (args[0] === "rev-parse" ? head : changed));
    expect(await newer()).toBeNull();
    head = "bbb";
    expect(await newer()).toBeNull(); // docs only
    changed = "src/loop/fixIt.ts";
    expect(await newer()).toBe("bbb");
    head = null; // git failed
    expect(await newer()).toBeNull();
    head = null;
    const notACheckout = await watchCode("/repo", async () => head);
    head = "ccc";
    expect(await notACheckout()).toBeNull();
  });

  it("refuses an interval under a minute", async () => {
    await expect(runLoopTimer({ intervalMinutes: 0, signal: new AbortController().signal, log: () => {}, tick: async () => report("on") })).rejects.toThrow(/between 1 and 1440/);
    await expect(runLoopTimer({ intervalMinutes: 50_000, signal: new AbortController().signal, log: () => {}, tick: async () => report("on") })).rejects.toThrow(/between 1 and 1440/);
  });

  it("summarizes a tick in one line", () => {
    expect(summarizeTick({ gate: "on", reason: null, projects: [{ project: "ppn", polled: [], started: { taskId: "t", attemptId: "a", persona: "iris" }, skipped: null }], batch: { id: "b", createdAt: "", cardIds: [], headline: "Arcadia: 1 done" } }))
      .toBe('on; ppn: started iris; digest "Arcadia: 1 done"');
  });
});

describe("a failing digest ping", () => {
  it("never fails the tick or loses the committed batch", async () => {
    const state = tempDir();
    const repo = tempDir();
    const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => new Date("2026-12-10T12:00:00Z"));
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: repo, settings: { maxStartsPerDay: 10 } });
    api.setEnabled(true);
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    api.addTask("ppn", { planId: plan.id, title: "T", acceptance: ["works"] });
    api.setPlanStatus("ppn", plan.id, "approved");
    const launcher = {
      name: "fail",
      start: async () => ({ id: "w1" }),
      poll: async () => ({ kind: "failed" as const, summary: "broke", retryable: false })
    };
    let calls = 0;
    const notify = async () => { calls += 1; throw new Error("hourly cap reached"); };
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }), notify };
    await api.tick(deps);
    const report = await api.tick(deps);
    expect(calls).toBe(1);
    expect(report.batch).not.toBeNull();
    expect(api.store.readCards().batches).toHaveLength(1);
  });
});
