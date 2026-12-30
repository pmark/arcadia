import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import type { TickDeps } from "../../../src/loop/tick.ts";
import { App } from "../src/App.tsx";
import { SourceProvider } from "../src/client/data.tsx";
import { createHttpSource } from "../src/client/http.ts";
import { whenWords } from "../src/views/protectedFocus.ts";
import { operatorAppHandler } from "./host.ts";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

const options = [
  { id: "keep", label: "Keep the review slot", consequence: "The release goes to review on Monday." },
  { id: "drop", label: "Give up the slot", consequence: "The release waits a week." }
];

/** Isolated host records for two of the operator's own kind of Projects, read through the real loop. */
function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-decision-break-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = new Date(2026, 11, 28, 14);
  vi.useFakeTimers({ toFake: ["Date"], now });
  const restart = () => new LoopApi(dir, { ARCADIA_LOOP: "1" }, () => now);
  const api = restart();
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir, settings: { maxConcurrent: 4 } });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir, settings: { maxConcurrent: 4 } });
  api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "MO-1", project: "midi", kind: "you", title: "Write the release notes",
      instructions: ["Compare the release notes with the signed build"] },
    { code: "MO-2", project: "midi", kind: "agent", title: "Review slot", consequenceAt: new Date(2026, 11, 29, 17).toISOString(), waitingCost: "The Monday review slot goes to another app." },
    { code: "NT-1", project: "trek", kind: "agent", title: "Puzzle scope" },
    { code: "NT-2", project: "trek", kind: "agent", title: "Hint wording" }
  ] });
  const ask = (slug: string, code: string, title: string, body: string) => {
    const plan = api.addPlan(slug, { title: `Plan ${code}`, outcome: "Verified" });
    const task = api.addTask(slug, { planId: plan.id, title, acceptance: ["Verified"] });
    api.setPlanStatus(slug, plan.id, "approved");
    const card = api.store.updateCards((file) => raiseCard(file, { project: slug, taskId: task.id, kind: "needs-you", title,
      questionKey: code, body, links: [], options, recommended: "keep" }, now)).card;
    api.store.updateProject(slug, (project) => Object.assign(project.tasks.find((t) => t.id === task.id)!,
      { status: "needs-you" as const, boardCode: code, openCardId: card.id }), now);
    return card;
  };
  return { api, restart, dir, ask, advance: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); vi.setSystemTime(now); } };
}

// The installed app's handler and HTTP client, with an in-process transport (as in dailyGoal.test.tsx).
function connect(h: ReturnType<typeof host>) {
  const handle = operatorAppHandler({ source: createLoopSource(h.restart(), { conversationsDir: join(h.dir, "conversations") }) });
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => new Promise<Response>((resolve) => {
    const url = new URL(input, window.location.href);
    const headers = Object.fromEntries(new Headers(init?.headers));
    const body = typeof init?.body === "string" ? [Buffer.from(init.body)] : [];
    const req = Object.assign(Readable.from(body), {
      method: init?.method ?? "GET", url: url.pathname + url.search,
      headers: { ...headers, host: url.host, origin: url.origin },
    }) as unknown as IncomingMessage;
    const responseHeaders = new Headers();
    const res = {
      req,
      statusCode: 200,
      setHeader: (key: string, value: string) => responseHeaders.set(key, value),
      removeHeader: (key: string) => responseHeaders.delete(key),
      end(text?: string) { resolve(new Response(text ?? null, { status: this.statusCode, headers: responseHeaders })); },
    };
    handle(req, res as unknown as ServerResponse);
  }));
  return createHttpSource();
}

async function openApp(h: ReturnType<typeof host>, path = "#/focus", holdLastLook?: Promise<void>) {
  window.history.replaceState(null, "", "/" + path);
  const source = connect(h);
  if (holdLastLook) {
    // The host reads at once and its answer arrives late, as on a slow connection.
    const plain = globalThis.fetch as (input: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const answer = await plain(input, init);
      if (input.includes("/last-look") && (init?.method ?? "GET") === "GET") await holdLastLook;
      return answer;
    });
  }
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const close = () => { act(() => root.unmount()); node.remove(); };
  cleanups.push(close);
  await act(async () => root.render(<SourceProvider source={source} overHttp><App /></SourceProvider>));
  const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  await settle();
  const button = (label: string, within: ParentNode = node) => [...within.querySelectorAll("button")].find((entry) => entry.textContent === label);
  const click = async (label: string, within?: ParentNode) => {
    expect(button(label, within), label).toBeDefined();
    await act(async () => button(label, within)!.click());
    await settle();
  };
  const section = (title: string) => node.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
  return { node, button, click, section, source, close };
}

