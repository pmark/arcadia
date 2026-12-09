import { describe, expect, it } from "vitest";
import { bootstrapPlanSlug } from "../src/projects/controlDocuments.js";

describe("bootstrapPlanSlug", () => {
  it("appends -bootstrap to the Project slug", () => {
    expect(bootstrapPlanSlug("arcadia")).toBe("arcadia-bootstrap");
    expect(bootstrapPlanSlug("my-project")).toBe("my-project-bootstrap");
  });

  it("does not normalize the Project slug", () => {
    expect(bootstrapPlanSlug("")).toBe("-bootstrap");
    expect(bootstrapPlanSlug("Mixed Case")).toBe("Mixed Case-bootstrap");
  });
});
