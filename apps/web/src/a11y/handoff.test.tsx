/**
 * "Show on big screen" and "Bring to phone" between a paired phone and laptop
 * (docs/design/two-screen/README.md §3.2, §4.3, §4.4), end to end: the app in
 * jsdom on one side, the real host in process, and the other device played
 * over HTTP. A button and a spoken command each move the current view to the
 * other screen, and the phone becomes the remote, with its main actions, while
 * the view is on the big screen.
 */
const net = vi.hoisted(() => ({ fetch: globalThis.fetch, port: 0 }));
import { viewport } from "./dom.ts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pair, PairOffer, SessionEvent } from "../contract/session.ts";

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { operatorAppHandler } = await import("../../server/host.ts");
const { createSessionHub } = await import("../../server/session.ts");
const { pairDeviceId, resetPairs } = await import("../client/pairing.ts");
const { setHeld } = await import("../client/handoff.ts");

const base = () => `http://127.0.0.1:${net.port}`;

/** The browser's EventSource, enough of it for client/session.tsx, over the test host. */
class TestEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private res: IncomingMessage | null = null;
  private closed = false;
  private handlers = new Map<string, ((e: MessageEvent<string>) => void)[]>();
  constructor(url: string) {
    const req = request(`${base()}${url}`, (res) => {
      if (this.closed) return void res.destroy();
      this.res = res;
      this.onopen?.();
      let buf = "";
      res.on("data", (c: Buffer) => {
        buf += c.toString();
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const kind = block.split("\n").find((l) => l.startsWith("event: "))?.slice(7);
          const data = block.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
          if (kind && data) for (const fn of this.handlers.get(kind) ?? []) void act(() => fn({ data } as MessageEvent<string>));
        }
      });
    });
    req.on("error", () => this.onerror?.());
    req.end();
  }
  addEventListener(kind: string, fn: (e: MessageEvent<string>) => void) {
    this.handlers.set(kind, [...(this.handlers.get(kind) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.res?.destroy();
  }
}

type FocusEvent = Extract<SessionEvent, { kind: "focus" }>;
type CaptionEvent = Extract<SessionEvent, { kind: "caption" }>;

/** The other device: a raw stream that collects events, plain HTTP calls, and its own focus. */
function otherDevice(device: string, role: "stage" | "remote") {
  const got: SessionEvent[] = [];
  const es = new TestEventSource(`/api/v1/session/stream?device=${device}&role=${role}`);
  for (const kind of ["paired", "unpaired", "focus", "presence", "caption"]) es.addEventListener(kind, (e) => got.push(JSON.parse(e.data) as SessionEvent));
  const follows = () => got.filter((e): e is FocusEvent => e.kind === "focus" && e.follow && e.device === pairDeviceId());
  const focus = (hash: string, label: string, follow: boolean, held?: boolean) =>
    http("POST", "/session/events", { kind: "focus", device, role, focus: { hash, cardId: null, label }, follow, ...(held ? { held } : {}) });
  const captions = () => got.filter((e): e is CaptionEvent => e.kind === "caption" && e.device === pairDeviceId());
  const caption = (who: "heard" | "said", text: string, speak?: boolean) =>
    http("POST", "/session/events", { kind: "caption", device, role, who, text, ...(speak ? { speak } : {}) });
  return { got, follows, focus, captions, caption, close: () => es.close() };
}

async function http<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await net.fetch(`${base()}/api/v1${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: (await res.json()) as T };
}

// ---------- the browser's speech, played by fakes (as in spoken-commands.test.tsx) ----------

type Handler = ((e: unknown) => void) | null;
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: Handler = null;
  onerror: Handler = null;
  onend: (() => void) | null = null;
  start() {
    FakeRecognition.last = this;
  }
  stop() {
    setTimeout(() => this.onend?.(), 10);
  }
  abort() {
    setTimeout(() => this.onend?.(), 10);
  }
  hear(words: string) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: words } }] });
    this.stop();
  }
}
const spoken: string[] = [];
class FakeUtterance {
  lang = "";
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
const g = globalThis as Record<string, unknown>;
const w = window as unknown as Record<string, unknown>;

let server: Server;
let hub: ReturnType<typeof createSessionHub>;
let root: Root | null = null;

beforeAll(async () => {
  hub = createSessionHub({ pairBase: "https://mac.tail1234.ts.net:3031", heartbeatMs: 60_000 });
  server = createServer(operatorAppHandler({ source: createFixtureSource(), session: hub, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  net.port = (server.address() as AddressInfo).port;
  globalThis.fetch = ((input: string, init?: RequestInit) => net.fetch(input.startsWith("/") ? `${base()}${input}` : input, init)) as typeof fetch;
  (globalThis as Record<string, unknown>).EventSource = TestEventSource;
  (window as unknown as Record<string, unknown>).EventSource = TestEventSource;
});

afterAll(() => {
  hub.close();
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  spoken.length = 0;
  FakeRecognition.last = null;
  const synth = {
    speaking: false,
    speak: (u: FakeUtterance) => {
      spoken.push(u.text);
      setTimeout(() => u.onend?.(), 0);
    },
    cancel: () => {}
  };
  for (const target of [g, w]) {
    target.webkitSpeechRecognition = FakeRecognition;
    target.speechSynthesis = synth;
    target.SpeechSynthesisUtterance = FakeUtterance;
  }
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  localStorage.clear();
  resetPairs();
  setHeld(null);
  for (const p of hub.pairs()) hub.forget(p.id, p.stage.device);
  for (const target of [g, w]) {
    delete target.webkitSpeechRecognition;
    delete target.speechSynthesis;
    delete target.SpeechSynthesisUtterance;
  }
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: string, ms = 10_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out waiting for ${what}. Hash: ${window.location.hash}. Spoken: ${spoken.join(" | ")}. Page: ${document.body.textContent?.slice(0, 600)}`);
    await wait(50);
  }
}
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
async function click(name: string) {
  await until(() => !!button(name), `the ${name} button`);
  await act(async () => button(name)!.click());
}