it("offers the decisions that waited, across projects, when the operator ends a focus in the installed app", async () => {
  const h = host();
  const { period } = h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 45, title: "" });
  h.advance(5);
  const slot = h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready for the store's Monday review.");
  const scope = h.ask("trek", "NT-1", "Cut the puzzle scope?", "Two puzzle packs would fit before the holiday.");
  const hint = h.ask("trek", "NT-2", "Change the hint wording?", "Players stall on level 4.");
  h.advance(30);

  const app = await openApp(h);
  await app.click("End focus");
  expect(app.node.querySelector("h1")?.textContent).toBe("Back from focus");
  expect(app.node.textContent).toContain("3 decisions for this break");
  const first = app.section("Keep the review slot?")!;
  expect(first.textContent).toContain("MIDI Opener");
  expect(first.textContent).toContain("RecommendedKeep the review slot · The release goes to review on Monday.");
  expect(first.textContent).toContain("WhyThe beta build is ready for the store's Monday review.");
  expect(first.querySelector("dd time")?.getAttribute("dateTime")).toBe(new Date(2026, 11, 29, 17).toISOString());
  expect(first.textContent).toContain("Cost of waitingThe Monday review slot goes to another app.");
  const second = app.section("Cut the puzzle scope?")!;
  expect(second.textContent).toContain("Number Trek");
  expect(second.textContent).toContain("DeadlineNo deadline recorded.");
  expect(second.textContent).toContain("Cost of waitingNo cost of waiting recorded.");

  // One answered on its own card, one put off, one left open.
  await app.source.answerCard(slot.id, { optionId: "keep" });
  await app.click("Put off two hours", second);
  expect(app.section("Put off")?.textContent).toContain("Cut the puzzle scope? · Number Trek · Returns");
  const cards = new Map(h.restart().listCards().map((card) => [card.id, card]));
  expect(cards.get(slot.id)?.answer).toMatchObject({ optionId: "keep", by: "operator" });
  expect(cards.get(scope.id)?.answer).toBeNull();
  expect(cards.get(hint.id)?.answer).toBeNull();
  // Shown at the break means delivered: no digest pings them later.
  for (const id of [slot.id, scope.id, hint.id]) expect(cards.get(id)?.batchId).toBe("decision-break");
  expect(h.restart().decisionBreak()).toMatchObject({ current: { key: `focus-ended:${period.since}` }, putOff: [{ cardId: scope.id }], decisions: [{ cardId: hint.id }] });
});

it("folds the decisions behind today's goal met and offers them at the return from off duty without asking twice", async () => {
  const h = host();
  const slot = h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");
  const { day } = h.api.dailyGoal();
  h.api.changeDailyGoal({ day, action: "set", title: "Ship the beta" });
  h.api.changeDailyGoal({ day, action: "meet" });

  const rest = await openApp(h);
  expect(rest.node.querySelector("h1")?.textContent).toBe("Today's goal is met");
  expect(rest.node.textContent).toContain("1 decision waited for this break");
  // Nothing is offered or marked until the operator chooses to look.
  expect(h.restart().listCards().find(({ id }) => id === slot.id)?.batchId).toBeNull();
  await rest.click("Look at them now");
  expect(rest.section("Keep the review slot?")?.textContent).toContain("Cost of waitingThe Monday review slot goes to another app.");
  expect(h.restart().decisionBreak().current).toMatchObject({ key: `goal-met:${day}`, reason: "goal-met" });
  await rest.click("See more work today");

  h.restart().changeOffDuty({ returnAt: new Date(2026, 11, 28, 16).toISOString(), exceptions: [] });
  h.advance(150);
  const back = await openApp(h);
  expect(back.node.querySelector("h1")?.textContent).toBe("While you were off duty");
  expect(back.node.textContent).toContain("No decisions for this break");
  expect(back.node.textContent).toContain("1 still open, asked before, not asked again");
});

