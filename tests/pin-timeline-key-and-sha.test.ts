import { describe, expect, it } from "vitest";
import { projectFromKey, shortSha } from "../src/timeline/collectors/context.js";

describe("projectFromKey", () => {
  it("splits a project/action key into its project and action", () => {
    expect(projectFromKey("arcadia/pin-x")).toEqual({ project: "arcadia", action: "pin-x" });
  });

  it("returns only the project for a key without an action", () => {
    expect(projectFromKey("arcadia")).toEqual({ project: "arcadia" });
  });

  it("keeps the first two segments of a key with extra slashes", () => {
    expect(projectFromKey("a/b/c")).toEqual({ project: "a", action: "b" });
  });

  it("returns an empty object for empty and missing keys", () => {
    expect(projectFromKey("")).toEqual({});
    expect(projectFromKey(null)).toEqual({});
    expect(projectFromKey(undefined)).toEqual({});
  });
});

describe("shortSha", () => {
  it("shortens a commit id to its first ten characters", () => {
    expect(shortSha("0123456789abcdef")).toBe("0123456789");
  });

  it("keeps a commit id shorter than ten characters whole", () => {
    expect(shortSha("abc")).toBe("abc");
  });

  it("returns an empty string for empty and missing commit ids", () => {
    expect(shortSha("")).toBe("");
    expect(shortSha(null)).toBe("");
    expect(shortSha(undefined)).toBe("");
  });
});
