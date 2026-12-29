import { describe, expect, it } from "vitest";
import { mergeAllWords, nextStep } from "./prFlow.ts";

describe("mergeAllWords", () => {
  it("says both for two", () => {
    expect(mergeAllWords(2)).toBe("Merge both");
  });
  it("counts three or more", () => {
    expect(mergeAllWords(3)).toBe("Merge all 3");
    expect(mergeAllWords(5, true)).toBe("Tap again to merge all 5");
  });
});

describe("nextStep", () => {
  const base = { stage: "ready", owner: "operator" } as const;
  const pr = (over: Record<string, unknown>) => ({ ...base, ...over }) as unknown as Parameters<typeof nextStep>[0];
  it("ends every road at the operator's Merge", () => {
    for (const stage of ["ready", "draft", "checking", "reviewing", "needs-review", "needs-fix"]) {
      expect(nextStep(pr({ stage, owner: stage === "needs-fix" ? "ellis" : "operator" }))).toMatch(/merge/i);
    }
  });
  it("asks only for the operator's Merge when ready", () => {
    expect(nextStep(pr({}))).toBe("Next: your Merge.");
  });
  it("never says Arcadia merges one from a fork", () => {
    const at = { repo: "acme/shop", stage: "checking", owner: "github" };
    expect(nextStep(pr({ ...at, headRepo: "acme/shop" }), true)).toContain("Then Arcadia merges it");
    expect(nextStep(pr({ ...at, headRepo: "someone/shop" }), true)).toContain("Then your Merge.");
    expect(nextStep(pr({ ...at, headRepo: "someone/shop", stage: "needs-review", owner: "operator" }), true)).toContain("press Review");
  });
  it("recommends archiving only with the reason it is safe", () => {
    const why = "Safe to archive: main already has everything in it.";
    expect(nextStep(pr({ stage: "stale", move: "archive", archive: { safe: true, why } }))).toBe(why);
    const lost = nextStep(pr({ stage: "stale", move: "ready", archive: { safe: false, why: "Not shown safe to archive." } }));
    expect(lost).toBe("Not shown safe to archive. Get it moving: Arcadia fixes and reviews it.");
    expect(nextStep(pr({ stage: "stale", move: "archive" }))).toMatch(/couldn't check/);
  });
  it("names Ellis while a fix runs", () => {
    expect(nextStep(pr({ stage: "needs-fix", owner: "ellis", fixing: true }))).toMatch(/^Next: Ellis finishes the fix/);
  });
});
