import { describe, expect, it } from "vitest";
import { createServer, request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { createSessionHub, type SessionHub } from "./session.ts";
import { checkSessionInput, type SessionEvent } from "../src/contract/session.ts";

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
    const req = request({ host: "127.0.0.1", port, method, path, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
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
