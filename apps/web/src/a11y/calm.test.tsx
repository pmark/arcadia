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
import { createFixtureSource } from "../fixtures/source.ts";
import { needsYouNow } from "../design/attention.ts";
import type { OperatorSource } from "../contract/operator.ts";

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
const amberIn = () => [...document.querySelectorAll(AMBER)].filter((el) => !el.closest(MERGE)).map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""} ${el.getAttribute("aria-label") ?? el.textContent ?? ""}`.trim());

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
    for (const hash of PLACES) {
      await draw(source, hash);
      expect({ hash, amber: amberIn() }).toEqual({ hash, amber: [] });
    }
    // The merge button's amber says pull requests wait on the operator, in words too.
    const fab = document.querySelector(".merge-fab");
    if (fab?.querySelector('[data-status="attention"]')) expect(fab.getAttribute("aria-label")).toMatch(/waiting on you/);
  });

  it("draws the badge and the ▲ when cards do need the operator", async () => {
    await draw(createFixtureSource(), "#/");
    const badge = document.querySelector(".nav-badge");
    expect(badge?.textContent).toMatch(/^\d+$/);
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
    await draw(await calmSource(), "#/");
    const stage = document.querySelector(".calm-stage");
    expect(stage?.querySelector("h2")?.textContent).toBe("Nothing needs you.");
    expect(stage?.querySelector('[data-status="done"]')).not.toBeNull();
    expect(amberIn()).toEqual([]);
    expect(spoken.filter((t) => t.startsWith("Nothing needs you."))).toHaveLength(1);
    // The words spoken are the words shown.
    expect(spoken[0]).toBe(`Nothing needs you. ${stage?.querySelector("p")?.textContent}`);
  });

  it("stays silent with voice off, and is not calm while a card needs the operator", async () => {
    fakeSpeech();
    await draw(await calmSource(), "#/", false);
    expect(document.querySelector(".calm-stage h2")?.textContent).toBe("Nothing needs you.");
    expect(spoken).toEqual([]);
    await draw(createFixtureSource(), "#/");
    expect(document.querySelector(".calm-stage")).toBeNull();
    expect(spoken.filter((t) => t.startsWith("Nothing needs you."))).toEqual([]);
  });
});
