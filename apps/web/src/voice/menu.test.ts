import { describe, expect, it } from "vitest";
import type { BoardStep, DecisionCard } from "../contract/operator.ts";
import { fixtureCards } from "../fixtures/data.ts";
import { cardMenu, cardVoice, changes, confirms, elsewhereOf, hear, isEcho, menuSentence, readBack, stepMenu, stepVoice, topMenu, type Menu } from "./menu.ts";
import { NEEDS_UNKNOWN, type Needs } from "../views/one.ts";

const title = (slug: string) => ({ ppn: "Private Practice Now", arcadia: "Arcadia" })[slug] ?? slug;
const icons = (): DecisionCard => fixtureCards().find((c) => c.id === "card-ppn-icons")!;
/** The home screen's list, holding these keys. */
const holds = (...keys: string[]): Needs => ({ count: keys.length, sure: true, first: null, putOff: false, keys: new Set(keys), aside: new Set() });
const step = (over: Partial<BoardStep> = {}): BoardStep => ({ code: "ARC-9", project: "arcadia", group: "g", kind: "you", title: "Check the phone layout", detail: "", ...over }) as BoardStep;

describe("cardVoice: how a card may be answered by voice", () => {
  it("needs the option's own label when the card has no plain words", () => {
    expect(cardVoice(icons())).toBe("label");
  });
  it("takes a plain yes for a routine card with plain words", () => {
    const c = { ...icons(), plain: { request: true, sentence: "Merge the icons?", tier: "routine", safe: { optionId: "hold" } } } as unknown as DecisionCard;
    expect(cardVoice(c)).toBe("yes");
  });
  it("keeps always-ask, never-routine and fix-it cards on the screen", () => {
    for (const tier of ["always-ask", "never-routine"]) expect(cardVoice({ ...icons(), plain: { request: true, sentence: "x", tier, safe: {} } } as unknown as DecisionCard)).toBe("screen");
    expect(cardVoice({ ...icons(), kind: "fix-it" })).toBe("screen");
    expect(cardVoice({ ...icons(), options: [] })).toBe("screen");
  });
  it("keeps a label-confirmed card on the screen when an option's label is itself a yes word", () => {
    const c = icons();
    expect(cardVoice({ ...c, options: [{ ...c.options[0], label: "Yes" }, ...c.options.slice(1)] })).toBe("screen");
  });
});

describe("stepVoice", () => {
  it("refuses a step with a command or a link", () => {
    expect(stepVoice(step())).toBe(true);
    expect(stepVoice(step({ instructions: [{ text: "Run it", command: "pnpm x" }] }))).toBe(false);
    expect(stepVoice(step({ instructions: [{ text: "Open it", link: "https://x" }] }))).toBe(false);
  });
});

describe("topMenu", () => {
  it("opens a read-only outage by number and reads the evidence and recovery rule", () => {
    const outage = {
      ...icons(), id: "outage", kind: "product-outage" as const, title: "Website is having a problem",
      options: [], answer: null, body: "Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC."
    };
    const top = topMenu({ cards: [outage], steps: [], title, needs: holds("card:outage"), elsewhere: 0 });
    expect(hear("one", top)).toMatchObject({ kind: "item", item: { action: { kind: "open-card", cardId: outage.id } } });
    const menu = cardMenu(outage, title(outage.project));
    expect(menu.intro).toContain(`${outage.body} This request closes when the product recovers.`);
    expect(menu.items.map(({ action }) => action.kind)).toEqual(["back"]);
  });

  it("lists open cards then the operator's own steps, marking screen-only ones", () => {
    const fix = { ...icons(), id: "fix", kind: "fix-it" as const, createdAt: "2026-01-01T00:00:00Z" };
    const m = topMenu({ cards: [icons(), fix], steps: [step(), step({ code: "ARC-10", instructions: [{ text: "Paste", command: "x" }] })], title, needs: holds(`card:${icons().id}`, "card:fix", "step:ARC-9", "step:ARC-10"), elsewhere: 0 });
    expect(m.items.map((i) => i.action.kind)).toEqual(["screen", "open-card", "open-step", "screen"]);
    expect(m.items[0].words).toMatch(/on your screen$/);
    expect(m.intro).toBe("4 things need you.");
  });
  it("says so when nothing waits", () => {
    const m = topMenu({ cards: [], steps: [], title, needs: holds(), elsewhere: 0 });
    expect(menuSentence(m)).toBe("Nothing needs you.");
  });
  it("says the home screen's number: what was put off isn't asked, and what it can't hold is on the screen", () => {
    const needs = { ...holds("card:fix", "merge"), count: 3, putOff: true, aside: new Set([`card:${icons().id}`]) };
    const w = { cards: [icons(), { ...icons(), id: "fix" }], steps: [step()], title, needs };
    const m = topMenu({ ...w, elsewhere: elsewhereOf(w) });
    expect(m.items.map((i) => i.action)).toEqual([{ kind: "open-card", cardId: "fix" }]);
    expect(m.intro).toBe("3 things need you. 2 wait on your screen.");
    // Just answered: one fewer, before the records are read again.
    expect(topMenu({ ...w, cards: [], elsewhere: elsewhereOf(w) }).intro).toBe("2 things need you. They wait on your screen.");
    expect(topMenu({ ...w, cards: [], needs: { ...needs, count: 0 }, elsewhere: 0 }).intro).toBe("Nothing else needs you.");
    expect(topMenu({ ...w, cards: [], needs: NEEDS_UNKNOWN, elsewhere: 0 }).intro).toBe("Arcadia can't tell yet whether anything needs you.");
  });
  it("doesn't say nothing waits after the last known item when something couldn't be read", () => {
    const w = { cards: [icons()], steps: [], title, needs: { ...holds(`card:${icons().id}`), sure: false } };
    expect(topMenu({ ...w, cards: [], elsewhere: elsewhereOf(w) }).intro).toBe("Arcadia can't tell yet whether anything needs you.");
  });
  it("lists a card that arrived since the home screen's list was made", () => {
    const w = { cards: [icons()], steps: [], title, needs: holds(`card:${icons().id}`) };
    const m = topMenu({ ...w, cards: [{ ...icons(), id: "new" }], elsewhere: elsewhereOf(w) });
    expect(m.intro).toBe("1 thing needs you.");
    expect(m.items.map((i) => i.action)).toEqual([{ kind: "open-card", cardId: "new" }]);
  });
  it("pages after five, numbering each page from one", () => {
    const steps = Array.from({ length: 7 }, (_, i) => step({ code: `S-${i}`, title: `Step ${i}` }));
    const m = topMenu({ cards: [], steps, title, needs: holds(...steps.map(({ code }) => `step:${code}`)), elsewhere: 0 });
    expect(menuSentence(m)).toMatch(/5, Arcadia: Step 4, your step\. And 2 more\. Say a number, or say more\.$/);
    expect(menuSentence({ ...m, page: 1 })).toBe("1, Arcadia: Step 5, your step. 2, Arcadia: Step 6, your step. Say a number.");
  });
});

