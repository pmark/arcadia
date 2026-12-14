import { describe, expect, it } from "vitest";
import { createServer, request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { createSessionHub, pairBaseFor, sessionFromEnv, type SessionHub } from "./session.ts";
import { checkSessionInput, type Pair, type PairOffer, type SessionEvent } from "../src/contract/session.ts";

async function withServer(session: SessionHub | undefined, fn: (port: number) => Promise<void>) {
  const server = createServer(operatorAppHandler({ source: createFixtureSource(), session, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    session?.close();
    server.closeAllConnections();
    server.close();
  }
}

function call(port: number, method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
    const data = body ? JSON.stringify(body) : "";
    // A length, as a browser sends: Node doesn't chunk a DELETE's body by default.
    const headers = body ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(data)) } : {};
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }));
    });
    req.on("error", reject);
    if (body) req.write(data);
    req.end();
  });
}

/** Opens a stream and collects parsed events until `until` says stop. */
function listen(port: number, query: string, headers: Record<string, string> = {}) {
  const got: SessionEvent[] = [];
  const held: { res?: IncomingMessage } = {};
  const ready = new Promise<void>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: `/api/v1/session/stream?${query}`, headers }, (r) => {
      held.res = r;
      let buf = "";
      r.on("data", (c: Buffer) => {
        buf += c.toString();
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const data = block.split("\n").find((l) => l.startsWith("data: "));
          if (data) got.push(JSON.parse(data.slice(6)) as SessionEvent);
        }
      });
      resolve();
    });
    req.on("error", reject);
    req.end();
  });
  return { got, ready, close: () => held.res?.destroy() };
}

const tick = () => new Promise((r) => setTimeout(r, 30));
const focus = (device: string, hash: string, follow = false) => ({
  kind: "focus",
  device,
  role: device === "phone" ? "remote" : "stage",
  focus: { hash, cardId: null, label: hash },
  follow
});

describe("shared session", () => {
  it("is off by default and says so", async () => {
    await withServer(undefined, async (port) => {
      expect((await call(port, "GET", "/api/v1/session")).json).toEqual({ live: false });
      expect((await call(port, "POST", "/api/v1/session/events", focus("phone", "#/"))).status).toBe(503);
    });
  });

  it("delivers focus from the phone to the stage, in order, with presence", async () => {
    await withServer(createSessionHub(), async (port) => {
      expect((await call(port, "GET", "/api/v1/session")).json).toEqual({ live: true });
      const stage = listen(port, "device=mac&role=stage");
      await stage.ready;
      await tick();
      const posted = await call(port, "POST", "/api/v1/session/events", focus("phone", "#/p/ppn", true));
      expect(posted.status).toBe(200);
      await tick();
      const kinds = stage.got.map((e) => e.kind);
      expect(kinds).toEqual(["presence", "focus"]);
      const f = stage.got[1];
      expect(f.kind === "focus" && f.follow && f.focus.hash).toBe("#/p/ppn");
      expect(stage.got[1].seq).toBeGreaterThan(stage.got[0].seq);
      stage.close();
    });
  });

  it("resumes from Last-Event-ID, and gives a fresh device the latest focus", async () => {
    await withServer(createSessionHub(), async (port) => {
      const a = (await call(port, "POST", "/api/v1/session/events", focus("mac", "#/p/a"))).json as SessionEvent;
      await call(port, "POST", "/api/v1/session/events", focus("mac", "#/p/b"));
      await call(port, "POST", "/api/v1/session/events", { kind: "caption", device: "mac", role: "stage", who: "said", text: "Hello" });
      const resumed = listen(port, "device=phone&role=remote", { "last-event-id": String(a.seq) });
      await resumed.ready;
      await tick();
      expect(resumed.got.filter((e) => e.kind !== "presence").map((e) => (e.kind === "focus" ? e.focus.hash : e.kind))).toEqual(["#/p/b", "caption"]);
      const fresh = listen(port, "device=pad&role=stage");
      await fresh.ready;
      await tick();
      expect(fresh.got[0].kind === "focus" && fresh.got[0].focus.hash).toBe("#/p/b");
      resumed.close();
      fresh.close();
    });
  });

  it("gives a fresh device the latest focus as where things are, never as a stale command to move", async () => {
    await withServer(createSessionHub(), async (port) => {
      await call(port, "POST", "/api/v1/session/events", { ...focus("mac", "#/p/a"), follow: true, held: true });
      const fresh = listen(port, "device=phone&role=remote");
      await fresh.ready;
      await tick();
      const first = fresh.got[0];
      expect(first.kind === "focus" && first.focus.hash).toBe("#/p/a");
      expect(first.kind === "focus" && first.follow).toBe(false);
      fresh.close();
    });
  });

  it("carries held only when it is exactly true (Bring to phone)", () => {
    const focus = { hash: "#/p/ppn", cardId: null, label: "PPN" };
    expect(checkSessionInput({ kind: "focus", device: "x", role: "remote", focus, follow: true, held: true })).toEqual({ kind: "focus", device: "x", role: "remote", focus, follow: true, held: true });
    expect(checkSessionInput({ kind: "focus", device: "x", role: "remote", focus, follow: true, held: "yes" })).toEqual({ kind: "focus", device: "x", role: "remote", focus, follow: true });
  });

  it("carries speak on a said caption only: the phone asks its big screen to read a reply aloud", () => {
    const said = { kind: "caption", device: "x", role: "remote", who: "said", text: "Showing PPN." } as const;
    expect(checkSessionInput({ ...said, speak: true })).toEqual({ ...said, speak: true });
    expect(checkSessionInput({ ...said, speak: "yes" })).toEqual(said);
    expect(checkSessionInput({ ...said, who: "heard", speak: true })).toEqual({ ...said, who: "heard" });
  });

  it("rejects bad input", async () => {
    expect(checkSessionInput({ kind: "focus", device: "x", role: "stage", focus: { hash: "javascript:alert(1)", cardId: null, label: "" } })).toMatch(/app route/);
    expect(checkSessionInput({ kind: "caption", device: "../etc", role: "stage", who: "said", text: "hi" })).toMatch(/device/);
    expect(checkSessionInput({ kind: "nav", device: "x", role: "stage" })).toMatch(/kind/);
    expect(checkSessionInput({ kind: "changed", device: "x", role: "remote", extra: "dropped" })).toEqual({ kind: "changed", device: "x", role: "remote" });
    await withServer(createSessionHub(), async (port) => {
      expect((await call(port, "POST", "/api/v1/session/events", { kind: "caption", device: "x", role: "boss", who: "said", text: "hi" })).status).toBe(400);
      expect((await call(port, "GET", "/api/v1/session/stream?device=x")).status).toBe(400);
    });
  });

  it("keeps only the last max events", () => {
    const hub = createSessionHub({ max: 2 });
    for (let i = 0; i < 5; i += 1) hub.publish({ kind: "caption", device: "x", role: "stage", who: "said", text: String(i) });
    expect(hub.devices()).toEqual([]);
  });
});

