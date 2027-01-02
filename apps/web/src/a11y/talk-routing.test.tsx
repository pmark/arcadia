/**
 * Push-to-talk on the "work it out" composer (no Project given): when the
 * message can't be routed, what the operator said waits in the field, so
 * nothing spoken has to be said again.
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const state = vi.hoisted(() => ({
  status: null as Record<string, unknown> | null,
  onWords: null as ((text: string) => void) | null,
  onKept: null as ((text: string) => void) | null,
  send: null as unknown as ReturnType<typeof vi.fn>,
  route: null as import("../contract/ask.ts").AskRoute | null
}));
vi.mock("../client/coordinator.ts", () => ({ useCoordinatorStatus: () => state.status }));
vi.mock("../client/data.tsx", () => ({ useOverHttp: () => false, useSource: () => ({ portfolio: () => Promise.resolve({ projects: [] }) }) }));
vi.mock("../client/talk.tsx", () => ({ useTalk: () => ({ send: state.send, busy: false, pending: {} }) }));
vi.mock("../client/ask.ts", async (original) => ({
  ...(await original<typeof import("../client/ask.ts")>()),
  routeAsk: () => (state.route ? Promise.resolve(state.route) : Promise.reject(new Error("The host couldn't work out the Project.")))
}));
vi.mock("../voice/holdToTalk.ts", () => ({
  useHoldToTalk: (onWords: (text: string) => void, _onProblem: unknown, onKept: (text: string) => void) => {
    state.onWords = onWords;
    state.onKept = onKept;
    return { state: "idle", heard: "", controller: { press() {}, release() {}, cancel() {} } };
  }
}));

const { AskBox } = await import("../components/AskBox.tsx");

let root: Root | null = null;
afterEach(() => {
  state.route = null;
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function mount() {
  state.send = vi.fn(() => Promise.resolve(true));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(<AskBox slug={null} name="Rowan" />));
}
const field = () => document.querySelector("textarea")!;
const alert = () => document.querySelector('[role="alert"]')?.textContent ?? "";
const speak = (words: string) => act(async () => void state.onWords!(words));

describe("push-to-talk with the Project worked out", () => {
  it("when this host can't work out the Project, the spoken words wait in the field", async () => {
    state.status = { live: true, persona: "rowan" };
    await mount();
    await speak("Is the site live yet");
    expect(alert()).toContain("Pick a Project first");
    expect(field().value).toBe("Is the site live yet");
    expect(state.send).not.toHaveBeenCalled();
  });

  it("when routing fails, the spoken words wait in the field", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    await mount();
    await speak("Add a task for the invoices");
    expect(alert()).toContain("couldn't work out the Project");
    expect(field().value).toBe("Add a task for the invoices");
    expect(state.send).not.toHaveBeenCalled();
  });

  it("when the Project isn't sure, it asks which one and starts nothing until the operator picks", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    state.route = { kind: "ask", question: "Which Project is this about?", choices: [{ slug: "ppn", label: "PPN" }, { slug: "shop", label: "Shop" }] };
    await mount();
    await speak("Change the headline");
    expect(state.send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Which Project is this about?");
    expect(field().value).toBe("Change the headline");
    const shop = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Shop")!;
    await act(async () => shop.click());
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send.mock.calls[0]?.[0]).toBe("shop");
  });

  it("when the mic fails mid-turn, what was heard waits in the field and nothing is sent", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    await mount();
    await act(async () => void state.onKept!("Half a thought"));
    expect(field().value).toBe("Half a thought");
    expect(state.send).not.toHaveBeenCalled();
  });
});

describe("a screen asked for by name", () => {
  it("opens the screen and sends nothing", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    window.location.hash = "#/";
    await mount();
    await speak("Take me to ping settings");
    expect(window.location.hash).toBe("#/settings/pings");
    expect(field().value).toBe("");
    expect(document.body.textContent).toContain("Opened Settings, What pings me.");
    expect(state.send).not.toHaveBeenCalled();
  });

  it("sends any other words at once, waiting for no project names, so nothing typed next is lost", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    window.location.hash = "#/p/ppn";
    state.send = vi.fn(() => Promise.resolve({}));
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<AskBox slug="ppn" name="Rowan" />));
    act(() => state.onWords!("show me why the build failed"));
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/p/ppn");
  });

  it("says so when that screen is already open", async () => {
    state.status = { live: true, persona: "rowan", route: true };
    window.location.hash = "#/todo";
    await mount();
    await speak("open my to-do list");
    expect(window.location.hash).toBe("#/todo");
    expect(document.body.textContent).toContain("You're already on To-do list.");
  });
});
