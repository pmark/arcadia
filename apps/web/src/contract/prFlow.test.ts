import { describe, expect, it } from "vitest";
import { mergeAllWords } from "./prFlow.ts";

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
