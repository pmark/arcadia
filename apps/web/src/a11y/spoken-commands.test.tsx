/**
 * Spoken commands over the whole app in jsdom, with the browser's recognition
 * and speech played by fakes: "what needs me", "answer A", "start plan" and
 * "add task" are understood; each change is read back and nothing happens
 * until a spoken yes; "no" or silence cancels it
 * (docs/design/eyes-free-loop/README.md §4 and §5).
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";

/** The browser's recognizer: one turn per press; the test says what it hears, or nothing. */
type Handler = ((e: unknown) => void) | null;
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: Handler = null;
  onerror: Handler = null;
  onend: (() => void) | null = null;
  start() {
    FakeRecognition.last = this;
  }
  stop() {
    setTimeout(() => this.onend?.(), 10);
  }
  abort() {
    setTimeout(() => this.onend?.(), 10);
  }
  hear(words: string) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: words } }] });
    this.stop();
  }
  /** The browser heard no speech: its error, then the end. */
  silence() {
    this.onerror?.({ error: "no-speech" });
    this.stop();
  }
}
const spoken: string[] = [];
class FakeUtterance {
  lang = "";
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
const g = globalThis as Record<string, unknown>;
const w = window as unknown as Record<string, unknown>;
beforeEach(() => {
  spoken.length = 0;
  FakeRecognition.last = null;
  const synth = {
    speaking: false,
    speak: (u: FakeUtterance) => {
      spoken.push(u.text);
      setTimeout(() => u.onend?.(), 0);
    },
    cancel: () => {}
  };
  for (const target of [g, w]) {
    target.webkitSpeechRecognition = FakeRecognition;
    target.speechSynthesis = synth;
    target.SpeechSynthesisUtterance = FakeUtterance;
  }
});

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { YES_WINDOW } = await import("../voice/VoiceProvider.tsx");
const { needsYouNow } = await import("../design/attention.ts");

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  YES_WINDOW.ms = 30_000;
  document.body.innerHTML = "";
  localStorage.clear();
  for (const target of [g, w]) {
    delete target.webkitSpeechRecognition;
    delete target.speechSynthesis;
    delete target.SpeechSynthesisUtterance;
  }
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: () => string, ms = 20_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out. ${what()}`);
    await wait(25);
  }
}

async function mount(source: OperatorSource, hash = "#/p/ppn") {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  // No poll: voice reads the source on demand. A fast poll kept the async act
  // flushing forever once a render took longer than the interval (busy CI).
  await act(async () =>
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(300);
}

/** Alt+V opens the mic for one turn, as push-to-talk does. */
async function press() {
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", altKey: true, bubbles: true, cancelable: true })));
  const rec = FakeRecognition.last;
  expect(rec, "the mic opens on Alt+V").not.toBeNull();
  FakeRecognition.last = null;
  return rec!;
}

/** One spoken turn; resolves once Arcadia has said something new. */
async function talk(words: string | null): Promise<string> {
  const before = spoken.length;
  const rec = await press();
  await act(async () => (words === null ? rec.silence() : rec.hear(words)));
  await until(() => spoken.length > before, () => `Nothing was said after "${words}". Spoken: ${spoken.join(" | ")}`);
  await wait(50);
  return spoken.slice(before).join(" ");
}

const pendingShown = () => document.body.textContent?.includes("Waiting for your yes") ?? false;

describe("spoken commands: read back, then a spoken yes", () => {
  it("'what needs me' is understood and answered at once: it changes nothing, so it asks for no yes", async () => {
    const source = createFixtureSource();
    await mount(source);
    const said = await talk("What needs me?");
    expect(said).toMatch(/^\w+ things? needs? you\. First, in .+?: /);
    expect(said).not.toMatch(/Say yes/);
    expect(pendingShown()).toBe(false);
  }, 60_000);

  it("says the number the header shows, in the summary and in the brief, and nothing put off comes first", async () => {
    const source = createFixtureSource();
    await mount(source, "#/everything");
    const shown = () => Number(document.querySelector(".nav-badge")?.textContent ?? 0);
    const said = (words: string) => Number(/(\d+) things? needs? you\./.exec(words)?.[1]);
    expect(shown()).toBeGreaterThan(1);
    expect(said(await talk("What needs me?"))).toBe(shown());
    expect(said(await talk("Brief me"))).toBe(shown());
    const [first] = (await source.cards({ open: true })).filter(needsYouNow);
    localStorage.setItem("arcadia.one.later", JSON.stringify({ later: [`card:${first.id}`], missed: [] }));
    const before = shown();
    await act(async () => root!.unmount());
    await mount(source, "#/everything");
    expect(shown()).toBe(before - 1);
    const summary = await talk("What needs me?");
    expect(said(summary)).toBe(before - 1);
    expect(summary).not.toContain(first.title);
    const brief = await talk("Brief me");
    expect(said(brief)).toBe(before - 1);
    expect(brief).not.toContain(first.title);
    expect(brief).not.toContain("First for you");
    const named = (words: string) => /First, in .+?: .+?\./.exec(words)?.[0];
    expect(named(brief)).toBe(named(summary));
  }, 60_000);

  it("names a card it hasn't read before asking for a yes to answer it", async () => {
    const source = createFixtureSource();
    await mount(source, "#/everything");
    expect(await talk("answer A")).toMatch(/^For “.+”\. Option 1, /);
  }, 60_000);

  it("names the card again when something else was named after it was read", async () => {
    const source = createFixtureSource();
    const open = (await source.cards({ open: true })).filter(needsYouNow);
    localStorage.setItem("arcadia.one.later", JSON.stringify({ later: open.map(({ id }) => `card:${id}`), missed: [] }));
    await mount(source, "#/everything");
    expect(await talk("read the card")).toMatch(/Option 1, /);
    expect(await talk("What needs me?")).not.toMatch(/Say read the card/);
    expect(await talk("answer A")).toMatch(/^For “.+”\. Option 1, /);
  }, 60_000);

  it.each([true, false])("'seen' leaves the outage open with outage focus set to %s", async (focused) => {
    const source = createFixtureSource();
    const [request] = await source.cards({ open: true });
    const outage = {
      ...request, id: "outage", kind: "product-outage" as const, project: "ppn", plain: undefined,
      title: "Example website is having a problem", body: "Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC.",
      options: [], recommended: null, answer: null
    };
    const notice = { ...outage, id: "notice", kind: "done" as const, title: "Export is ready" };
    source.cards = async ({ open } = {}) => open ? [outage] : [outage, notice];
    const answer = vi.spyOn(source, "answerCard").mockResolvedValue(notice);
    await mount(source);

    if (focused) {
      const said = await talk("read the card");
      expect(said).toContain(`${outage.title}. ${outage.body}`);
      expect(said).not.toContain("Say seen");
      expect(await talk("seen")).toBe("This request closes when the product recovers.");
      expect(answer).not.toHaveBeenCalled();
    } else {
      expect(await talk("seen")).toBe(`Cleared: ${notice.title}.`);
      expect(answer.mock.calls).toEqual([[notice.id, { optionId: null }]]);
    }
  }, 60_000);

  it("'answer A' reads the option back and answers only on yes", async () => {
    const source = createFixtureSource();
    await mount(source);
    await talk("what needs me");
    // "What needs me" focuses the first card it names: this room's first, as the screen orders them.
    const open = (await source.cards({ open: true })).filter(needsYouNow);
    const target = [...open.filter((c) => c.project === "ppn"), ...open.filter((c) => c.project !== "ppn")][0];
    const id = target.id;

    const readBack = await talk("answer A");
    expect(readBack).toBe(`Option 1, ${target.options[0].label}. ${target.options[0].consequence.replace(/\.?$/, ".")} Say yes to answer, or cancel.`);
    expect(pendingShown()).toBe(true);
    expect((await source.cards({})).find((c) => c.id === id)?.answer, "nothing is answered before yes").toBeFalsy();

    const result = await talk("yes");
    expect(result).toMatch(new RegExp(`^Answered: ${target.options[0].label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.`));
    expect((await source.cards({})).find((c) => c.id === id)?.answer?.optionId).toBe(target.options[0].id);
  }, 60_000);

  it("'answer A' then 'no' cancels: the card stays unanswered", async () => {
    const source = createFixtureSource();
    await mount(source);
    await talk("what needs me");
    await talk("answer A");
    expect(pendingShown()).toBe(true);
    expect(await talk("no")).toBe("Cancelled. Nothing changed.");
    expect(pendingShown()).toBe(false);
    expect((await source.cards({})).filter((c) => c.answer?.by === "operator" && c.answer.note === "Answered by voice")).toEqual([]);
    expect(await talk("yes"), "a late yes finds nothing").toBe("There's nothing waiting for a yes.");
  }, 60_000);

  it("'start plan' reads back what starts and who works it; 'no' cancels and 'yes' starts it", async () => {
    const source = createFixtureSource();
    await mount(source);
    const readBack = await talk("start the export notes plan");
    expect(readBack).toBe(
      "Start Export notes as PDF in Private Practice Now. This approves it and starts its first step, Render a session note as a PDF, now. Ellis will work on it. 2 steps. Say yes to start it, or cancel."
    );
    const plan = async () => (await source.project("ppn")).plans.find((p) => p.id === "notes-export")!;
    expect((await plan()).status, "still a draft before yes").toBe("draft");

    expect(await talk("no")).toBe("Cancelled. Nothing changed.");
    expect((await plan()).status).toBe("draft");

    await talk("start plan");
    expect(pendingShown(), "with no name, the room's only draft is the one read back").toBe(true);
    expect(await talk("yes")).toBe("Started Export notes as PDF. Ellis is on Render a session note as a PDF.");
    expect((await plan()).status).toBe("approved");
    expect((await source.project("ppn")).tasks.find((t) => t.title === "Render a session note as a PDF")?.status).toBe("running");
  }, 60_000);

  it("'add task' names the project from anywhere, reads the words back and adds only on yes", async () => {
    const source = createFixtureSource();
    await mount(source, "#/");
    const count = async () => (await source.project("ppn")).tasks.length;
    const before = await count();
    expect(await talk("add a task to PPN: PDF export for invoices")).toBe("Add a task to Private Practice Now: PDF export for invoices. Say yes to add it, or cancel.");
    expect(await count(), "nothing is added before yes").toBe(before);
    expect(await talk("yes")).toBe("Added to Private Practice Now: PDF export for invoices.");
    expect(await count()).toBe(before + 1);
    expect((await source.project("ppn")).tasks.at(-1)?.title).toBe("PDF export for invoices");
  }, 60_000);

  it("silence cancels: a turn that hears nothing, or no answer within the window", async () => {
    const source = createFixtureSource();
    await mount(source);
    const count = async () => (await source.project("ppn")).tasks.length;
    const before = await count();

    await talk("add a task: send receipts");
    expect(pendingShown()).toBe(true);
    expect(await talk(null), "the mic heard no words").toBe("Nothing heard, so nothing changed.");
    expect(pendingShown()).toBe(false);

    YES_WINDOW.ms = 300;
    await talk("add a task: send receipts");
    expect(pendingShown()).toBe(true);
    const at = spoken.length;
    await until(() => spoken.length > at, () => `Spoken: ${spoken.join(" | ")}`, 5_000);
    expect(spoken.at(-1)).toBe("No answer, so nothing changed.");
    expect(pendingShown()).toBe(false);
    expect(await talk("yes"), "a yes after the window acts on nothing").toBe("There's nothing waiting for a yes.");
    expect(await count()).toBe(before);
  }, 60_000);
});
