import { describe, expect, it } from "vitest";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";

async function withServer(fn: (port: number) => Promise<void>) {
  const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    server.close();
  }
}

/** Raw request, so malformed paths and headers reach the server unaltered. */
function raw(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: opts.method ?? "GET", path: opts.path, headers: opts.headers }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe("operator handler hardening", () => {
  it("answers malformed percent-encoding instead of crashing", async () => {
    await withServer(async (port) => {
      expect((await raw(port, { path: "/api/v1/projects/%E0" })).status).toBe(400);
      expect((await raw(port, { path: "/%E0" })).status).toBe(503); // not built here, but alive
      expect((await raw(port, { path: "/api/v1/weather" })).status).toBe(200);
    });
  });

  it("refuses cross-site writes and foreign hosts", async () => {
    await withServer(async (port) => {
      const write = { method: "POST", path: "/api/v1/projects/ppn/tasks", body: '{"oneLine":"injected"}' };
      expect((await raw(port, { ...write, headers: { "content-type": "text/plain" } })).status).toBe(403);
      expect((await raw(port, { ...write, headers: { "content-type": "application/json", origin: "https://evil.example" } })).status).toBe(403);
      expect((await raw(port, { path: "/api/v1/portfolio", headers: { host: "evil.example" } })).status).toBe(403);
      expect((await raw(port, { ...write, headers: { "content-type": "application/json", origin: "null" } })).status).toBe(403);
      expect((await raw(port, { path: "/api/v1/weather", headers: { host: `[::1]:${port}` } })).status).toBe(200);
      expect((await raw(port, { path: "/api/v1/weather", headers: { host: `LOCALHOST:${port}` } })).status).toBe(200);
      expect((await raw(port, { ...write, headers: { "content-type": "application/json; charset=utf-8" } })).status).toBe(200);
      // Origin and Host compare canonically: case and the default port do not matter.
      expect((await raw(port, { ...write, headers: { "content-type": "application/json", origin: "http://LOCALHOST", host: "localhost:80" } })).status).toBe(200);
      expect((await raw(port, { ...write, headers: { "content-type": "application/json", origin: "http://localhost:81", host: "localhost:80" } })).status).toBe(403);
      const ok = await raw(port, { ...write, headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` } });
      expect(ok.status).toBe(200);
    });
  });

  it("rejects a bad limit", async () => {
    await withServer(async (port) => {
      expect((await raw(port, { path: "/api/v1/projects/ppn/conversation?limit=abc" })).status).toBe(400);
    });
  });

  it("serves a card's picture only when the card names it, sandboxed", async () => {
    await withServer(async (port) => {
      const ok = await raw(port, { path: "/api/v1/cards/card-ppn-icons/artifacts/harbor.svg" });
      expect(ok.status).toBe(200);
      expect(ok.headers["content-type"]).toBe("image/svg+xml");
      expect(ok.headers["content-security-policy"]).toContain("sandbox");
      expect(ok.headers["x-content-type-options"]).toBe("nosniff");
      expect(ok.body).toContain("<svg");
      expect((await raw(port, { path: "/api/v1/cards/card-ppn-email/artifacts/harbor.svg" })).status).toBe(404);
      expect((await raw(port, { path: "/api/v1/cards/card-ppn-icons/artifacts/..%2Fcards.json" })).status).toBe(404);
      expect((await raw(port, { path: "/api/v1/cards/card-ppn-icons/artifacts/harbor.svg", headers: { host: "evil.example" } })).status).toBe(403);
    });
  });
});

describe("the app's Update press", () => {
  it("reads off without a restarting supervisor, and presses only same-site JSON posts", async () => {
    const off = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => off.listen(0, "127.0.0.1", r));
    try {
      const res = await raw((off.address() as AddressInfo).port, { path: "/api/v1/app/update" });
      expect(JSON.parse(res.body)).toMatchObject({ on: false });
    } finally {
      off.close();
    }
    let presses = 0;
    const view = { on: true, running: "aaaaaaa", latest: "bbbbbbb", behind: 2, state: "behind" as const, waitingOn: [] };
    const server = createServer(
      operatorAppHandler({
        source: createFixtureSource(),
        distDir: "/nonexistent-dist",
        appUpdate: { view: async () => view, update: async () => ((presses += 1), { ...view, state: "preparing" as const }) }
      })
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as AddressInfo).port;
      expect(JSON.parse((await raw(port, { path: "/api/v1/app/update" })).body)).toMatchObject({ behind: 2 });
      expect((await raw(port, { method: "POST", path: "/api/v1/app/update", headers: { "content-type": "text/plain" }, body: "{}" })).status).toBe(403);
      expect((await raw(port, { method: "POST", path: "/api/v1/app/update", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status).toBe(403);
      expect(presses).toBe(0);
      const pressed = await raw(port, { method: "POST", path: "/api/v1/app/update", headers: { "content-type": "application/json" }, body: "{}" });
      expect(JSON.parse(pressed.body)).toMatchObject({ state: "preparing" });
      expect(presses).toBe(1);
    } finally {
      server.close();
    }
  });
});