/**
 * Pairing (docs/design/two-screen/README.md §3.1, §7): a code on the laptop
 * pairs the phone, both see the same session live, and either side unpairs.
 */
describe("pairing a phone and a big screen", () => {
  const BASE = "https://mac.tail1234.ts.net:3031";
  const hub = () => createSessionHub({ pairBase: BASE });
  const mac = { device: "mac-1", name: "Mac" };
  const phone = { device: "phone-1", name: "iPhone" };

  it("pairs the phone with the code the laptop shows, and both streams hear it live", async () => {
    await withServer(hub(), async (port) => {
      const stage = listen(port, `device=${mac.device}&role=stage`);
      const remote = listen(port, `device=${phone.device}&role=remote`);
      await Promise.all([stage.ready, remote.ready]);
      const offered = await call(port, "POST", "/api/v1/pair/offer", mac);
      expect(offered.status).toBe(200);
      const offer = offered.json as PairOffer;
      expect(offer.code).toMatch(/^\d{4}$/);
      // The code is a link on the tailnet, never loopback.
      expect(offer.url).toBe(`${BASE}/#/pair/${offer.code}`);
      expect(Date.parse(offer.expiresAt) - Date.now()).toBeGreaterThan(110_000);

      const accepted = await call(port, "POST", "/api/v1/pair/accept", { code: offer.code, ...phone });
      expect(accepted.status).toBe(200);
      const pair = (accepted.json as { pair: Pair }).pair;
      expect(pair).toMatchObject({ stage: mac, remote: phone });
      await tick();
      for (const side of [stage, remote]) expect(side.got.find((e) => e.kind === "paired")).toMatchObject({ pair: { id: pair.id } });
      expect(((await call(port, "GET", "/api/v1/pair")).json as { pairs: Pair[] }).pairs.map((p) => p.id)).toEqual([pair.id]);

      // Same session state, live: presence names both, and what the laptop shows reaches the phone.
      const presence = [...remote.got].reverse().find((e) => e.kind === "presence");
      expect(presence?.kind === "presence" && presence.devices.map((d) => d.id).sort()).toEqual([mac.device, phone.device].sort());
      await call(port, "POST", "/api/v1/session/events", { kind: "focus", device: mac.device, role: "stage", focus: { hash: "#/p/ppn", cardId: null, label: "Private Practice Now" }, follow: false });
      await call(port, "POST", "/api/v1/session/events", { kind: "changed", device: phone.device, role: "remote" });
      await tick();
      expect(remote.got.find((e) => e.kind === "focus")).toMatchObject({ device: mac.device, focus: { label: "Private Practice Now" } });
      expect(stage.got.find((e) => e.kind === "changed")).toMatchObject({ device: phone.device });

      // A code works once.
      expect((await call(port, "POST", "/api/v1/pair/accept", { code: offer.code, device: "phone-2", name: "iPad" })).status).toBe(404);
      stage.close();
      remote.close();
    });
  });

  it("unpairs from either side, and both sides hear it", async () => {
    for (const forgetter of [mac, phone]) {
      await withServer(hub(), async (port) => {
        const stage = listen(port, `device=${mac.device}&role=stage`);
        const remote = listen(port, `device=${phone.device}&role=remote`);
        await Promise.all([stage.ready, remote.ready]);
        const { code } = (await call(port, "POST", "/api/v1/pair/offer", mac)).json as PairOffer;
        const { pair } = (await call(port, "POST", "/api/v1/pair/accept", { code, ...phone })).json as { pair: Pair };
        // A device outside the pair can't forget it.
        expect((await call(port, "DELETE", `/api/v1/pair/${pair.id}`, { device: "stranger" })).status).toBe(400);
        const forgot = await call(port, "DELETE", `/api/v1/pair/${pair.id}`, { device: forgetter.device });
        expect(forgot).toEqual({ status: 200, json: { pairs: [] } });
        await tick();
        for (const side of [stage, remote]) expect(side.got.find((e) => e.kind === "unpaired")).toMatchObject({ pair: { id: pair.id }, by: forgetter.device });
        // Forgotten stays forgotten: the other side can't bring it back from its memory.
        expect((await call(port, "POST", "/api/v1/pair/restore", { pair })).status).toBe(404);
        expect((await call(port, "DELETE", `/api/v1/pair/${pair.id}`, { device: mac.device })).status).toBe(404);
        stage.close();
        remote.close();
      });
    }
  });

  it("refuses wrong, expired and guessed codes", async () => {
    let t = Date.parse("2026-12-14T10:00:00Z");
    const h = createSessionHub({ pairBase: BASE, now: () => new Date(t) });
    const first = h.offer(mac);
    expect(() => h.accept(first.code === "0000" ? "0001" : "0000", phone)).toThrow(/didn't match/);
    // The screen that shows the code can't pair with itself.
    expect(() => h.accept(first.code, mac)).toThrow(/on your phone/);
    t += 121_000;
    expect(() => h.accept(first.code, phone)).toThrow(/didn't match/);
    // A new code replaces this screen's older one.
    const a = h.offer(mac);
    const b = h.offer(mac);
    if (a.code !== b.code) expect(() => h.accept(a.code, phone)).toThrow(/didn't match/);
    // Five wrong codes void every open code.
    const wrong = b.code === "9999" ? "9998" : "9999";
    for (let i = 0; i < 5; i += 1) expect(() => h.accept(wrong, phone)).toThrow();
    expect(() => h.accept(b.code, phone)).toThrow(/didn't match/);
    expect(h.accept(h.offer(mac).code, phone).remote).toEqual(phone);
  });

  it("takes a remembered pair back after a host restart", () => {
    const h = hub();
    const back = h.restore({ id: "pair-abc", stage: mac, remote: phone });
    expect(h.pairs()).toEqual([back]);
    expect(h.restore({ id: "pair-abc", stage: mac, remote: phone })).toBe(back);
  });

  it("stays on the tailnet: no code without a tailnet name, and never a loopback link", async () => {
    expect(() => createSessionHub().offer(mac)).toThrow(/Tailscale/);
    await withServer(createSessionHub(), async (port) => {
      expect((await call(port, "POST", "/api/v1/pair/offer", mac)).status).toBe(503);
    });
    await withServer(undefined, async (port) => {
      expect((await call(port, "GET", "/api/v1/pair")).status).toBe(503);
    });
    expect(pairBaseFor(["127.0.0.1", "localhost", "mac.tail1234.ts.net"], 3031)).toBe(BASE);
    expect(pairBaseFor(["127.0.0.1", "example.com"], 3031)).toBeNull();
    expect(pairBaseFor(undefined, 3031)).toBeNull();
    // A tailnet name turns the session on; ARCADIA_OPERATOR_SESSION=0 keeps it off.
    expect(sessionFromEnv({}, null)).toBeUndefined();
    expect(sessionFromEnv({}, BASE)).toBeDefined();
    expect(sessionFromEnv({ ARCADIA_OPERATOR_SESSION: "0" }, BASE)).toBeUndefined();
    expect(sessionFromEnv({ ARCADIA_OPERATOR_SESSION: "1" }, null)).toBeDefined();
  });

  it("rejects bad pairing input", async () => {
    await withServer(hub(), async (port) => {
      expect((await call(port, "POST", "/api/v1/pair/offer", { device: "../x", name: "Mac" })).status).toBe(400);
      expect((await call(port, "POST", "/api/v1/pair/offer", { device: "mac", name: "<script>" })).status).toBe(400);
      expect((await call(port, "POST", "/api/v1/pair/accept", { code: "12a4", ...phone })).status).toBe(400);
      expect((await call(port, "POST", "/api/v1/pair/restore", { pair: { id: "p", stage: mac, remote: mac } })).status).toBe(400);
    });
  });
});
