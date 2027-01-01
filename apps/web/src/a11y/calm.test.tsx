/**
 * Amber only when the operator is needed (docs/design/calm/README.md §3.1,
 * slice 1). The whole app, drawn over the fixtures with every card that asks
 * something answered, still holds drafts waiting for a Start, failed tasks,
 * a design with choices, steps that are the operator's and work to merge;
 * none of them may draw amber. The same fixtures with their cards open must.
 * The one exception is the merge button, amber while pull requests wait on
 * the operator's merge (docs/design/calm/amber-audit.md, "Kept by exception").
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { needsYouNow } from "../design/attention.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { digestSentence } from "../design/digest.ts";
import { FIXTURE_NOW } from "../fixtures/data.ts";
import { remembered } from "../views/Focus.tsx";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function draw(source: OperatorSource, hash: string, labs = true) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs={labs} />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 6; i++) await tick();
}

/** Every amber mark the app draws: the ▲ glyph, the badge, the amber count, the amber edges, Zen's ▲. */
const AMBER = ['[data-status="attention"]', ".nav-badge", ".count:not([data-tone])", ".plan-row[data-need]", ".zen-amber", ".companion-fab[data-urgent]"].join(", ");
const MERGE = ".merge-fab";
const amberIn = () => [...document.querySelectorAll(AMBER)].filter((el) => !el.closest(MERGE));
const named = (el: Element) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""} ${el.getAttribute("aria-label") ?? el.textContent ?? ""}`.trim();

const PLACES = ["#/", "#/projects", "#/p/ppn", "#/p/ppn/docs", "#/p/arcadia", "#/p/numbertrek", "#/p/midi", "#/p/rebuster", "#/p/ppn/plan/intake-v2"];

/** The fixtures with every card that asks something answered with its first option. */
async function calmSource(): Promise<OperatorSource> {
  const source = createFixtureSource();
  for (const card of (await source.cards({ open: true })).filter(needsYouNow)) await source.answerCard(card.id, { optionId: card.options[0].id });
  return source;
}

describe("amber only for what needs the operator", () => {
  it("draws no amber anywhere when no card needs the operator, though drafts, failures and work to merge remain", async () => {
    const source = await calmSource();
    expect((await source.cards({ open: true })).filter(needsYouNow)).toEqual([]);
    // The calm world is not empty: each former leak's cause is still in it.
    const tasks = (await Promise.all((await source.portfolio()).projects.map((p) => source.project(p.slug)))).flatMap((p) => p.tasks);
    expect(tasks.some((t) => t.status === "failed")).toBe(true);
    const plans = (await source.portfolio()).projects.flatMap((p) => p.plans?.toStart ?? []);
    expect(plans.length).toBeGreaterThan(0);
    expect((await source.weather()).health).not.toBe("attention");
    const { waiting } = await createFixturePrFlow().view();
    for (const hash of PLACES) {
      await draw(source, hash);
      // Finished changes waiting for their press do need the operator: the one count says so, in the header and on the Portfolio, and nothing else is amber.
      const counts = [document.querySelector(".nav-badge"), document.querySelector("a.needs-row")].filter((el) => el !== null);
      for (const el of counts) expect(Number(/\d+/.exec(el.textContent ?? "")?.[0])).toBe(waiting);
      expect({ hash, amber: amberIn().filter((el) => !counts.some((count) => count.contains(el))).map(named) }).toEqual({ hash, amber: [] });
    }
    // The merge button's amber says pull requests wait on the operator, in words too.
    const fab = document.querySelector(".merge-fab");
    if (fab?.querySelector('[data-status="attention"]')) expect(fab.getAttribute("aria-label")).toMatch(/waiting on you/);
  });

  it("draws the badge and the ▲ when cards do need the operator", async () => {
    await draw(createFixtureSource(), "#/everything");
    const badge = document.querySelector(".nav-badge");
    expect(badge?.textContent).toMatch(/^\d+$/);
    await draw(createFixtureSource(), "#/focus");
    expect(document.querySelectorAll('[data-status="attention"]').length).toBeGreaterThan(0);
  });
});

describe("the calm default state", () => {
  const spoken: string[] = [];
  function fakeSpeech() {
    spoken.length = 0;
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {}, speak: (u: { text: string }) => spoken.push(u.text) } });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as { speechSynthesis?: unknown }).speechSynthesis;
    localStorage.clear();
  });

  it("says Nothing needs you plainly on Focus when no card needs the operator, and speaks it when voice is on", async () => {
    fakeSpeech();
    await draw(await calmSource(), "#/focus");
    const stage = document.querySelector(".calm-stage");
    expect(stage?.querySelector("h2")?.textContent).toBe("Nothing needs you.");
    expect(stage?.querySelector('[data-status="done"]')).not.toBeNull();
    expect(amberIn().map(named)).toEqual([]);
    expect(spoken.filter((t) => t.startsWith("Nothing needs you."))).toHaveLength(1);
    // The words spoken are the words shown.
    expect(spoken[0]).toBe(`Nothing needs you. ${stage?.querySelector("p")?.textContent}`);
  });

  it("stays silent with voice off, and is not calm while a card needs the operator", async () => {
    fakeSpeech();
    await draw(await calmSource(), "#/focus", false);
    expect(document.querySelector(".calm-stage h2")?.textContent).toBe("Nothing needs you.");
    expect(spoken).toEqual([]);
    await draw(createFixtureSource(), "#/focus");
    expect(document.querySelector(".calm-stage")).toBeNull();
    expect(spoken.filter((t) => t.startsWith("Nothing needs you."))).toEqual([]);
  });
});

describe("the since-you-were-away digest", () => {
  const spoken: string[] = [];
  function fakeSpeech() {
    spoken.length = 0;
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {}, speak: (u: { text: string }) => spoken.push(u.text) } });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as { speechSynthesis?: unknown }).speechSynthesis;
    localStorage.clear();
    remembered.spokenSince = null;
  });

  /** The fixtures, with the operator last seen four hours before the fixtures' now. */
  const awaySource = () => createFixtureSource({ now: () => FIXTURE_NOW, visits: { lastSeenAt: new Date(Date.parse(FIXTURE_NOW) - 4 * 3_600_000).toISOString(), digestSince: null } });
  const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });

  it("counts merged, stuck and needs-you since the last visit, and expands to one row per item", async () => {
    const source = awaySource();
    const digest = await source.digest!();
    const sentence = digestSentence(digest, new Date())!;
    expect(digest.merged.length).toBe(2);
    expect(digest.stuck.length).toBeGreaterThan(0);
    expect(digest.needYou.length).toBe((await source.cards({ open: true })).filter(needsYouNow).length);
    expect(sentence).toMatch(new RegExp(`^Since .+: 2 merged, ${digest.stuck.length} stuck, ${digest.needYou.length} need you\\.$`));

    await draw(source, "#/focus");
    const toggle = document.querySelector(".digest-line .digest-toggle");
    expect(toggle?.getAttribute("aria-label")).toBe(`${sentence} Show each.`);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll(".digest-row")).toHaveLength(0);

    await click(toggle);
    const rows = [...document.querySelectorAll(".digest-row")];
    const all = [...digest.needYou, ...digest.stuck, ...digest.merged];
    expect(all.length).toBeLessThanOrEqual(12);
    expect(rows).toHaveLength(all.length);
    expect(rows.map((r) => r.getAttribute("aria-label")!.split(":")[0])).toEqual([...digest.needYou.map(() => "Needs you"), ...digest.stuck.map(() => "Stuck"), ...digest.merged.map(() => "Merged")]);
    // A need-you row opens its card on the stage.
    expect(rows[0].getAttribute("href")).toBe(`#/focus/card/${digest.needYou[0].id}`);

    // Got it folds it away.
    await click([...document.querySelectorAll(".digest-line button")].find((b) => b.textContent === "Got it"));
    for (let i = 0; i < 4; i++) await tick();
    expect(document.querySelector(".digest-line")).toBeNull();
    expect((await source.digest!()).since).toBeNull();
  });

  it("is read aloud once on arrival when voice is on, before the calm sentence, and not on the next visit", async () => {
    fakeSpeech();
    const source = awaySource();
    for (const card of (await source.cards({ open: true })).filter(needsYouNow)) await source.answerCard(card.id, { optionId: card.options[0].id });
    const sentence = digestSentence(await source.digest!(), new Date())!;
    expect(sentence).toMatch(/0 need you\.$/);
    await draw(source, "#/focus");
    const calm = document.querySelector(".calm-stage p")?.textContent;
    expect(spoken).toEqual([`${sentence} Nothing needs you. ${calm}`]);
    await draw(source, "#/focus");
    expect(spoken.filter((t) => t.startsWith("Since "))).toHaveLength(1);
  });

  it("is spoken on arrival with cards waiting too, and stays silent with voice off", async () => {
    fakeSpeech();
    const source = awaySource();
    const sentence = digestSentence(await source.digest!(), new Date())!;
    await draw(source, "#/focus");
    expect(spoken).toEqual([sentence]);
    remembered.spokenSince = null;
    spoken.length = 0;
    await draw(awaySource(), "#/focus", false);
    expect(document.querySelector(".digest-toggle")).not.toBeNull();
    expect(spoken).toEqual([]);
    // Screen readers still hear the line once, through the polite live region.
    expect(document.querySelector("[data-announcer]")?.textContent).toBe(sentence);
  });

  it("shows no line when the operator wasn't away", async () => {
    await draw(createFixtureSource(), "#/");
    expect(document.querySelector(".digest-line")).toBeNull();
  });
});
