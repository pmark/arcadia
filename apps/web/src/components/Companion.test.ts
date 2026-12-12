import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "../contract/operator.ts";
import { messageWords, unreadOf } from "./Companion.tsx";

const msg = (id: string, at: string, from: ConversationMessage["from"], parts: ConversationMessage["parts"]): ConversationMessage => ({ id, project: "ppn", at, from, parts });

describe("companion", () => {
  const thread = [
    msg("a", "2026-12-11T10:00:00Z", { kind: "operator" }, [{ kind: "text", text: "Fix the email" }]),
    msg("b", "2026-12-11T10:01:00Z", { kind: "persona", persona: "rowan" }, [{ kind: "text", text: "On it." }]),
    msg("c", "2026-12-11T10:05:00Z", { kind: "persona", persona: "rowan" }, [{ kind: "card", cardId: "card_1" }]),
    msg("d", "2026-12-11T10:06:00Z", { kind: "operator" }, [{ kind: "text", text: "Thanks" }])
  ];

  it("counts only coordinator messages after the seen mark", () => {
    expect(unreadOf(thread, "2026-12-11T10:00:30Z").map((m) => m.id)).toEqual(["b", "c"]);
    expect(unreadOf(thread, "2026-12-11T10:05:00Z")).toEqual([]);
  });

  it("treats a Project it has never seen as read, so a fresh browser starts quiet", () => {
    expect(unreadOf(thread, undefined)).toEqual([]);
  });

  it("says a card-only message by the card's title when it knows it", () => {
    expect(messageWords(thread[2], (id) => (id === "card_1" ? "Which email?" : undefined))).toBe("Asks: Which email?");
    expect(messageWords(thread[2])).toBe("Raised a card.");
    expect(messageWords(thread[1])).toBe("On it.");
  });
});

import { askSnippet, groupAsks } from "./Companion.tsx";
import type { DecisionCard } from "../contract/operator.ts";

describe("repeated asks", () => {
  const card = (id: string, project: string, title: string, body = ""): DecisionCard => ({ id, project, title, body } as unknown as DecisionCard);
  it("groups cards with the same title in the same Project, keeping order", () => {
    const groups = groupAsks([
      card("1", "a", "Ellis wants to run a shell command"),
      card("2", "a", "Ellis wants to change x.ts"),
      card("3", "a", "Ellis wants to run a shell command"),
      card("4", "b", "Ellis wants to run a shell command")
    ]);
    expect(groups.map((g) => g.cards.map((c) => c.id))).toEqual([["1", "3"], ["2"], ["4"]]);
  });
  it("tells twins apart by the first line of the request they quote", () => {
    expect(askSnippet(card("1", "a", "t", "While working on it, Ellis asked.\n\n```\ncd web && pnpm test\nmore\n```\n\nIts stated reason:"))).toBe("cd web && pnpm test");
    expect(askSnippet(card("1", "a", "t", "````\n``` inside\n````"))).toBe("``` inside");
    expect(askSnippet(card("1", "a", "t", "No code here."))).toBe("");
  });
});

describe("askSnippet fences", () => {
  it("ignores backticks inside a line (a title) and reads the real fence", () => {
    const body = 'While working on "Fix ``` parser", Ellis asked.\n\n```\ncd web && pnpm test\n```';
    expect(askSnippet({ body })).toBe("cd web && pnpm test");
  });
});
