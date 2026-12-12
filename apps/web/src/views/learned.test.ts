import { describe, expect, it } from "vitest";
import { href, parse } from "../client/router.ts";
import { createFixtureLearned, fixtureLearnings } from "../fixtures/learned.ts";
import { refreshFor } from "./Learned.tsx";
import { fixtureConversation } from "../fixtures/data.ts";
import { appliesIn, isQuiet } from "../contract/learned.ts";

describe("Learned places", () => {
  it("routes a Project's Learned view and the portfolio's", () => {
    expect(parse("#/p/ppn/learned")).toEqual({ name: "project", slug: "ppn", tab: "learned", sheet: null });
    expect(href({ name: "project", slug: "ppn", tab: "learned", sheet: null })).toBe("#/p/ppn/learned");
    expect(parse("#/learned")).toEqual({ name: "learned" });
    expect(href({ name: "learned" })).toBe("#/learned");
  });
});

describe("the fixture Learned store", () => {
  it("serves what applies in a Project and never another Project's", async () => {
    const view = (await createFixtureLearned().view("ppn"))!;
    expect(view.learnings.every((l) => appliesIn(l, "ppn"))).toBe(true);
    expect(view.learnings.some((l) => l.scope === "project:numbertrek")).toBe(false);
  });

  it("matches every mark in the fixture conversation to a learning", () => {
    const ids = new Set(fixtureLearnings().map((l) => l.id));
    const marks = fixtureConversation("ppn").flatMap((m) => m.parts.flatMap((p) => (p.kind === "learned" ? p.marks : [])));
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(ids.has(m.id)).toBe(true);
  });

  it("reads again for each new change a reply brings, once", () => {
    const mark = { id: "L99", change: "noted" as const, text: "New.", scope: "project:ppn" as const };
    expect(refreshFor([mark])).toBe(true);
    expect(refreshFor([mark])).toBe(false);
    // The same learning changed again (edited, forgotten) is a new mark.
    expect(refreshFor([{ ...mark, change: "changed", text: "Newer." }])).toBe(true);
    expect(refreshFor([{ ...mark, change: "forgotten" }])).toBe(true);
  });

  it("keeps the store's guards and hands out copies", async () => {
    const store = createFixtureLearned();
    await expect(store.act({ id: "L10", act: "edit", text: "Six steps." })).rejects.toThrow(/restore it first/);
    await expect(store.act({ id: "L7", act: "rescope", scope: "project:ppn" })).rejects.toThrow(/learned in numbertrek/);
    await expect(store.act({ id: "L2", act: "keep" })).rejects.toThrow(/already kept/);
    const kept = await store.act({ id: "L4", act: "keep" });
    kept.text = "changed outside";
    const view = (await store.view())!;
    expect(view.learnings.find((l) => l.id === "L4")!.text).not.toBe("changed outside");
  });

  it("lists a learning unused for 90 days as quiet, and nothing else", () => {
    const l = fixtureLearnings()[1];
    expect(isQuiet(l, new Date())).toBe(false);
    expect(isQuiet({ ...l, use: { count: 1, lastAt: "2026-01-01T00:00:00Z" } }, new Date("2026-12-12T00:00:00Z"))).toBe(true);
  });
});
