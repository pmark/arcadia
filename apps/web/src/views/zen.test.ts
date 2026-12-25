import { describe, expect, it } from "vitest";
import type { DecisionCard, Portfolio, ProjectSummary } from "../contract/operator.ts";
import { askWords, markName, moreAfter, zenAsks, zenAskView, zenState } from "./zen.ts";

const project = (slug: string, title: string, health: ProjectSummary["health"], summary = ""): ProjectSummary => ({
  slug, title, brand: null, summary, health, openCards: 0, counts: {} as ProjectSummary["counts"], paused: false, lastActivityAt: null
});
const portfolio = (projects: ProjectSummary[]): Portfolio => ({ id: "p", title: "Portfolio", brand: null, projects });
const card = (id: string, kind: DecisionCard["kind"], projectSlug = "ppn", extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id, project: projectSlug, taskId: null, kind, title: "Ellis wants to run a shell command (pnpm)", body: "", options: [{ id: "allow", label: "Allow", consequence: "" }], recommended: null, links: [], createdAt: "2026-12-12T00:00:00Z", answer: null, ...extra
} as DecisionCard);

describe("Zen words", () => {
  it("shows unknown request waits and labels elapsed and eligible time separately", () => {
    const request = card("a", "needs-you", "ppn", { questionKey: "use-device", title: "Use this device?" });
    expect(zenAskView(request).facts).toEqual([
      { term: "Time waiting", value: "Unknown" },
      { term: "Time eligible for help", value: "Unknown" }
    ]);
    expect(zenAskView({
      ...request, wait: { id: "wait", startedAt: request.createdAt, elapsedMs: 180_000, eligibleMs: 60_000, assistanceTimingReady: false }
    }).facts).toEqual([
      { term: "Time waiting", value: "3 min" },
      { term: "Time eligible for help", value: "1 min" }
    ]);
  });

  it("says All calm, counts only what moves, and never draws a zero", () => {
    const state = zenState(portfolio([project("ppn", "PPN", "working"), project("nt", "Number Trek", "working"), project("mo", "MIDI Opener", "done")]), []);
    expect(state).toMatchObject({ sentence: "All calm.", line: "Two projects moving. Nothing needs you.", asks: [] });
    expect(zenState(portfolio([project("mo", "MIDI Opener", "done")]), []).line).toBe("Nothing needs you.");
    expect(zenState(portfolio([]), []).line).toBe("No projects yet.");
    // A record that couldn't be read is never an all clear.
    const unread = zenState(portfolio([project("mo", "MIDI Opener", "done")]), [], [], true);
    expect(unread.sentence).toBe("Arcadia couldn't check everything.");
    expect(unread.line).not.toContain("Nothing needs you");
  });

  it("puts one thing in front, in its plain words when it has them", () => {
    const plain = { sentence: "The builder wants to test its work on PPN", happens: "", undo: "", cost: "", seenBy: "", tier: "routine" as const, safe: { label: "Allow once", optionId: "allow" }, request: "pnpm test" };
    const state = zenState(portfolio([project("ppn", "PPN", "attention")]), [card("a", "needs-you", "ppn", { plain })]);
    expect(state.sentence).toBe("One thing needs you.");
    expect(state.line).toBe("PPN: The builder wants to test its work on PPN.");
    // Words without the exact request aren't trusted: the card's own title is used, as on the card.
    const { request: _r, ...old } = plain;
    expect(askWords(card("b", "needs-you", "ppn", { plain: old }))).toBe("Ellis wants to run a shell command (pnpm).");
  });

  it("orders decisions before things that went wrong, and leaves out answered and informational cards", () => {
    const open = [card("f", "failed"), card("d", "done", "ppn", { options: [] }), card("n", "needs-you"), card("x", "needs-you", "ppn", { answer: { optionId: "allow", note: null, by: "operator", answeredAt: "2026-12-12T00:00:00Z" } })];
    expect(zenAsks(open).map((c) => c.id)).toEqual(["n", "f"]);
    expect(zenState(portfolio([]), open).sentence).toBe("Two things need you.");
  });

  it("names each mark for a screen reader and counts what is left", () => {
    expect(markName(project("nt", "Number Trek", "working", "building the new level map."), false)).toBe("Number Trek, working: building the new level map");
    expect(markName(project("ppn", "PPN", "working"), true)).toBe("PPN, needs you");
    expect(moreAfter(2)).toBe("Two more after this.");
    expect(moreAfter(0)).toBe("");
  });
});
