import { describe, expect, it } from "vitest";
import { mergeAllWords, nextStep } from "./prFlow.ts";

describe("mergeAllWords", () => {
  it("says both for two", () => {
    expect(mergeAllWords(2)).toBe("Merge both");
    expect(mergeAllWords(2, true)).toBe("Tap again to merge both");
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
    for (const stage of ["ready", "stale", "draft", "checking", "reviewing", "needs-review", "needs-fix"]) {
      expect(nextStep(pr({ stage, owner: stage === "needs-fix" ? "ellis" : "operator" }))).toMatch(/merge/i);
    }
  });
  it("asks only for the operator's Merge when ready", () => {
    expect(nextStep(pr({}))).toBe("Next: your Merge.");
  });
  it("names Ellis while a fix runs", () => {
    expect(nextStep(pr({ stage: "needs-fix", owner: "ellis", fixing: true }))).toMatch(/^Next: Ellis finishes the fix/);
  });
});
