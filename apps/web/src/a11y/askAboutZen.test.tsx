/**
 * Zen's calm home draws no message box (App.tsx): one ask at a time, its
 * answers on the ask itself. Asking for messages or "ask about this" there by
 * voice says how to reach Rowan instead of claiming a panel opened; the
 * Project's room, reached by "go to", has the one composer.
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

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
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: () => string, ms = 20_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out. ${what()}`);
    await wait(25);
  }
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

describe("Zen's calm home has no dead message controls", () => {
  it("uses the same governed draft request for a spoken start", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource({ latencyMs: 0 });
    const ask = vi.spyOn(source, "say");
    const start = vi.spyOn(source, "startPlan");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<SourceProvider source={source}><App labs /></SourceProvider>));
    expect(await speak("start something check the release notes")).toContain("Say yes, or cancel.");
    expect(ask).not.toHaveBeenCalled();
    expect(await speak("yes")).toContain("Sent.");
    expect(ask).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    expect(await speak("catch me up")).toMatch(/need|calm|next step/i);
    expect(ask).toHaveBeenCalledOnce();
  });

  for (const device of [
    { name: "on a desk", narrow: false },
    { name: "on a phone", narrow: true }
  ]) {
    it(`${device.name}: nothing floats over it, and voice opens the conversation`, async () => {
      viewport.phone = device.narrow;
      window.location.hash = "#/";
      document.body.innerHTML = '<div id="root"></div>';
      root = createRoot(document.getElementById("root")!);
      await act(async () =>
        root!.render(
          <SourceProvider source={createFixtureSource()} pollMs={0}>
            <App labs />
          </SourceProvider>
        )
      );
      await until(() => !!document.querySelector(".zen"), () => "Zen's calm home didn't draw.");
      expect(document.querySelector(".companion-fab"), "no companion on the calm home").toBeNull();
      expect(document.querySelectorAll("[data-composer] textarea, #companion-say").length, "no message box").toBe(0);
      expect(document.querySelector("[data-ask-about]"), "no Ask about this without a box to take it").toBeNull();
      expect(await speak("open messages")).toMatch(/^Messages open\./);
      expect(document.querySelectorAll("#companion-say"), "the conversation is really there").toHaveLength(1);
      expect(document.querySelector(".companion-fab"), "still nothing floating").toBeNull();
    }, 60_000);
  }
});