/** One spoken turn through the mic (Alt+V, as push-to-talk does); resolves once Arcadia has answered. */
async function talk(words: string): Promise<string> {
  const before = spoken.length;
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", altKey: true, bubbles: true, cancelable: true })));
  const rec = FakeRecognition.last;
  expect(rec, "the mic opens on Alt+V").not.toBeNull();
  FakeRecognition.last = null;
  await act(async () => rec!.hear(words));
  await until(() => spoken.length > before, `an answer to "${words}"`);
  await wait(50);
  return spoken.slice(before).join(" ");
}

/** Every write the mounted app sends that could mark something read, answered, done or launched. */
const appWrites: string[] = [];
function counted() {
  const source = createFixtureSource();
  for (const verb of ["seen", "answerCard", "markStep", "startTask", "resumeTask", "launchStep"]) {
    const real = (source as unknown as Record<string, unknown>)[verb];
    if (typeof real !== "function") continue;
    (source as unknown as Record<string, unknown>)[verb] = (...args: unknown[]) => {
      appWrites.push(`${verb} ${JSON.stringify(args)}`);
      return (real as (...a: unknown[]) => unknown).apply(source, args);
    };
  }
  return source;
}

async function mount(hash: string) {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={counted()} pollMs={60_000}>
        <App />
      </SourceProvider>
    )
  );
}

/** This app is the phone, paired to a laptop played over HTTP. */
async function phonePairedTo(laptopId: string) {
  viewport.phone = true;
  const laptop = otherDevice(laptopId, "stage");
  const offer = (await http<PairOffer>("POST", "/pair/offer", { device: laptopId, name: "MacBook" })).json;
  await mount(`#/pair/${offer.code}`);
  await until(() => text().includes("Paired with MacBook"), "the phone to pair");
  await until(() => !!document.querySelector(".pair-chip[aria-label='MacBook is your big screen, connected.']"), "the phone's session to see the laptop");
  return laptop;
}

/** This app is the laptop, paired to a phone played over HTTP. */
async function laptopPairedTo(phoneId: string) {
  await mount("#/pair");
  await until(() => !!document.querySelector(".pair-code")?.textContent?.match(/^\d{4}$/), "the code");
  const phone = otherDevice(phoneId, "remote");
  const code = document.querySelector(".pair-code")!.textContent;
  expect((await http<{ pair: Pair }>("POST", "/pair/accept", { code, device: phoneId, name: "iPhone" })).status).toBe(200);
  await until(() => !!document.querySelector(".pair-chip[aria-label='iPhone is your remote, connected.']"), "the laptop's chip");
  return phone;
}

