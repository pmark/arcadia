import { describe, expect, it } from "vitest";
import { dayWords } from "./Conversation.tsx";

describe("dayWords", () => {
  const now = new Date(2026, 11, 12, 9, 0);
  it("says Today and Yesterday, then the date", () => {
    expect(dayWords(new Date(2026, 11, 12, 1).toISOString(), now)).toBe("Today");
    expect(dayWords(new Date(2026, 11, 11, 23).toISOString(), now)).toBe("Yesterday");
    expect(dayWords(new Date(2026, 11, 10, 18).toISOString(), now)).toMatch(/Dec.*10/);
    expect(dayWords(new Date(2025, 11, 10, 18).toISOString(), now)).toMatch(/2025/);
  });
});
