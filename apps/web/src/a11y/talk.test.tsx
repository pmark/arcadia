/**
 * Push-to-talk to the coordinator over the whole app in jsdom, with the
 * browser's recognition and speech played by fakes: holding the room's Talk
 * button records and sends what was heard as a message, and the coordinator's
 * reply is read aloud when voice is on, on a desk and on a phone.
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";
import type { CoordinatorEvent } from "../contract/coordinator.ts";

// The live coordinator, played by the fixtures: it stores the words, and the fixture source adds its reply.
const live = vi.hoisted(() => ({ source: null as OperatorSource | null }));
vi.mock("../client/coordinator.ts", () => ({
  coordinatorStatus: () => Promise.resolve({ live: true, persona: "rowan" }),
  useCoordinatorStatus: () => ({ live: true, persona: "rowan" }),
  async *streamTurn(slug: string, input: { text: string }): AsyncGenerator<CoordinatorEvent> {
    const s = live.source!;
    const said = await s.say(slug, input.text);
    yield { kind: "said", message: said };
    const reply = (await s.conversation(slug)).at(-1)!;
    yield { kind: "delta", text: "Noted." };
    yield { kind: "reply", message: reply };
  }
}));

/** The browser's recognizer: the test says what it hears; stop ends it as a browser does, a moment later. */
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
  started = false;
  start() {
    this.started = true;
    FakeRecognition.last = this;
  }
  stop() {
    setTimeout(() => this.onend?.(), 10);
  }
  abort() {
    setTimeout(() => this.onend?.(), 10);
  }
  hear(...phrases: string[]) {
    const results = phrases.map((t) => ({ isFinal: true, 0: { transcript: t } }));
    this.onresult?.({ resultIndex: 0, results });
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

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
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
    await wait(50);
  }
}

async function mountRoom(source: OperatorSource) {
  window.location.hash = "#/p/ppn";
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={source} pollMs={100}>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(300);
}

/** The room's Talk button (the composer under the conversation). */
function talkButton(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(".room-composer button.ask-talk")!;
}

const pointer = (el: Element, type: "pointerdown" | "pointerup", pointerType: "mouse" | "touch") =>
  act(async () => {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    Object.assign(ev, { pointerId: 1, pointerType });
    el.dispatchEvent(ev);
  });

const operatorSaid = async (source: OperatorSource, words: string) => (await source.conversation("ppn")).some((m) => m.from.kind === "operator" && m.parts.some((p) => p.kind === "text" && p.text === words));

describe("push-to-talk to the coordinator", () => {
  for (const device of [
    { name: "on the laptop", phone: false, pointerType: "mouse" as const },
    { name: "on the phone", phone: true, pointerType: "touch" as const }
  ]) {
    it(`${device.name}: holding Talk records and sends the speech as a message; the reply is read aloud`, async () => {
      viewport.phone = device.phone;
      const source = createFixtureSource();
      live.source = source;
      await mountRoom(source);
      await until(() => !!talkButton(), () => "No Talk button in the room.");
      const button = talkButton();
      expect(button.getAttribute("aria-pressed")).toBe("false");

      await pointer(button, "pointerdown", device.pointerType);
      const rec = FakeRecognition.last!;
      expect(rec.started, "the mic opens on the press").toBe(true);
      expect(rec.continuous, "a pause doesn't end a held turn").toBe(true);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      await wait(400);
      await act(async () => rec.hear("Is the site", "live yet"));
      expect(document.querySelector(".ask-heard")?.textContent).toContain("Is the site live yet");
      await pointer(button, "pointerup", device.pointerType);

      await until(() => spoken.some((t) => t.startsWith("Rowan replied")), () => `Spoken: ${spoken.join(" | ")}`);
      expect(await operatorSaid(source, "Is the site live yet")).toBe(true);
      expect(spoken).toContain("Sending to Rowan: Is the site live yet");
      expect(spoken.filter((t) => t.startsWith("Rowan replied")), spoken.join(" | ")).toEqual([
        "Rowan replied in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)"
      ]);
      expect(talkButton().getAttribute("aria-pressed")).toBe("false");
    }, 60_000);
  }

  it("with read-aloud off, the reply goes to the screen reader instead of being spoken", async () => {
    localStorage.setItem("arcadia.readBack", "0");
    const source = createFixtureSource();
    live.source = source;
    await mountRoom(source);
    await until(() => !!talkButton(), () => "No Talk button in the room.");
    const region = document.querySelector("[data-announcer]")!;
    const heard: string[] = [];
    const watch = new MutationObserver(() => region.textContent && heard.push(region.textContent));
    watch.observe(region, { childList: true, characterData: true, subtree: true });

    const button = talkButton();
    expect(button.getAttribute("aria-label")).toBe("Talk to Rowan. Hold to speak, let go to send");
    await pointer(button, "pointerdown", "mouse");
    expect(button.getAttribute("aria-label")).toBe("Listening. Let go to send");
    await wait(400);
    await act(async () => FakeRecognition.last!.hear("Status please"));
    await pointer(button, "pointerup", "mouse");
    await until(() => heard.some((t) => t.startsWith("Rowan replied")), () => `Heard: ${heard.join(" | ")}`);
    watch.disconnect();
    expect(await operatorSaid(source, "Status please")).toBe(true);
    expect(spoken).toEqual([]);
  }, 60_000);

  it("a keyboard press latches (as a screen reader's double tap does) and the next press sends", async () => {
    const source = createFixtureSource();
    live.source = source;
    await mountRoom(source);
    await until(() => !!talkButton(), () => "No Talk button in the room.");
    const button = talkButton();
    const key = (type: "keydown" | "keyup") => act(async () => void button.dispatchEvent(new KeyboardEvent(type, { key: " ", bubbles: true, cancelable: true })));
    // A key press is instant: hold the clock still across it, so a loaded runner's render time
    // between keydown and keyup isn't counted as holding the key past TAP_MS.
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now());
    try {
      await key("keydown");
      await key("keyup");
    } finally {
      clock.mockRestore();
    }
    expect(button.getAttribute("aria-pressed"), "still listening after a quick press").toBe("true");
    await act(async () => FakeRecognition.last!.hear("Add a task for the invoices"));
    await key("keydown");
    await key("keyup");
    await until(() => spoken.some((t) => t.startsWith("Rowan replied")), () => `Spoken: ${spoken.join(" | ")}`);
    expect(await operatorSaid(source, "Add a task for the invoices")).toBe(true);
  }, 60_000);

  it("the Talk button passes axe, at rest and while listening", async () => {
    const source = createFixtureSource();
    live.source = source;
    await mountRoom(source);
    await until(() => !!talkButton(), () => "No Talk button in the room.");
    const check = async () => {
      const r = await axe.run({ include: [[".room-composer"]] }, { rules: { "color-contrast": { enabled: false } } });
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`).join("\n");
    };
    expect(await check()).toBe("");
    await pointer(talkButton(), "pointerdown", "touch");
    expect(talkButton().querySelector(".t-label")?.textContent).toBe("Listening");
    expect(await check()).toBe("");
    await act(async () => talkButton().dispatchEvent(new Event("pointercancel", { bubbles: true })));
  }, 60_000);
});
