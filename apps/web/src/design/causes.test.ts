import { describe, expect, it } from "vitest";
import type { DecisionCard } from "../contract/operator.ts";
import { fixedOption, groupByCause } from "./causes.ts";

const again = [
  { id: "escalate", label: "Escalate the blocker", consequence: "" },
  { id: "unblocked", label: "Try again", consequence: "" },
  { id: "skip", label: "Skip it", consequence: "" }
];
const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id, project: "garden", taskId: `t-${id}`, kind: "failed", questionKey: `task:${id}`, title: `Blocked: Task ${id}`, body: "", links: [], options: again, recommended: null, createdAt: "2026-12-20T00:00:00Z", batchId: null, answer: null, ...extra
});

describe("requests with one cause", () => {
  it("groups one unpaid GitHub bill across projects, however each request words it", () => {
    const cards = [
      card("a", { body: "PR #4 is blocked by GitHub Actions billing. All jobs were refused." }),
      card("b", { project: "lab", body: "GitHub Actions won't start any job: the note says recent payments failed or the spending limit needs raising." }),
      card("c", { body: "The checks never ran.\nThe owner needs to resolve this in GitHub Billing & plans." }),
      card("q", { kind: "needs-you", title: "GitHub Actions won't start any jobs because of billing. Will you fix billing?", options: [{ id: "x", label: "I'll fix billing, then re-run the checks", consequence: "" }, { id: "y", label: "Leave it waiting", consequence: "" }] }),
      card("other", { body: "The picture differs by 12 pixels." })
    ];
    const { causes, rest } = groupByCause(cards);
    expect(causes).toHaveLength(1);
    expect(causes[0].members.map(({ card: { id }, optionId }) => [id, optionId])).toEqual([["a", "unblocked"], ["b", "unblocked"], ["c", "unblocked"], ["q", "x"]]);
    expect(rest.map(({ id }) => id)).toEqual(["other"]);
  });

  it("takes in Arcadia's own fix-it card for the same bill", () => {
    const fixIt = card("f", { kind: "fix-it", title: "GitHub has stopped running your checks", options: [{ id: "fixed", label: "It's fixed", consequence: "" }, { id: "check-wrong", label: "The check is wrong", consequence: "" }], fixIt: { check: "github-jobs" } as unknown as DecisionCard["fixIt"] });
    expect(groupByCause([fixIt]).causes[0].members).toEqual([{ card: fixIt, optionId: "fixed" }]);
  });

  it.each([
    "GitHub Actions is red on the billing-sync tests.",
    "The GitHub webhook for Stripe billing failed.",
    "Stripe says a payment failed.",
    "Investigate duplicate billing in GitHub.",
    "GitHub Actions failed. The billing page has a typo."
  ])("leaves %j a request of its own", (body) => {
    expect(groupByCause([card("a", { body })]).causes).toEqual([]);
  });

  it("never answers a request that has no option for it, a permission, or one already answered", () => {
    const body = "Blocked by GitHub Actions billing.";
    const none = card("a", { body, options: [{ id: "skip", label: "Skip it", consequence: "" }] });
    const permit = card("b", { body, kind: "needs-you", questionKey: "permit:1", title: "Allow GitHub Actions billing access?", options: [{ id: "allow", label: "Allow once", consequence: "" }] });
    const two = card("c", { kind: "needs-you", title: "GitHub Actions billing is off. What now?", options: [{ id: "a", label: "I'll fix billing now", consequence: "" }, { id: "b", label: "I'll fix billing tomorrow", consequence: "" }] });
    const answered = card("d", { body, answer: { optionId: "skip", note: null, by: "operator", answeredAt: "x" } });
    expect([none, permit, two].map(fixedOption)).toEqual([null, null, null]);
    const { causes, rest } = groupByCause([none, permit, two, answered]);
    expect(causes).toEqual([]);
    expect(rest).toEqual([none, permit, two]);
  });
});
