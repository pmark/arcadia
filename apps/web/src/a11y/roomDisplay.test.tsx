/**
 * The room display (#/display; docs/design/zen/room-display.md, REQ-09):
 * every project in a stable place with its mark, name, state in words and
 * shape, milestone and last verified advance; exact totals and an always
 * visible cue; a mark per project, an index and direct access once there are
 * more than nine; a private mode that puts no name, caption or link on the
 * screen or in its accessibility tree; controls that are the operator's
 * choice and recede when idle; a passive view that acknowledges nothing.
 */
import "./dom.ts";
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { ambientFixture, ambientFixtureOptions, withAmbientFixture } from "../fixtures/ambient.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ProjectSummary } from "../contract/operator.ts";
import { IDLE_MS } from "../views/Ambient.tsx";
import { ambientModel, anonymousMarks, cueItems, NAMED_MAX } from "../views/ambient.ts";

const NOW = Date.parse("2026-12-20T18:00:00Z");
const COUNTS = [0, 1, 9, 24, 100] as const;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const key of ["requestFullscreen"] as const) delete (document.documentElement as unknown as Record<string, unknown>)[key];
  for (const key of ["fullscreenEnabled", "exitFullscreen", "fullscreenElement", "visibilityState"]) delete (document as unknown as Record<string, unknown>)[key];
});

async function show(count: number, { privately = false, seed = 2612, urgentAt = 0,
  milestoneEvidence }: { privately?: boolean; seed?: number; urgentAt?: number; milestoneEvidence?: ProjectSummary["milestoneEvidence"] } = {}) {
  if (privately) localStorage.setItem("arcadia.display.private", "1");
  history.replaceState(null, "", "/#/display");
  const source = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count, seed, urgentAt, now: NOW });
  const portfolio = source.portfolio.bind(source);
  source.portfolio = async () => {
    const data = await portfolio();
    return { ...data, projects: data.projects.map((project, index) => index === 0 ? { ...project, milestoneEvidence } : project) };
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <SourceProvider source={source}>
        <App />
      </SourceProvider>
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return ambientFixture({ count, seed, urgentAt, now: NOW }).portfolio.projects;
}

it("shows current milestone evidence separately from progress and hides it in Private", async () => {
  await show(2, { milestoneEvidence: {
    status: "verified", achievements: [{ project: "arcadia", milestone: "M0", revision: "proof-run",
      at: new Date(NOW).toISOString(), proof: { kind: "task", owner: "quinn", task: "proof", attempt: "proof-run" } }]
  } });
  expect(places()[0].textContent).toContain("M0 verified");
  expect(places()[1].textContent).toContain("Proof unknown");
  await act(async () => button("Private")?.click());
  expect(document.body.textContent).not.toMatch(/M0 verified|Proof unknown/);
});

const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const places = () => [...document.querySelectorAll(".ambient-place")];

/** Every word a person or a screen reader could get from the page. */
function everything(): string {
  const attrs = [...document.querySelectorAll("*")].flatMap((el) => ["aria-label", "title", "alt", "href", "aria-description"].map((a) => el.getAttribute(a) ?? ""));
  return [document.title, document.body.textContent ?? "", ...attrs].join("\n");
}

