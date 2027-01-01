import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { REMINDER_SUBJECT_QUESTION, SCHEDULE_QUESTION } from "../../../src/loop/recurringTime.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { createCoordinatorChat } from "./coordinator.ts";
import { ConversationStore, createLoopSource } from "./loopSource.ts";
import { endedAttempts } from "./taskReports.ts";
import { threadsFile } from "./threads.ts";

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
    // The time is known now; a reminder with no subject asks what about instead of saving "Reminder".
    expect(await turn("studio", "Friday at 4 pm")).toContain(REMINDER_SUBJECT_QUESTION);
    expect(await ROUTES.scheduledWork.call(source)).toHaveLength(1);
    expect(await turn("studio", "review the launch notes")).toContain("4:00 PM PST");
    expect(modelTurns).toEqual(ordinary);
    const rows = await ROUTES.scheduledWork.call(source);
    expect(rows).toEqual([expect.objectContaining({ project: "shop", cadence: "weekly" }), expect.objectContaining({ project: "studio", reminder: true, title: "review the launch notes" })]);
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

it("saves a reminder said inside a longer message through the same path, and Rowan still takes the other asks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-chat-inside-"));
  try {
    const at = new Date("2026-12-28T16:00Z");
    const now = () => at;
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, now);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    const conversationsDir = join(dir, "conversations");
    const source = createLoopSource(api, { conversationsDir, threadsFile: threadsFile(dir) });
    const log = new ConversationStore(conversationsDir);
    const modelTurns: { text: string; context: string[]; scheduled?: string[] }[] = [];
    const chat = createCoordinatorChat({
      source, log, now,
      actions: (turn) => [{ name: "probe", description: "", params: {}, run: async () => JSON.stringify(turn.scheduled ?? []) }],
      runtime: {
        async *turn(input) {
          const probe = input.actions?.[0];
          const scheduled = probe ? JSON.parse(await probe.run({})) as string[] : undefined;
          modelTurns.push({ text: input.text, context: [...input.context], scheduled });
          yield { kind: "done", text: probe ? "Started the --shout flag task. greet.test.js has 12 lines." : "Here's my reply." };
        }
      }
    });
    const turn = async (text: string) => {
      let wire = "";
      const res = Object.assign(new EventEmitter(), {
        writableEnded: false, writableFinished: false, setHeader() {}, flushHeaders() {},
        write(chunk: string) { wire += chunk; return true; }, end() { res.writableEnded = res.writableFinished = true; }
      });
      await chat.stream("shop", text, {} as IncomingMessage, res as unknown as ServerResponse);
      return wire;
    };
    const three = "Three things: 1) add a --shout flag to greet.js that prints the greeting in capitals, 2) how many lines is greet.test.js? 3) remind me Friday at 3 pm to review the release notes.";
    await turn(three);
    // Saved through captureSchedule, as when said alone.
    expect(api.scheduledWork()).toEqual([expect.objectContaining({ project: "shop", reminder: true, title: "review the release notes", cadence: "once", nextAt: "2027-01-01T23:00:00.000Z" })]);
    // Rowan still got the whole message, knowing the reminder is taken; its verbs know too.
    expect(modelTurns).toHaveLength(1);
    expect(modelTurns[0].text).toContain("--shout");
    expect(modelTurns[0].context.join("\n")).toMatch(/already took the reminder[\s\S]*say you can't do reminders/);
    expect(modelTurns[0].scheduled).toEqual([expect.stringContaining("review the release notes")]);
    // The reply reads back what was saved, with its next time, then Rowan's answer to the other asks.
    const reply = (await source.conversation("shop")).at(-1)!;
    const words = reply.parts.find((part) => part.kind === "text")!;
    expect(words).toMatchObject({ text: expect.stringMatching(/^Saved a reminder for “review the release notes”\. Next: Friday, Jan 1, 2027, 3:00 PM PST[\s\S]*\n\nStarted the --shout flag task/) });
    // The same message again saves nothing new.
    await turn(three);
    expect(api.scheduledWork()).toHaveLength(1);
    expect((await source.conversation("shop")).at(-1)!.parts[0]).toMatchObject({ text: expect.stringMatching(/^Already saved a reminder/) });
    // A subject-less reminder inside a message asks what about; the answer saves it.
    await turn("Check the build. Remind me Wednesday at 10 am.");
    expect((await source.conversation("shop")).at(-1)!.parts[0]).toMatchObject({ text: expect.stringContaining(REMINDER_SUBJECT_QUESTION) });
    expect(api.scheduledWork()).toHaveLength(1);
    expect(await turn("renew the domain")).toContain("Wednesday, Dec 30, 2026, 10:00 AM PST");
    expect(api.scheduledWork().map((job) => job.title)).toEqual(["review the release notes", "renew the domain"]);
    expect(modelTurns).toHaveLength(3);
    // Ordinary words start nothing.
    await turn("Every Monday we meet. Can you fix the build?");
    expect(api.scheduledWork()).toHaveLength(2);
    expect(modelTurns).toHaveLength(4);
    expect(await turn("Tomorrow at 9am, remind me to review the drafts.")).toContain("Saved a reminder for");
    expect(api.scheduledWork()).toContainEqual(expect.objectContaining({ title: "review the drafts", reminder: true, nextAt: "2026-12-29T17:00:00.000Z" }));
    expect(modelTurns).toHaveLength(4);

    for (const [context, reminder, offersStart] of [
      ["Someday maybe add dark mode", "call Bob", true],
      ["The dashboard is blank", "send the mockup", false]
    ]) {
      await turn(`${context}. Also remind me Friday at 4pm to ${reminder}.`);
      expect(api.scheduledWork()).toContainEqual(expect.objectContaining({ title: reminder, reminder: true, nextAt: "2027-01-02T00:00:00.000Z" }));
      expect(modelTurns.at(-1)?.scheduled).toBeUndefined();
      const mixedReply = (await source.conversation("shop")).at(-1)!;
      expect(mixedReply.parts[0]).toMatchObject({ text: expect.stringContaining(`Saved a reminder for “${reminder}”`) });
      expect(mixedReply.parts.some((part) => part.kind === "start-idea")).toBe(offersStart);
    }
    expect(api.getProject("shop")).toMatchObject({ tasks: [], plans: [] });
    expect(await turn("Tomorrow at 3pm, remind me.")).toContain(REMINDER_SUBJECT_QUESTION);
    expect(modelTurns).toHaveLength(6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
