import { describe, expect, it } from "vitest";
import { samePath, shortBranch } from "../src/git/worktrees.js";

describe("shortBranch", () => {
  it("strips a leading refs/heads/", () => {
    expect(shortBranch("refs/heads/claude/x")).toBe("claude/x");
  });

  it("returns a bare branch name unchanged", () => {
    expect(shortBranch("main")).toBe("main");
  });

  it("leaves a remote ref unchanged because only refs/heads/ is stripped", () => {
    expect(shortBranch("refs/remotes/origin/main")).toBe("refs/remotes/origin/main");
  });

  it("returns null for null", () => {
    expect(shortBranch(null)).toBeNull();
  });
});

describe("samePath", () => {
  it("treats a path with .. as equal to its resolved form", () => {
    expect(samePath("/a/b/../c", "/a/c")).toBe(true);
  });

  it("treats two different paths as different", () => {
    expect(samePath("/a/b", "/a/c")).toBe(false);
  });
});
