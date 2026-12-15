import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../fixtures/source.ts";
import { SourceProvider } from "../client/data.tsx";
import { boardPick, focusOrder } from "../views/Focus.tsx";
import { afterChoices, cantPark, dateChoices, groupMates, ParkPanel, Shelf, shelfSections, withoutParked } from "./BackBurner.tsx";

describe("the back burner on the board", () => {
  it("keeps parked steps out of the pick, the n order and the project rows", async () => {
    const s = createFixtureSource();
    const full = await s.board();
    const parked = full.steps.filter((step) => step.parked).map((step) => step.code);
    expect(parked.sort()).toEqual(["AR-3", "AR-4", "NT-3"]);
    const b = withoutParked(full);
    expect(b.steps.some((step) => step.parked)).toBe(false);
    expect(parked).not.toContain(boardPick(b)?.code);
    expect(focusOrder(b, []).map((f) => f.id)).not.toEqual(expect.arrayContaining(parked));
  });

  it("orders the shelf by how each comes back", async () => {
    const full = await createFixtureSource().board();
    expect(shelfSections(full).map((section) => [section.kind, section.entries.map((e) => e.steps[0].code)])).toEqual([
      ["date", ["AR-3"]],
      ["after", ["NT-3"]],
      ["someday", ["AR-4"]]
    ]);
  });

  it("draws one row folded, with the count, and nothing when the shelf is empty", async () => {
    const full = await createFixtureSource().board();
    const html = renderToStaticMarkup(createElement(Shelf, { board: full, brandOf: () => null }));
    expect(html).toContain("Back burner");
    expect(html).toContain(", 3 parked");
    expect(html).toContain('aria-expanded="false"');
    expect(renderToStaticMarkup(createElement(Shelf, { board: withoutParked(full), brandOf: () => null }))).toBe("");
  });

  it("parks with a way back, comes back by hand, and lets go into Done", async () => {
    const s = createFixtureSource();
    await expect(Promise.resolve().then(() => s.markStep("PPN-1", { park: { wake: { kind: "after", step: "PPN-1" } } }))).rejects.toThrow(/itself/);
    const parked = await s.markStep("PPN-1", { park: { wake: { kind: "someday" }, why: "Later." } });
    expect(parked.parked).toMatchObject({ wake: { kind: "someday" }, why: "Later." });
    expect((await s.markStep("PPN-1", { park: null })).parked).toBeUndefined();
    const gone = await s.markStep("AR-4", { letGo: {} });
    expect(gone).toMatchObject({ doneBy: "let-go" });
    expect(gone.parked).toBeUndefined();
  });

  it("offers dates, steps to wait for and group mates from what's real", async () => {
    const full = await createFixtureSource().board();
    const [monday, month] = dateChoices(new Date(2026, 11, 15, 15, 0));
    expect(monday.on.getDay()).toBe(1);
    expect(monday.on.getDate()).toBe(21);
    expect(monday.label).toBe("Mon 21");
    expect(month.on.getMonth()).toBe(0);
    // A month from Jan 31 is the last day of February, not March 3.
    const [, short] = dateChoices(new Date(2027, 0, 31, 9, 0));
    expect([short.on.getMonth(), short.on.getDate()]).toEqual([1, 28]);
    const ppn1 = full.steps.find((s) => s.code === "PPN-1")!;
    expect(afterChoices(ppn1, full).every((s) => s.project === "ppn" && s.code !== "PPN-1" && !s.parked)).toBe(true);
    expect(groupMates(ppn1, full).every((s) => s.group === ppn1.group)).toBe(true);
    expect(cantPark({ ...ppn1, doneAt: "2026-12-01T00:00:00Z" })).toMatch(/done/);
  });

  it("shows a parked step's way back with Bring back and Let go on its sheet", async () => {
    const s = createFixtureSource();
    const full = await s.board();
    const ar4 = full.steps.find((step) => step.code === "AR-4")!;
    const html = renderToStaticMarkup(createElement(SourceProvider, { source: s, children: createElement(ParkPanel, { step: ar4, board: full }) }));
    expect(html).toContain("On the back burner: someday");
    expect(html).toContain("Bring back");
    expect(html).toContain("Let go");
  });
});