/** The phone is the remote, with its main actions. */
function expectRemote() {
  expect(window.location.hash).toBe("#/remote");
  for (const name of ["Hold to talk", "What's new", "Read card", "Help", "Bring to phone ↓", "Focus", "Portfolio"]) expect(button(name), `the remote's ${name}`).toBeTruthy();
  expect(document.querySelector("section[aria-label='Show on the big screen']"), "the places the big screen can show").not.toBeNull();
}

describe("show on big screen, and bring to phone", () => {
  it("on the phone, a button moves its view to the laptop and the phone becomes the remote; Bring to phone moves it back", async () => {
    const laptop = await phonePairedTo("mac-a");
    window.location.hash = "#/p/ppn";
    await until(() => !!document.querySelector(".handoff-bar"), "the phone's Show on big screen bar");

    await click("Show on big screen ↑");
    await until(() => laptop.follows().length === 1, "the laptop to be sent the view");
    expect(laptop.follows()[0]).toMatchObject({ role: "remote", follow: true, focus: { hash: "#/p/ppn" } });
    expect(laptop.follows()[0].held).toBeUndefined();
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote");
    expectRemote();

    // The laptop now shows it, and says so on the session.
    await laptop.focus("#/p/ppn", "Private Practice Now", false);
    await until(() => !!document.querySelector(".remote-status")?.textContent?.includes("On the big screen: Private Practice Now"), "the remote's status line");
    await click("Bring to phone ↓");
    await until(() => laptop.follows().length === 2, "the laptop to be told it holds");
    expect(laptop.follows()[1]).toMatchObject({ follow: true, held: true, focus: { hash: "#/p/ppn" } });
    await until(() => window.location.hash === "#/p/ppn", "the view on the phone");
    expect(spoken.join(" | ")).toMatch(/Private Practice Now, on your phone\./);
    laptop.close();
  }, 60_000);

  it("a step's detail goes to the big screen, the phone keeps a way back, ambient viewing writes nothing, and Bring to phone restores the step (zen-handoffs)", async () => {
    appWrites.length = 0;
    const laptop = await phonePairedTo("mac-zen");
    window.location.hash = "#/board/MO-2";
    // The sheet covers the app's bar on a phone, so the move is inside the dialog itself.
    const inSheet = () => [...(document.querySelector("[role=dialog]")?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Show on big screen ↑");
    await until(() => !!inSheet(), "the sheet's own Show on big screen");
    await act(async () => inSheet()!.click());
    await until(() => laptop.follows().length === 1, "the laptop to be sent the step");
    expect(laptop.follows()[0]).toMatchObject({ follow: true, focus: { hash: "#/board/MO-2" } });
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote");
    // The phone keeps its path back while the detail is on the big screen.
    const back = [...document.querySelectorAll<HTMLAnchorElement>("a.btn")].find((a) => /^Back to (the calm view|Focus)$/.test(a.textContent ?? ""));
    expect(back?.getAttribute("href")).toBe("#/zen");

    // The big screen shows it, again and again: ambient viewing, with no write from the phone.
    for (let i = 0; i < 3; i++) await laptop.focus("#/board/MO-2", "Ten-minute test on your phone", false);
    await until(() => !!document.querySelector(".remote-status")?.textContent?.includes("On the big screen: Ten-minute test on your phone"), "the remote's status line");
    await wait(300);
    expect(appWrites).toEqual([]);

    // The explicit return brings back the step the phone had in focus.
    await click("Bring to phone ↓");
    await until(() => window.location.hash === "#/board/MO-2", "the step back on the phone");
    await until(() => document.querySelector("[role=dialog]")?.textContent?.includes("Ten-minute test on your phone") ?? false, "the step's sheet");
    expect(appWrites).toEqual([]);

    // Sent again, the phone's way back goes home, and still writes nothing.
    await until(() => !!inSheet(), "the sheet's own Show on big screen, again");
    await act(async () => inSheet()!.click());
    const backLink = () => [...document.querySelectorAll<HTMLAnchorElement>("a.btn")].find((a) => /^Back to (the calm view|Focus)$/.test(a.textContent ?? ""));
    await until(() => window.location.hash === "#/remote" && !!backLink(), "the remote again, with its way back");
    const home = backLink()!;
    await act(async () => home.click());
    await until(() => window.location.hash === "#/zen", "the phone home");
    await wait(200);
    expect(appWrites).toEqual([]);
    laptop.close();
  }, 60_000);

  it("on the phone, spoken commands move the view to the laptop and back", async () => {
    const laptop = await phonePairedTo("mac-b");
    window.location.hash = "#/projects";
    await until(() => !!document.querySelector(".handoff-bar"), "the phone's bar");

    expect(await talk("show it on the big screen")).toMatch(/^Showing the portfolio on MacBook\./);
    await until(() => laptop.follows().length === 1, "the laptop to be sent the view");
    expect(laptop.follows()[0]).toMatchObject({ follow: true, focus: { hash: "#/projects" } });
    await until(() => window.location.hash === "#/remote", "the phone to become the remote");
    expectRemote();

    await laptop.focus("#/projects", "the portfolio", false);
    await until(() => !!document.querySelector(".remote-status")?.textContent?.includes("On the big screen: the portfolio"), "the remote's status line");
    expect(await talk("bring it to my phone")).toMatch(/^The portfolio, on your phone\./);
    await until(() => laptop.follows().length === 2, "the laptop to be told it holds");
    expect(laptop.follows()[1]).toMatchObject({ held: true, focus: { hash: "#/projects" } });
    await until(() => window.location.hash === "#/projects", "the view on the phone");
    expect(await talk("bring it to my phone")).toBe("It's already on your phone.");
    laptop.close();
  }, 60_000);

  it("the phone follows its laptop: the laptop's Bring to phone opens the view on the phone, Show here makes it the remote again", async () => {
    const laptop = await phonePairedTo("mac-c");
    // Once paired, the phone becomes the remote by itself, with its main actions.
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote on pairing");
    expectRemote();
    await laptop.focus("#/p/ppn", "Private Practice Now", true, true);
    await until(() => window.location.hash === "#/p/ppn", "the phone to open the laptop's view");
    await laptop.focus("#/p/ppn", "Private Practice Now", true);
    await until(() => window.location.hash === "#/remote", "the phone to become the remote again");
    laptop.close();
  }, 60_000);

  it("on the laptop, a button and a spoken command each move its view to the phone, and Show here or the phone brings it back", async () => {
    const phone = await laptopPairedTo("phone-a");
    window.location.hash = "#/p/ppn";
    await until(() => text().includes("Private Practice Now"), "the room");

    // The button: the laptop holds, and tells the phone to open the view.
    await click("Bring to iPhone");
    await until(() => phone.follows().length === 1, "the phone to be sent the view");
    expect(phone.follows()[0]).toMatchObject({ role: "stage", follow: true, held: true, focus: { hash: "#/p/ppn" } });
    await until(() => text().includes("Now on iPhone: Private Practice Now."), "the held laptop");
    expect(button("Bring to iPhone"), "nothing more to bring").toBeUndefined();

    // Show here: back on the laptop, and the phone is told to be the remote.
    await click("Show here");
    await until(() => phone.follows().length === 2, "the phone to be told");
    expect(phone.follows()[1]).toMatchObject({ follow: true, focus: { hash: "#/p/ppn" } });
    expect(phone.follows()[1].held).toBeUndefined();
    await until(() => !text().includes("Now on iPhone"), "the laptop to show the view again");

    // The voice, on the laptop.
    expect(await talk("bring it to my phone")).toBe("Private Practice Now is on iPhone now.");
    await until(() => phone.follows().length === 3 && phone.follows()[2].held === true, "the phone to be sent the view by voice");
    await until(() => text().includes("Now on iPhone"), "the held laptop");
    expect(await talk("show it here")).toBe("Showing Private Practice Now here.");
    await until(() => !text().includes("Now on iPhone"), "the view back on the laptop");

    // The phone brings it, then sends another place to the big screen.
    await phone.focus("#/p/ppn", "Private Practice Now", true, true);
    await until(() => text().includes("Now on iPhone"), "the laptop to hold for the phone");
    await phone.focus("#/projects", "the portfolio", true);
    await until(() => window.location.hash === "#/projects" && !text().includes("Now on iPhone"), "the laptop to show what the phone sent");
    phone.close();
  }, 60_000);

  it("on the remote, Bring to phone opens the view the laptop still holds for the phone", async () => {
    const laptop = await phonePairedTo("mac-d");
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote");
    // The laptop holds a view it gave the phone, and the phone has gone back to the remote on its own.
    await laptop.focus("#/p/ppn", "Private Practice Now", false, true);
    await until(() => !button("Bring to phone ↓")?.disabled && !!document.querySelector(".remote-status")?.textContent?.includes("Private Practice Now"), "Bring to phone to be offered");
    await click("Bring to phone ↓");
    await until(() => window.location.hash === "#/p/ppn", "the held view on the phone");
    expect(spoken.join(" | ")).toMatch(/Private Practice Now, on your phone\./);
    laptop.close();
  }, 60_000);

  it("on the remote, Bring to phone refuses while the laptop hasn't said what it shows, and moves nothing", async () => {
    const laptop = await phonePairedTo("mac-e");
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote");
    expect(await talk("bring it to my phone")).toMatch(/^The big screen hasn't said what it shows yet/);
    await wait(100);
    expect(window.location.hash).toBe("#/remote");
    expect(laptop.follows()).toHaveLength(0);
    laptop.close();
  }, 60_000);

  it("on the laptop, forgetting the pair takes the view back from the phone", async () => {
    const phone = await laptopPairedTo("phone-b");
    window.location.hash = "#/p/ppn";
    await until(() => text().includes("Private Practice Now"), "the room");
    await click("Bring to iPhone");
    await until(() => text().includes("Now on iPhone"), "the held laptop");
    for (const p of hub.pairs()) hub.forget(p.id, "phone-b");
    await until(() => !text().includes("Now on iPhone"), "the laptop to show the view again");
    phone.close();
  }, 60_000);

  it("a screen that isn't paired offers no move", async () => {
    await mount("#/p/ppn");
    expect(button("Bring to phone")).toBeUndefined();
    expect(document.querySelector(".handoff-bar")).toBeNull();
  });
});

// ---------- the phone as the mic (two-screen §3.3 Sound, §3.4) ----------

const pointer = (el: Element, type: "pointerdown" | "pointerup") =>
  act(async () => {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    Object.assign(ev, { pointerId: 1, pointerType: "touch" });
    el.dispatchEvent(ev);
  });

/** Push-to-talk on the remote: hold Talk, speak, let go. */
async function holdAndSay(words: string) {
  await until(() => !!button("Hold to talk"), "the Talk button");
  const talkButton = button("Hold to talk")!;
  await pointer(talkButton, "pointerdown");
  const rec = FakeRecognition.last;
  expect(rec, "the mic opens while Talk is held").not.toBeNull();
  expect(talkButton.getAttribute("aria-pressed")).toBe("true");
  FakeRecognition.last = null;
  await act(async () => rec!.hear(words));
  await wait(400);
  await pointer(talkButton, "pointerup");
}

const radio = (name: string) =>
  [...document.querySelectorAll<HTMLInputElement>(".remote-speak input[type=radio]")].find((r) => r.closest("label")?.textContent?.trim() === name);

describe("the phone as the mic for the big screen", () => {
  it("push-to-talk on the phone sends what it heard to the paired session, and a spoken go moves the laptop", async () => {
    const laptop = await phonePairedTo("mac-mic-a");
    await until(() => window.location.hash === "#/remote" && !!button("Hold to talk"), "the phone to become the remote");

    const before = spoken.length;
    await holdAndSay("show me private practice now");
    await until(() => laptop.captions().some((c) => c.who === "heard"), "the laptop to hear what the phone heard");
    expect(laptop.captions().find((c) => c.who === "heard")).toMatchObject({ role: "remote", text: "show me private practice now" });
    await until(() => laptop.follows().length === 1, "the laptop to be sent the room");
    expect(laptop.follows()[0]).toMatchObject({ role: "remote", follow: true, focus: { hash: "#/p/ppn", label: "Private Practice Now" } });
    await until(() => spoken.length > before, "the phone's answer");
    expect(spoken.slice(before).join(" ")).toMatch(/^Showing Private Practice Now on MacBook\./);
    // The phone stays the remote: its mic and thumbs stay in hand.
    expect(window.location.hash).toBe("#/remote");

    // Commands about "here" mean the room on the big screen: open plans moves the laptop, not the phone.
    await laptop.focus("#/p/ppn", "Private Practice Now", false);
    await until(() => !!document.querySelector(".remote-status")?.textContent?.includes("On the big screen: Private Practice Now"), "the remote's status line");
    await holdAndSay("open docs");
    await until(() => laptop.follows().length === 2, "the laptop to be sent the tab");
    expect(laptop.follows()[1].focus.hash).toBe("#/p/ppn/docs");
    expect(window.location.hash).toBe("#/remote");
    laptop.close();
  }, 60_000);

  it("replies are read aloud on the screen the operator chooses: the phone by default, the laptop when picked", async () => {
    const laptop = await phonePairedTo("mac-mic-b");
    await until(() => window.location.hash === "#/remote" && !!radio("This phone"), "the remote's choice of where replies are read");
    expect(radio("This phone")!.checked, "the phone reads replies by default").toBe(true);

    // On the phone: spoken here, and the laptop is only asked to caption it.
    let before = spoken.length;
    await holdAndSay("help");
    await until(() => spoken.length > before, "the phone to read the reply");
    await until(() => laptop.captions().some((c) => c.who === "said"), "the laptop's caption");
    expect(laptop.captions().filter((c) => c.who === "said").every((c) => !c.speak), "the laptop isn't asked to speak").toBe(true);

    // On the laptop: the phone stays quiet and asks the laptop to read it.
    await act(async () => radio("MacBook")!.click());
    expect(radio("MacBook")!.checked).toBe(true);
    expect(localStorage.getItem("arcadia.speakOnStage"), "the choice is remembered on this phone").toBe("1");
    const saidBefore = laptop.captions().length;
    before = spoken.length;
    await holdAndSay("what's new");
    await until(() => laptop.captions().slice(saidBefore).some((c) => c.who === "said" && c.speak === true), "the laptop to be asked to read the reply");
    await wait(200);
    expect(spoken.length, "the phone itself says nothing").toBe(before);
    const reply = laptop.captions().slice(saidBefore).find((c) => c.who === "said" && c.speak)!;
    expect(reply.text).toMatch(/\S/);

    // Back to the phone.
    await act(async () => radio("This phone")!.click());
    before = spoken.length;
    await holdAndSay("help");
    await until(() => spoken.length > before, "the phone to read the reply again");
    laptop.close();
  }, 60_000);

  it("the phone reads replies itself while the chosen laptop isn't connected", async () => {
    const laptop = await phonePairedTo("mac-mic-c");
    await until(() => !!radio("MacBook"), "the choice");
    await act(async () => radio("MacBook")!.click());
    laptop.close();
    await until(() => text().includes("MacBook isn't connected, so replies are read on this phone"), "the phone to say where replies go now");
    const before = spoken.length;
    await holdAndSay("help");
    await until(() => spoken.length > before, "the phone to read the reply");
  }, 60_000);

  it("the laptop reads aloud a reply its paired phone sends it, and nothing from a device it isn't paired to", async () => {
    const phone = await laptopPairedTo("phone-mic-a");
    const stranger = otherDevice("phone-mic-stranger", "remote");
    await stranger.caption("said", "Not yours to read.", true);
    await phone.caption("said", "Captioned only.");
    await phone.caption("said", "Showing Private Practice Now on MacBook.", true);
    await until(() => spoken.includes("Showing Private Practice Now on MacBook."), "the laptop to read the phone's reply");
    expect(spoken).not.toContain("Not yours to read.");
    expect(spoken).not.toContain("Captioned only.");
    stranger.close();
    phone.close();
  }, 60_000);
});
