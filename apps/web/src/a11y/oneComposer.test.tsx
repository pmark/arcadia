/**
 * One composer for Rowan, over the whole app in jsdom: the floating companion
 * is the shortcut outside chat. While a Project's room or an open thread is
 * on screen, tapping Rowan, pressing `/` or asking by voice focuses that
 * chat's own composer and no second panel opens; outside chat the companion
 * expands and collapses, and folding gives focus back to where it was. On a
 * desk and on a phone (where Map, Docs or Crew take the room's place).
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";

/** The browser's recognizer: one turn per press; the test says what it hears. */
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
const { openCompanion } = await import("../client/talk.tsx");

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.head.querySelectorAll("style[data-test]").forEach((s) => s.remove());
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

/**
 * The narrow layout's one rule that matters here, from app.css's narrow
 * `@media` block: with a view open, the room is out of view.
 * jsdom has no layout or media queries, so a phone gets it unconditionally.
 */
function phone() {
  viewport.phone = true;
  const style = document.createElement("style");
  style.dataset.test = "";
  style.textContent = '.project[data-pane="map"] .pane-talk { display: none; }';
  document.head.append(style);
}

async function mount(source: OperatorSource, hash: string) {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(300);
}

const fab = () => document.querySelector<HTMLButtonElement>(".companion-fab");
const roomField = () => document.querySelector<HTMLTextAreaElement>('[data-composer="room"] textarea');
const threadField = () => document.querySelector<HTMLTextAreaElement>('[data-composer="thread"] textarea');
const panel = () => document.getElementById("companion-panel");
/** What a screen reader says for the focused field: its label. */
const nameOf = (el: Element | null) => (el?.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null) ?? null;
const slash = () =>
  act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })));
const escape = () => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const click = (el: HTMLElement) => act(async () => el.click());

/** One spoken turn: Alt+V opens the mic, then it hears the words; resolves once Arcadia has answered. */
async function speak(words: string): Promise<string> {
  const before = spoken.length;
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", altKey: true, bubbles: true, cancelable: true })));
  const rec = FakeRecognition.last!;
  expect(rec, "the mic opens on Alt+V").not.toBeNull();
  FakeRecognition.last = null;
  await act(async () => rec.hear(words));
  await until(() => spoken.length > before, () => `Nothing was said after "${words}". Spoken: ${spoken.join(" | ")}`);
  await wait(50);
  return spoken.slice(before).join(" ");
}

