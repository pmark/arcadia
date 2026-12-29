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

  loseConnection(text: string) {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] });
    this.onerror?.({ error: "network" });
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
  it("keeps speech captured before network loss as unsent text, even when it sounds like a command", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    const talk = [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Talk")!;
    await act(async () => talk.click());
    act(() => made.at(-1)!.loseConnection("send it"));
    expect(page).toBe("Send it");
    expect(document.querySelector("[role=status]")?.textContent).toContain("Your draft is unsent.");
    expect(sent).toEqual([]);
  });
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
    expect(page).toBe("Make the moon bigger.");
    // "send it" ends that recognizer's turn and starts the next one; the send pauses it.
    act(() => made.at(-1)!.say("send it"));
    const paused = made.length;
    await settle();
    expect(sent).toEqual(["Make the moon bigger."]);
    // With no reply read aloud, it listens again by itself after the send.
    expect(made.length).toBe(paused + 1);
    act(() => made.at(-1)!.say("now the stars"));
    expect(page).toBe("Now the stars");
  });

  it("scratches only the last phrase it heard", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Talk")!.click());
    act(() => made.at(-1)!.say("make it red"));
    act(() => made.at(-1)!.say("with a glow"));
    act(() => made.at(-1)!.say("scratch that"));
    expect(page).toBe("Make it red");
  });

  it("reads only a new reply aloud, with the ear off while it reads", async () => {
    const spoken: string[] = [];
    let finish = () => {};
    (window as unknown as Record<string, unknown>).speechSynthesis = {
      cancel: () => {},
      getVoices: () => [{ lang: "en-US", localService: true }],
      speak: (u: { text: string; onend?: () => void }) => {
        spoken.push(u.text);
        finish = () => u.onend?.();
      }
    };
    (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = class {
      text: string;
      lang = "";
      voice: unknown = null;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    };
    let setReply: (r: string | null) => void = () => {};
    function Replying() {
      const [text, setText] = useState("");
      const [reply, set] = useState<string | null>("An old answer.");
      setReply = set;
      page = text;
      return <ZenComposer open onClose={() => {}} text={text} setText={setText} onSend={async (w) => void sent.push(w)} to="Rowan" reply={reply} busy={false} />;
    }
    try {
      act(() => root!.render(<Replying />));
      await settle();
      act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Talk")!.click());
      act(() => made.at(-1)!.say("is it live"));
      act(() => made.at(-1)!.say("send"));
      await settle();
      expect(spoken).toEqual([]);
      const ears = made.length;
      act(() => setReply("Yes, it's live."));
      await settle();
      expect(spoken).toEqual(["Yes, it's live."]);
      expect(made.length).toBe(ears);
      act(() => finish());
      await settle();
      expect(made.length).toBe(ears + 1);
    } finally {
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
      delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
    }
  });

  it("sends a phrase said just before \"send it\", before any render", async () => {
    act(() => root!.render(<Harness />));
    await settle();
    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Talk")!.click());
    act(() => {
      made.at(-1)!.say("ship the moon");
      made.at(-1)!.say("send it");
    });
    await settle();
    expect(sent).toEqual(["Ship the moon"]);
  });

  it("makes the page behind inert while open, and catches Esc before the page's own handlers", async () => {
    let pageSawEsc = 0;
    const onPage = (e: KeyboardEvent) => {
      if (e.key === "Escape") pageSawEsc++;
    };
    document.addEventListener("keydown", onPage);
    try {
      act(() => root!.render(<Harness />));
      await settle();
      expect(document.getElementById("root")!.hasAttribute("inert")).toBe(true);
      act(() => {
        document.getElementById("zen-composer-page")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(closed).toBe(1);
      expect(pageSawEsc).toBe(0);
      act(() => root!.render(<></>));
      expect(document.getElementById("root")!.hasAttribute("inert")).toBe(false);
    } finally {
      document.removeEventListener("keydown", onPage);
    }
  });

  it("says why a send didn't go, every time, and makes layers added later inert too", async () => {
    function Failing() {
      const [text, setText] = useState("try this");
      return <ZenComposer open onClose={() => {}} text={text} setText={setText} onSend={async () => "Not sent: the host is away."} to="Rowan" reply={null} busy={false} />;
    }
    act(() => root!.render(<Failing />));
    await settle();
    const sendButton = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Send")!;
    for (let i = 0; i < 2; i++) {
      act(() => sendButton().click());
      await settle();
      expect(document.querySelector("[role='status']")?.textContent).toBe("Not sent: the host is away.");
    }
    const toast = document.createElement("div");
    document.body.appendChild(toast);
    await settle();
    expect(toast.hasAttribute("inert")).toBe(true);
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
