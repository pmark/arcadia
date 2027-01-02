import { describe, expect, it } from "vitest";
import { holdChoice } from "../src/loop/hold.js";
import type { DecisionCard } from "../src/loop/types.js";

const card = (label: string, extra: object = {}): Pick<DecisionCard, "kind" | "options" | "answer"> => ({
  kind: "needs-you",
  options: [{ id: "a", label: "Go ahead", consequence: "" }, { id: "b", label, consequence: "", ...extra }],
  answer: { optionId: "b", note: null, answeredAt: "2026-12-26T02:23:00.000Z", by: "operator" }
});

describe("an answer that means leave it for now", () => {
  it.each(["Keep it open for now", "Leave it for now", "Not yet", "Later", "Hold off for now", "Keep #45 as a draft and park this deploy"])("reads %s as a hold", (label) => {
    expect(holdChoice(card(label))).toBe(label);
  });

  it.each(["Leave it as is", "Wait for #12, then retry", "Don't park this", "Keep fixing #12 and park this deploy", "Keep it open and fix the header", "Allow once", "Not now, delete it instead"])("reads %s as an ordinary answer", (label) => {
    expect(holdChoice(card(label))).toBeNull();
  });

  it("takes the worker's own mark, whatever the words, and only from the operator's answer", () => {
    expect(holdChoice(card("Ask me in spring", { hold: true }))).toBe("Ask me in spring");
    const closed = card("Not yet");
    expect(holdChoice({ ...closed, answer: { ...closed.answer!, by: "arcadia" } })).toBeNull();
    expect(holdChoice({ ...closed, kind: "failed" })).toBeNull();
    expect(holdChoice({ ...card("Leave it for now", { hold: true }), kind: "failed" })).toBe("Leave it for now");
  });
});
