import { describe, expect, it } from "vitest";
import type { DecisionCard, Portfolio, ProjectWorkStatus, Trouble } from "../contract/operator.ts";
import { careFor, careOf, decisionOf } from "./decision.ts";
import { withStopped } from "./one.ts";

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

  it("asks twice for a price in the title, and for any other answer that is weighty or always deliberate", () => {
    const price = put(card({ title: "Renew the address for $12?", options: [{ id: "a", label: "Renew it", consequence: "" }], recommended: "a" }));
    expect([price.care !== "", price.confirm]).toEqual([true, true]);
    const twice = (one: DecisionCard) => {
      const decision = put(one);
      return decision.others.map((choice) => careFor(decision, { kind: "answer", card: one, choice }).twice);
    };
    expect(twice(card({}))).toEqual([false, false]);
    expect(twice(card({ plain: { ...plain, tier: "always-ask" } }))).toEqual([true, true]);
    expect(twice(card({ options: [{ id: "a", label: "Wait", consequence: "" }, { id: "b", label: "Send it to customers", consequence: "" }] }))).toEqual([false, true]);
  });

  it("asks once about stopped work that has its own card already", () => {
    const stopped: Trouble = { taskId: "t1", title: "Add the new photos", who: "nobody", canRetry: true };
    const portfolio = { projects: [{ slug: "shop", title: "Shop", troubles: [stopped] }] } as unknown as Portfolio;
    const own = card({ kind: "failed", taskId: "t1" });
    expect(withStopped([{ kind: "ask", key: "card:c", card: own }], portfolio, [])).toHaveLength(1);
  });

  it("asks to try again what stopped with nobody on it, and shows it when another try won't help", () => {
    const stopped: Trouble = { taskId: "t1", title: "Add the new photos", who: "nobody", canRetry: true };
    const portfolio = (troubles: Trouble[], over = {}) => ({ projects: [{ slug: "shop", title: "Shop", troubles, ...over }] }) as unknown as Portfolio;
    const asked = (trouble: Trouble) => {
      const [front] = withStopped([], portfolio([trouble]), []);
      return decisionOf(front as Parameters<typeof decisionOf>[0], []);
    };
    const again = asked(stopped);
    expect([again.sentence, again.yes, again.at]).toEqual(["“Add the new photos” stopped. Try again?", { label: "Try again", does: { kind: "retry", key: "task:t1", project: "shop", taskId: "t1" } }, "shop"]);
    expect(asked({ ...stopped, canRetry: false }).yes).toEqual({ label: "Show me", does: { kind: "open" } });
    // What Arcadia has isn't asked, nor anything in a project that is paused or can't be read.
    expect(withStopped([], portfolio([{ ...stopped, who: "arcadia" }]), [])).toEqual([]);
    expect(withStopped([], portfolio([stopped], { paused: true }), [])).toEqual([]);
    expect(withStopped([], portfolio([stopped]), [{ project: "shop", cause: "off" } as ProjectWorkStatus])).toEqual([]);
    // The host already ranks it: one request, not two.
    const ranked = withStopped([], portfolio([stopped]), []);
    expect(withStopped(ranked, portfolio([stopped]), [])).toHaveLength(1);
  });
});