for (const device of [
  { name: "on a desk", narrow: false },
  { name: "on a phone", narrow: true }
]) {
  describe(`one Rowan composer ${device.name}`, () => {
    it("in the room, tapping Rowan, `/` and voice each focus the room's composer; no second panel opens", async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/p/ppn");
      await until(() => !!roomField() && !!fab(), () => "No room composer or companion button.");
      const field = roomField()!;
      expect(fab()!.getAttribute("aria-label")).toMatch(/^Rowan, the coordinator\..* Talk\.$/);

      await click(fab()!);
      expect(document.activeElement, "tapping Rowan focuses the room's composer").toBe(field);
      expect(panel(), "no companion panel over the room").toBeNull();
      expect(fab()!.getAttribute("aria-expanded")).toBe("false");
      expect(nameOf(document.activeElement), "the screen reader hears who it writes to").toBe("Talk to Rowan");

      await act(async () => field.blur());
      await slash();
      expect(document.activeElement, "`/` focuses the room's composer").toBe(field);
      expect(panel()).toBeNull();

      await act(async () => field.blur());
      const said = await speak("open messages");
      expect(said).toBe("Ready. Type your message, or say tell Rowan.");
      expect(document.activeElement, "asking by voice focuses the room's composer").toBe(field);
      expect(panel()).toBeNull();
      expect(document.querySelectorAll("[data-composer] textarea, #companion-say").length, "exactly one composer on screen").toBe(1);
    }, 60_000);

    it("'Ask about this' on a card in the room puts the card on the room composer's chip", async () => {
      if (device.narrow) phone();
      const source = createFixtureSource();
      await mount(source, "#/p/ppn");
      await until(() => !!roomField(), () => "No room composer.");
      const card = (await source.cards({ open: true })).find((c) => c.project === "ppn")!;
      await act(async () => void openCompanion({ open: true, slug: "ppn", about: { kind: "card", id: card.id }, label: `Card: ${card.title}` }));
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(roomField());
      expect(nameOf(document.activeElement)).toBe(`Ask Rowan about Card: ${card.title}`);
      const chip = document.querySelector('[data-composer="room"] .ask-about');
      expect(chip?.textContent).toContain(card.title);
      await click(document.querySelector<HTMLButtonElement>('[data-composer="room"] .ask-x')!);
      expect(document.querySelector('[data-composer="room"] .ask-about')).toBeNull();
      expect(nameOf(roomField())).toBe("Talk to Rowan");
    }, 60_000);

    it("with a thread open, `/` and Rowan focus the thread's composer; closing it returns to the room, where `/` finds the room's", async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/p/ppn");
      await until(() => !!document.querySelector(".thread-open"), () => "No thread in the room.");
      const row = document.querySelector<HTMLButtonElement>(".thread-open[data-focus-key]")!;
      await click(row);
      await until(() => !!threadField(), () => "The thread didn't open.");
      await act(async () => (document.activeElement as HTMLElement | null)?.blur());
      await slash();
      expect(document.activeElement, "`/` focuses the open thread's composer, not the room's behind it").toBe(threadField());
      expect(nameOf(document.activeElement)).toMatch(/^Reply to Rowan in /);
      await act(async () => (document.activeElement as HTMLElement | null)?.blur());
      await act(async () => void openCompanion({ open: true }));
      expect(document.activeElement, "asking for Rowan goes to the thread too").toBe(threadField());
      expect(panel()).toBeNull();

      await click(document.querySelector<HTMLButtonElement>(".thread-sheet .thread-close")!);
      await until(() => !threadField(), () => "The thread didn't close.");
      await act(async () => (document.activeElement as HTMLElement | null)?.blur());
      await slash();
      expect(document.activeElement, "back in the original view, `/` finds the room's composer").toBe(roomField());
    }, 60_000);

    it("outside chat the companion expands and collapses with no second overlay; folding returns focus to Rowan", async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/focus");
      await until(() => !!fab(), () => "No companion button.");
      expect(roomField()).toBeNull();

      await click(fab()!);
      expect(panel(), "the companion expands").not.toBeNull();
      expect(fab()!.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement?.id).toBe("companion-say");
      expect(document.querySelectorAll(".companion-panel").length, "one panel").toBe(1);
      const r = await axe.run({ include: [["#companion-panel"]] }, { rules: { "color-contrast": { enabled: false } } });
      expect(r.violations.map((v) => v.id)).toEqual([]);

      await escape();
      await wait(20);
      expect(panel(), "Escape collapses it").toBeNull();
      expect(document.activeElement, "focus goes back to Rowan").toBe(fab());
      expect(fab()!.getAttribute("aria-expanded")).toBe("false");

      await slash();
      expect(panel(), "`/` expands it again").not.toBeNull();
      await click(fab()!);
      expect(panel(), "tapping Rowan collapses it").toBeNull();
    }, 60_000);

    it(`${device.narrow ? "fills the screen, so the page behind is out of reach and a link out closes it" : "stands beside the page, which stays in use, and stays open as the page changes"}`, async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/projects");
      await until(() => !!fab(), () => "No companion button.");
      await click(fab()!);
      await until(() => !!document.querySelector(".companion-thread .companion-mark"), () => "No messages.");
      const main = document.querySelector("main")!;
      expect(!!main.closest("[inert]")).toBe(device.narrow);
      expect(panel()!.closest("[inert]")).toBeNull();
      expect(document.querySelector("[data-announcer]")!.closest("[inert]"), "what lands is still announced").toBeNull();
      // Every message says its Project and thread.
      for (const line of panel()!.querySelectorAll(".companion-line")) expect(line.querySelector(".companion-mark")?.textContent).toMatch(/\S · \S/);
      await act(async () => void (window.location.hash = "#/activity"));
      await wait(50);
      expect(!!panel()).toBe(!device.narrow);
      if (device.narrow) expect(document.querySelector("main")!.closest("[inert]"), "the page is back in reach").toBeNull();
    }, 60_000);

    it("a message moved to another Project can be put straight back", async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/projects");
      await until(() => !!fab(), () => "No companion button.");
      await click(fab()!);
      const named = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".companion-thread button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(label)).at(-1);
      await until(() => !!named("Move to another Project"), () => "Nothing to move.");
      const line = named("Move to another Project")!.closest(".companion-line")!;
      const was = line.querySelector(".companion-mark b")!.textContent;
      await click(named("Move to another Project")!);
      await click(line.querySelector<HTMLButtonElement>('[role="group"][aria-label="Move to"] button')!);
      await until(() => !!named("Undo: move it back"), () => "No Undo.");
      await until(() => line.isConnected && line.querySelector(".companion-mark b")?.textContent !== was, () => "It didn't move.");
      await click(named("Undo: move it back")!);
      await until(() => line.querySelector(".companion-mark b")?.textContent === was, () => "It didn't come back.");
    }, 60_000);

    it("going into a room folds an open companion: the room's composer is the only one", async () => {
      if (device.narrow) phone();
      await mount(createFixtureSource(), "#/focus");
      await until(() => !!fab(), () => "No companion button.");
      await click(fab()!);
      expect(panel()).not.toBeNull();
      await act(async () => void (window.location.hash = "#/p/ppn"));
      await until(() => !!roomField(), () => "The room didn't open.");
      await wait(50);
      expect(panel(), "no companion over the room").toBeNull();
      expect(document.querySelectorAll("[data-composer] textarea, #companion-say").length).toBe(1);
    }, 60_000);
  });
}

describe("one Rowan composer on a phone with a view open", () => {
  it("the room is out of view, so Rowan opens the companion; bringing the room back folds it and `/` finds the room's composer", async () => {
    phone();
    await mount(createFixtureSource(), "#/p/ppn/docs");
    await until(() => !!document.querySelector('.project[data-pane="map"]'), () => "The views pane didn't open.");
    await click(fab()!);
    expect(panel(), "with the room out of view the companion opens, with its thread").not.toBeNull();
    expect(document.querySelector(".companion-thread")).not.toBeNull();

    await act(async () => void window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" })));
    await until(() => !!document.querySelector('.project[data-pane="talk"]'), () => "The room didn't come back.");
    expect(panel(), "the room's return folds the companion").toBeNull();
    await act(async () => (document.activeElement as HTMLElement | null)?.blur());
    await slash();
    expect(document.activeElement).toBe(roomField());
  }, 60_000);
});
