/**
 * Settings addresses (docs/design/settings/README.md §5.1): each row and field
 * has a stable link that parses to the place it names and back to itself.
 */
import { describe, expect, it } from "vitest";
import { href, parse } from "./router.ts";
import { MOVED, resolveField, resolveRow, ROOM_ROWS, ROW_FIELDS, settingsHref } from "../design/settingsRows.ts";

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
    expect(ROOM_ROWS).toEqual(["name", "instructions", "repository", "review", "push", "caps", "look"]);
    expect(ROW_FIELDS.look).toEqual(["colour", "mark"]);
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