it("keeps a protected step through off duty and returns to its exact next action from the host", async () => {
  const h = host();
  const { period } = h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 45, title: "" });
  const evening = await openApp(h);
  const kept = localStorage.getItem("arcadia.focus.record");
  expect(kept).toContain("Compare the release notes with the signed build");
  await evening.click("Off duty");
  await evening.click("Go off duty");
  expect(evening.node.querySelector("h1")?.textContent).toBe("You're off duty");
  expect(h.restart().protectedFocus()?.period).toEqual(period);
  expect(localStorage.getItem("arcadia.focus.record")).toBe(kept);
  evening.close();
  localStorage.clear();

  h.advance(19 * 60);
  const morning = await openApp(h);
  expect(morning.node.querySelector("h1")?.textContent).toBe("While you were off duty");
  await morning.click("Back to work");
  expect(morning.node.querySelector("h1")?.textContent).toBe("Write the release notes");
  expect(morning.node.querySelector("[aria-labelledby='pick-up-title'] strong")?.textContent)
    .toBe("Instruction 1: Compare the release notes with the signed build");
  // This browser kept nothing, but the host kept the evening's look: it compares with that.
  const pickUp = morning.node.querySelector("[aria-labelledby='pick-up-title']")?.textContent;
  expect(pickUp).toContain(`You were last here ${whenWords(new Date(2026, 11, 28, 14).toISOString())}`);
  expect(pickUp).toContain("What changed since · nothing recorded");
});

it("opens one off-duty catch-up over HTTP even when the watch gets to the return first", async () => {
  const h = host();
  const notify = vi.fn<NonNullable<TickDeps["notify"]>>(() => true);
  const watch = { notify, provider: "test", launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null } };
  const sent = h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");
  await h.api.pollWorkers(watch);
  h.api.changeOffDuty({ returnAt: new Date(Date.now() + 30 * 60_000).toISOString(), exceptions: [] });
  const waiting = h.ask("trek", "NT-1", "Cut the puzzle scope?", "Two packs would fit.");
  h.advance(30);
  await h.restart().pollWorkers(watch);
  expect(notify.mock.calls.flatMap(([, cards]) => cards.map(({ id }) => id))).toEqual([sent.id]);

  const back = await openApp(h);
  expect(back.node.querySelector("h1")?.textContent).toBe("While you were off duty");
  expect(back.section("Cut the puzzle scope?")).not.toBeNull();
  expect(back.section("Keep the review slot?")).toBeNull();
  expect(back.node.textContent).toContain("1 still open, asked before, not asked again");
  await back.click("Back to work");
  back.close();
  await h.restart().pollWorkers(watch);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(h.restart().listCards().find(({ id }) => id === waiting.id)?.batchId).toBe("decision-break");
  const reopened = await openApp(h);
  expect(reopened.node.querySelector("h1")?.textContent).not.toBe("While you were off duty");
});

it("offers the ordinary step's working record on a fresh app after closing without an end press", async () => {
  const h = host();
  const evening = await openApp(h, "#/board/MO-1");
  expect(evening.node.querySelector("#step-title")?.textContent).toBe("Write the release notes");
  expect(localStorage.getItem("arcadia.focus.record.ordinary")).toContain("Compare the release notes with the signed build");
  expect(localStorage.getItem("arcadia.focus.record")).toBeNull();
  expect(h.restart().protectedFocus()).toBeNull();
  evening.close();
  localStorage.clear();

  h.advance(19 * 60);
  const morning = await openApp(h);
  const resume = [...morning.node.querySelectorAll("a")].find((link) => link.textContent === "Resume Write the release notes");
  expect(resume?.getAttribute("href")).toBe("#/focus/MO-1");
  morning.close();
  const step = await openApp(h, resume!.hash);
  // A fresh browser, 19 hours on: the host's look from the evening makes it a return.
  expect(step.node.querySelector("[aria-labelledby='pick-up-title'] strong")?.textContent)
    .toBe("Instruction 1: Compare the release notes with the signed build");
  expect(step.node.querySelector("[aria-labelledby='pick-up-title']")?.textContent)
    .toContain(`You were last here ${whenWords(new Date(2026, 11, 28, 14).toISOString())}`);
  expect(h.restart().protectedFocus()).toBeNull();
});

