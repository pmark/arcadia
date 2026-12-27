/**
 * The rover world over the whole app in jsdom, which has no WebGL: exactly
 * where the details must stand in for the scene. Off, Operator is as before;
 * on, every project is there in words, and a tap opens the one calm screen on
 * that request, and Back returns.
 */
import "./dom.ts";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptOneScreenLink, openOnRovers, saveWorld, worldOn } from "../client/oneScreen.ts";
import { PR_FLOW_OFF, type FlowPr, type PrFlowView } from "../contract/prFlow.ts";
import type { PrFlowRead } from "../client/prFlow.ts";
import type { OperatorSource, WorkPriority } from "../contract/operator.ts";
import type { World } from "../views/world.ts";
import { withAmbientFixture } from "../fixtures/ambient.ts";
import { fixturePrs } from "../fixtures/prFlow.ts";

const flow: { view: PrFlowView; read: PrFlowRead } = { view: PR_FLOW_OFF, read: "ready" };
const flowHeard = new Set<() => void>();
/** A new answer from the host, heard by every screen reading it, as the real poll would be. */
const answer = (view: PrFlowView, read: PrFlowRead) => act(async () => { Object.assign(flow, { view, read }); flowHeard.forEach((fn) => fn()); await settle(); });
vi.mock("../client/prFlow.ts", async (real) => {
  const { useReducer, useEffect } = await import("react");
  return {
    ...(await real<object>()),
    usePrFlow: () => {
      const [, heard] = useReducer((n: number) => n + 1, 0);
      useEffect(() => {
        flowHeard.add(heard);
        return () => void flowHeard.delete(heard);
      }, []);
      return { view: flow.view, read: flow.read, act: vi.fn() };
    }
  };
});

/** Stands in for the drawing where a test needs one; without it, jsdom's missing WebGL fails it as a browser would. */
const drawn: { on: boolean; calls: [string, unknown, unknown?][] } = { on: false, calls: [] };
vi.mock("../world/scene.ts", () => ({
  RoverScene: class {
    constructor(_: unknown, options: { still: boolean }) {
      if (!drawn.on) throw new Error("No WebGL");
      drawn.calls.push(["made", options.still]);
    }
    update = (world: World, replay: boolean) => drawn.calls.push(["update", world, replay]);
    restore = (world: World) => drawn.calls.push(["restore", world]);
    look = (slug: string | null) => drawn.calls.push(["look", slug]);
    setAside = () => {};
    liftoff = (slug: string | null) => drawn.calls.push(["liftoff", slug]);
    setStill = (still: boolean) => drawn.calls.push(["still", still]);
    dispose = () => drawn.calls.push(["dispose", null]);
  }
}));

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { RELEASES_OFF } = await import("../contract/routes.ts");
const { AWAY_MS } = await import("../views/World.tsx");
const { STOP_MS } = await import("../views/tour.ts");

let root: Root | null = null;
const text = () => document.querySelector("main")!.textContent ?? "";
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("main button")].find((el) => el.textContent?.includes(words));
const press = (words: string) => act(async () => { button(words)!.click(); await settle(); });
/** One project's own block in the list. */
const block = (name: string) => document.querySelector(`.world-block[aria-label="${name}"]`)!;
const pressIn = (name: string, words: string) => act(async () => { [...block(name).querySelectorAll("button")].find((el) => el.textContent === words)!.click(); await settle(); });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const updates = () => drawn.calls.filter(([name]) => name === "update");

async function draw(source: OperatorSource = createFixtureSource({ latencyMs: 0 })) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root!.render(<SourceProvider source={source}><App labs={false} /></SourceProvider>); await settle(); });
  await act(settle);
}
async function away() {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
}

beforeEach(() => {
  drawn.on = false;
  drawn.calls = [];
  flow.view = PR_FLOW_OFF;
  flow.read = "ready";
  window.history.replaceState(null, "", "#/");
});
afterEach(async () => {
  await away();
  localStorage.clear();
  sessionStorage.clear();
});

it("draws only where the app's entry or its own link asks for it", async () => {
  await draw();
  expect(document.querySelector(".world")).toBeNull();
  adoptOneScreenLink("?one=1");
  expect(worldOn()).toBe(false);
  adoptOneScreenLink("?world=1");
  expect(worldOn()).toBe(true);
  await away();
  await draw();
  expect(document.querySelector(".world")).not.toBeNull();
  adoptOneScreenLink("?world=0");
  expect(worldOn()).toBe(false);
  await away();
  await draw();
  expect(document.querySelector(".world")).toBeNull();
});

