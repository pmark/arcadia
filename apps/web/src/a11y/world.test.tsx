/**
 * The rover world over the whole app in jsdom, which has no WebGL: exactly
 * where the details must stand in for the scene. Off, Operator is as before;
 * on, every project is there in words, and a tap opens the one calm screen on
 * that request, and Back returns.
 */
import "./dom.ts";
import { act } from "react";
import { INSIGNIAS } from "../design/insignia.ts";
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
/** The host's answer to a merge pressed here; each test says what it is. */
const merging = vi.fn();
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
      return { view: flow.view, read: flow.read, act: merging };
    }
  };
});

/** Stands in for the drawing where a test needs one; without it, jsdom's missing WebGL fails it as a browser would. */
const drawn: { on: boolean; tap?: { onPlain: () => void; onTouch: () => void; onPick: (slug: string | null, bot?: string) => void }; part?: string | null; calls: [string, unknown, unknown?][] } = { on: false, calls: [] };
vi.mock("../world/scene.ts", () => ({
  RoverScene: class {
    constructor(_: unknown, options: { still: boolean; onPlain: () => void; onTouch: () => void; onPick: (slug: string | null, bot?: string) => void }) {
      drawn.tap = options;
      if (!drawn.on) throw new Error("No WebGL");
      drawn.calls.push(["made", options.still]);
    }
    update = (world: World, replay: boolean) => drawn.calls.push(["update", world, replay]);
    restore = (world: World) => drawn.calls.push(["restore", world]);
    look = (slug: string | null, _tapped?: boolean, _quick?: boolean, part?: string | null) => { drawn.part = part ?? null; drawn.calls.push(["look", slug]); };
    liftoff = (slug: string | null) => drawn.calls.push(["liftoff", slug]);
    setStill = (still: boolean) => drawn.calls.push(["still", still]);
    dispose = () => drawn.calls.push(["dispose", null]);
  }
}));

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { RELEASES_OFF } = await import("../contract/routes.ts");
const { flushAnswers, sendNow } = await import("../client/answerSoon.ts");
const { AWAY_MS } = await import("../views/World.tsx");
const { HOLD_MS, STOP_MS } = await import("../views/tour.ts");