it("offers what waited, folded, on the return to a protected step, and doesn't ask it again when the focus ends", async () => {
  const h = host();
  h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 120, title: "" });
  const first = await openApp(h);
  expect(first.node.querySelector("h1")?.textContent).toBe("Write the release notes");
  first.close();
  h.advance(20);
  const slot = h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");

  const back = await openApp(h);
  expect(back.node.textContent).toContain("Pick up here");
  expect(back.node.querySelector("h1")?.textContent).toBe("Write the release notes");
  expect(back.node.textContent).toContain("1 decision waited for this break");
  expect(back.node.textContent).toContain("They can wait until you end this focus.");
  expect(back.section("Keep the review slot?")).toBeNull();
  // Nothing is offered or marked until the operator chooses to look.
  expect(h.restart().listCards().find(({ id }) => id === slot.id)?.batchId).toBeNull();
  await back.click("Look at them now");
  expect(back.section("Keep the review slot?")?.textContent).toContain("Cost of waitingThe Monday review slot goes to another app.");
  back.close();

  // Reopening the same return is the same break, and leaving the decision open answered nothing.
  h.advance(1);
  const late = h.ask("trek", "NT-1", "Cut the puzzle scope?", "Two packs would fit.");
  const again = await openApp(h);
  await again.click("Look at them now");
  expect(again.section("Cut the puzzle scope?")).toBeNull();
  expect(h.restart().store.readCards().decisionBreak?.offered).toHaveLength(1);
  expect(h.restart().listCards().find(({ id }) => id === slot.id)).toMatchObject({ answer: null, batchId: "decision-break" });
  await again.click("Back on it");
  expect(again.node.textContent).not.toContain("for this break");
  await again.click("End focus");
  expect(again.node.textContent).toContain("1 decision for this break");
  expect(h.restart().decisionBreak().decisions.map(({ cardId }) => cardId)).toEqual([late.id]);
  expect(again.node.textContent).toContain("1 still open, asked before, not asked again");
});

it("shows nothing about decisions on a return to a protected step when another break already offered them", async () => {
  const h = host();
  h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");
  h.restart().changeDecisionBreak({ offer: "focus-ended", key: "focus-ended:earlier" });
  h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 120, title: "" });
  (await openApp(h)).close();
  h.advance(20);
  const back = await openApp(h);
  expect(back.node.textContent).toContain("Pick up here");
  expect(back.node.textContent).not.toContain("for this break");
});

it("counts coming back to a page left open as a return, and offers only what no break has asked yet", async () => {
  const h = host();
  h.ask("trek", "NT-1", "Cut the puzzle scope?", "Two packs would fit.");
  h.restart().changeDecisionBreak({ offer: "focus-ended", key: "focus-ended:earlier" });
  h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 120, title: "" });
  const app = await openApp(h);
  const show = async (state: "hidden" | "visible") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  cleanups.push(() => { delete (document as { visibilityState?: string }).visibilityState; });
  // The last snapshot is already almost a minute old when the device goes away.
  h.advance(0.9);
  await show("hidden");
  h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");
  h.advance(14.9);
  await show("visible");
  expect(app.node.textContent).not.toContain("Pick up here");
  expect(app.button("Look at them now")).toBeUndefined();
  await show("hidden");
  const hint = h.ask("trek", "NT-2", "Change the hint wording?", "Players stall on level 4.");
  h.advance(15);
  await show("visible");
  expect(app.node.textContent).toContain("Pick up here");
  expect(app.node.textContent).toContain("2 decisions waited for this break");
  expect(app.section("Keep the review slot?")).toBeNull();
  expect(app.section("Change the hint wording?")).toBeNull();
  expect(h.restart().store.readCards().decisionBreak?.offered).toHaveLength(1);
  await app.click("Look at them now");
  expect(app.section("Keep the review slot?")).not.toBeNull();
  expect(app.section("Change the hint wording?")).not.toBeNull();
  expect(app.section("Cut the puzzle scope?")).toBeNull();
  expect(h.restart().store.readCards().decisionBreak?.offered.filter(({ cardId }) => cardId === hint.id)).toHaveLength(1);
  expect(h.restart().protectedFocus()?.period).toMatchObject({ id: "MO-1" });
});

