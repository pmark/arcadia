import { describe, expect, it } from "vitest";
import type { DecisionCard } from "../contract/operator.ts";
import { fixedOption, groupByCause } from "./causes.ts";

const again = [
  { id: "escalate", label: "Ask Arcadia to fix the blocker", consequence: "" },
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
      card("c", { body: "GitHub Actions blocked all four CI jobs before any tests ran. The re-run hit the same billing or spending-limit error." }),
      card("q", { kind: "needs-you", title: "GitHub Actions won't start any jobs because of billing. Will you fix billing?", options: [{ id: "x", label: "I'll fix billing, then re-run the checks", consequence: "" }, { id: "y", label: "Leave it waiting", consequence: "" }] }),
      card("other", { body: "The picture differs by 12 pixels." })
    ];
    const { causes, rest } = groupByCause(cards);
    expect(causes).toHaveLength(1);
    expect(causes[0].members.map(({ card: { id }, optionId }) => [id, optionId])).toEqual([["a", "unblocked"], ["b", "unblocked"], ["c", "unblocked"]]);
    expect(rest.map(({ id }) => id)).toEqual(["q", "other"]);
  });

  it.each([
    "GitHub will not start jobs because of billing.",
    "GitHub Actions won't run the checks: recent payments have failed. The code itself is not at fault.",
    "GitHub won't start this. The job was not started because recent account payments have failed or your spending limit needs to be increased."
  ])("still knows the bill in %j", (body) => {
    expect(groupByCause([card("a", { body })]).causes).toHaveLength(1);
  });

  it("takes in Arcadia's own fix-it card for the same bill", () => {
    // As the host raises it: a fix-it card lists no options (src/loop/fixIt.ts).
    const fixIt = card("f", { kind: "fix-it", title: "GitHub has stopped running your checks", options: [], fixIt: { check: "github-jobs" } as unknown as DecisionCard["fixIt"] });
    const signIn = card("s", { kind: "fix-it", options: [], fixIt: { check: "claude-signin" } as unknown as DecisionCard["fixIt"] });
    const { causes, rest } = groupByCause([fixIt, signIn]);
    expect(causes[0].members).toEqual([{ card: fixIt, optionId: "fixed" }]);
    expect(rest).toEqual([signIn]);
  });

  it.each([
    "GitHub Actions is red on the billing-sync tests.",
    "The GitHub webhook for Stripe billing failed.",
    "Stripe says a payment failed.",
    "Investigate duplicate billing in GitHub.",
    "GitHub Actions failed. The billing page has a typo.",
    "Tests differ by 3 px on the GitHub Billing link.",
    "Reworded the GitHub Actions billing request; e2e snapshot mismatch.",
    "This is not caused by GitHub Actions billing; the test is wrong.",
    "This isn't blocked by GitHub Actions billing.",
    "GitHub Actions passed after the billing issue was cleared; now lint fails.",
    "GitHub Actions won't start any jobs because the runner is offline, not because of billing.",
    "GitHub Actions blocked all jobs because the runner is offline. This is not a billing or spending-limit error.",
    "GitHub Actions won't start any jobs; spending-limit is not the cause.",
    "GitHub Actions won't start any jobs. A failed payment was ruled out.",
    "PR #4 looked blocked by GitHub Actions billing, but it isn't.",
    "GitHub Actions blocked every job. That has nothing to do with the billing or spending-limit error."
  ])("leaves %j a request of its own", (body) => {
    expect(groupByCause([card("a", { body })]).causes).toEqual([]);
  });

  it("never answers a request that has no option for it, a permission, or one already answered", () => {
    const body = "Blocked by GitHub Actions billing.";
    const none = card("a", { body, options: [{ id: "skip", label: "Skip it", consequence: "" }] });
    const permit = card("b", { body, kind: "needs-you", questionKey: "permit:1", title: "Allow GitHub Actions billing access?", options: [{ id: "allow", label: "Allow once", consequence: "" }] });
    const retry = card("r", { body, options: [{ id: "retry", label: "Try again", consequence: "" }] });
    const titled = card("t", { title: "Blocked: Say when work is blocked by GitHub Actions billing", body: "A snapshot differs." });
    const two = card("c", { kind: "needs-you", title: "GitHub Actions billing is off. What now?", options: [{ id: "a", label: "I'll fix billing now", consequence: "" }, { id: "b", label: "I'll fix billing tomorrow", consequence: "" }] });
    const answered = card("d", { body, answer: { optionId: "skip", note: null, by: "operator", answeredAt: "x" } });
    expect([none, permit, two].map(fixedOption)).toEqual([null, null, null]);
    const { causes, rest } = groupByCause([none, permit, two, retry, titled, answered]);
    expect(causes).toEqual([]);
    expect(rest).toEqual([none, permit, two, retry, titled]);
  });
});