describe("the rover world", () => {
  beforeEach(() => adoptOneScreenLink("?world=1"));

  it("says everything in words where the scene can't be drawn, and passes axe", async () => {
    await draw();
    expect(document.querySelector(".world-scene")).toBeNull();
    expect(document.querySelector("main h1")?.textContent).toMatch(/projects? needs? you\./);
    for (const name of ["Arcadia", "MIDI Opener", "NumberTrek", "Private Practice Now", "Rebuster"]) expect(text()).toContain(name);
    const { violations } = await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
  });

  it("opens the one calm screen on what was tapped, and Back returns to the world", async () => {
    await draw();
    await pressIn("MIDI Opener", "Open it");
    expect(document.querySelector(".one-front h1")?.textContent).toContain("Screenshot upload failed twice");
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  it("opens a prepared step from its rover and keeps the way back available", async () => {
    const fixtures = createFixtureSource({ latencyMs: 0, preparedSteps: true });
    const step = { target: { kind: "step", id: "PPN-5" }, title: "Prepared sample step", project: "ppn" } as WorkPriority["ranked"][number];
    await draw({
      ...fixtures,
      cards: async () => [],
      workPriority: async () => ({ revision: "r", rotationAvailable: false, ranked: [step] })
    });
    await pressIn("Private Practice Now", "Open it");
    expect(document.querySelector(".one-front h1")?.textContent).toBe(step.title);
    await press("Open it");
    expect(document.querySelector<HTMLTextAreaElement>(".one-front textarea")?.value).toBeTruthy();
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  it("puts one thing off without hiding it", async () => {
    await draw();
    await pressIn("MIDI Opener", "Not now");
    expect(block("MIDI Opener").textContent).toContain("You put it off");
    expect(block("MIDI Opener").querySelector("button")?.textContent).toBe("Open it");
  });

  it("never looks calm when something couldn't be read", async () => {
    flow.read = "failed";
    await draw();
    expect(document.querySelector("main h1")?.textContent).toContain("Arcadia couldn't check everything.");
  });

  it("replays once after time away, and shows only what changed when the operator comes back out", async () => {
    drawn.on = true;
    localStorage.setItem("arcadia.world.seen", String(Date.now() - 2 * AWAY_MS));
    await draw();
    expect(updates()[0][2]).toBe(true);
    drawn.calls = [];
    await press("Say anything");
    expect(drawn.calls).toEqual([["dispose", null]]);
    await press("Back to the rovers");
    expect(drawn.calls.map(([name]) => name)).toContain("restore");
    expect(updates()[0][2]).toBe(false);
  });

  it("goes round the status reports by itself, waits while something is open, and stops when paused", async () => {
    drawn.on = true;
    await draw();
    const report = () => document.querySelector(".world-tour")?.getAttribute("aria-label");
    const looked = () => drawn.calls.filter(([name]) => name === "look").at(-1)?.[1];
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    expect(report()).toMatch(/^Status report 1 of \d+$/);
    expect(looked()).toBeNull();
    const of = Number(report()!.split(" ").at(-1));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // The first timer began before the clock was held, so step once by hand.
      const button = (words: string) => document.querySelector<HTMLButtonElement>(`.world-tour [aria-label="${words}"]`)!;
      await act(async () => button("Next report").click());
      expect(report()).toBe(`Status report 2 of ${of}`);
      expect(looked()).toEqual(expect.any(String));
      for (let i = 2; i < of; i++) await pass(STOP_MS);
      expect(report()).toBe(`Status report ${of} of ${of}`);
      await pass(STOP_MS);
      expect(report()).toBe(`Status report 1 of ${of}`);
      await pass(STOP_MS);
      await act(async () => document.querySelector<HTMLButtonElement>(".world-report")!.click());
      expect(document.querySelector(".world-tour")).toBeNull();
      await pass(STOP_MS * 3);
      await act(async () => [...document.querySelectorAll("button")].find((el) => el.textContent === "Zoom out")!.click());
      // Up to the whole plain, not back to the project the tour was at, and it stays there a while.
      expect(report()).toBe(`Status report 1 of ${of}`);
      expect(looked()).toBeNull();
      await pass(STOP_MS * 2);
      expect(report()).toBe(`Status report 1 of ${of}`);
      await act(async () => button("Next report").click());
      await act(async () => [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === "Pause")!.click());
      await pass(STOP_MS * 3);
      expect(report()).toBe(`Status report 2 of ${of}`);
      await act(async () => button("Previous report").click());
      expect(report()).toBe(`Status report 1 of ${of}`);
    } finally {
      vi.useRealTimers();
    }
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
  });

  it("opens the list from one rover's close-up, and leaves the merge sheet's own Escape alone", async () => {
    drawn.on = true;
    await draw();
    await press("Details");
    await act(async () => { document.querySelector<HTMLButtonElement>("#world-details .one-row")!.click(); await settle(); });
    expect(document.getElementById("world-close")).not.toBeNull();
    const sheet = document.body.appendChild(document.createElement("div"));
    sheet.setAttribute("role", "dialog");
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.getElementById("world-close")).not.toBeNull();
    sheet.remove();
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.getElementById("world-close")).toBeNull();
    // One rover's close-up covers the details on a narrow window, so Details closes it.
    await press("Details");
    await act(async () => { document.querySelectorAll<HTMLButtonElement>("#world-details li .one-row")[0].click(); await settle(); });
    expect(document.getElementById("world-close")).not.toBeNull();
    await press("Details");
    expect(document.getElementById("world-close")).toBeNull();
    expect(document.getElementById("world-details")).not.toBeNull();
    expect(document.activeElement?.id).toBe("world-details-title");
  });

  it("sums up what counts now over every project's own steps, and goes back to the world", async () => {
    drawn.on = true;
    await draw(withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 4, seed: 2612, urgentAt: 0, sharedAt: [1, 2] }));
    await press("Details");
    const panel = document.getElementById("world-details")!;
    expect([...panel.querySelectorAll("dt")].map((el) => el.textContent)).toEqual(["needs you", expect.stringMatching(/^agents? working$/), "reached customers this week"]);
    expect(Number(panel.querySelector("dd")?.textContent)).toBeGreaterThan(0);
    const row = [...panel.querySelectorAll(".world-row")].find((el) => el.querySelector(".world-bar-steps"))!;
    const [, done, total] = row.textContent.match(/(\d+) of (\d+) steps/)!.map(Number);
    expect([row.querySelectorAll("[data-done]").length, row.querySelectorAll(".world-bar-steps > *").length]).toEqual([done, total]);
    expect((await axe.run(panel, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    expect(document.activeElement).toBe(panel.querySelector("h2"));
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await settle(); });
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
    await press("Details");
    await press("Back to the world");
    expect(document.getElementById("world-details")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
  });

  it("never shows releases that couldn't be read as none", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const view = (await source.releases!());
    const missing = { ...view, weeks: view.weeks.map((week) => ({ ...week, count: 0, products: [] })), unread: [{ slug: "a", title: "A", channels: ["web"] }] };
    await draw({ ...source, releases: async () => missing });
    const panel = () => document.querySelector(".world")!.textContent;
    expect(panel()).toContain("Some releases couldn't be read, so there may be more.");
    expect(panel()).not.toContain("reached customers this week");
    await away();
    await draw({ ...source, releases: async () => { throw new Error("down"); } });
    expect(panel()).toContain("Arcadia couldn't check everything");
    // An older host has no such record: that is nothing unread.
    await away();
    await draw({ ...source, releases: async () => { throw new Error(RELEASES_OFF); } });
    expect(panel()).not.toContain("Arcadia couldn't check everything");
  });

  it("remembers paused motion, and lets go of the scene when the operator leaves", async () => {
    drawn.on = true;
    await draw();
    await press("Pause");
    expect(drawn.calls).toContainEqual(["still", true]);
    await away();
    expect(drawn.calls.at(-1)![0]).toBe("dispose");
    drawn.calls = [];
    await draw();
    expect(drawn.calls[0]).toEqual(["made", true]);
  });

  it("starts at the world again after time away, and one press goes back out next time", async () => {
    drawn.on = true;
    await draw();
    await press("Say anything");
    localStorage.setItem("arcadia.world.seen", String(Date.now() - 2 * AWAY_MS));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await settle(); });
    expect(document.querySelector(".world")).not.toBeNull();
    await press("Say anything");
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  const finished = (number: number, project: string | null) => ({ ...fixturePrs()[0], number, title: `Finished change ${number}`, project });
  const ready = (...prs: FlowPr[]): PrFlowView => ({ ...PR_FLOW_OFF, on: true, waiting: prs.length, prs, landed: [] });

  it("merges from here: a change is named at its own project, and the sheet opens over the world", async () => {
    flow.view = ready(finished(1, "midi"), finished(2, null));
    await draw();
    expect(block("MIDI Opener").textContent).toContain("Finished change 1");
    await press("Review and merge");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Finished change 1");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  it("opens the finished changes asked for once a failed read recovers", async () => {
    flow.view = ready(finished(1, null));
    await draw();
    flow.view = PR_FLOW_OFF;
    flow.read = "failed";
    await press("Review and merge");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await answer(ready(finished(1, null)), "ready");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Finished change 1");
  });

  it("shows a launch only for a merge the host confirms, once the sheet is out of the way", async () => {
    drawn.on = true;
    flow.view = ready(finished(1, null), finished(2, null));
    await draw();
    await act(async () => { window.location.hash = "#/merge"; await settle(); });
    const before = updates().length;
    // One was merged; the other only left the list.
    await answer({ ...ready(), landed: [{ repo: "acme/storefront", number: 1, title: "Finished change 1", project: null, at: new Date().toISOString() }] }, "ready");
    expect(updates().length).toBe(before);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await settle(); });
    expect(document.querySelector(".world-tour")?.textContent).toContain("Merged: “Finished change 1”.");
    expect((updates().at(-1)![1] as World).pad.landed.map(({ title }) => title)).toEqual(["Finished change 1"]);
    expect(drawn.calls.filter(([name]) => name === "liftoff").at(-1)).toEqual(["liftoff", ""]);
  });

  it("reports a merge confirmed after the sheet was closed, and also where the scene can't be drawn", async () => {
    flow.view = ready(finished(1, null));
    await draw();
    await answer({ ...ready(), landed: [{ repo: "acme/storefront", number: 1, title: "Finished change 1", project: null, at: new Date().toISOString() }] }, "ready");
    expect(document.querySelector(".world-tour")?.textContent).toContain("Merged: “Finished change 1”.");
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Next report"]')!.click(); await settle(); });
    expect(document.querySelector(".world-tour")).toBeNull();
  });

  it("puts the list in the scene's place, keeps that choice, and shows the same facts in a table where there is room", async () => {
    drawn.on = true;
    const source = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 4, seed: 2612, urgentAt: 0, sharedAt: [1, 2], launchAt: [3] });
    await draw(source);
    await press("List");
    expect(drawn.calls.at(-1)![0]).toBe("dispose");
    expect(document.querySelector(".world-tour")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
    expect(document.querySelectorAll(".world-block")).toHaveLength(4);
    expect(text()).toContain("Rover in a crevasse, a gold beam, a gold road");
    await away();
    const real = window.matchMedia.bind(window);
    window.matchMedia = ((query: string) => ({ ...real(query), matches: query.includes("1200px"), addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      await draw(source);
      expect(document.querySelectorAll('.world-table th[scope="row"]')).toHaveLength(4);
      const { violations } = await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
      expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
      await press("Rovers");
      expect(document.querySelector(".world-scene")).not.toBeNull();
    } finally {
      window.matchMedia = real;
    }
  });

  it("opens the merge sheet from its link", async () => {
    flow.view = { ...PR_FLOW_OFF, on: true, waiting: 1 };
    await draw();
    await act(async () => { window.location.hash = "#/merge"; await settle(); });
    expect(document.querySelector(".world")).not.toBeNull();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
  });

  it("puts focus where the operator went, both ways", async () => {
    await draw();
    await pressIn("MIDI Opener", "Open it");
    expect(document.activeElement).toBe(document.querySelector(".one-front h1"));
    await press("Back to the rovers");
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
    await press("Say anything");
    expect(document.activeElement).toBe(document.querySelector(".one-dock textarea"));
  });
});

it("is what an ordinary visit opens, until the operator chooses Zen on this device", async () => {
  openOnRovers(); // as main.tsx does; it lasts for the page, so this test stays last
  expect(worldOn()).toBe(true);
  await draw();
  expect(document.querySelector(".world")).not.toBeNull();
  await away();
  window.history.replaceState(null, "", "#/settings");
  await draw();
  const home = document.querySelector("[aria-label='Home on this device']")!;
  const pressed = () => home.querySelector("[aria-pressed='true']")?.textContent;
  const choose = (words: string) => act(async () => { [...home.querySelectorAll("button")].find((el) => el.textContent === words)!.click(); await settle(); });
  expect(pressed()).toBe("Rovers");
  await choose("Zen");
  expect([pressed(), worldOn()]).toEqual(["Zen", false]);
  await choose("Full view");
  expect(pressed()).toBe("Full view");
  await choose("Rovers");
  expect([pressed(), worldOn()]).toEqual(["Rovers", true]);
  saveWorld(false);
});
