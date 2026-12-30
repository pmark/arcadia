import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { SCHEDULE_QUESTION } from "../../../src/loop/recurringTime.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { createCoordinatorChat } from "./coordinator.ts";
import { ConversationStore, createLoopSource } from "./loopSource.ts";
import { endedAttempts } from "./taskReports.ts";

it("shows actual results in the conversation and brief, keeping empty runs out of both", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-results-"));
  try {
    let at = new Date("2026-12-28T16:00Z");
    const now = () => at;
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, now);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    api.captureSchedule("shop", "1", "Daily, check the listing");
    api.setEnabled(true);
    const source = createLoopSource(api, { now, conversationsDir: join(dir, "conversations") });
    const run = async (date: string, summary: string, failed = false) => {
      at = new Date(`${date}T18:00Z`);
      const deps = { provider: "claude", quietNow: () => false, spendCheck: () => ({ ok: true as const }), launcher: {
        name: "test", start: async () => ({ id: "test" }), poll: async () => failed
          ? { kind: "failed" as const, summary, retryable: true } : { kind: "done" as const, summary }
      } };
      await api.pollWorkers(deps);
      await api.pollWorkers(deps);
      return source.brief!();
    };
    const quiet = await run("2026-12-28", "No change.");
    expect(quiet.merged).toEqual([]);
    expect(quiet.spoken).not.toMatch(/No change|listing/i);
    expect(await source.conversation("shop")).toEqual([]);
    expect((await source.portfolio()).projects[0].recentTasks).toEqual([]);
    const changed = await run("2026-12-29", "A new review appeared.");
    expect(changed.spoken).toContain("A new review appeared");
    expect(changed.lines.join(" ")).toContain("A new review appeared");
    const [card] = await source.cards({ project: "shop" });
    expect(card.body).toContain("A new review appeared");
    expect((await source.conversation("shop"))[0].parts).toContainEqual({ kind: "card", cardId: card.id });
    for (const day of ["2026-12-30", "2026-12-31", "2027-01-01"]) {
      expect((await run(day, "Store offline", true)).spoken).toContain("Store offline");
    }
    const messages = await source.conversation("shop");
    expect(messages).toHaveLength(4);
    expect(messages[1].parts[0]).toMatchObject({ kind: "text", text: expect.stringContaining("Store offline") });
    const asks = (await source.cards({ project: "shop" })).filter((c) => c.kind === "needs-you");
    expect(asks).toHaveLength(1);
    expect(messages[3].parts[0]).toEqual({ kind: "card", cardId: asks[0].id });
    const [job] = api.scheduledWork();
    await ROUTES.changeSchedule.call(source, { slug: "shop", id: job.id }, new URLSearchParams(), { action: "resume", revision: job.revision });
    expect(api.store.readCards().cards.find((c) => c.id === asks[0].id)?.answer?.by).toBe("arcadia");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("schedules from the actual conversation turn, clarifies once, and lists and stops from host records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-chat-schedule-"));
  try {
    let at = new Date("2026-12-28T16:00Z");
    const now = () => at;
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, now);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
    const conversationsDir = join(dir, "conversations");
    const source = createLoopSource(api, { conversationsDir });
    const log = new ConversationStore(conversationsDir);
    const modelTurns: string[] = [];
    const chat = createCoordinatorChat({
      source, log, now,
      runtime: {
        async *turn({ text }) {
          modelTurns.push(text);
          yield { kind: "done", text: "Model reply" };
        }
      }
    });
    const turn = async (slug: string, text: string) => {
      let wire = "";
      const res = Object.assign(new EventEmitter(), {
        writableEnded: false, writableFinished: false, setHeader() {}, flushHeaders() {},
        write(chunk: string) { wire += chunk; return true; }, end() { res.writableEnded = res.writableFinished = true; }
      });
      await chat.stream(slug, text, {} as IncomingMessage, res as unknown as ServerResponse);
      expect(res.writableEnded).toBe(true);
      return wire;
    };
    const ordinary = [
      "Every test in CI fails", "Daily builds are failing", "Weekly reports are missing", "Repeat the last answer",
      "Every Monday we meet", "Every day the build fails", "Every week this happens",
      "Remind me what we decided", "Please remind me of the plan", "Remind me, why did we switch?"
    ];
    for (const words of ordinary) {
      expect(await turn("shop", words), words).toContain("Model reply");
    }
    expect(await ROUTES.scheduledWork.call(source)).toEqual([]);
    expect(await turn("shop", "Every Monday, check the App Store listing")).toContain("9:00 AM PST");
    expect(await turn("studio", "remind me later")).toContain(SCHEDULE_QUESTION);
    expect(await ROUTES.scheduledWork.call(source)).toHaveLength(1);
    expect(await turn("studio", "Friday at 4 pm")).toContain("4:00 PM PST");
    expect(modelTurns).toEqual(ordinary);
    const rows = await ROUTES.scheduledWork.call(source);
    expect(rows).toEqual([expect.objectContaining({ project: "shop", cadence: "weekly" }), expect.objectContaining({ project: "studio", reminder: true })]);
    api.setEnabled(true);
    at = new Date("2026-12-28T18:00Z");
    const deps = { provider: "claude", quietNow: () => false, spendCheck: () => ({ ok: true as const }), launcher: {
      name: "test worker", start: async () => ({ id: "test-worker" }), poll: async () => ({ kind: "done" as const, summary: "No change." })
    } };
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    const project = await source.project("shop");
    expect(project.tasks[0]?.status).toBe("done");
    expect(project.plans[0]?.closeout).toBeUndefined();
    expect(endedAttempts(project)).toEqual([]);
    expect(await source.cards({ project: "shop" })).toEqual([]);
    // A save that fails is answered in the same reply, never left hanging, and the model isn't asked.
    const save = source.captureSchedule?.bind(source);
    source.captureSchedule = () => { throw new Error("disk full"); };
    expect(await turn("shop", "Every Tuesday, check the builds")).toContain("the schedule wasn't saved (disk full)");
    source.captureSchedule = save;
    expect(modelTurns).toEqual(ordinary);
    const [job] = rows;
    await ROUTES.stopSchedule.call(source, { slug: job.project, id: job.id });
    expect(new LoopApi(dir, {}, now).scheduledWork()[0]).toMatchObject({ stopped: true, nextAt: null });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
