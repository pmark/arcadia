import { describe, expect, it } from "vitest";
import { isOpenCodeGoModelId } from "../src/codingAgents/providerAdapters.js";

describe("isOpenCodeGoModelId", () => {
  it("accepts an exact opencode-go/ id, including nested segments", () => {
    expect(isOpenCodeGoModelId("opencode-go/glm-5")).toBe(true);
    expect(isOpenCodeGoModelId("opencode-go/a/b")).toBe(true);
  });

  it("refuses paid prefixes, odd casing and bare ids", () => {
    for (const model of ["opencode/glm-5", "huggingface/x", "OpenCode-Go/x", "opencode-go", "glm-5"]) {
      expect(isOpenCodeGoModelId(model), model).toBe(false);
    }
  });

  it("refuses an empty id, whitespace and path traversal", () => {
    for (const model of ["opencode-go/", "opencode-go/a b", "opencode-go/../x", "opencode-go/a/../b"]) {
      expect(isOpenCodeGoModelId(model), model).toBe(false);
    }
  });
});
