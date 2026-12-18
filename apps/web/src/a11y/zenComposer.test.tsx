/**
 * The Zen composer (components/ZenComposer.tsx): a full-screen dialog over a
 * composer's own words; Talk turns each phrase into words or a command, asks
 * for on-device listening where the browser has it, and Esc closes.
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ZenComposer } from "../components/ZenComposer.tsx";

type Handler = ((e: unknown) => void) | null;
const made: FakeRecognition[] = [];
class FakeRecognition {
  static available = vi.fn(async () => "available");
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  processLocally = false;
  onresult: Handler = null;
  onerror: Handler = null;
  onend: (() => void) | null = null;
  constructor() {
    made.push(this);
  }
  start() {}
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
  say(text: string) {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    this.onend?.();
  }
}

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const sent: string[] = [];
let closed = 0;
let page = "";

function Harness() {
  const [text, setText] = useState("");
  page = text;
  return (
    <ZenComposer
      open
      onClose={() => closed++}
      text={text}
      setText={setText}
      onSend={async (w) => {
        sent.push(w);
        setText("");
      }}
      to="Rowan in Arcadia"
      reply={null}
      busy={false}
    />
  );
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

beforeEach(() => {
  made.length = 0;
  sent.length = 0;
  closed = 0;
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
});

describe("the Zen composer", () => {
  it("is a named full-screen dialog with the page focused", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    const dialog = document.querySelector("[role='dialog']")!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("To Rowan in Arcadia");
    expect(document.activeElement?.id).toBe("zen-composer-page");
    expect(dialog.textContent).toContain("Listening on this device; works offline.");
  });

  it("writes what is said, obeys whole-phrase commands, and listens on the device", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    const talk = [...document.querySelectorAll("button")].find((b) => b.textContent === "Talk")!;
    act(() => talk.click());
    expect(made[0].processLocally).toBe(true);
    act(() => made.at(-1)!.say("make the moon bigger."));
    act(() => made.at(-1)!.say("and blue"));
    expect(page).toBe("Make the moon bigger. And blue");
    act(() => made.at(-1)!.say("scratch that"));
    expect(page).toBe("Make the moon bigger. ");
    act(() => made.at(-1)!.say("send it"));
    await settle();
    expect(sent).toEqual(["Make the moon bigger."]);
  });

  it("closes on Esc", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    act(() => {
      document.getElementById("zen-composer-page")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(closed).toBe(1);
  });
});
