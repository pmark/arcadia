/**
 * The home screen's message box and the conversation are one box in two places
 * (client/boxState.ts): opening one from the other, at any moment of a send,
 * loses nothing, sends nothing twice, and says what went wrong where the
 * operator is looking.
 */
import "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskRoute } from "../contract/ask.ts";
import { adoptOneScreenLink } from "../client/oneScreen.ts";

const state = { route: true, sent: [] as string[], fails: false, stops: false, answer: (_: AskRoute) => {} };
vi.mock("../client/coordinator.ts", async (real) => ({
  ...(await real<object>()),
  useCoordinatorStatus: () => ({ live: true, route: state.route, pictures: true, persona: "rowan", known: true }),
  streamTurn: async function* (slug: string, input: { text: string; pictures?: string[] }) {
    state.sent.push(`${slug}: ${input.text}${input.pictures ? ` [${input.pictures.join()}]` : ""}`);
    await Promise.resolve();
    if (state.fails) throw new Error("The host is busy.");
    yield { kind: "said", message: { id: `said-${state.sent.length}`, project: slug, from: { kind: "operator" }, parts: [{ kind: "text", text: input.text }], at: new Date().toISOString() } };
    if (state.stops) throw new Error("The coordinator stopped.");
  }
}));
vi.mock("../client/ask.ts", async (real) => ({
  ...(await real<object>()),
  routeAsk: () => new Promise<AskRoute>((done) => (state.answer = done)),
  holdPicture: async () => ({ id: "pic-1" })
}));
vi.mock("../world/scene.ts", () => ({ RoverScene: class { constructor() { throw new Error("No WebGL"); } } }));

const { App } = await import("../App.tsx");
const { openCompanion } = await import("../client/talk.tsx");
const { setUi } = await import("../client/ui.ts");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

let root: Root | null = null;
const settle = () => new Promise((done) => setTimeout(done, 40));
const go = (to: string) => act(async () => { window.location.hash = to; await settle(); await settle(); });
const box = () => document.querySelector<HTMLTextAreaElement>("#companion-say, .say-bar textarea")!;
const open = () => !!document.querySelector("#companion-panel");
const where = () => document.querySelector(open() ? "#companion-panel" : ".say-bar")!;
const tap = (label: string) => act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!.click(); await settle(); });
const type = (words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const send = () => act(async () => { where().querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); await settle(); });
const answer = (route: AskRoute) => act(async () => { state.answer(route); await settle(); });
const attach = () => act(async () => {
  const file = where().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(file, "files", { configurable: true, value: [new File(["x"], "shot.png", { type: "image/png" })] });
  file.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
});

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(state, { route: true, sent: [], fails: false, stops: false });
  URL.createObjectURL = () => "blob:shot";
  URL.revokeObjectURL = () => undefined;
  adoptOneScreenLink("?world=1");
  window.location.hash = "#/";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root!.render(<SourceProvider source={createFixtureSource({ latencyMs: 0 })}><App labs={false} /></SourceProvider>); await settle(); });
  await act(settle);
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
  window.location.hash = "";
});

