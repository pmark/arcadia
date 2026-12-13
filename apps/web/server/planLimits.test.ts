import { describe, expect, it } from "vitest";
import { MAX_PLAN_STEPS, PLAN_LIMITS } from "../../../src/loop/model.ts";
import { PLAN_DRAFT_LIMITS } from "../src/contract/operator.ts";

describe("draft plan limits", () => {
  it("the route checks the same caps the loop does", () => {
    expect(PLAN_DRAFT_LIMITS).toEqual({ ...PLAN_LIMITS, steps: MAX_PLAN_STEPS });
  });
});