async function audit(): Promise<string[]> {
  const result = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

describe("the model", () => {
  it("gives each slug one stable anonymous mark, whatever the order", () => {
    const slugs = Array.from({ length: 100 }, (_, i) => `room-${i + 1}`);
    const marks = anonymousMarks(slugs);
    expect(new Set(marks.values()).size).toBe(100);
    for (const code of marks.values()) expect(code).toMatch(/^[ACDEFHJKLMNPRTUVWXY][1-9]\d$/);
    expect(anonymousMarks([...slugs].reverse())).toEqual(marks);
    expect(anonymousMarks(slugs).get("room-97")).toBe(marks.get("room-97"));
  });

  it("keeps the portfolio's order, counts exactly and never says a percentage", () => {
    const { portfolio, priority } = ambientFixture({ count: 100, seed: 2612, urgentAt: 97, now: NOW });
    const model = ambientModel(portfolio, priority.statuses);
    expect(model.tiles.map((t) => t.slug)).toEqual(portfolio.projects.map((p) => p.slug));
    expect(model.tiles[96].position).toBe(97);
    expect(model.urgent.map((t) => t.position)).toEqual([97]);
    const running = portfolio.projects.filter((p) => p.counts.running > 0).length;
    expect(running).toBeGreaterThan(0);
    expect(model.totals).toMatchObject({ projects: 100, moving: running, needsYou: 1 });
    const cue = cueItems(model.totals, model.urgent).map((c) => c.text);
    expect(cue.slice(0, 3)).toEqual(["100 projects", `${running} moving`, `1 needs you: ${model.tiles[96].code}`]);
    expect(JSON.stringify(cue)).not.toMatch(/%|percent/);
  });

  it.each(COUNTS)("lays %i projects out as named tiles up to nine, then as marks with an index", (n) => {
    const { portfolio } = ambientFixture({ count: n, seed: 1, urgentAt: 0, now: NOW });
    expect(ambientModel(portfolio).layout).toBe(n === 0 ? "empty" : n <= NAMED_MAX ? "named" : "dense");
  });

  it("tells a verified advance from a heartbeat", () => {
    const p: ProjectSummary = {
      slug: "a", title: "Alpha", brand: null, summary: "", health: "working", openCards: 0, paused: false,
      counts: { ready: 0, running: 1, "needs-you": 0, done: 2, failed: 0, skipped: 0 },
      lastActivityAt: new Date(NOW - 2 * 60_000).toISOString(), lastDone: null
    };
    const [t] = ambientModel({ projects: [p] }).tiles;
    expect(t.advance).toBeNull();
    expect(t.heartbeatAt).toBe(p.lastActivityAt);
  });

  it("reads a seeded portfolio only from a fixture preview's query", () => {
    expect(ambientFixtureOptions(new URLSearchParams("source=fixtures"))).toBeNull();
    expect(ambientFixtureOptions(new URLSearchParams("projects=100&seed=2612&urgent=97"))).toEqual({ count: 100, seed: 2612, urgentAt: 97 });
  });
});

describe("the display", () => {
  it.each(COUNTS)("draws %i projects, each in its place with direct access, over the sky and without the app's chrome", async (n) => {
    const projects = await show(n, { urgentAt: n >= 1 ? Math.min(n, 97) : 0 });
    expect(document.querySelector(".chrome")).toBeNull();
    expect(document.querySelector(".scene-sky")).not.toBeNull();
    expect(document.querySelector(".ambient-cue")?.textContent).toContain(`${n} ${n === 1 ? "project" : "projects"}`);
    expect(places()).toHaveLength(n);
    if (n === 0) expect(document.body.textContent).toContain("No projects yet.");
    projects.forEach((p, i) => {
      const place = places()[i];
      const link = place.querySelector("a")!;
      expect(link.getAttribute("href")).toBe(`#/p/${p.slug}`);
      if (n <= NAMED_MAX) {
        expect(place.textContent).toContain(p.title);
        expect(place.querySelector(".mark")).not.toBeNull();
        expect(place.querySelector(".ambient-state")?.textContent).toMatch(/^(Working|Waiting|Idle|Done|Blocked|Failed|Needs you|Paused)/);
        expect(place.querySelector("svg.glyph")).not.toBeNull();
        expect(place.textContent).toMatch(/Milestone \d: \d of \d steps done/);
        expect(place.textContent).toMatch(/Last advance: “.+”, |No verified advance yet/);
        expect(place.textContent).toMatch(/Heartbeat .+, not progress/);
      } else {
        expect(link.getAttribute("aria-label")).toContain(p.title);
      }
    });
    if (n > NAMED_MAX) {
      const index = document.getElementById("ambient-index")!;
      expect(index.querySelectorAll("li")).toHaveLength(n);
      expect([...index.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(projects.map((p) => `#/p/${p.slug}`));
      expect(button(`Index of all ${n} projects, below`)).toBeDefined();
    }
    expect(everything()).not.toMatch(/\d\s?%|percent/);
    expect(await audit()).toEqual([]);
  });

  it.each(COUNTS)("in private, shows %i projects by mark only: no name, caption, link or spoken disclosure", async (n) => {
    const projects = await show(n, { privately: true, urgentAt: n >= 1 ? Math.min(n, 97) : 0 });
    expect(places()).toHaveLength(n);
    const all = everything();
    for (const p of projects) {
      expect(all).not.toContain(p.title);
      expect(all).not.toContain(p.slug);
      expect(all).not.toContain(p.summary);
      if (p.lastDone) expect(all).not.toContain(p.lastDone.title);
    }
    expect(document.querySelectorAll("a[href^='#/p/']")).toHaveLength(0);
    expect(document.title).toBe("Arcadia display");
    // The only live region is the controls' own note, which never names a project.
    expect([...document.querySelectorAll("[aria-live]")].map((el) => el.className)).toEqual(["ambient-control-note"]);
    expect(await audit()).toEqual([]);
  });

  it("puts the one urgent project at place 97 of 100 and names its mark and the exact moving count in the cue", async () => {
    await show(100, { privately: true, urgentAt: 97 });
    const urgent = places()[96];
    expect(urgent.hasAttribute("data-urgent")).toBe(true);
    expect(places().filter((p) => p.hasAttribute("data-urgent"))).toHaveLength(1);
    const code = urgent.querySelector(".ambient-code")!.textContent;
    const moving = places().filter((p) => p.hasAttribute("data-moving")).length;
    const cue = document.querySelector(".ambient-cue")!.textContent;
    expect(cue).toContain(`1 needs you: ${code}`);
    expect(cue).toContain(`${moving} moving`);
    expect(urgent.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(`Project ${code}: Needs you`);
  });

  it("never acknowledges unread work, speaks or changes view by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(9, { urgentAt: 4 });
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(localStorage.getItem("arcadia.zen.seen")).toBeNull();
    expect(location.hash).toBe("#/display");
    expect(document.querySelector(".corner, .catchup-fab, .companion-fab")).toBeNull();
  });
});

describe("the controls", () => {
  it("enter and leave full screen only when asked", async () => {
    const request = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: document.documentElement });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    const exit = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.assign(document.documentElement, { requestFullscreen: request });
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    await show(3);
    expect(request).not.toHaveBeenCalled();
    const full = button("Full screen")!;
    expect(full.getAttribute("aria-pressed")).toBe("false");
    await act(async () => full.click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(full.getAttribute("aria-pressed")).toBe("true");
    await act(async () => full.click());
    expect(exit).toHaveBeenCalledTimes(1);
    expect(full.getAttribute("aria-pressed")).toBe("false");
  });

  it("falls back to edge to edge where full screen is missing or refused", async () => {
    await show(3);
    expect(button("Full screen")).toBeUndefined();
    await act(async () => button("Edge to edge")!.click());
    expect(document.querySelector(".ambient")?.hasAttribute("data-edge")).toBe(true);
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
    Object.assign(document.documentElement, { requestFullscreen: vi.fn(async () => Promise.reject(new Error("refused"))) });
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    await show(3);
    await act(async () => button("Full screen")!.click());
    expect(document.querySelector(".ambient")?.hasAttribute("data-edge")).toBe(true);
  });

  it("keeps the screen awake only while supported, asked for and visible", async () => {
    await show(3);
    expect(button("Keep awake")).toBeUndefined();
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();

    const releases: ReturnType<typeof vi.fn>[] = [];
    const request = vi.fn(async () => {
      const release = vi.fn(async () => {});
      releases.push(release);
      return { release, addEventListener() {} };
    });
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { wakeLock: { request } }));
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    await show(3);
    expect(request).not.toHaveBeenCalled();
    await act(async () => button("Keep awake")!.click());
    expect(request).toHaveBeenCalledWith("screen");
    expect(document.querySelector(".ambient-control-note")?.textContent).toBe("The screen stays awake while this page is showing.");
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(releases[0]).toHaveBeenCalled();
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => button("Keep awake")!.click());
    expect(releases[1]).toHaveBeenCalled();
    expect(button("Keep awake")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("reports a power restriction and keeps the display usable across rotation", async () => {
    const request = vi.fn(() => Promise.reject(new DOMException("Low battery", "NotAllowedError")));
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { wakeLock: { request } }));
    const width = window.innerWidth;
    const height = window.innerHeight;
    Object.assign(window, { innerWidth: 1024, innerHeight: 768 });
    try {
      await show(9, { urgentAt: 9 });
      const places = () => [...document.querySelectorAll(".ambient-place")].map((el) => el.textContent);
      const landscape = places();
      expect(landscape).toHaveLength(9);
      await act(async () => button("Keep awake")!.click());
      expect(request).toHaveBeenCalledOnce();
      expect(button("Keep awake")!.getAttribute("aria-pressed")).toBe("false");
      expect(document.querySelector(".ambient-control-note")?.textContent).toBe("The browser refused to keep the screen awake.");
      Object.assign(window, { innerWidth: 768, innerHeight: 1024 });
      await act(async () => { window.dispatchEvent(new Event("resize")); });
      expect(places()).toEqual(landscape);
      expect(request).toHaveBeenCalledOnce();
      expect(document.querySelector('.ambient-controls a')?.textContent?.trim()).toBe("Leave");
    } finally {
      Object.assign(window, { innerWidth: width, innerHeight: height });
    }
  });

  it("recede when idle and return on pointer, touch, keys or focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(9);
    const bar = document.querySelector(".ambient-controls")!;
    expect(bar.hasAttribute("data-idle")).toBe(false);
    await act(async () => vi.advanceTimersByTime(IDLE_MS + 10));
    expect(bar.hasAttribute("data-idle")).toBe(true);
    // Receded, not gone: still in the accessibility tree and reachable.
    expect(button("Private")).toBeDefined();
    for (const type of ["pointermove", "touchstart", "keydown"]) {
      await act(async () => window.dispatchEvent(new Event(type)));
      expect(bar.hasAttribute("data-idle")).toBe(false);
      await act(async () => vi.advanceTimersByTime(IDLE_MS + 10));
      expect(bar.hasAttribute("data-idle")).toBe(true);
    }
    await act(async () => button("Private")!.focus());
    expect(bar.hasAttribute("data-idle")).toBe(false);
    await act(async () => vi.advanceTimersByTime(IDLE_MS + 10));
    expect(bar.hasAttribute("data-idle")).toBe(false);
  });

  it("switches private on and off by choice, kept on this device", async () => {
    const projects = await show(9);
    expect(document.body.textContent).toContain(projects[0].title);
    await act(async () => button("Private")!.click());
    expect(document.body.textContent).not.toContain(projects[0].title);
    expect(localStorage.getItem("arcadia.display.private")).toBe("1");
    await act(async () => button("Private")!.click());
    expect(document.body.textContent).toContain(projects[0].title);
  });
});