describe("one box, on the home screen and in the conversation", () => {
  it("keeps the words when a Project was visited before", async () => {
    await go("#/p/ppn");
    await go("#/");
    await type("Half a thought");
    await tap("Open the conversation");
    expect(box().value).toBe("Half a thought");
    await send();
    await answer({ kind: "sure", slug: "arcadia", why: "" });
    expect(state.sent).toEqual(["arcadia: Half a thought"]);
  });

  it("opened while the Project is worked out, sends once and keeps what was added", async () => {
    await type("Make copying easier.");
    await send();
    await tap("Open the conversation");
    expect(where().textContent).toContain("Working out which Project");
    expect(where().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    await type("Make copying easier. And pasting.");
    await send();
    await answer({ kind: "sure", slug: "ppn", why: "" });
    expect(state.sent).toEqual(["ppn: Make copying easier."]);
    expect(box().value).toBe("And pasting.");
  });

  it("shows the question there, with the newer words", async () => {
    await type("Make it bigger.");
    await send();
    await tap("Open the conversation");
    await type("Make it bigger. And bluer.");
    await answer({ kind: "ask", question: "Which one?", choices: [{ slug: "ppn", label: "The practice" }] });
    expect(where().textContent).toContain("Which one?");
    expect(box().value).toBe("Make it bigger. And bluer.");
    await tap("The practice");
    expect(state.sent).toEqual(["ppn: Make it bigger. And bluer."]);
  });

  it("says a send from home failed, with its words and picture back in the box", async () => {
    await go("#/p/ppn");
    await go("#/");
    state.fails = true;
    await type("Make copying easier.");
    await attach();
    await send();
    await answer({ kind: "sure", slug: "arcadia", why: "" });
    expect(open()).toBe(true);
    expect(where().querySelector('[role="alert"]')?.textContent).toContain("Not sent");
    expect(box().value).toBe("Make copying easier.");
    expect(where().querySelectorAll(".ask-pic")).toHaveLength(1);
    state.fails = false;
    await send();
    await answer({ kind: "sure", slug: "arcadia", why: "" });
    expect(state.sent.at(-1)).toBe("arcadia: Make copying easier. [pic-1]");
    expect(where().querySelectorAll(".ask-pic")).toHaveLength(0);
  });

  it.each(["home", "the conversation"])("says so when a message from %s arrived and its reply failed", async (from) => {
    state.stops = true;
    if (from !== "home") await tap("Open the conversation");
    await type("Make copying easier.");
    await send();
    await answer({ kind: "sure", slug: "arcadia", why: "" });
    expect(state.sent).toEqual(["arcadia: Make copying easier."]);
    expect(where().textContent).toContain("The coordinator stopped.");
  });

  it("carries a picture both ways", async () => {
    await attach();
    await tap("Open the conversation");
    expect(where().querySelectorAll(".ask-pic")).toHaveLength(1);
    await tap("Close the conversation");
    expect(open()).toBe(false);
    expect(where().querySelectorAll(".ask-pic")).toHaveLength(1);
  });

  it("leaves the operator where they went while the Project was worked out", async () => {
    await type("Make copying easier.");
    await send();
    await go("#/settings");
    await answer({ kind: "sure", slug: "ppn", why: "" });
    expect(state.sent).toEqual(["ppn: Make copying easier."]);
    expect(open()).toBe(false);
  });

  it("gives the focus back to the page where nothing on it opens the conversation", async () => {
    await go("#/everything");
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); await settle(); });
    expect(open()).toBe(true);
    await tap("Close the conversation");
    expect(document.activeElement).not.toBe(document.body);
  });

  it("has one composer when a request opens beside the conversation", async () => {
    await tap("Open the conversation");
    await type("In the conversation");
    await act(async () => { document.querySelector<HTMLButtonElement>("main .world-requests .tap-row")!.click(); await settle(); await settle(); });
    expect(document.querySelector(".one-dock")).not.toBeNull();
    expect(open()).toBe(true);
    expect(document.querySelectorAll("main textarea")).toHaveLength(0);
    expect(box().value).toBe("In the conversation");
    await tap("Close the conversation");
    expect(document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!.value).toBe("In the conversation");
  });

  it("knows in the conversation that a message sent beside a request is on its way", async () => {
    await act(async () => { document.querySelector<HTMLButtonElement>("main .world-requests .tap-row")!.click(); await settle(); await settle(); });
    const dock = () => document.querySelector(".one-dock")!;
    const field = dock().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Make copying easier.");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { dock().querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); await settle(); });
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); await settle(); });
    expect(open()).toBe(true);
    await send();
    await answer({ kind: "sure", slug: "ppn", why: "" });
    expect(state.sent).toEqual(["ppn: Make copying easier."]);
    await tap("Close the conversation");
    expect(dock().querySelector("textarea")!.value).toBe("");
  });

  it("opens over the page Talk was asked from, and over home when nothing was there", async () => {
    await go("#/projects");
    await go("#/zen/talk");
    expect(open()).toBe(true);
    expect(window.location.hash).toBe("#/projects");
    await tap("Close the conversation");
    await go("#/p/ppn");
    await go("#/zen/talk");
    expect(open()).toBe(true);
    expect(window.location.hash).toBe("#/");
    expect(document.querySelectorAll("#companion-say")).toHaveLength(1);
    // Back goes to what was there before, never round to Talk again.
    expect(JSON.parse(sessionStorage.getItem("arcadia.trail")!).slice(-2)).toEqual(["#/p/ppn", "#/"]);
  });

  it("keeps what was being written on the old Talk page", async () => {
    await act(async () => root!.unmount());
    localStorage.setItem("arcadia:kept:zen:talk", "From Talk");
    localStorage.setItem("arcadia:kept:zen:talk:ppn:card/icons", "About the icons");
    localStorage.setItem("arcadia:kept:companion:automation", "For Automation alone");
    localStorage.setItem("arcadia:kept-sending:zen:talk", JSON.stringify({ words: "Cut off", page: "gone", at: 0 }));
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => { root!.render(<SourceProvider source={createFixtureSource({ latencyMs: 0 })}><App labs={false} /></SourceProvider>); await settle(); });
    await go("#/zen/talk");
    expect(box().value).toBe("Cut off\n\nFrom Talk\n\nAbout the icons");
    expect(where().textContent).toContain("This may not have been sent");
    expect(localStorage.getItem("arcadia:kept:companion:automation")).toBe("For Automation alone");
  });

  describe("with the home box about one item", () => {
    const dock = () => document.querySelector(".one-dock")!;
    const inDock = (words: string) => act(async () => {
      const field = dock().querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const slash = () => act(async () => { (document.activeElement as HTMLElement | null)?.blur(); document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); await settle(); });
    beforeEach(async () => {
      sessionStorage.setItem("arcadia.one.about", JSON.stringify({ slug: "ppn", about: { kind: "topic", id: "own-1" }, label: "The booking form" }));
      await act(async () => { document.querySelector<HTMLButtonElement>("main .world-requests .tap-row")!.click(); await settle(); await settle(); });
      expect(dock().textContent).toContain("The booking form");
    });

    it("never shows the conversation's question or pictures beside the item's words", async () => {
      await inDock("About the form");
      await slash();
      expect(box().value).toBe("");
      await attach();
      await type("Something else");
      await send();
      await answer({ kind: "ask", question: "Which one?", choices: [{ slug: "arcadia", label: "Arcadia" }] });
      await tap("Close the conversation");
      expect(dock().querySelector("textarea")!.value).toBe("About the form");
      expect(dock().textContent).not.toContain("Which one?");
      expect(dock().querySelectorAll(".ask-pic")).toHaveLength(0);
      await slash();
      expect(where().textContent).toContain("Which one?");
      expect(where().querySelectorAll(".ask-pic")).toHaveLength(1);
    });

    it("takes a picture along when the item comes off", async () => {
      await inDock("About the form");
      const file = dock().querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(file, "files", { configurable: true, value: [new File(["x"], "shot.png", { type: "image/png" })] });
      await act(async () => { file.dispatchEvent(new Event("change", { bubbles: true })); await settle(); });
      await tap("Remove context: The booking form");
      expect(dock().querySelector("textarea")!.value).toBe("About the form");
      expect(dock().querySelectorAll(".ask-pic")).toHaveLength(1);
    });

    it("sends a message still being worked out once, and keeps its picture out of the next, when the item comes off", async () => {
      await slash();
      await type("Make copying easier.");
      await attach();
      await send();
      await tap("Close the conversation");
      await tap("Remove context: The booking form");
      expect(dock().textContent).toContain("Working out which Project");
      await act(async () => { dock().querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await settle(); });
      await answer({ kind: "sure", slug: "ppn", why: "" });
      expect(state.sent).toEqual(["ppn: Make copying easier. [pic-1]"]);
      expect(dock().querySelectorAll(".ask-pic")).toHaveLength(0);
      await inDock("A different message");
      await act(async () => { dock().querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); await settle(); });
      await tap("Send to Private Practice Now");
      expect(state.sent.at(-1)).toBe("ppn: A different message");
    });

    it("says it failed, with the words back, when the item came off meanwhile", async () => {
      await slash();
      await type("Make copying easier.");
      await send();
      await tap("Close the conversation");
      await tap("Remove context: The booking form");
      state.fails = true;
      await answer({ kind: "sure", slug: "ppn", why: "" });
      expect(dock().textContent).toContain("Not sent. Your words are back in the box");
      expect(dock().querySelector("textarea")!.value).toBe("Make copying easier.");
    });

    it("says in the conversation that the item's message wasn't sent", async () => {
      state.fails = true;
      await inDock("About the form");
      await act(async () => {
        dock().querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
        await settle();
      });
      expect(open()).toBe(true);
      expect(where().textContent).toContain("Your message about “The booking form” wasn't sent");
      await tap("Close the conversation");
      expect(dock().querySelector("textarea")!.value).toBe("About the form");
    });
  });

  it("gives way from full screen to the conversation once the message goes", async () => {
    await type("Say it big");
    await tap("Write full screen");
    await act(async () => { document.querySelector<HTMLButtonElement>('.zen-composer button[type="submit"], .zen-composer .btn-primary')!.click(); await settle(); });
    await answer({ kind: "sure", slug: "ppn", why: "" });
    expect(state.sent).toEqual(["ppn: Say it big"]);
    expect(open()).toBe(true);
    expect(document.querySelector(".zen-composer")).toBeNull();
  });

  it("stays closed while a sheet has the floor", async () => {
    const sheet = document.body.appendChild(Object.assign(document.createElement("div"), { role: "dialog" }));
    sheet.setAttribute("aria-modal", "true");
    await act(async () => { expect(openCompanion()).toBe("none"); await settle(); });
    expect(open()).toBe(false);
    expect(sheet.closest("[inert]")).toBeNull();
    sheet.remove();
    await act(async () => { openCompanion(); await settle(); });
    expect(open()).toBe(true);
  });

  it("keeps a Project's words on screen when the page behind moves on", async () => {
    await go("#/p/ppn");
    await act(async () => { setUi({ talk: true }); await settle(); });
    await type("Keep this draft");
    await go("#/projects");
    expect(open()).toBe(true);
    expect(box().value).toBe("Keep this draft");
  });

  it.each([false, true])("takes sent words out of the box even when they moved to an item meanwhile (fails: %s)", async (fails) => {
    await act(async () => root!.unmount());
    adoptOneScreenLink("?world=0&one=1");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => { root!.render(<SourceProvider source={createFixtureSource({ latencyMs: 0 })}><App labs={false} /></SourceProvider>); await settle(); });
    await act(settle);
    await act(async () => { openCompanion(); await settle(); });
    await type("Make copying easier.");
    await send();
    await tap("Close the conversation");
    for (const row of document.querySelectorAll<HTMLButtonElement>(".one-row")) {
      await act(async () => { row.click(); await settle(); });
      if ([...document.querySelectorAll("main button")].some((b) => b.textContent === "Talk about this")) break;
    }
    await tap("Talk about this");
    const field = () => document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
    expect(field().value).toBe("Make copying easier.");
    state.fails = fails;
    await answer({ kind: "sure", slug: "ppn", why: "" });
    expect(state.sent).toEqual(["ppn: Make copying easier."]);
    expect(field().value).toBe(fails ? "Make copying easier." : "");
  });
});
