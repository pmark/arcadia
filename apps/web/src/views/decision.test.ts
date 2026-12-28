import { describe, expect, it } from "vitest";
import type { DecisionCard } from "../contract/operator.ts";
import { careOf, decisionOf } from "./decision.ts";

const card = (over: Partial<DecisionCard>): DecisionCard => ({ id: "c", project: "shop", taskId: null, kind: "needs-you", questionKey: "q", title: "Which picture goes first?", body: "", links: [], options: [{ id: "a", label: "The garden", consequence: "" }, { id: "b", label: "The fence", consequence: "" }], recommended: null, createdAt: "2026-12-01T00:00:00Z", batchId: null, answer: null, ...over });
const put = (one: DecisionCard) => decisionOf({ kind: "ask", key: `card:${one.id}`, card: one }, []);
const plain = { sentence: "The builder wants to read one page.", happens: "It reads a page", undo: "Nothing changes", cost: "Free", seenBy: "Nobody", tier: "check" as const, safe: { label: "Don't allow", optionId: "no" }, request: "Read the page" };
const permit = card({ questionKey: "permit:1", options: [{ id: "yes", label: "Allow once", consequence: "" }, { id: "no", label: "Don't allow", consequence: "" }], plain });

describe("a request as one decision", () => {
  it("makes a yes only of what Arcadia recommends", () => {
    expect(put(card({ recommended: "b" })).yes.label).toBe("The fence");
    const open = put(card({}));
    expect([open.yes, open.others.map(({ label }) => label)]).toEqual([{ label: "Show me", does: { kind: "open" } }, ["The garden", "The fence"]]);
  });

  it("gives only a permission its own no, and never offers that no as the yes", () => {
    expect([put(permit).yes.label, put(permit).no?.label]).toEqual(["Allow once", "Don't allow"]);
    expect(put({ ...permit, questionKey: "q", recommended: "no" }).no).toBeNull();
    expect(put({ ...permit, recommended: "no" }).yes.label).toBe("Allow once");
  });

  it("warns about money, other people and what can't be undone, and says so when nobody knows", () => {
    const yes = { label: "Go", consequence: "" };
    expect(careOf(permit, yes)).toBe("");
    expect(careOf({ ...permit, plain: { ...plain, cost: "$12", seenBy: "Everyone who visits", undo: "Not once it's out" } }, yes)).toBe("It costs $12. Seen by everyone who visits. Can it be undone? Not once it's out.");
    expect(careOf({ ...permit, plain: { ...plain, cost: "Unknown", undo: "Unknown" } }, yes)).toBe("Arcadia can't tell what it costs. Arcadia can't tell whether it can be undone.");
    const deploy = put(card({ title: "Publish the new page?", recommended: "a" }));
    expect([deploy.care !== "", deploy.confirm]).toEqual([true, true]);
  });
});