let root: Root | null = null;
const text = () => document.querySelector("main")!.textContent ?? "";
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("main button")].find((el) => el.textContent?.includes(words));
const press = (words: string) => act(async () => { button(words)!.click(); await settle(); });
/** One project's own row in the list, with all it opens to. */
const block = (name: string) => [...document.querySelectorAll(".world-projects > li")].find((row) => row.querySelector(".t-heading")?.textContent === name)!;
/** Opens the first request at one project. */
const openIn = (name: string) => act(async () => { block(name).querySelector<HTMLButtonElement>(".world-requests .tap-row")!.click(); await settle(); });
/** What stands over the scene, by its buttons. */
const choices = () => [...document.querySelectorAll(".world-foot .world-three button")].map((el) => el.textContent);
const question = () => document.querySelector(".world-ask h2")?.textContent;
/** Six quiet projects, with the two everyday questions where `asksAt` puts them. */
const sample = (asksAt: number[] = []) => withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 6, seed: 2612, urgentAt: 0, asksAt });
/** A button of the way round, by its name. */
const nav = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(".world-nav button")].find((el) => el.getAttribute("aria-label")?.includes(name))!;
const step = (name: string) => act(async () => { nav(name).click(); await settle(); });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const updates = () => drawn.calls.filter(([name]) => name === "update");
/** A button known by its label alone. */
const tapNamed = (label: string) => act(async () => { document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(); await settle(); });
const typeMessage = (field: HTMLTextAreaElement, words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const sendMessage = () => act(async () => {
  document.querySelector<HTMLButtonElement>('.say-bar button[type="submit"]')!.click();
  await settle();
});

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
  merging.mockReset();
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
    expect(document.querySelector("main h1")?.textContent).toMatch(/^Private Practice Now, Arcadia and .+ need you\./);
    for (const name of ["Arcadia", "MIDI Opener", "NumberTrek", "Private Practice Now", "Rebuster"]) expect(text()).toContain(name);
    const { violations } = await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
  });

  it("opens the one calm screen on what was tapped, and Back returns to the world", async () => {
    await draw();
    await openIn("MIDI Opener");
    expect(document.querySelector(".one-front h1")?.textContent).toContain("Screenshot upload failed twice");
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  it("keeps an answer's Undo when the operator goes back to the rovers before it is sent", async () => {
    const source = sample([3, 6]);
    const sent: string[] = [];
    await draw({ ...source, answerCard: async (id, input) => { sent.push(id); return source.answerCard(id, input); } });
    await openIn("Beacon Workshop 6");
    expect(document.querySelector(".one-front h1")?.textContent).toBe("Renew the web address for another year?");
    await press("Don't renew");
    expect(button("Undo")).toBeDefined();
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
    // Out in the world the answer still waits, with its Undo, where the operator can reach it.
    expect(choices()).toEqual(["Undo"]);
    // Only an unanswered request may step aside for the message box's own question (610-world.css).
    expect(document.querySelector(".world-foot .world-ask")?.hasAttribute("data-unanswered")).toBe(false);
    await press("Undo");
    expect(button("Undo")).toBeUndefined();
    expect(document.querySelector(".world-ask:not([data-unanswered])")).toBeNull();
    expect(sent).toEqual([]);
    // Undone, it is asked again, there in its project's block.
    expect([...block("Beacon Workshop 6").querySelectorAll("button")].map((el) => el.textContent)).toEqual(["Renew the web address for another year?"]);
  });

  it("sends an answer given inside once its wait is over, after the operator went back to the rovers", async () => {
    const source = sample([3, 6]);
    const sent: string[] = [];
    await draw({ ...source, answerCard: async (id, input) => { sent.push(id); return source.answerCard(id, input); } });
    await openIn("Beacon Workshop 6");
    await press("Don't renew");
    await press("Back to the rovers");
    expect(choices()).toEqual(["Undo"]);
    // The wait runs out (as it does when the page goes away).
    await act(async () => { flushAnswers(); await settle(); });
    expect(sent).toHaveLength(1);
    expect(button("Undo")).toBeUndefined();
  });

  it("opens a prepared step from its rover and keeps the way back available", async () => {
    const fixtures = createFixtureSource({ latencyMs: 0, preparedSteps: true });
    const step = { target: { kind: "step", id: "PPN-5" }, title: "Prepared sample step", project: "ppn" } as WorkPriority["ranked"][number];
    await draw({
      ...fixtures,
      cards: async () => [],
      workPriority: async () => ({ revision: "r", rotationAvailable: false, ranked: [step] })
    });
    await openIn("Private Practice Now");
    expect(document.querySelector(".one-front h1")?.textContent).toBe(step.title);
    await press("Open it");
    expect(document.querySelector<HTMLTextAreaElement>(".one-front textarea")?.value).toBeTruthy();
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  it("puts one thing off without hiding it", async () => {
    await draw();
    await openIn("MIDI Opener");
    await press("Not now");
    await press("Back to the rovers");
    expect(block("MIDI Opener").querySelector(".world-requests")!.textContent).toContain("You put it off");
  });

  it("never looks calm when something couldn't be read", async () => {
    flow.read = "failed";
    await draw();
    expect(document.querySelector("main h1")?.textContent).toContain("Arcadia couldn't check everything.");
  });

  it("draws the last measured base when the host has no size on the next visit", async () => {
    drawn.on = true;
    const source = sample();
    const portfolio = await source.portfolio();
    const visit = (size: { parts: number[] } | null) => draw({
      ...source,
      portfolio: async () => ({ ...portfolio, projects: portfolio.projects.map((project) =>
        project.slug === "room-2" ? { ...project, size } : project) })
    });
    const base = () => (updates().at(-1)![1] as World).rovers.find(({ slug }) => slug === "room-2")?.base;

    await visit({ parts: [60, 30, 10] });
    const measured = base();
    expect(measured?.measured).toBe(true);

    await away();
    drawn.calls = [];
    await visit(null);
    expect(base()).toEqual(measured);
  });

  it("replays once after time away, and shows only what changed when the operator comes back out", async () => {
    drawn.on = true;
    localStorage.setItem("arcadia.world.seen", String(Date.now() - 2 * AWAY_MS));
    await draw(sample([3, 6]));
    expect(updates()[0][2]).toBe(true);
    await press("Something else");
    drawn.calls = [];
    await press("See all about it");
    expect(drawn.calls).toEqual([["dispose", null]]);
    await press("Back to the rovers");
    expect(drawn.calls.map(([name]) => name)).toContain("restore");
    expect(updates()[0][2]).toBe(false);
  });

  it("goes round the status reports by itself while nothing is asked, waits during a visit, and stops when kept still", async () => {
    drawn.on = true;
    await draw(sample());
    const report = () => document.querySelector(".world-caption")?.getAttribute("aria-label");
    const looked = () => drawn.calls.filter(([name]) => name === "look").at(-1)?.[1];
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const of = Number(report()!.split(" ").at(-1));
    expect(report()).toBe(`Status report 1 of ${of}`);
    expect(choices()).toEqual(["Something else"]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // A touch holds the tour, and the wait after it runs on the held clock.
      await act(async () => drawn.tap!.onTouch());
      await pass(HOLD_MS);
      for (let i = 2; i <= of; i++) {
        await pass(STOP_MS);
        expect(report()).toBe(`Status report ${i} of ${of}`);
      }
      await pass(STOP_MS);
      expect(report()).toBe(`Status report 1 of ${of}`);
      await act(async () => drawn.tap!.onPick("room-2"));
      expect([report(), looked(), drawn.part]).toEqual(["What is happening here", "room-2", "base"]);
      // Its base first, then its rover; with nothing to decide the visit ends by itself.
      await pass(STOP_MS);
      expect([looked(), drawn.part]).toEqual(["room-2", "rover"]);
      await pass(HOLD_MS);
      expect(report()).toMatch(/^Status report/);
      await act(async () => button("Something else")!.click());
      await act(async () => button("Keep the rovers still")!.click());
      await act(async () => button("Back")!.click());
      const at = report();
      await pass(STOP_MS * 3);
      expect(report()).toBe(at);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves from the base to the rover and each robot, tells more only when asked, and flies to any robot in the list", async () => {
    drawn.on = true;
    await draw(withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 6, seed: 2612, urgentAt: 0, launchAt: [1] }));
    const at = () => [drawn.calls.filter(([name]) => name === "look").at(-1)?.[1], drawn.part];
    const crew = (updates().at(-1)![1] as World).rovers.find(({ crew }) => crew.length > 1)!;
    const insignias = (within: string) => [...document.querySelectorAll(`${within} .insignia path`)].map((path) => path.getAttribute("d"));
    const card = () => document.querySelector(".world-spot")?.textContent ?? "";
    await act(async () => { drawn.tap!.onPick(crew.slug); await settle(); });
    expect(at()).toEqual([crew.slug, "base"]);
    // Each robot's stop shows the insignia it carries in the scene.
    expect(insignias(".world-strip")).toEqual(crew.crew.map(({ persona }) => INSIGNIAS[persona!].path));
    await step("Next stop");
    expect(at()).toEqual([crew.slug, "rover"]);
    await step("Next stop");
    expect(at()).toEqual([crew.slug, crew.crew[0].id]);
    expect(card()).toContain(`${crew.name}. Robot 1 of ${crew.crew.length}`);
    expect(card()).not.toContain("Runs on");
    await press("More");
    expect(card()).toContain("Runs on");
    expect(document.querySelector(".world-spot a")?.getAttribute("href")).toContain(crew.crew[0].id);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })); await settle(); });
    expect(at()).toEqual([crew.slug, crew.crew[1].id]);
    expect(card()).not.toContain("Runs on");
    await step("see the list");
    const listed = [...document.querySelectorAll<HTMLButtonElement>(".world-bots button.world-bot")];
    expect(insignias(".world-bots")).toHaveLength(listed.length);
    expect(listed).toHaveLength((updates().at(-1)![1] as World).rovers.reduce((n, one) => n + one.crew.length, 0));
    expect((await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    await act(async () => { listed.at(-1)!.click(); await settle(); });
    expect(document.querySelector(".world-bots")).toBeNull();
    const last = drawn.part;
    // From the list, on and on goes from robot to robot, never by a base or a rover.
    await step("Next stop");
    expect([last, drawn.part].every((part) => part?.startsWith("work-"))).toBe(true);
    expect(drawn.part).not.toBe(last);
    // What was open doesn't hold the tour once the visit is over.
    await press("More");
    await press("Zoom out");
    await press("Go back down");
    expect(button("Less")).toBeUndefined();
    // A tapped robot is visited at once.
    await act(async () => { drawn.tap!.onPick(crew.slug, crew.crew[0].id); await settle(); });
    expect(at()).toEqual([crew.slug, crew.crew[0].id]);
  });

  it("asks one thing at a time with three things to press, and asks twice before a yes that spends", async () => {
    drawn.on = true;
    await draw(sample([3, 6]));
    expect(question()).toBe("Renew the web address for another year?");
    expect(choices()).toEqual(["Renew it", "Not now", "Something else"]);
    expect(document.querySelector(".world-care")?.textContent).toBe("It costs $12 a year. Can it be undone? No refund.");
    expect((await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    await press("Renew it");
    expect([question(), choices()]).toEqual(["Renew it: are you sure?", ["Yes, renew it", "No, go back"]]);
    await press("No, go back");
    await press("Renew it");
    await press("Yes, renew it");
    expect(choices()).toEqual(["Undo"]);
    await press("Undo");
    expect(question()).toBe("Renew the web address for another year?");
  });

  it("asks nothing more after Not now, until the operator is ready or taps where it is", async () => {
    drawn.on = true;
    await draw(sample([3, 6]));
    await press("Not now");
    expect(question()).toBeUndefined();
    expect(document.querySelector(".world-caption")?.textContent).toContain("Ember Clinic 3 has something for you when you're ready.");
    expect(choices()).toEqual(["I'm ready", "Something else"]);
    await act(async () => { drawn.tap!.onPick("room-6"); await settle(); });
    // The base is seen first; its question waits at the rover, one step on.
    expect(question()).toBeUndefined();
    await step("Next stop");
    expect(question()).toBe("Renew the web address for another year?");
    await press("Not now");
    await press("I'm ready");
    expect(question()).toBe("Send the spring newsletter to 84 readers?");
    await press("Not now");
    // All of it was put off: nothing is lost.
    await press("I'm ready");
    expect(question()).toBeTruthy();
  });

  it("keeps the other answers and other views behind Something else", async () => {
    drawn.on = true;
    await draw(sample([3, 6]));
    await press("Something else");
    const sheet = document.querySelector(".world-else")!;
    expect(sheet.textContent).toContain("Don't renew");
    expect((await axe.run(sheet, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await settle(); });
    expect(document.querySelector(".world-else")).toBeNull();
    await press("Something else");
    await press("Don't renew");
    expect(question()).toBe("Don't renew: are you sure?");
  });

  it("keeps the message box in view, and sends a named project the words even when another project is in view", async () => {
    drawn.on = true;
    const source = createFixtureSource({ latencyMs: 0 });
    const say = vi.fn(source.say.bind(source));
    await draw({ ...source, say });
    await act(async () => { drawn.tap!.onPick("arcadia"); await settle(); });
    const field = document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!;
    await typeMessage(field, "For MIDI Opener, make copying easier.");
    await sendMessage();
    expect(say).toHaveBeenCalledExactlyOnceWith("midi", "For MIDI Opener, make copying easier.");
  });

  it.each(["Make copying easier.", "Arcadia and MIDI Opener both need a look."])("asks where to send %s and waits for the operator", async (words) => {
    const source = createFixtureSource({ latencyMs: 0 });
    const say = vi.fn(source.say.bind(source));
    await draw({ ...source, say });
    const field = document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!;
    await typeMessage(field, words);
    await sendMessage();
    expect(say).not.toHaveBeenCalled();
    expect(field.value).toBe(words);
    expect(document.querySelector(".ask-question")?.textContent).toContain("Which project should get this message?");
    expect(button("Send to MIDI Opener")).toBeDefined();
    await press("Send to MIDI Opener");
    expect(say).toHaveBeenCalledExactlyOnceWith("midi", words);
  });

  it.each([false, true])("keeps one message box in view, with a request open or not (rovers: %s)", async (rovers) => {
    drawn.on = rovers;
    await draw(sample([3, 6]));
    const bar = document.querySelector(".say-bar")!;
    expect(document.querySelectorAll(".world textarea")).toHaveLength(1);
    expect(bar.querySelector("textarea")!.labels[0].textContent).toBe("Message Arcadia");
    expect((await axe.run(bar, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    await typeMessage(bar.querySelector("textarea")!, "take me to ping settings");
    await sendMessage();
    expect(window.location.hash).toBe("#/settings/pings");
  });

  it("leaves the rovers where they are when Escape is pressed in the message box", async () => {
    drawn.on = true;
    await draw(sample([3, 6]));
    const field = document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!;
    await act(async () => { field.focus(); await settle(); });
    expect(document.querySelector(".say-bar")!.hasAttribute("data-used")).toBe(true);
    const asked = question();
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await settle(); });
    expect(question()).toBe(asked);
    await act(async () => { document.querySelector(".world-foot")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); await settle(); });
    expect(document.querySelector(".say-bar")!.hasAttribute("data-used")).toBe(false);
  });

  it("is at rest again once a message is sent, and stays in use in its full screen", async () => {
    await draw();
    const bar = document.querySelector(".say-bar")!;
    const field = bar.querySelector("textarea")!;
    await act(async () => { field.focus(); await settle(); });
    await act(async () => { bar.querySelector<HTMLButtonElement>(".ask-zen")!.click(); await settle(); });
    const page = document.querySelector(".zen-composer")!;
    await act(async () => { page.dispatchEvent(new Event("pointerdown", { bubbles: true })); await settle(); });
    expect(bar.hasAttribute("data-used")).toBe(true);
    await act(async () => { page.querySelector<HTMLButtonElement>('[aria-label="Close full screen (Esc)"]')!.click(); await settle(); });
    await typeMessage(field, "Make copying easier.");
    await sendMessage();
    await act(async () => { field.blur(); await settle(); });
    expect(bar.hasAttribute("data-used")).toBe(true);
    await press("Send to MIDI Opener");
    await act(settle);
    // The conversation takes the box's place, with what was sent in it and nothing left to send twice.
    expect(document.querySelector(".say-bar")).toBeNull();
    expect(document.querySelectorAll("textarea")).toHaveLength(1);
    expect(document.querySelector<HTMLTextAreaElement>("#companion-say")!.value).toBe("");
    expect(document.querySelector("#companion-panel")!.textContent).toContain("Make copying easier.");
    await tapNamed("Close the conversation");
    await act(settle);
    expect(document.querySelector(".say-bar")!.hasAttribute("data-used")).toBe(false);
  });

  it.each([false, true])("opens the conversation from the message box and comes back with the words kept (rovers: %s)", async (rovers) => {
    drawn.on = rovers;
    await draw();
    await typeMessage(document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!, "Half a thought");
    await tapNamed("Open the conversation");
    await act(settle);
    const box = document.querySelector<HTMLTextAreaElement>("#companion-say")!;
    expect(box.value).toBe("Half a thought");
    expect(document.activeElement).toBe(box);
    expect(document.querySelector(".say-bar")).toBeNull();
    await typeMessage(box, "Half a thought, and the rest");
    await tapNamed("Close the conversation");
    await act(settle);
    expect(document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!.value).toBe("Half a thought, and the rest");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Open the conversation");
  });

  it("keeps the message box, and the question in it, while the host is asked again", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    await draw(source);
    const field = document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!;
    await typeMessage(field, "Make copying easier.");
    await sendMessage();
    expect(document.querySelector(".ask-question")).not.toBeNull();
    await act(async () => { window.dispatchEvent(new Event("offline")); document.dispatchEvent(new Event("visibilitychange")); await settle(); });
    expect(document.querySelector(".say-bar textarea")).toBe(field);
    expect(document.querySelector(".ask-question")).not.toBeNull();
  });

  it("routes new words from the message box beside an open request", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const say = vi.fn(source.say.bind(source));
    await draw({ ...source, say });
    await openIn("MIDI Opener");
    const field = document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
    await typeMessage(field, "Add a dark mode to the NumberTrek score screen.");
    await act(async () => { document.querySelector<HTMLButtonElement>('.one-dock button[type="submit"]')!.click(); await settle(); });
    expect(say).toHaveBeenCalledExactlyOnceWith("numbertrek", "Add a dark mode to the NumberTrek score screen.");
  });

  it("says what the opening-screen setting changes without giving a time to hear back", async () => {
    await draw();
    await openIn("Arcadia");
    expect(document.querySelector(".one-front h1")?.textContent).toBe("Where should the app open?");
    await press("All projects");
    expect(document.querySelector('.one-front h1 [role="status"]')?.textContent).toBe("Done. Opens on all your projects, with the ones that need you first.");
    expect(document.getElementById("zen-hear-back")).toBeNull();
    await press("Undo");
  });

  it("sums up what counts now over every project's own steps, in the list", async () => {
    await draw(withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 4, seed: 2612, urgentAt: 0, sharedAt: [1, 2] }));
    expect(document.querySelector("[aria-labelledby=world-today] p")?.textContent).toMatch(/^[1-9]\d* things? needs? you\. [1-9]\d* agents? (is|are) working\. [1-9]\d* releases? reached customers this week\.$/);
    const row = [...document.querySelectorAll(".world-facts")].find((el) => el.querySelector(".world-bar-steps"))!;
    const [, done, total] = row.textContent.match(/(\d+) of (\d+)/)!.map(Number);
    expect([row.querySelectorAll("[data-done]").length, row.querySelectorAll(".world-bar-steps > *").length]).toEqual([done, total]);
  });

  it("gives every project one row that says how much it wants, with its requests behind it", async () => {
    await draw(sample([3, 6]));
    const rows = [...document.querySelectorAll(".world-projects > li")];
    expect(rows).toHaveLength(6);
    expect(rows[0].querySelector("summary")!.textContent).toMatch(/(One thing|\d+ things) for you/);
    expect(rows[0].querySelector("details")!.open).toBe(false);
    expect(rows[0].querySelectorAll(".world-requests .tap-row").length).toBeGreaterThan(0);
    for (const row of rows) expect(row.querySelector('a[href*="/p/"]')?.textContent).toMatch(/^Go to /);
  });

  it("never shows releases that couldn't be read as none", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const view = (await source.releases!());
    const missing = { ...view, weeks: view.weeks.map((week) => ({ ...week, count: 0, products: [] })), unread: [{ slug: "a", title: "A", channels: ["web"] }] };
    await draw({ ...source, releases: async () => missing });
    const panel = () => document.querySelector(".world")!.textContent;
    expect(panel()).toContain("Some releases couldn't be read.");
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
    await press("Something else");
    await press("Keep the rovers still");
    expect(drawn.calls).toContainEqual(["still", true]);
    await away();
    expect(drawn.calls.at(-1)![0]).toBe("dispose");
    drawn.calls = [];
    await draw();
    expect(drawn.calls[0]).toEqual(["made", true]);
  });

  it("starts at the world again after time away, and one press goes back out next time", async () => {
    drawn.on = true;
    const open = async () => { await press("Something else"); await press("See all about it"); };
    await draw(sample([3, 6]));
    await open();
    localStorage.setItem("arcadia.world.seen", String(Date.now() - 2 * AWAY_MS));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await settle(); });
    expect(document.querySelector(".world")).not.toBeNull();
    await open();
    await press("Back to the rovers");
    expect(document.querySelector(".world")).not.toBeNull();
  });

  const finished = (number: number, project: string | null) => ({ ...fixturePrs()[0], number, title: `Finished change ${number}`, project });
  const ready = (...prs: FlowPr[]): PrFlowView => ({ ...PR_FLOW_OFF, on: true, waiting: prs.length, prs, landed: [] });

  it.each([false, true])("opens a real way to put away an old change (another is ready: %s)", async (anotherIsReady) => {
    const old = { ...finished(1, "midi"), stage: "stale" as const, owner: "operator" as const, move: "archive" as const, archive: { safe: true, why: "Safe to archive: main already has everything in it." } };
    flow.view = anotherIsReady ? ready(old, finished(2, "midi")) : ready(old);
    merging.mockResolvedValue({ ok: true, line: "Closed and saved.", view: ready() });
    drawn.on = true;
    await draw();
    expect(!!document.querySelector(".merge-fab")).toBe(anotherIsReady);
    await press("See old changes");
    expect(text()).toContain("Finished change 1");
    expect(text()).toContain("Safe to archive: main already has everything in it.");
    expect(merging).not.toHaveBeenCalled();
    await press("Archive");
    expect(merging).toHaveBeenCalledExactlyOnceWith({ move: "archive", repo: old.repo, number: old.number, headSha: old.headSha });
  });

  it("points at what gets an old change moving when archiving isn't shown safe", async () => {
    const old = { ...finished(1, "midi"), stage: "stale" as const, owner: "operator" as const, move: "ready" as const, archive: { safe: false, why: "Not shown safe to archive." } };
    flow.view = ready(old);
    merging.mockResolvedValue({ ok: true, line: "Moving.", view: ready() });
    await draw();
    // In the list it is a row of its own, and asked about only there.
    expect(document.querySelector(".world-list")!.textContent.match(/old change/gi)).toHaveLength(1);
    await press("Decide what to do with an old change");
    expect(text()).toContain("Archive anyway");
    await press("Get it moving");
    expect(merging).toHaveBeenCalledExactlyOnceWith({ move: "ready", repo: old.repo, number: old.number, headSha: old.headSha });
  });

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

  it("says each question by itself once sound is on, only on a device in the hand, and one tap silences it", async () => {
    const said: string[] = [];
    const cancel = vi.fn();
    const held = { matches: true };
    const media = window.matchMedia?.bind(window);
    vi.stubGlobal("speechSynthesis", { cancel, speak: ({ text }: { text: string }) => void (text && said.push(text)), speaking: false });
    // jsdom has a player that can't play.
    vi.stubGlobal("Audio", class { preload = ""; src = ""; play = () => Promise.resolve(); pause = () => {}; });
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    window.matchMedia = ((query: string) => (query.includes("pointer: coarse") ? { ...held, media: query, addEventListener() {}, removeEventListener() {} } : media?.(query) ?? { matches: false, addEventListener() {}, removeEventListener() {} })) as typeof window.matchMedia;
    drawn.on = true;
    const speaker = () => document.querySelector<HTMLButtonElement>(".world-sound");
    const tap = () => act(async () => { speaker()!.click(); await settle(); });
    try {
      await draw(sample([3]));
      expect(speaker()?.getAttribute("aria-pressed")).toBe("false");
      expect(said).toEqual([]);
      await tap();
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(question());
      expect(said[0]).toContain(choices()[0]);
      await press("Something else");
      await press("Back");
      expect(said).toHaveLength(1);
      // Put away in the middle, it stops, and is said again on the way back.
      const page = async (state: string) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
        await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await settle(); });
      };
      await tap();
      said.length = 0;
      await tap();
      expect(said).toHaveLength(1);
      await page("hidden");
      expect(said).toHaveLength(1);
      await page("visible");
      expect(said).toHaveLength(2);
      said.length = 1;
      // Turned off and on again, it is said again; the next tap stops it in the middle.
      await tap();
      await tap();
      expect(said).toHaveLength(2);
      cancel.mockClear();
      await tap();
      expect(cancel).toHaveBeenCalled();
      expect(speaker()?.getAttribute("aria-pressed")).toBe("false");
      await away();
      held.matches = false;
      localStorage.setItem("arcadia.world.sound", "1");
      await draw(sample([3]));
      expect(speaker()).toBeNull();
      expect(said).toHaveLength(2);
    } finally {
      window.matchMedia = media;
      Reflect.deleteProperty(document, "visibilityState");
      vi.unstubAllGlobals();
    }
  });

  it("keeps the merge button under glass until it is time, and the glass says what is going on", async () => {
    const title = "Run CI for pull request #42";
    const coming = { ...finished(1, null), title, stage: "reviewing" as const, owner: "sage" as const, move: "wait" as const, forOperator: true };
    flow.view = { ...PR_FLOW_OFF, on: true, prs: [coming] };
    drawn.on = true;
    await draw(sample());
    const glass = () => document.querySelector<HTMLButtonElement>(".merge-glass-pane");
    expect(document.querySelector(".merge-fab")).toBeNull();
    expect(glass()?.getAttribute("aria-label")).toBe("Launch: not yet. See what's going on.");
    await act(async () => { glass()!.click(); await settle(); });
    expect(merging).not.toHaveBeenCalled();
    expect(document.querySelector(".sheet")).toBeNull();
    expect(glass()?.textContent).toContain("Second look");
    expect(glass()?.textContent).toContain("A change in progress");
    expect(glass()?.textContent).not.toMatch(/\b(CI|pull request|Sage)\b/);
    const details = document.querySelector<HTMLDetailsElement>(".merge-glass details")!;
    expect(details.open).toBe(false);
    await act(async () => details.querySelector("summary")!.click());
    expect(details.open).toBe(true);
    expect(details.textContent).toContain(title);
    const { violations } = await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
    await act(async () => { glass()!.click(); await settle(); });
    expect(glass()?.textContent).not.toContain("Second look");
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
    expect(document.querySelector(".world-caption")?.textContent).toContain("Merged: “Finished change 1”.");
    expect((updates().at(-1)![1] as World).pad.landed.map(({ title }) => title)).toEqual(["Finished change 1"]);
    expect(drawn.calls.filter(([name]) => name === "liftoff").at(-1)).toEqual(["liftoff", ""]);
  });

  it("lists only what is ready, in plain words, and keeps the whole list behind Details", async () => {
    const [one] = [finished(1, "midi")];
    flow.view = ready(one, { ...fixturePrs()[4], project: null });
    drawn.on = true;
    await draw(sample());
    await press("1 to launch");
    const list = () => document.querySelector("[role=dialog]")!;
    expect(list().textContent).toContain("It touches sign-in, money or secrets.");
    expect(list().textContent).not.toMatch(/Retry failed|a1b2c3d|#1|pull request/);
    await press("Details, and 1 other");
    expect(list().textContent).toContain("Retry failed card payments once");
    await act(async () => { document.querySelector<HTMLElement>("[role=dialog] [aria-label=Close]")!.click(); await settle(); });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("1 to launch");
    expect(list().textContent).toContain("Ready to launch");
  });

  it("still asks for a second tap on the screens that show no launches", async () => {
    flow.view = ready(finished(1, null), finished(2, null));
    merging.mockResolvedValue({ ok: true, line: "", view: flow.view });
    const { MergeDock } = await import("../components/MergeDock.tsx");
    const main = document.body.appendChild(document.createElement("main"));
    root = createRoot(main);
    await act(async () => { root!.render(<SourceProvider source={sample()}><MergeDock /></SourceProvider>); await settle(); });
    await press("2 to merge");
    await press("Merge both");
    expect(merging).not.toHaveBeenCalled();
    await press("Tap again to merge both");
    expect(merging).toHaveBeenCalledTimes(2);
  });

  it("merges all that is ready in one press, launches only what is confirmed, and says what stayed down", async () => {
    drawn.on = true;
    const [one, two] = [finished(1, null), finished(2, null)];
    flow.view = ready(one, two);
    merging.mockImplementation(async ({ number }: { number: number }) => {
      if (number === 2) return { ok: false, line: "It clashes with a newer change.", view: flow.view };
      const view = { ...ready(two), landed: [{ repo: one.repo, number: 1, title: one.title, project: null, at: new Date().toISOString() }] };
      await answer(view, "ready");
      return { ok: true, line: "", view };
    });
    await draw(sample());
    await press("2 to launch");
    await press("Launch both");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(merging.mock.calls.map(([{ move, number }]) => [move, number])).toEqual([["merge", 1], ["merge", 2]]);
    expect(document.querySelector(".world-caption")?.textContent).toContain("Merged: “Finished change 1”. 1 of 2 merged. 1 refused.");
    // The result stays while they write.
    await act(async () => { document.querySelector<HTMLTextAreaElement>(".say-bar textarea")!.focus(); await settle(); });
    expect(document.querySelector(".world-caption")?.textContent).toContain("1 of 2 merged.");
    const pad = (updates().at(-1)![1] as World).pad;
    expect(pad.ready.map(({ title, phase }) => [title, phase])).toEqual([["Finished change 2", "held"]]);
    expect(drawn.calls.filter(([name]) => name === "liftoff").at(-1)).toEqual(["liftoff", ""]);
    // From above, everything confirmed goes at once.
    await press("Zoom out");
    expect([drawn.calls.filter(([name]) => name === "look").at(-1), drawn.calls.filter(([name]) => name === "liftoff").at(-1)]).toEqual([["look", null], ["liftoff", null]]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => button("Go back down")!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    } finally {
      vi.useRealTimers();
    }
    expect(question()).toBe("“Finished change 2” didn't launch.");
    expect(document.querySelector(".world-ask")?.textContent).toContain("Merge refused. It clashes with a newer change.");
    // Nothing stays down without a next move: it is ready again, so it can be sent again.
    expect(document.querySelector(".world-ask")?.textContent).toContain("You can try it again.");
    expect(choices()).toEqual(["Try again", "Not now"]);
    await press("Not now");
    expect(question()).toBeUndefined();
  });

  it("zooms out over everything at any time, and stays there until the operator goes back down", async () => {
    drawn.on = true;
    await draw(sample([2]));
    const looked = () => drawn.calls.filter(([name]) => name === "look").at(-1)?.[1];
    const asked = question();
    expect([!!asked, looked()]).toEqual([true, "room-2"]);
    await press("Zoom out");
    expect([question(), looked()]).toEqual([undefined, null]);
    // A finished merge launches, and doesn't take the view with it.
    flow.view = ready(finished(1, null));
    await answer(ready(finished(1, null)), "ready");
    await answer({ ...ready(), landed: [{ repo: "acme/storefront", number: 1, title: "Finished change 1", project: null, at: new Date().toISOString() }] }, "ready");
    expect(looked()).toBeNull();
    expect(drawn.calls.filter(([name]) => name === "liftoff").at(-1)).toEqual(["liftoff", null]);
    await press("Go back down");
    expect(looked()).toBe("");
    // Pinching out is the same, and a tap on a project goes down to it.
    await act(async () => { drawn.tap!.onPick(null); await settle(); });
    expect(looked()).toBeNull();
    await act(async () => { drawn.tap!.onPick("room-3"); await settle(); });
    expect([looked(), button("Zoom out") !== undefined]).toEqual(["room-3", true]);
  });

  it("says who has whatever looks broken, and asks when nobody does", async () => {
    drawn.on = true;
    const source = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 6, seed: 2612, urgentAt: 0, stoppedAt: [2] });
    const retry = vi.spyOn(source, "retryTask");
    await draw(source);
    expect(question()).toBe("“Put the opening hours on the front page” stopped. Try again?");
    expect(choices()).toEqual(["Try again", "Not now", "Something else"]);
    const { rovers } = updates().at(-1)![1] as World;
    expect(rovers[1]).toMatchObject({ state: "broken", you: true });
    // Every other one in trouble names who has it and when.
    const theirs = rovers.filter(({ state, you }) => state === "broken" && !you);
    expect(theirs.length).toBeGreaterThan(0);
    for (const { said } of theirs) expect(said).toMatch(/^Arcadia has this\. It tries “Add the new photos” again after .+, and asks you only if that doesn't work\.$/);
    await press("Try again");
    expect(choices()).toEqual(["Undo"]);
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { await sendNow("task:stopped-2"); await settle(); });
    expect(retry).toHaveBeenCalledWith("room-2", "stopped-2");
    expect((updates().at(-1)![1] as World).rovers[1]).toMatchObject({ state: "drive", you: false });
  });

  it("names what merged meanwhile in the list, and lays nothing over it", async () => {
    flow.view = ready(finished(1, null));
    await draw();
    await answer({ ...ready(), landed: [{ repo: "acme/storefront", number: 1, title: "Finished change 1", project: null, at: new Date().toISOString() }] }, "ready");
    expect(document.querySelector(".world-caption")).toBeNull();
    expect(text()).toContain("Merged since you last looked: Finished change 1.");
  });

  it("offers a change nobody is on its fix in the list too, where there is no glass", async () => {
    const broken = { ...finished(1, null), title: "Add a postcard page", stage: "needs-fix" as const, owner: "author" as const, move: "fix" as const, forOperator: true };
    flow.view = { ...PR_FLOW_OFF, on: true, canFix: true, prs: [broken] };
    await draw();
    expect(document.querySelector(".merge-glass")).toBeNull();
    expect(text()).toContain("Add a postcard page");
    merging.mockResolvedValueOnce({ ok: true, line: "" });
    await press("Fix it");
    expect(merging).toHaveBeenCalledWith(expect.objectContaining({ move: "fix", number: 1 }));
  });

  it("asks once, not twice, about a change that stayed down in the list", async () => {
    flow.view = ready(finished(1, null));
    const down = { ...PR_FLOW_OFF, on: true, canFix: true, prs: [{ ...finished(1, null), stage: "needs-fix" as const, owner: "ellis" as const, move: "fix" as const, forOperator: true }] };
    merging.mockImplementation(async () => { await answer(down, "ready"); return { ok: false, line: "It clashes with a newer change.", view: down }; });
    await draw();
    await act(async () => { window.location.hash = "#/merge"; await settle(); });
    await press("Launch");
    const fixes = () => [...document.querySelectorAll("button")].filter((b) => b.textContent === "Fix it").length;
    expect(question()).toBe("“Finished change 1” didn't launch.");
    expect(fixes()).toBe(1);
    await press("Not now");
  });

  it("puts the list in the scene's place, keeps that choice, and shows the same facts in a table where there is room", async () => {
    drawn.on = true;
    const source = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count: 4, seed: 2612, urgentAt: 0, sharedAt: [1, 2], launchAt: [3] });
    await draw(source);
    await press("Something else");
    await press("Everything in a list");
    expect(drawn.calls.at(-1)![0]).toBe("dispose");
    expect(document.querySelector(".world-caption")).toBeNull();
    expect(document.querySelectorAll(".world-facts")).toHaveLength(4);
    expect(text()).toContain("Rover in a crevasse, a gold beam, a gold road");
    await away();
    const real = window.matchMedia.bind(window);
    window.matchMedia = ((query: string) => ({ ...real(query), matches: query.includes("75rem"), addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      await draw(source);
      expect(document.querySelector(".world-table")).toBeNull();
      await press("Show as a table");
      expect(document.querySelectorAll('.world-table th[scope="row"]')).toHaveLength(4);
      const { violations } = await axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
      expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
      expect(document.querySelector('.world-list a[href="#/everything"]')?.textContent).toBe("See everything");
      // The list's own way to Talk with Arcadia and the recap.
      expect(button("Something else")).toBeDefined();
      await press("Back to the rovers");
      expect(document.querySelector(".world-scene")).not.toBeNull();
    } finally {
      window.matchMedia = real;
    }
  });

  it("clears everything off the scene at a tap on open ground, keeps it so, and brings it back at the next", async () => {
    drawn.on = true;
    await draw();
    const alone = () => document.querySelector(".world")!.hasAttribute("data-alone");
    const tap = () => act(async () => { drawn.tap!.onPlain(); await settle(); });
    await tap();
    expect(alone()).toBe(true);
    expect(document.querySelector(".world-hint")).not.toBeNull();
    // Going to a project keeps the scene clear.
    await act(async () => { drawn.tap!.onPick("midi"); await settle(); });
    expect([alone(), drawn.calls.filter(([name]) => name === "look").at(-1)]).toEqual([true, ["look", "midi"]]);
    await away();
    await draw();
    expect(alone()).toBe(true);
    await tap();
    expect(alone()).toBe(false);
    // The hint is for the first time only, and a keyboard has its own way back.
    await tap();
    expect(document.querySelector(".world-hint")).toBeNull();
    await press("Show the controls");
    expect(alone()).toBe(false);
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
    await tap();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await settle(); });
    expect(alone()).toBe(false);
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
    await openIn("MIDI Opener");
    expect(document.activeElement).toBe(document.querySelector(".one-front h1"));
    await press("Back to the rovers");
    expect(document.activeElement).toBe(document.querySelector(".world h1"));
    await away();
    drawn.on = true;
    await draw();
    button("Something else")!.focus();
    await press("Something else");
    expect(document.querySelector(".world-else")!.contains(document.activeElement)).toBe(true);
    await press("Back");
    expect(document.activeElement?.textContent).toBe("Something else");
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
  await choose("Calm view");
  expect([pressed(), worldOn()]).toEqual(["Calm view", false]);
  await choose("Full view");
  expect(pressed()).toBe("Full view");
  await choose("Rovers");
  expect([pressed(), worldOn()]).toEqual(["Rovers", true]);
  saveWorld(false);
});
