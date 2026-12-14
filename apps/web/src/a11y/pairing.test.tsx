/**
 * Pairing a phone and a laptop (docs/design/two-screen/README.md §3.1, §4.1,
 * §4.2), end to end: the app in jsdom on one side, the real host in process,
 * and the other device played over HTTP. A code on the laptop pairs the
 * phone, both show the pair live, and Forget on either side unpairs both.
 */
const net = vi.hoisted(() => ({ fetch: globalThis.fetch, port: 0 }));
import { viewport } from "./dom.ts";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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

/** The other device: a raw stream that collects events, and plain HTTP calls. */
function otherDevice(device: string, role: "stage" | "remote") {
  const got: SessionEvent[] = [];
  const es = new TestEventSource(`/api/v1/session/stream?device=${device}&role=${role}`);
  for (const kind of ["paired", "unpaired", "focus", "presence"]) es.addEventListener(kind, (e) => got.push(JSON.parse(e.data) as SessionEvent));
  return { got, close: () => es.close() };
}

async function http<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await net.fetch(`${base()}/api/v1${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: (await res.json()) as T };
}

let server: Server;
let hub: ReturnType<typeof createSessionHub>;
let root: Root | null = null;

beforeAll(async () => {
  hub = createSessionHub({ pairBase: "https://mac.tail1234.ts.net:3031", heartbeatMs: 60_000 });
  server = createServer(operatorAppHandler({ source: createFixtureSource(), session: hub, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  net.port = (server.address() as AddressInfo).port;
  // The app's own calls go to the test host, as a browser's would to its origin.
  globalThis.fetch = ((input: string, init?: RequestInit) => net.fetch(input.startsWith("/") ? `${base()}${input}` : input, init)) as typeof fetch;
  (globalThis as Record<string, unknown>).EventSource = TestEventSource;
  (window as unknown as Record<string, unknown>).EventSource = TestEventSource;
});

afterAll(() => {
  hub.close();
  server.closeAllConnections();
  server.close();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  localStorage.clear();
  resetPairs();
  for (const p of hub.pairs()) hub.forget(p.id, p.stage.device);
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: string, ms = 10_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out waiting for ${what}. Page: ${document.body.textContent?.slice(0, 600)}`);
    await wait(50);
  }
}
const text = () => document.body.textContent ?? "";
const chip = () => document.querySelector<HTMLAnchorElement>(".pair-chip");
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);

async function mount(hash: string) {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={60_000}>
        <App />
      </SourceProvider>
    )
  );
}

describe("pairing a phone and a laptop", () => {
  it("the laptop shows a code, the phone enters it, both show the pair live, and the phone unpairs", async () => {
    await mount("#/pair");
    await until(() => !!document.querySelector(".pair-code")?.textContent?.match(/^\d{4}$/), "the code");
    const code = document.querySelector(".pair-code")!.textContent;
    expect(document.querySelector<HTMLAnchorElement>(".pair-link a")!.href).toBe(`https://mac.tail1234.ts.net:3031/#/pair/${code}`);

    // The phone, on its own connection, enters the code.
    const phone = otherDevice("phone-1", "remote");
    const accepted = await http<{ pair: Pair }>("POST", "/pair/accept", { code, device: "phone-1", name: "iPhone" });
    expect(accepted.status).toBe(200);
    expect(accepted.json.pair.stage.device).toBe(pairDeviceId());

    // The laptop heard it live: the panel says so, and the header shows the phone, connected.
    await until(() => text().includes("Paired with iPhone"), "the laptop to say it is paired");
    await until(() => chip()?.getAttribute("aria-label") === "iPhone is your remote, connected.", "the laptop's chip");
    await until(() => phone.got.some((e) => e.kind === "presence" && e.devices.some((d) => d.id === pairDeviceId())), "the phone to see the laptop");
    // Same session state: what the laptop shows reaches the phone.
    window.location.hash = "#/projects";
    await until(() => phone.got.some((e) => e.kind === "focus" && e.focus.hash === "#/projects"), "the laptop's place on the phone");

    // Forget from the phone: the laptop unpairs too, at once.
    const forgot = await http<{ pairs: Pair[] }>("DELETE", `/pair/${accepted.json.pair.id}`, { device: "phone-1" });
    expect(forgot.json.pairs).toEqual([]);
    await until(() => !chip(), "the laptop to drop the pair");
    expect(localStorage.getItem("arcadia.pairs")).toBeNull();
    phone.close();
  });

  it("the phone opens the code's link, shows the pair, and Forget on the phone unpairs the laptop", async () => {
    viewport.phone = true;
    const laptop = otherDevice("mac-1", "stage");
    const offer = (await http<PairOffer>("POST", "/pair/offer", { device: "mac-1", name: "Mac" })).json;
    await mount(`#/pair/${offer.code}`);
    await until(() => text().includes("Paired with Mac"), "the phone to pair from the link");
    await until(() => laptop.got.some((e) => e.kind === "paired" && e.pair.remote.device === pairDeviceId()), "the laptop to hear the pair");
    await until(() => chip()?.getAttribute("aria-label") === "Mac is your big screen, connected.", "the phone's chip");

    // Paired devices, with Forget, on the phone.
    window.location.hash = "#/pair";
    await until(() => !!button("Forget Mac"), "the phone's Forget");
    await act(async () => button("Forget Mac")!.click());
    await until(() => laptop.got.some((e) => e.kind === "unpaired" && e.by === pairDeviceId()), "the laptop to hear the unpair");
    await until(() => !chip(), "the phone to drop the pair");
    expect(hub.pairs()).toEqual([]);
    laptop.close();
  });

  it("Forget on the laptop unpairs the phone", async () => {
    await mount("#/pair");
    await until(() => !!document.querySelector(".pair-code")?.textContent?.match(/^\d{4}$/), "the code");
    const phone = otherDevice("phone-2", "remote");
    const code = document.querySelector(".pair-code")!.textContent;
    await http("POST", "/pair/accept", { code, device: "phone-2", name: "iPhone" });
    await until(() => !!chip(), "the laptop's chip");
    window.location.hash = "#/pair";
    await until(() => !!button("Forget iPhone"), "the laptop's Forget");
    await act(async () => button("Forget iPhone")!.click());
    await until(() => phone.got.some((e) => e.kind === "unpaired" && e.by === pairDeviceId()), "the phone to hear the unpair");
    await until(() => !chip(), "the laptop to drop the pair");
    phone.close();
  });

  it("says why a wrong code didn't pair, and stays on the entry", async () => {
    viewport.phone = true;
    await mount("#/pair");
    const input = document.querySelector<HTMLInputElement>("#pair-code")!;
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    window.location.hash = "#/pair/0000";
    await until(() => text().includes("That code didn't match"), "the refusal");
    expect(document.querySelector("[role=alert]")?.textContent).toMatch(/Check the big screen for a new one/);
    expect(chip()).toBeNull();
  });
});
