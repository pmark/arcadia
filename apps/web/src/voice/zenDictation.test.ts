import { describe, expect, it } from "vitest";
import { appendWords, scratchLast, zenSpoken } from "./zenDictation.ts";

describe("Zen dictation", () => {
  it("hears whole-phrase commands only", () => {
    expect(zenSpoken("Send it.")).toEqual({ kind: "send" });
    expect(zenSpoken("read it back")).toEqual({ kind: "read" });
    expect(zenSpoken("Scratch that")).toEqual({ kind: "scratch" });
    expect(zenSpoken("new line")).toEqual({ kind: "newline" });
    expect(zenSpoken("close")).toEqual({ kind: "close" });
    expect(zenSpoken("send it to Mira tomorrow")).toEqual({ kind: "words", text: "send it to Mira tomorrow" });
  });

  it("adds words with spaces and capitals", () => {
    expect(appendWords("", "make the moon bigger")).toBe("Make the moon bigger");
    expect(appendWords("Make the moon bigger.", "and blue")).toBe("Make the moon bigger. And blue");
    expect(appendWords("Make it", "blue")).toBe("Make it blue");
    expect(appendWords("Line one\n", "two")).toBe("Line one\nTwo");
  });

  it("scratches the last sentence or line", () => {
    expect(scratchLast("Hello there. How are you")).toBe("Hello there. ");
    expect(scratchLast("One\nTwo")).toBe("One\n");
    expect(scratchLast("Buy milk, then call Mira")).toBe("Buy milk");
    expect(scratchLast("Only one")).toBe("Only");
    expect(scratchLast("One")).toBe("");
  });
});
