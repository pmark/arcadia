import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "../contract/operator.ts";
import { lastExchangeAbout } from "./InlineAsk.tsx";

const at = (min: number) => new Date(Date.UTC(2026, 11, 12, 0, min)).toISOString();
const rowan = { kind: "persona" as const, persona: "rowan" as const };
const msg = (id: string, min: number, from: ConversationMessage["from"], parts: ConversationMessage["parts"]): ConversationMessage => ({ id, project: "p", at: at(min), from, parts });
const about = { kind: "step" as const, code: "AB-2" };

describe("lastExchangeAbout", () => {
  const thread = [
    msg("1", 0, { kind: "operator" }, [{ kind: "about", about: { kind: "step", code: "ab-2", at: 1 } }, { kind: "text", text: "No logs tab." }]),
    msg("2", 2, rowan, [{ kind: "text", text: "Logs are off." }]),
    msg("3", 90, { kind: "persona", persona: "mira" }, [{ kind: "text", text: "Something else." }]),
    msg("4", 100, { kind: "operator" }, [{ kind: "about", about: { kind: "step", code: "XY-1" } }, { kind: "text", text: "Other step." }])
  ];
  it("finds the last ask about the item, whatever part, and only its answer", () => {
    expect(lastExchangeAbout(thread, about, null).map((m) => m.id)).toEqual(["1", "2"]);
  });
  it("ignores what was said after the box opened", () => {
    expect(lastExchangeAbout(thread, about, at(1)).map((m) => m.id)).toEqual(["1"]);
  });
  it("is empty when nothing was asked about it", () => {
    expect(lastExchangeAbout(thread, { kind: "task", id: "t" }, null)).toEqual([]);
  });
});