describe("what you last saw follows you between devices (F07)", () => {
  const KEY = "arcadia.focus.record";
  const MO1 = { kind: "step" as const, id: "MO-1", project: "midi" };
  const at = (hour: number, minute = 0) => new Date(2026, 11, 28, hour, minute).toISOString();
  const show = async (state: "hidden" | "visible") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it("a phone opened after the laptop compares with the laptop's later look, and keeps its own offline snapshot", async () => {
    const h = host();
    cleanups.push(() => { delete (document as { visibilityState?: string }).visibilityState; });
    h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 240, title: "" });
    // The phone looks first, at 2:00 PM, and keeps its own snapshot.
    (await openApp(h)).close();
    const phone = localStorage.getItem(KEY)!;
    expect(JSON.parse(phone).at).toBe(at(14));
    localStorage.clear();

    // The laptop is on the step from 2:05 until it is put away at 3:00.
    h.advance(5);
    const laptop = await openApp(h);
    expect(laptop.node.textContent).not.toContain("Pick up here");
    h.advance(25);
    h.ask("trek", "NT-1", "Cut the puzzle scope?", "Two packs would fit.");
    h.advance(30);
    await show("hidden");
    laptop.close();
    expect(h.restart().lastLook(MO1)?.at).toBe(at(15));
    h.advance(10);
    h.ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");

    // The phone again at 3:30, with only its own 2:00 snapshot on it.
    await show("visible");
    localStorage.clear();
    localStorage.setItem(KEY, phone);
    h.advance(20);
    const later = await openApp(h);
    const pickUp = later.node.querySelector("[aria-labelledby='pick-up-title']")!;
    expect(pickUp.textContent).toContain(`You were last here ${whenWords(at(15))}`);
    const changes = [...pickUp.querySelectorAll("[aria-label='What changed since'] li")].map((li) => li.textContent);
    expect(changes.some((line) => line?.includes("Keep the review slot?"))).toBe(true);
    // What the laptop already saw isn't news on the phone.
    expect(changes.some((line) => line?.includes("Cut the puzzle scope?"))).toBe(false);
    // The phone's offline snapshot stays its own until it is back on the step.
    expect(JSON.parse(localStorage.getItem(KEY)!).at).toBe(at(14));
    await later.click("Back on it");
    expect(JSON.parse(localStorage.getItem(KEY)!).at).toBe(at(15, 30));
    expect(h.restart().lastLook(MO1)?.at).toBe(at(15, 30));
  });

  it("a slow host's later look replaces this device's older one when it arrives, and never undoes Back on it", async () => {
    const h = host();
    h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 240, title: "" });
    (await openApp(h)).close();
    const phone = localStorage.getItem(KEY)!;
    h.advance(20);
    h.api.keepLook({ focus: MO1, at: at(14, 20), seen: [], nextAction: null });
    h.advance(40);

    // The host's answer about the last look waits until it is let go, past the five seconds the phone gives it.
    const slowPhone = async () => {
      localStorage.setItem(KEY, phone);
      let letGo!: () => void;
      const held = new Promise<void>((done) => { letGo = done; });
      const app = await openApp(h, "#/focus", held);
      await act(async () => { await new Promise((r) => setTimeout(r, 5_300)); });
      return { app, letGo: () => act(async () => { letGo(); await new Promise((r) => setTimeout(r, 50)); }) };
    };
    const pickUp = (app: Awaited<ReturnType<typeof openApp>>) => app.node.querySelector("[aria-labelledby='pick-up-title']")?.textContent;

    const first = await slowPhone();
    expect(pickUp(first.app)).toContain(`You were last here ${whenWords(at(14))}`);
    await first.letGo();
    expect(pickUp(first.app)).toContain(`You were last here ${whenWords(at(14, 20))}`);
    first.app.close();

    const second = await slowPhone();
    await second.app.click("Back on it");
    await second.letGo();
    expect(pickUp(second.app)).toBeUndefined();
    second.app.close();
  }, 30_000);

  it("two devices open at once can't move it backwards", async () => {
    const h = host();
    h.api.beginFocus({ kind: "step", project: "midi", id: "MO-1", minutes: 240, title: "" });
    const laptop = await openApp(h);
    expect(h.restart().lastLook(MO1)?.at).toBe(at(14));
    h.advance(10);
    const phone = await openApp(h);
    expect(phone.node.textContent).not.toContain("Pick up here");
    expect(h.restart().lastLook(MO1)?.at).toBe(at(14, 10));

    // The laptop's write from 2:05 arrives late; a device whose clock runs ahead writes 6:00.
    const look = (when: string) => ({ focus: MO1, at: when, seen: [], nextAction: "an older next action" });
    expect((await laptop.source.keepLook!(look(at(14, 5)))).at).toBe(at(14, 10));
    expect((await phone.source.keepLook!(look(at(18)))).at).toBe(at(14, 10));
    expect(h.restart().lastLook(MO1)).toMatchObject({ at: at(14, 10), nextAction: "Instruction 1: Compare the release notes with the signed build" });
    await expect(phone.source.keepLook!({ ...look(at(14, 20)), focus: { ...MO1, kind: "card" } } as never)).rejects.toThrow(/which step/);
    laptop.close();
    phone.close();

    // The next morning a fresh browser compares with the later of the two.
    localStorage.clear();
    h.advance(18 * 60);
    const morning = await openApp(h);
    expect(morning.node.querySelector("[aria-labelledby='pick-up-title']")?.textContent).toContain(`You were last here ${whenWords(at(14, 10))}`);
  });
});
