/**
 * Settings addresses (docs/design/settings/README.md §5.1): each row and field
 * has a stable link that parses to the place it names and back to itself.
 */
import { describe, expect, it } from "vitest";
import { href, parse } from "./router.ts";
import { MOVED, PORTFOLIO_FIELDS, PORTFOLIO_MOVED, PORTFOLIO_ROWS, portfolioSettingsHref, resolveField, resolvePortfolioRow, resolveRow, ROOM_ROWS, ROW_FIELDS, settingsFixFor, settingsHref } from "../design/settingsRows.ts";

describe("Settings links", () => {
  it("the view, every row and every field round-trip through the router", () => {
    expect(parse("#/p/ppn/settings")).toEqual({ name: "project", slug: "ppn", tab: "settings", sheet: null, row: null, field: null });
    expect(href(parse(settingsHref("ppn")))).toBe("#/p/ppn/settings");
    for (const row of ROOM_ROWS) {
      const link = settingsHref("number-trek", row);
      expect(link).toBe(`#/p/number-trek/settings/${row}`);
      expect(parse(link)).toMatchObject({ tab: "settings", row, field: null });
      expect(href(parse(link))).toBe(link);
      for (const field of ROW_FIELDS[row]) {
        const deep = settingsHref("number-trek", row, field as never);
        expect(deep).toBe(`#/p/number-trek/settings/${row}/${field}`);
        expect(parse(deep)).toMatchObject({ tab: "settings", row, field });
        expect(href(parse(deep))).toBe(deep);
      }
    }
  });

  it("row ids are fixed: links in old pings and cards keep working", () => {
    // Changing this list breaks links already sent; add MOVED entries instead of renaming.
    expect(ROOM_ROWS).toEqual(["name", "instructions", "repository", "review", "push", "caps", "look", "icon", "links"]);
    expect(ROW_FIELDS.links).toEqual(["address"]);
    expect(ROW_FIELDS.look).toEqual(["colour", "mark"]);
    expect(ROW_FIELDS.icon).toEqual(["choice", "path"]);
    expect(ROW_FIELDS.caps).toEqual(["at-once", "starts", "tries", "quiet", "longest", "auto", "pause", "day"]);
    for (const [from, to] of Object.entries(MOVED)) {
      expect(ROOM_ROWS).toContain(to);
      expect(ROOM_ROWS).not.toContain(from);
    }
  });

  it("an unknown row or field resolves to nothing, so the view can say so", () => {
    expect(resolveRow("colour")).toBeNull();
    expect(resolveRow("caps")).toBe("caps");
    expect(resolveField("caps", "starts")).toBe("starts");
    expect(resolveField("caps", "nope")).toBeNull();
    expect(parse("#/p/ppn/settings/colour")).toMatchObject({ tab: "settings", row: "colour" });
  });
});

describe("the portfolio's Settings links", () => {
  it("the view, every row and every field round-trip through the router", () => {
    expect(parse("#/settings")).toEqual({ name: "settings", row: null, field: null });
    expect(href(parse(portfolioSettingsHref()))).toBe("#/settings");
    for (const row of PORTFOLIO_ROWS) {
      const link = portfolioSettingsHref(row);
      expect(link).toBe(`#/settings/${row}`);
      expect(parse(link)).toEqual({ name: "settings", row, field: null });
      expect(href(parse(link))).toBe(link);
      for (const field of PORTFOLIO_FIELDS[row]) {
        const deep = portfolioSettingsHref(row, field as never);
        expect(parse(deep)).toEqual({ name: "settings", row, field });
        expect(href(parse(deep))).toBe(deep);
      }
    }
    expect(portfolioSettingsHref("push", "ntfy")).toBe("#/settings/push/ntfy");
  });

  it("row ids are fixed, and an unknown one resolves to nothing", () => {
    expect(PORTFOLIO_ROWS).toEqual(["autopilot", "triage", "starts", "agents", "models", "names", "push", "pings", "digest", "filing", "app-link"]);
    for (const [from, to] of Object.entries(PORTFOLIO_MOVED)) {
      expect(PORTFOLIO_ROWS).toContain(to);
      expect(PORTFOLIO_ROWS).not.toContain(from);
    }
    expect(resolvePortfolioRow("colour")).toBeNull();
    expect(resolvePortfolioRow("digest")).toBe("digest");
  });

  it("a loop refusal naming a rail links to the row that changes it", () => {
    expect(settingsFixFor("ppn", "daily cap reached (12 of 12 starts)")?.href).toBe("#/p/ppn/settings/caps/starts");
    expect(settingsFixFor("ppn", "the daily cap of 6 starts is reached.")?.href).toBe("#/p/ppn/settings/caps/starts");
    expect(settingsFixFor("ppn", "2 of 2 workers running")?.href).toBe("#/p/ppn/settings/caps/at-once");
    expect(settingsFixFor("ppn", "project is paused")?.href).toBe("#/p/ppn/settings/caps/pause");
    expect(settingsFixFor("ppn", "The loop's OFF switch is set.")?.href).toBe("#/settings/autopilot");
    expect(settingsFixFor("ppn", "No such task")).toBeNull();
    expect(settingsFixFor("ppn", null)).toBeNull();
  });
});
