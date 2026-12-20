/**
 * The Portfolio's project status bars (#3629): every segment's count and
 * state name is written under the bar from the project's own counts, the
 * tile carries no badge of its own, and "What the bars mean" opens by touch
 * or Enter and closes with Escape or Close, putting focus back, in both
 * schemes. Waiting, working and done are told apart in words and shapes,
 * never by colour, sound, hover or a key to memorise.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { needsYouCount } from "../design/attention.ts";
import { barParts, barSentence, tileLabel, tileStatusWord } from "../design/taskBar.ts";
import { ProjectTile } from "../views/Portfolio.tsx";
import type { ProjectSummary, TaskStatus } from "../contract/operator.ts";

const zero: Record<TaskStatus, number> = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 };
const project = (extra: Partial<ProjectSummary>): ProjectSummary => ({
  slug: "p",
  title: "Pilot",
  brand: null,
  summary: "",
  health: "idle",
  openCards: 0,
  counts: { ...zero },
  paused: false,
  lastActivityAt: null,
  ...extra
});

describe("the bar's words come from the project's counts", () => {
  it("names zero, one and many tasks in bar order", () => {
    expect(barSentence(barParts(zero))).toBe("No tasks yet");
    expect(barSentence(barParts({ ...zero, running: 1 }))).toBe("1 working");
    expect(barSentence(barParts({ ...zero, ready: 3, running: 2, done: 5, "needs-you": 1, failed: 1, skipped: 4 }))).toBe(
      "1 needs you, 1 failed, 2 working, 3 waiting, 5 done, 4 set aside"
    );
  });

  it("keeps a state the app doesn't know, named as it is and drawn as unknown", () => {
    const parts = barParts({ ...zero, done: 2, on_hold: 1 });
    expect(parts.map((p) => [p.word, p.look])).toEqual([
      ["done", "done"],
      ["on hold (unknown state)", "unknown"]
    ]);
  });

  it("says cards in the status line, not a second badge", () => {
    expect(tileStatusWord(project({ health: "working" }))).toBe("Working");
    expect(tileStatusWord(project({ health: "attention", openCards: 1 }))).toBe("Needs you · 1 card");
    expect(tileStatusWord(project({ health: "attention", openCards: 3 }))).toBe("Needs you · 3 cards");
    expect(tileStatusWord(project({ health: "idle", paused: true }))).toBe("Paused");
    expect(tileStatusWord(project({ health: "attention", paused: true, openCards: 2 }))).toBe("Paused · 2 cards need you");
    expect(tileStatusWord(project({ health: "done", counts: { ...zero, done: 4 } }))).toBe("Done");
    expect(tileStatusWord(project({ health: "unknown" }))).toBe("Unknown");
  });

  it("puts the title, status, tasks and summary in the tile's name", () => {
    expect(tileLabel(project({ health: "attention", openCards: 2, counts: { ...zero, "needs-you": 1, ready: 2 }, summary: "Ship it." }))).toBe(
      "Pilot: Needs you, 2 cards. Tasks: 1 needs you, 2 waiting. Ship it."
    );
  });
});

describe("a project tile", () => {
  it("keeps every blocker visible outside the clipped desktop-only summary and in the spoken name", () => {
    const summary = '"M0.6" (needs-you) holds 6 tasks, "Build" (failed) holds 2 tasks';
    const box = document.createElement("div");
    box.innerHTML = renderToStaticMarkup(createElement(ProjectTile, { project: project({ summary, summaryIsWait: true }) }));
    expect(box.querySelector(".tile-wait")?.textContent).toBe(summary);
    expect(box.querySelector(".tile")?.getAttribute("aria-label")).toContain(summary);
  });

  const long = "A very long project name that keeps going well past the width of a phone screen at 360 points";
  const states: [string, Partial<ProjectSummary>][] = [
    ["zero", { counts: { ...zero } }],
    ["one", { health: "working", counts: { ...zero, running: 1 } }],
    ["many", { health: "attention", openCards: 2, counts: { ...zero, "needs-you": 1, running: 2, ready: 3, done: 4 } }],
    ["paused", { health: "idle", paused: true, counts: { ...zero, ready: 2 } }],
    ["done", { health: "done", counts: { ...zero, done: 6 } }],
    ["unknown", { health: "unknown", counts: { ...zero, mystery: 1 } as Record<TaskStatus, number> }],
    ["long name", { title: long, health: "waiting", counts: { ...zero, ready: 1 } }]
  ];

  for (const [name, extra] of states) {
    it(`shows its counts and state names in words (${name})`, () => {
      const p = project(extra);
      const html = renderToStaticMarkup(createElement(ProjectTile, { project: p }));
      const box = document.createElement("div");
      box.innerHTML = html;
      const tile = box.querySelector("a.tile")!;
      // One link, nothing interactive inside it.
      expect(tile.querySelectorAll("a, button, input, select, textarea, [tabindex]")).toHaveLength(0);
      // No badge, no hover-only label.
      expect(tile.querySelector(".count")).toBeNull();
      expect(tile.querySelector("[title]")).toBeNull();
      // The full title and the project mark stay.
      expect(tile.querySelector(".tile-title")!.textContent).toBe(p.title);
      expect(tile.querySelector(".mark")).not.toBeNull();
      // The status line's shape and words.
      expect(tile.querySelector(".status-pair .glyph")!.getAttribute("data-status")).toBe(p.health);
      expect(tile.querySelector(".status-pair .t-label")!.textContent).toBe(tileStatusWord(p));
      // Every segment is written under the bar, with its shape.
      const parts = barParts(p.counts);
      const key = [...tile.querySelectorAll(".taskbar-key li")].map((li) => [li.lastElementChild!.textContent, li.querySelector(".glyph")!.getAttribute("data-status")]);
      expect(key).toEqual(parts.map((x) => [`${x.count} ${x.word}`, x.look]));
      expect(tile.querySelectorAll(".taskbar-seg")).toHaveLength(parts.length);
      if (!parts.length) expect(tile.querySelector(".taskbar-key")!.textContent).toBe("No tasks yet");
      expect(tile.getAttribute("aria-label")).toBe(tileLabel(p));
    });
  }
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  delete document.documentElement.dataset.scheme;
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
};

async function draw() {
  const source = createFixtureSource();
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = "#/projects";
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App />
      </SourceProvider>
    );
  });
  await settle();
  return source;
}

const keydown = (k: string) => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

for (const scheme of ["light", "dark"] as const) {
  describe(`the Portfolio in the ${scheme} scheme`, () => {
    it("keeps one amber badge, a route to Needs you and accurate totals", async () => {
      document.documentElement.dataset.scheme = scheme;
      const source = await draw();
      const portfolio = await source.portfolio();
      const global = needsYouCount(await source.cards({ open: true }));
      expect(global).toBeGreaterThan(0);
      // The only amber badge is Focus's, with the global total.
      expect(document.querySelector(".nav-badge")!.textContent).toBe(String(global));
      expect(document.querySelectorAll("main .count")).toHaveLength(0);
      // The Needs you row goes to Focus and says the same total in words.
      const row = document.querySelector<HTMLAnchorElement>("a.needs-row")!;
      expect(row.getAttribute("href")).toBe("#/focus");
      expect(row.querySelector(".needs-total")!.textContent).toBe(`${global} ${global === 1 ? "card" : "cards"}`);
      // Each tile's status line carries its own project's total.
      for (const p of portfolio.projects) {
        const tile = [...document.querySelectorAll<HTMLAnchorElement>("a.tile")].find((a) => a.querySelector(".tile-title")?.textContent === p.title)!;
        expect(tile, p.title).toBeTruthy();
        expect(tile.querySelector(".status-pair .t-label")!.textContent).toBe(tileStatusWord(p));
        if (p.openCards) expect(tile.getAttribute("aria-label")).toContain(`${p.openCards} ${p.openCards === 1 ? "card" : "cards"}`);
      }
    });

    it("tells waiting, working and done apart in words and shapes", async () => {
      document.documentElement.dataset.scheme = scheme;
      await draw();
      const keyed = [...document.querySelectorAll(".taskbar-key li")].map((li) => [li.querySelector(".glyph")!.getAttribute("data-status"), li.lastElementChild!.textContent.replace(/^\d+ /, "")]);
      const seen = new Map(keyed as [string, string][]);
      expect(seen.get("waiting")).toBe("waiting");
      expect(seen.get("working")).toBe("working");
      expect(seen.get("done")).toBe("done");
      // No word depends on a hover.
      expect(document.querySelector(".tile [title]")).toBeNull();
    });

    it("opens 'What the bars mean' by touch or Enter, and Escape or Close puts focus back", async () => {
      document.documentElement.dataset.scheme = scheme;
      await draw();
      const toggle = document.querySelector<HTMLButtonElement>(".bar-key-toggle")!;
      // A native button: a browser turns a tap, Enter or Space into this click.
      expect(toggle.tagName).toBe("BUTTON");
      expect(toggle.getAttribute("type")).toBe("button");
      expect(toggle.closest("a")).toBeNull();
      expect(toggle.getAttribute("aria-expanded")).toBe("false");

      // Touch.
      toggle.focus();
      await act(async () => toggle.click());
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const text = panel.textContent;
      for (const w of ["Waiting", "Working", "Done", "striped"]) expect(text).toContain(w);
      expect(panel.contains(document.activeElement)).toBe(true);
      keydown("Escape");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(toggle);

      // Enter (the browser's click on a focused button), then Close.
      await act(async () => toggle.click());
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const close = [...document.querySelectorAll<HTMLButtonElement>(".bar-key-panel button")].find((b) => b.textContent === "Close")!;
      await act(async () => close.click());
      expect(document.querySelector(".bar-key-panel")).toBeNull();
      expect(document.activeElement).toBe(toggle);
    });
  });
}
