import { describe, expect, it } from "vitest";
import { approvalFor, approvalLines, type ApprovalsRead } from "./approvalLines.ts";
import type { ActivationCard } from "../src/contract/governedActivation.ts";
const card = (over: Partial<ActivationCard> = {}): ActivationCard => ({ id: "a", digest: "d".repeat(64), title: "Approve the sample Plan", project: "sample-app", plan: "regression", revision: "r", action: "A1", model: "m", effort: "high", actions: [], effect: "e", does: [], never: [], receipt: null, ...over });
const room = { slug: "sample-app", title: "Sample App" };
const read = (items: ActivationCard[], setup: string | null = null): ApprovalsRead => ({ items, problems: [{ id: "broken", message: "bad pair" }], setup });
describe("Plan approval lines for Rowan and the TLDR", () => {
 it("matches a card to its Project by slug or title, and Arcadia's own room hears all", () => {
  expect(approvalFor({ project: "Sample App" }, room)).toBe(true);
  expect(approvalFor({ project: "other" }, room)).toBe(false);
  expect(approvalFor({ project: "other" }, room, true)).toBe(true);
 });
 it("puts an unapproved card under waiting, with the host's reason when Approve is off", () => {
  const lines = approvalLines(read([card()], "Approve is off on this Mac."), room);
  expect(lines.needs).toEqual([expect.stringContaining("Plan approval waiting on the operator: \"Approve the sample Plan\"")]);
  expect(lines.needs[0]).toContain("Approve is off on this Mac.");
  expect(lines.stuck).toEqual([]);
 });
 it("tells a succeeded card as done with its next step, a refused one as stuck, and skips a live run", () => {
  const lines = approvalLines(read([
   card({ id: "ok", receipt: { status: "succeeded", reason: "DONE", message: "First Plan activated locally.", next: "Open a Project PR." } }),
   card({ id: "no", title: "Refused one", receipt: { status: "refused", reason: "DIRTY", message: "Checkout has changes.", next: "Commit them." } }),
   card({ id: "run", title: "Running one", receipt: { status: "running", reason: "STARTED", message: "m", next: "n" } })
  ]), room);
  expect(lines.done[0]).toContain("went through (First Plan activated locally.) Next step from its receipt: Open a Project PR.");
  expect(lines.stuck).toEqual(["Plan approval \"Refused one\" didn't go through: DIRTY: Checkout has changes. Commit them. It can be approved again from Focus once that is fixed."]);
  expect(lines.needs).toEqual([]);
 });
 it("offers a stale run again and lists unreadable card files only in Arcadia's own room", () => {
  const stale = card({ receipt: { status: "running", reason: "STARTED", message: "m", next: "n", stale: true } });
  expect(approvalLines(read([stale]), room).needs[0]).toContain("can be approved again");
  expect(approvalLines(read([]), room).stuck).toEqual([]);
  expect(approvalLines(read([]), room, true).stuck).toEqual(["A Plan approval card file (broken) can't be shown: bad pair"]);
 });
 it("is empty when the list couldn't be read", () => {
  expect(approvalLines(null, room)).toEqual({ needs: [], stuck: [], done: [] });
 });
});
