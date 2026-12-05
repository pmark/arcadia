import { describe, expect, it } from "vitest";
import { describeModelRuleChoice, type ModelRuleChoice } from "../src/sessions/modelRule.js";

function choice(overrides: Partial<ModelRuleChoice>): ModelRuleChoice {
  return {
    version: 1,
    rule: "Decision 0290 A",
    ruleClass: "non_source",
    reason: "it is test work",
    selected: { model: "m1", effort: "e2_standard", tier: "standard", bindingId: "b1" },
    used: { model: "m1", effort: "medium", bindingId: "b1" },
    departure: null,
    ...overrides
  };
}

describe("describeModelRuleChoice", () => {
  it("names the used model, effort and reason when the rule was followed", () => {
    expect(describeModelRuleChoice(choice({}))).toBe("Decision 0290 A chose m1 at medium (it is test work).");
  });

  it("says default when the used effort is null", () => {
    expect(describeModelRuleChoice(choice({ reason: "r", used: { model: "m1", effort: null, bindingId: "b1" } }))).toBe(
      "Decision 0290 A chose m1 at default (r)."
    );
  });

  it("names the selected model, effort, reason and departure when the Session departed", () => {
    // The line prints the stored effort verbatim; "high" is the criterion's wording, not a ReasoningEffort id.
    const high = "high" as string as ModelRuleChoice["selected"]["effort"];
    const departed = choice({
      ruleClass: "source",
      reason: "it is source work",
      selected: { model: "m-opus", effort: high, tier: "heavy", bindingId: null },
      used: { model: "m1", effort: "medium", bindingId: "b1" },
      departure: "no enabled binding offers it"
    });
    expect(describeModelRuleChoice(departed)).toBe(
      "Decision 0290 A selected m-opus at high (it is source work) and departed: no enabled binding offers it"
    );
  });
});
