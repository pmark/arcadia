import { describe, expect, it } from "vitest";

import { sanitizeOutput } from "../src/sessions/validationEvidence.js";

describe("sanitizeOutput", () => {
  it.each([
    ["a\u001b[31mred\u001b[0mb", "aredb"],
    ["\u001b]0;title\u0007after", "after"]
  ])("strips terminal escapes from %j", (input, expected) => {
    expect(sanitizeOutput(input)).toBe(expected);
  });

  it("normalises CRLF and lone CR line endings to LF", () => {
    expect(sanitizeOutput("x\r\ny\rz")).toBe("x\ny\nz");
  });

  it("keeps tabs and newlines", () => {
    expect(sanitizeOutput("t\tn\nq")).toBe("t\tn\nq");
  });

  it.each(["a\u0007b\u0000c", "a\u200bb\u202ec"])("replaces control and format characters in %j with ?", (input) => {
    expect(sanitizeOutput(input)).toBe("a?b?c");
  });
});
