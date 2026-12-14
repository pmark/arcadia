import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Announcer, CLEAR_MS, holdMs, MAX_HOLD_MS, messageKeys, MIN_HOLD_MS } from "./announcer.tsx";
import { newCardsSentence, replySentence, REPLY_WORDS_MAX } from "../voice/activity.ts";

/** The live region's text over time, and the sentences it actually carried. */
function region() {
  const shown: string[] = [];
  let now = "";
  const a = new Announcer((t) => {
    now = t;
    if (t) shown.push(t);
  });
  return { a, shown, now: () => now };
}

describe("Announcer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("announces each key once, however many parts of the app notice it", () => {
    const { a, shown } = region();
    expect(a.announce("message:m1", "Rowan replied in PPN: Done.")).toBe(true);
    expect(a.announce("message:m1", "New message from Rowan in PPN: Done.")).toBe(false);
    vi.runAllTimers();
    expect(a.announce("message:m1", "Rowan replied in PPN: Done.")).toBe(false);
    expect(shown).toEqual(["Rowan replied in PPN: Done."]);
  });

  it("still announces a message whose card was heard first; only the message's own key decides", () => {
    const { a, shown } = region();
    // Activity hears the card first (cards are read before the conversation)...
    expect(a.claim("card:c1")).toBe(true);
    // ...and the reply carrying words plus that card is still heard, once.
    expect(a.announce(messageKeys({ id: "m2", parts: [{ kind: "text", text: "Done." }, { kind: "card", cardId: "c1" }] }), "Rowan replied in PPN: Done.")).toBe(true);
    expect(a.announce(["message:m2", "card:c1"], "New message from Rowan in PPN: Done.")).toBe(false);
    // The other way round: the message claims its card, so the card isn't announced after it.
    a.announce(["message:m3", "card:c2"], "New message from Rowan in PPN: Asks: Name it");
    expect(a.claim("card:c2")).toBe(false);
    vi.runAllTimers();
    expect(shown).toEqual(["Rowan replied in PPN: Done.", "New message from Rowan in PPN: Asks: Name it"]);
  });

  it("never interrupts: the next sentence waits until the one showing has had time to be said", () => {
    const { a, now } = region();
    const first = "Rowan replied in PPN: the site is live and the checklist is green.";
    a.announce("message:a", first);
    a.announce("card:b", "New card in PPN: Pick the icon.");
    vi.advanceTimersByTime(CLEAR_MS);
    expect(now()).toBe(first);
    // Still showing just before its hold ends: the card hasn't replaced it.
    vi.advanceTimersByTime(holdMs(first) - 1);
    expect(now()).toBe(first);
    vi.advanceTimersByTime(1 + CLEAR_MS);
    expect(now()).toBe("New card in PPN: Pick the icon.");
  });

  it("empties the region between sentences, so the same words said twice are heard twice", () => {
    const { a, shown } = region();
    a.say("Two cards wait for you.");
    a.say("Two cards wait for you.");
    vi.runAllTimers();
    expect(shown).toEqual(["Two cards wait for you.", "Two cards wait for you."]);
  });

  it("holds a sentence about as long as it takes to say, within bounds", () => {
    expect(holdMs("Hi.")).toBe(MIN_HOLD_MS);
    expect(holdMs("x".repeat(100))).toBe(6000);
    expect(holdMs("x".repeat(10_000))).toBe(MAX_HOLD_MS);
  });

  it("ignores empty sentences and stops on dispose", () => {
    const { a, shown } = region();
    expect(a.announce("k", "  ")).toBe(false);
    expect(a.claim("k")).toBe(true);
    a.say("One.");
    a.say("Two.");
    a.dispose();
    vi.runAllTimers();
    expect(shown).toEqual([]);
  });
});

describe("announcement sentences", () => {
  const title = (slug: string) => (slug === "ppn" ? "Private Practice Now" : slug);

  it("names each new card, newest last, and counts many", () => {
    const card = (t: string, kind: "needs-you" | "failed" | "done" = "needs-you") => ({ kind, title: t, project: "ppn" });
    expect(newCardsSentence([], title)).toBe("");
    expect(newCardsSentence([card("Pick the icon")], title)).toBe("New card in Private Practice Now: Pick the icon.");
    expect(newCardsSentence([card("A"), card("B", "failed")], title)).toBe("New card in Private Practice Now: A. Failed in Private Practice Now: B.");
    expect(newCardsSentence([card("A"), card("B"), card("C"), card("D")], title)).toBe("4 new cards. Latest: New card in Private Practice Now: D.");
  });

  it("says who replied, where, and the words, shortening a long reply", () => {
    expect(replySentence("Rowan", "PPN", "Merged.")).toBe("Rowan replied in PPN: Merged.");
    expect(replySentence("Rowan", "PPN", "")).toBe("Rowan replied in PPN.");
    const long = replySentence("Rowan", "PPN", "word ".repeat(300));
    expect(long.endsWith(". The rest is on screen.")).toBe(true);
    expect(long.length).toBeLessThan(REPLY_WORDS_MAX + 60);
  });

  it("keys a message by itself and by any card it raises", () => {
    expect(messageKeys({ id: "m1", parts: [{ kind: "text", text: "hi" }] })).toEqual(["message:m1"]);
    expect(messageKeys({ id: "m2", parts: [{ kind: "card", cardId: "c9" }] })).toEqual(["message:m2", "card:c9"]);
  });
});
