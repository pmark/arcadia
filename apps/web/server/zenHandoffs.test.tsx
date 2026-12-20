/**
 * Resume the same small batch on phone and desk (Zen launchpad plan, step
 * zen-handoffs, REQ-04): the app in jsdom over the real host's records. Each
 * "device" is its own app over its own source on the same state folder, so
 * nothing is shared but the host's files.
 */
import "../src/a11y/dom.ts";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { SourceProvider, useBump } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { lastLooked, resetLookedForTests } from "../src/client/zen.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import { Focus } from "../src/views/Focus.tsx";
import { BriefView } from "../src/views/Brief.tsx";
import { Zen } from "../src/views/Zen.tsx";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  cleanups.splice(0).reverse().forEach((clean) => clean());
  sessionStorage.clear();
  localStorage.clear();
  resetLookedForTests();
  window.location.hash = "";
});

const INSTRUCTIONS = [
  { text: "Connect the MIDI keyboard cable", materials: ["MIDI keyboard", "USB cable"], minutes: 2, check: "The keyboard powers on", undo: "Disconnect the cable" },
  { text: "Select the verified input", materials: ["MIDI Opener"], minutes: 3, check: "The input appears", undo: "Restore the previous input" },
  { text: "Listen to one test note", materials: ["Headphones"], minutes: 1, check: "The test note sounds", undo: "Stop playback" }
];

function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-zen-handoffs-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const at = new Date("2026-12-19T12:00:00.000Z");
  const open = () => new LoopApi(dir, {}, () => at);
  const api = open();
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  api.importBoard({
    title: "Focus",
    asOf: at.toISOString(),
    projects: [{ slug: "midi", title: "MIDI Opener", goal: "Verify an input", stand: [] }],
    steps: [
      { code: "INPUT", project: "midi", group: "Now", kind: "you", title: "Check the MIDI input", detail: "Verify the input before the sound check", instructions: INSTRUCTIONS },
      { code: "NOTES", project: "midi", group: "Now", kind: "you", title: "Write the release notes", detail: "Two lines", instructions: ["Write them"] }
    ]
  });
  api.store.updateCards((file) => raiseCard(file, {
    kind: "needs-you", project: "midi", taskId: null, questionKey: "sound", title: "Keep the new sound?", body: "Listen first.",
    options: [{ id: "yes", label: "Keep it", consequence: "Ship it" }, { id: "no", label: "Change it", consequence: "Pick another" }]
  }, at));
  const visitsFile = join(dir, "operator-visits.json");
  const source = () => createLoopSource(open(), { conversationsDir: join(dir, "conversations"), visitsFile, now: () => at });
  return { dir, open, source, visitsFile, board: () => readFileSync(join(dir, "board.json"), "utf8"), cards: () => open().listCards({ open: false }) };
}

/** One device: its own app over its own source, with every write it sends counted. */
async function device(source: OperatorSource, node: ReactNode) {
  const writes: string[] = [];
  for (const verb of ["seen", "markStep", "answerCard", "startTask", "resumeTask", "launchStep"] as const) {
    const real = (source as unknown as Record<string, unknown>)[verb];
    if (typeof real !== "function") continue;
    (source as unknown as Record<string, unknown>)[verb] = (...args: unknown[]) => {
      writes.push(`${verb} ${JSON.stringify(args)}`);
      return (real as (...a: unknown[]) => unknown).apply(source, args);
    };
  }
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const close = () => {
    act(() => root.unmount());
    el.remove();
  };
  cleanups.push(close);
  const Refresh = () => {
    const bump = useBump();
    return <button type="button" className="test-refresh" onClick={bump}>Refresh test client</button>;
  };
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Refresh />{node}</TalkProvider></SourceProvider>));
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
  const sheet = () => el.querySelector<HTMLElement>("[role=dialog]");
  const press = async (label: string | RegExp, where: ParentNode = sheet() ?? el) => {
    const button = [...where.querySelectorAll<HTMLElement>("button, a")].find((b) =>
      typeof label === "string" ? b.textContent?.trim() === label || b.getAttribute("aria-label") === label : label.test(b.textContent ?? ""));
    expect(button, String(label)).toBeDefined();
    await act(async () => button!.click());
    for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
  };
  /** A board re-read, as the poll or another device's "changed" event brings. */
  const refresh = async () => {
    await act(async () => el.querySelector<HTMLButtonElement>(".test-refresh")!.click());
    for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
  };
  return { el, sheet, press, refresh, writes, close };
}

