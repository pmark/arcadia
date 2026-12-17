/**
 * "Ask about this", one interaction, over the whole app in jsdom: a step, a
 * task and a Decision card each open the same conversation, their Project's
 * room, with the item on the composer as a visible, removable chip that says
 * who it goes to and in which Project. The room leads back to the source,
 * and going back puts focus on the button pressed. The remote's card does the
 * same (no dead control there); where no message box is drawn, voice says so
 * instead of claiming one opened. A question about a card never answers it.
 * On a desk and on a phone.
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";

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
const { NO_MESSAGES } = await import("../voice/VoiceProvider.tsx");
const { setUi } = await import("../client/ui.ts");

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  setUi({ arrival: null });
  document.head.querySelectorAll("style[data-test]").forEach((s) => s.remove());
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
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

/** A phone: with a view open, the room is out of view (app.css's narrow block). */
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

const roomField = () => document.querySelector<HTMLTextAreaElement>('[data-composer="room"] textarea');
const chip = () => document.querySelector<HTMLElement>('[data-composer="room"] .ask-about');
const composers = () => document.querySelectorAll("[data-composer] textarea, #companion-say, .ask-inline textarea").length;
const nameOf = (el: Element | null) => (el?.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null) ?? null;
const askButton = (mark: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-ask-about]")].find((b) => b.dataset.askAbout === mark) ?? null;
const back = () => document.querySelector<HTMLAnchorElement>('[data-composer="room"] .ask-return');
const removeX = () => chip()?.querySelector<HTMLButtonElement>(".ask-x") ?? null;
const click = (el: HTMLElement) => act(async () => el.click());
async function type(field: HTMLTextAreaElement, words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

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

/**
 * Press "Ask about this" at `hash`, land in the room with the chip, check it
 * names the item, Rowan and the Project, then go back and find focus on the button.
 */
async function askAndReturn(hash: string, mark: string, words: RegExp, phoneLayout: boolean) {
  if (phoneLayout) phone();
  await mount(createFixtureSource(), hash);
  await until(() => !!askButton(mark), () => `No "Ask about this" for ${mark} at ${hash}.`);
  await click(askButton(mark)!);
  await until(
    () => !!chip() && document.activeElement === roomField(),
    () => `The room composer didn't take ${mark}. Hash ${window.location.hash}; chip ${chip()?.textContent ?? "none"}; focus on ${document.activeElement?.outerHTML.slice(0, 160)}.`
  );

  // The same conversation: the Project's room, one composer, the item on its chip with who and where.
  expect(window.location.hash).toBe("#/p/ppn");
  expect(composers(), "exactly one composer").toBe(1);
  expect(chip()!.textContent).toMatch(words);
  expect(chip()!.textContent).toContain("To Rowan · Private Practice Now");
  expect(nameOf(document.activeElement)).toMatch(/^Ask Rowan about /);
  const r = await axe.run({ include: [[".room"]] }, { rules: { "color-contrast": { enabled: false } } });
  expect(r.violations.map((v) => v.id)).toEqual([]);

  // One context beside the field: the chip and the way back, two controls with two names.
  const context = document.querySelector('[data-composer="room"] .ask-context')!;
  expect(context.querySelectorAll(".ask-about")).toHaveLength(1);
  expect(context.contains(back())).toBe(true);
  expect(context.parentElement!.querySelector(":scope > form.ask-composer"), "the chip sits in the field's own box").not.toBeNull();
  const kind = mark.split(":")[0];
  expect(back()!.textContent).toBe(`Return to ${kind}`);
  expect(back()!.getAttribute("aria-label")).toMatch(new RegExp(`^Return to ${kind}: `));
  expect(removeX()!.getAttribute("aria-label")).toMatch(/^Remove context: /);
  expect(removeX()!.getAttribute("aria-label")).not.toBe(back()!.getAttribute("aria-label"));

  // A draft typed here survives going back and asking again.
  await type(roomField()!, "Half a thought");
  // The source link: back to where it was pressed, focus on the same button.
  expect(back()!.getAttribute("href")).toBe(hash);
  await click(back()!);
  await until(() => document.activeElement === askButton(mark), () => `Focus didn't return to ${mark}; it is on ${document.activeElement?.outerHTML.slice(0, 120)}.`);
  expect(window.location.hash).toBe(hash);
  await click(askButton(mark)!);
  await until(() => !!chip() && document.activeElement === roomField(), () => `Asking again didn't land on the field.`);
  expect(roomField()!.value, "the draft is kept").toBe("Half a thought");
}

for (const device of [
  { name: "on a desk", narrow: false },
  { name: "on a phone", narrow: true }
]) {
  describe(`"Ask about this" is one interaction ${device.name}`, () => {
    it("from a task: the room's composer with a removable chip, then back to the task", async () => {
      await askAndReturn("#/p/ppn/task/talk-email", "task:talk-email", /About/, device.narrow);
    }, 60_000);

    it("from a Focus Board step: the same room and chip, then back to the step", async () => {
      await askAndReturn("#/board/PPN-1", "step:PPN-1", /PPN-1/, device.narrow);
    }, 60_000);

    it("from a Decision card on the remote: the same room and chip (no dead control), then back to the remote", async () => {
      const source = createFixtureSource();
      const card = (await source.cards({ open: true }))[0];
      expect(card).toBeDefined();
      // The remote shows open cards one at a time; the first is the newest that needs the operator.
      if (device.narrow) phone();
      await mount(source, "#/remote");
      await until(() => !!document.querySelector("[data-ask-about^='card:']"), () => "No card with Ask about this on the remote.");
      expect(document.querySelector(".companion-fab"), "no companion on the remote").toBeNull();
      const button = document.querySelector<HTMLButtonElement>("[data-ask-about^='card:']")!;
      const mark = button.dataset.askAbout!;
      const shown = (await source.cards({ open: true })).find((c) => `card:${c.id}` === mark)!;
      await click(button);
      await until(() => !!chip() && document.activeElement === roomField(), () => `The room composer didn't take the card. Hash ${window.location.hash}.`);
      expect(window.location.hash).toBe(`#/p/${shown.project}`);
      expect(chip()!.textContent).toContain(shown.title);
      expect(chip()!.textContent).toMatch(/To Rowan · /);
      expect(back()!.getAttribute("href")).toBe("#/remote");
      await click(back()!);
      await until(() => document.activeElement === askButton(mark), () => "Focus didn't return to the card's Ask about this.");
    }, 60_000);

    it("Remove context takes the chip off, keeps the draft, focus and the way back, and the message goes to the room, not the task", async () => {
      if (device.narrow) phone();
      const source = createFixtureSource();
      await mount(source, "#/p/ppn/task/talk-email");
      await until(() => !!askButton("task:talk-email"), () => "No Ask about this on the task.");
      await click(askButton("task:talk-email")!);
      await until(() => !!chip() && document.activeElement === roomField(), () => "No chip.");
      await type(roomField()!, "A general question");
      const x = removeX()!;
      expect(x.getAttribute("aria-label")).toMatch(/^Remove context: /);
      await click(x);
      expect(chip()).toBeNull();
      expect(nameOf(roomField())).toBe("Talk to Rowan");
      expect(roomField()!.placeholder).toBe("Ask Rowan about this project");
      expect(document.activeElement, "focus stays in the field").toBe(roomField());
      expect(roomField()!.value, "the draft stays").toBe("A general question");
      expect(back(), "the way back to the task stays").not.toBeNull();
      // Sent now, it is about nothing: the room's general thread, not the task's.
      await act(async () => void roomField()!.form!.requestSubmit());
      await until(() => roomField()!.value === "", () => "The message didn't send.");
      const said = (await source.conversation("ppn")).filter((m) => m.from.kind === "operator").at(-1)!;
      const text = said.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ");
      expect(text).toBe("A general question");
      expect(said.about ?? null).toBeNull();
      expect(said.thread?.key ?? "topic:general").not.toBe("task:talk-email");
    }, 60_000);
  });
}

describe("a question about a Decision card stays a question", () => {
  it("sends a message about the card and leaves the card unanswered, its options on the card", async () => {
    const source = createFixtureSource();
    const card = (await source.cards({ open: true })).find((c) => c.project === "ppn")!;
    await mount(source, "#/remote");
    await until(() => !!document.querySelector("[data-ask-about^='card:']"), () => "No card on the remote.");
    // Page to the ppn card.
    for (let i = 0; i < 20 && !askButton(`card:${card.id}`); i++) await click(document.querySelector<HTMLButtonElement>('[aria-label="Next card"]')!);
    await click(askButton(`card:${card.id}`)!);
    await until(() => !!chip() && document.activeElement === roomField(), () => "The room composer didn't take the card.");
    // The composer holds a question, not the card's choices.
    expect(document.querySelector('[data-composer="room"] .btn-answer')).toBeNull();
    const field = roomField()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Why this one?");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void field.form!.requestSubmit());
    await until(() => chip() === null, () => "The message didn't send.");
    const said = (await source.conversation("ppn")).filter((m) => m.from.kind === "operator").at(-1)!;
    // Without the live coordinator (the fixture) the item rides along in words (client/talk.tsx send).
    const text = said.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ");
    expect(text).toMatch(/^Why this one\?/);
    expect(text).toContain(`card ${card.id}`);
    const after = (await source.cards({ open: true })).find((c) => c.id === card.id);
    expect(after, "the card is still open").toBeDefined();
    expect(after!.answer ?? null, "and unanswered").toBeNull();
  }, 60_000);
});

describe("no dead controls where no message box is drawn", () => {
  it("on the remote, 'open messages' and 'ask about this' say how to reach Rowan instead of claiming a panel opened", async () => {
    await mount(createFixtureSource(), "#/remote");
    await until(() => !!document.querySelector(".remote, [aria-label='Card']"), () => "The remote didn't draw.");
    expect(await speak("open messages")).toBe(NO_MESSAGES);
    expect(await speak("ask about this")).toBe(NO_MESSAGES);
  }, 60_000);
});
