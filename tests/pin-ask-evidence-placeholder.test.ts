import { describe, expect, it } from "vitest";
import { evidenceHasPlaceholder, requiresManagedDocumentTransition } from "../src/ask/agentAsk.js";

describe("requiresManagedDocumentTransition", () => {
  it.each(["outcome", "milestone", "plan", "decision", "action", "log", "project_update", "complete", "split"] as const)("requires a managed document transition for %s", (intent) => {
    expect(requiresManagedDocumentTransition(intent)).toBe(true);
  });

  it.each(["proposal", "artifact", "auto"] as const)("requires no managed document transition for %s", (intent) => {
    expect(requiresManagedDocumentTransition(intent)).toBe(false);
  });
});

describe("evidenceHasPlaceholder", () => {
  it("detects a placeholder note among filled notes", () => {
    expect(evidenceHasPlaceholder([{ note: "ok" }, { note: "x <" + "REPLACE: fill>" }])).toBe(true);
  });

  it("finds no placeholder in empty evidence", () => {
    expect(evidenceHasPlaceholder([])).toBe(false);
  });

  it("finds no placeholder in a null note", () => {
    expect(evidenceHasPlaceholder([{ note: null }])).toBe(false);
  });

  it("finds no placeholder in a note missing the opening angle bracket", () => {
    expect(evidenceHasPlaceholder([{ note: "REPLACE:" }])).toBe(false);
  });
});