describe("the phone checklist", () => {
  it("shows one instruction with its materials, check, time, owner and undo, and resumes on the desk at part two", async () => {
    const h = host();
    const phone = await device(h.source(), <Focus step="INPUT" />);
    const text = phone.sheet()!.textContent ?? "";
    expect(text).toContain("Connect the MIDI keyboard cable");
    expect(text).toContain("You'll need: MIDI keyboard, USB cable");
    expect(text).toContain("It worked if: The keyboard powers on");
    expect(text).toContain("To undo: Disconnect the cable");
    expect(text).toContain("(about 2 min)");
    expect(text).toContain("Owner: you");
    expect(text).toContain("Part 1 of 3");
    // One instruction at a time: the later parts are only their numbers.
    expect(text).not.toContain("Select the verified input");
    expect(text).not.toContain("Listen to one test note");

    await phone.press(/^Done, next part/);
    expect(phone.writes).toEqual([expect.stringMatching(/^markStep \["INPUT",\{"tick":\{"index":0,"checked":true\}/)]);
    phone.close();

    // The desk opens the same step: at part two, part one saved; one checklist, from the host.
    const desk = await device(h.source(), <Focus step="INPUT" />);
    const deskText = desk.sheet()!.textContent ?? "";
    expect(deskText).toContain("Part 2 of 3");
    expect(deskText).toContain("Select the verified input");
    expect(deskText).toContain("You'll need: MIDI Opener");
    expect(deskText).not.toContain("Listen to one test note");
    expect(desk.writes).toEqual([]);
    await desk.press(/^Done, next part/);
    expect(h.open().board().steps.find((s) => s.code === "INPUT")!.checked).toEqual([0, 1]);
  });

  it("both open sheets follow each other: after a local save, the other device's check and uncheck show with the first sheet still mounted", async () => {
    const h = host();
    const phone = await device(h.source(), <Focus step="INPUT" />);
    const desk = await device(h.source(), <Focus step="INPUT" />);
    await phone.press(/^Done, next part/);
    expect(phone.sheet()!.textContent).toContain("Part 2 of 3");
    await desk.refresh();
    expect(desk.sheet()!.textContent).toContain("Part 2 of 3");

    // The desk checks part 2; the phone's mounted sheet takes it on its next read.
    await desk.press(/^Done, next part/);
    const tick = (where: { sheet: () => HTMLElement | null }, n: number) => where.sheet()!.querySelector<HTMLElement>(`.tick[aria-label^="Part ${n}:"]`)!;
    tick(phone, 1).focus();
    await phone.refresh();
    expect(phone.sheet()!.textContent).toContain("Part 3 of 3");
    expect(tick(phone, 2).getAttribute("aria-checked")).toBe("true");
    // Focus stays where the operator left it.
    expect(document.activeElement).toBe(tick(phone, 1));

    // The desk unticks part 1 on purpose: the phone shows that too, and the phone's own ticks aren't re-sent.
    await act(async () => tick(desk, 1).click());
    for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
    await phone.refresh();
    expect(tick(phone, 1).getAttribute("aria-checked")).toBe("false");
    expect(phone.sheet()!.textContent).toContain("Part 1 of 3");
    expect(phone.writes).toHaveLength(1);
    expect(h.open().board().steps.find((s) => s.code === "INPUT")!.checked).toEqual([1]);

    // Next on the phone builds on the host's latest row: part 1 again, part 2 kept.
    await phone.press(/^Done, next part/);
    expect(h.open().board().steps.find((s) => s.code === "INPUT")!.checked).toEqual([0, 1]);
    expect(h.open().board().steps.find((s) => s.code === "INPUT")!.doneAt ?? null).toBeNull();
  });

  it("I can't do this now names the part on screen while an older board read arrives after a local save, and its park keeps that progress", async () => {
    const h = host();
    const source = h.source();
    const earlier = structuredClone(await source.board());
    const read = source.board.bind(source);
    let hold = false;
    source.board = () => (hold ? Promise.resolve(structuredClone(earlier)) : read());
    const phone = await device(source, <Focus step="INPUT" />);
    await phone.press(/^Done, next part/);
    // An ordinary read that started before the save lands after it.
    hold = true;
    await phone.refresh();
    expect(phone.sheet()!.textContent).toContain("Part 2 of 3");
    await phone.press("I can't do this now");
    const text = phone.sheet()!.textContent ?? "";
    expect(text).toContain("Not now: part 2");
    expect(text).toContain("Part 1 stays saved; parts 2, 3 wait for you.");
    hold = false;
    await phone.press("After Write the release notes");
    await phone.press(/^Put it off: after write the release notes$/);
    const step = h.open().board().steps.find((s) => s.code === "INPUT")!;
    expect(step.parked?.why).toBe("Can't do part 2 now: Select the verified input");
    expect(step.checked).toEqual([0]);
    expect(step.doneAt ?? null).toBeNull();
  });

  it("I can't do this now: a safe alternative and an explicit way back, then one park that keeps everything", async () => {
    const h = host();
    h.open().markBoardStep("INPUT", { tick: { index: 0, checked: true } });
    const phone = await device(h.source(), <Focus step="INPUT" />);
    await phone.press("I can't do this now");
    const text = phone.sheet()!.textContent ?? "";
    expect(text).toContain("Not now: part 2");
    expect(text).toContain("Part 1 stays saved; parts 2, 3 wait for you. It isn't skipped or done: it comes back when you say.");
    expect(text).toContain("Safe instead: Write the release notes");
    expect(text).not.toMatch(/Someday/);
    // Nothing is written until a way back is chosen.
    const submit = [...phone.sheet()!.querySelectorAll("button")].find((b) => b.textContent === "Choose when it comes back")!;
    expect(submit.disabled).toBe(true);
    expect(phone.writes).toEqual([]);
    await phone.press("After Write the release notes");
    await phone.press(/^Put it off: after write the release notes$/);
    expect(phone.writes).toHaveLength(1);
    const step = h.open().board().steps.find((s) => s.code === "INPUT")!;
    expect(step.parked).toMatchObject({ wake: { kind: "after", step: "NOTES" }, why: "Can't do part 2 now: Select the verified input" });
    expect(step.checked).toEqual([0]);
    expect(step.instructions).toHaveLength(3);
    expect(step.doneAt ?? null).toBeNull();
    expect(step.letGo ?? null).toBeNull();
  });

  it("closing, refreshing and reopening both devices keeps the partly checked instructions, and opening writes nothing", async () => {
    const h = host();
    const phone = await device(h.source(), <Focus step="INPUT" />);
    await phone.press(/^Done, next part/);
    const saved = h.board();
    phone.close();
    for (const name of ["phone again", "desk"]) {
      const again = await device(h.source(), <Focus step="INPUT" />);
      expect(again.sheet()!.textContent, name).toContain("Part 2 of 3");
      expect(again.writes, name).toEqual([]);
      again.close();
    }
    expect(h.board()).toBe(saved);
  });
});

describe("the tick route", () => {
  it("refuses checked and tick together before the source sees either", async () => {
    const { ROUTES } = await import("../src/contract/routes.ts");
    const h = host();
    const source = h.source();
    const calls: unknown[] = [];
    const counted = { ...source, markStep: (...args: unknown[]) => (calls.push(args), source.markStep(...(args as Parameters<OperatorSource["markStep"]>))) } as OperatorSource;
    await expect(Promise.resolve().then(() => ROUTES.markStep.call(counted, { code: "INPUT" }, new URLSearchParams(), { checked: [0], tick: { index: 1, checked: true } }))).rejects.toThrow(/not both/);
    expect(calls).toEqual([]);
  });
});

describe("looking changes nothing", () => {
  it("Focus, Zen and the brief, visible, woken, hovered, scrolled and left past both old seen timers, write no visit, unread cursor, answer or help", async () => {
    const h = host();
    const boardBefore = h.board();
    // Mounted with real timers, then the clock is taken over for the idle stretch.
    const surfaces = [await device(h.source(), <Focus step={null} />), await device(h.source(), <Zen />), await device(h.source(), <BriefView />)];
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"], now: new Date("2026-12-19T12:00:00.000Z") });
    const zenBefore = localStorage.getItem("arcadia.zen.seen");
    for (const ms of [11_000, 301_000, 301_000]) {
      for (const target of [document, window]) {
        Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
        target.dispatchEvent(new Event("visibilitychange"));
        target.dispatchEvent(new Event("focus"));
        target.dispatchEvent(new Event("pageshow"));
        target.dispatchEvent(new Event("scroll"));
      }
      for (const s of surfaces) {
        s.el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        s.el.dispatchEvent(new Event("pointermove", { bubbles: true }));
      }
      await act(async () => void vi.advanceTimersByTime(ms));
    }
    vi.useRealTimers();
    for (const s of surfaces) expect(s.writes).toEqual([]);
    expect(localStorage.getItem("arcadia.zen.seen")).toBe(zenBefore);
    expect(zenBefore).toBeNull();
    expect(existsSync(h.visitsFile)).toBe(false);
    expect(h.board()).toBe(boardBefore);
    expect(h.cards().every((c) => !c.answer)).toBe(true);
  }, 30_000);

  it("Zen's what-finished cutoff reads an older stored value and never writes on render; Got it moves it only through the shown recap", async () => {
    localStorage.setItem("arcadia.zen.seen", "2026-12-19T08:00:00.000Z");
    const h = host();
    const zen = await device(h.source(), <Zen />);
    expect(lastLooked(new Date("2026-12-19T12:00:00.000Z")).toISOString()).toBe("2026-12-19T08:00:00.000Z");
    expect(localStorage.getItem("arcadia.zen.seen")).toBe("2026-12-19T08:00:00.000Z");
    expect(zen.writes).toEqual([]);

    // The explicit Got it on the shown recap acknowledges through its snapshot, on the host and Zen's cutoff alike.
    const focus = await device(h.source(), <Focus step={null} />);
    const shown = await h.source().digest!();
    expect(shown.since).not.toBeNull();
    const recap = () => focus.el.querySelector("section[aria-label='Since you were away']")!;
    await act(async () => recap().querySelector<HTMLButtonElement>(".digest-toggle")!.click());
    // Opening the recap reads it: nothing is written yet.
    expect(focus.writes).toEqual([]);
    await focus.press("Got it", recap());
    expect(focus.writes).toEqual([`seen [{"ack":true,"through":"${shown.at}"}]`]);
    expect(JSON.parse(readFileSync(h.visitsFile, "utf8")).ackedThrough).toBe(shown.at);
    expect(localStorage.getItem("arcadia.zen.seen")).toBe(shown.at);
    // The same document's Zen and voice read the new cutoff at once, without a reload.
    expect(lastLooked(new Date("2026-12-19T12:00:00.000Z")).toISOString()).toBe(shown.at);
    // It answered nothing: the request is still open.
    expect(h.cards().every((c) => !c.answer)).toBe(true);
  });
});