describe("hear", () => {
  const m: Menu = cardMenu(icons(), "Private Practice Now");
  it("takes whole-utterance numbers on the page just spoken", () => {
    expect(hear("one", m)).toMatchObject({ kind: "item", number: 1 });
    expect(hear("Number two.", m)).toMatchObject({ kind: "item", number: 2 });
    expect(hear("nine", m)).toMatchObject({ kind: "unknown" });
  });
  it("names the recommended option", () => {
    expect(m.prompt).toBe("Recommended: 1. Say a number, or back.");
    expect(hear("recommended", m)).toMatchObject({ kind: "item", number: 1 });
  });
  it("hears control words before anything else", () => {
    expect(hear("back", m).kind).toBe("back");
    expect(hear("more", m).kind).toBe("more");
    expect(hear("stop", m).kind).toBe("stop");
    expect(hear("", m).kind).toBe("nothing");
    expect(hear("yes", m).kind).toBe("yes");
    expect(hear("cancel", m).kind).toBe("cancel");
  });
  it("matches a word from one item, never a negated one", () => {
    expect(hear("redraw some first", m)).toMatchObject({ kind: "item", number: 2 });
    expect(hear("don't hold it", m).kind).toBe("unknown");
  });
  it("doesn't take ok or sure as yes", () => {
    expect(hear("ok", m).kind).toBe("unknown");
    expect(hear("sure", m).kind).toBe("unknown");
  });
});

describe("read-back and confirmation", () => {
  it("asks for the option's label on a card without plain words", () => {
    const action = { kind: "answer" as const, cardId: "card-ppn-icons", optionId: "hold" };
    expect(readBack(action, { card: icons() })).toMatch(/To answer, say Hold it\. Or say cancel\.$/);
    expect(confirms("yes", action, icons())).toBe(false);
    expect(confirms("Hold it.", action, icons())).toBe(true);
  });
  it("takes yes for a step, and says what starts next", () => {
    const s = step({ planTask: "t-1" });
    expect(readBack({ kind: "step-done", code: s.code }, { step: s })).toMatch(/Only if you really did it\. Its plan's next steps can then start\. Say yes, or cancel\.$/);
    expect(confirms("yeah", { kind: "step-done", code: s.code })).toBe(true);
    expect(confirms("okay", { kind: "step-done", code: s.code })).toBe(false);
  });
  it("only answers and done marks change anything", () => {
    expect(changes({ kind: "open-card", cardId: "x" })).toBe(false);
    expect(changes({ kind: "answer", cardId: "x", optionId: null })).toBe(true);
    expect(changes({ kind: "step-done", code: "x" })).toBe(true);
  });
  it("offers Done and the steps on a step menu", () => {
    const sm = stepMenu(step({ instructions: [{ text: "Look at it" }] }), "Arcadia");
    expect(sm.items.map((i) => i.action.kind)).toEqual(["step-done", "read-steps", "back"]);
  });
});

describe("isEcho", () => {
  it("drops Arcadia's own words heard back by the mic", () => {
    expect(isEcho("say a number or say more", "Two things need you. Say a number, or say more.")).toBe(true);
    expect(isEcho("one", "Say a number.")).toBe(false);
    expect(isEcho("hold it please now", "Say a number.")).toBe(false);
  });
});
