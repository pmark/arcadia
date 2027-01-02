/**
 * Offline capture, slice 1 (docs/proposals/offline-capture.md): words typed in
 * a composer survive a reload, and a send that never heard back puts its words
 * back in the field with a note, instead of losing them.
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RECOVERED_WORDS, STALE_MS, handWords, keepSending, keptWait, recoverKept, sendDone, useKeptText, type Kept } from "../client/keptWords.ts";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let kept: Kept | null = null;

function Field({ k }: { k: string | undefined }) {
  kept = useKeptText(k);
  return <textarea value={kept.text} onChange={(e) => kept!.setText(e.target.value)} />;
}

function mount(k: string | undefined) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Field k={k} />));
}
function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(unmount);

describe("kept words", () => {
  it("keeps what is typed across a reload", () => {
    mount("room:arcadia");
    act(() => kept!.setText("an idea I don't want to lose"));
    unmount();
    mount("room:arcadia");
    expect(kept!.text).toBe("an idea I don't want to lose");
    expect(kept!.recovered).toBe(false);
  });

  it("keeps each key apart and follows a key change", () => {
    mount("room:a");
    act(() => kept!.setText("for a"));
    act(() => root!.render(<Field k="room:b" />));
    expect(kept!.text).toBe("");
    act(() => kept!.setText("for b"));
    act(() => root!.render(<Field k="room:a" />));
    expect(kept!.text).toBe("for a");
  });

  it("brings back a send the page died during, before anything typed after it", async () => {
    const key = "thread:arcadia:t1";
    mount(key);
    act(() => {
      kept!.sending("the message being sent");
      kept!.setText("");
    });
    act(() => kept!.setText("typed meanwhile"));
    unmount();
    // The next page has none of this one's memory, only what is on the device.
    vi.resetModules();
    const next = await import("../client/keptWords.ts");
    const later = Date.now() + STALE_MS;
    expect(next.recoverKept(key, later)).toEqual({ text: "the message being sent\n\ntyped meanwhile", recovered: true });
    // Recovered once: the copy has moved into the field, so a second reload says nothing more.
    expect(next.recoverKept(key, later).recovered).toBe(false);
    expect(RECOVERED_WORDS).toMatch(/may not have been sent/);
    act(() => kept!.done());
  });

  it("shows words moved here from another composer, and never types over them", () => {
    mount("thread:arcadia:t4");
    act(() => handWords("thread:arcadia:t4", "second thought"));
    expect(kept!.text).toBe("second thought");
    act(() => kept!.setText((t) => `${t}, and more`));
    expect(localStorage.getItem("arcadia:kept:thread:arcadia:t4")).toBe("second thought, and more");
  });

  it("shows a cut-off send in the field, and says so", () => {
    localStorage.setItem("arcadia:kept-sending:thread:arcadia:t3", JSON.stringify({ words: "cut off", page: "gone", at: 0 }));
    mount("thread:arcadia:t3");
    expect(kept!.text).toBe("cut off");
    expect(kept!.recovered).toBe(true);
  });

  it("leaves a send still going alone when another composer takes its place, and gives that one the words if it fails", () => {
    const key = "thread:arcadia:t2";
    mount(key);
    const first = kept!;
    act(() => {
      first.sending("on its way");
      first.setText("");
    });
    unmount();
    mount(key);
    expect(kept!.text).toBe("");
    expect(kept!.recovered).toBe(false);
    act(() => kept!.setText("typed next"));
    act(() => {
      first.setText((t) => `on its way\n\n${t}`);
      first.done();
    });
    expect(kept!.text).toBe("on its way\n\ntyped next");
    unmount();
    mount(key);
    expect(kept!.text).toBe("on its way\n\ntyped next");
    expect(kept!.recovered).toBe(false);
  });

  it("never lets a late success clear words typed since in the same place", () => {
    for (const [since, left] of [["newer words", "newer words"], ["the plan", ""]]) {
      mount("zen:start");
      act(() => kept!.setText("the plan"));
      const first = kept!;
      unmount();
      mount("zen:start");
      act(() => kept!.setText(since));
      act(() => first.setText(""));
      expect(kept!.text).toBe(left);
      unmount();
    }
  });

  it("drops the in-flight copy once the send is done", () => {
    keepSending("k", "words");
    sendDone("k");
    expect(recoverKept("k")).toEqual({ text: "", recovered: false });
  });

  it("leaves a send another tab is still beating for, and takes it once that tab goes quiet", () => {
    const now = 1_000_000;
    localStorage.setItem("arcadia:kept-sending:room:t", JSON.stringify({ words: "from the other tab", page: "other", at: now }));
    expect(keptWait("room:t", now + 1000)).toBe(STALE_MS - 1000);
    expect(recoverKept("room:t", now + 1000)).toEqual({ text: "", recovered: false });
    expect(recoverKept("room:t", now + STALE_MS)).toEqual({ text: "from the other tab", recovered: true });
  });

  it("moves a draft from the old this-tab-only store", () => {
    sessionStorage.setItem("arcadia:composer-draft:room:x", "older draft");
    expect(recoverKept("room:x").text).toBe("older draft");
    expect(sessionStorage.getItem("arcadia:composer-draft:room:x")).toBeNull();
    expect(recoverKept("room:x").text).toBe("older draft");
  });

  it("keeps nothing without a key", () => {
    mount(undefined);
    act(() => kept!.setText("not kept"));
    expect(localStorage.length).toBe(0);
  });
});
