import { describe, expect, it } from "vitest";
import { inWindow, normalizeTime } from "../src/timeline/schema.js";

describe("normalizeTime", () => {
  it("converts an offset time string to its UTC instant", () => {
    expect(normalizeTime("2026-11-26T09:36:45-08:00")).toBe("2026-11-26T17:36:45.000Z");
  });

  it("converts a Date to its UTC instant", () => {
    expect(normalizeTime(new Date(Date.UTC(2026, 10, 26, 17, 36, 45)))).toBe("2026-11-26T17:36:45.000Z");
  });

  it("reads a date-only string as UTC midnight", () => {
    expect(normalizeTime("2026-11-26")).toBe("2026-11-26T00:00:00.000Z");
  });

  it("returns null for empty, missing and unparseable input", () => {
    expect(normalizeTime("")).toBeNull();
    expect(normalizeTime(null)).toBeNull();
    expect(normalizeTime(undefined)).toBeNull();
    expect(normalizeTime("not a date")).toBeNull();
  });
});

describe("inWindow", () => {
  const window = { since: new Date("2026-11-26T00:00:00Z"), until: new Date("2026-11-27T00:00:00Z") };

  it("includes both edges of the window", () => {
    expect(inWindow("2026-11-26T00:00:00.000Z", window)).toBe(true);
    expect(inWindow("2026-11-27T00:00:00.000Z", window)).toBe(true);
  });

  it("excludes instants just outside the window and unparseable times", () => {
    expect(inWindow("2026-11-27T00:00:00.001Z", window)).toBe(false);
    expect(inWindow("2026-11-25T23:59:59.999Z", window)).toBe(false);
    expect(inWindow("garbage", window)).toBe(false);
  });
});
