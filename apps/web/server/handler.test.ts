import { describe, expect, it } from "vitest";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { assetPath, type OperatorSource } from "../src/contract/operator.ts";

async function withServer(fn: (port: number) => Promise<void>, source: OperatorSource = createFixtureSource()) {
  const server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist" }));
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

  it("serves a project's workspace asset by its repo path, sandboxed, and nothing else", async () => {
    const asked: string[] = [];
    const source: OperatorSource = {
      ...createFixtureSource(),
      readAsset: async (slug, file) => {
        asked.push(`${slug}:${file}`);
        return slug === "arcadia" && file === "docs/design/one two.png" ? { bytes: new TextEncoder().encode("png"), type: "image/png" } : null;
      }
    };
    await withServer(async (port) => {
      const ok = await raw(port, { path: assetPath("arcadia", "docs/design/one two.png") });
      expect(ok.status).toBe(200);
      expect(ok.headers["content-type"]).toBe("image/png");
      expect(ok.headers["content-security-policy"]).toContain("sandbox");
      expect(ok.body).toBe("png");
      expect((await raw(port, { path: "/api/v1/projects/arcadia/assets/README.md" })).status).toBe(404);
      expect((await raw(port, { path: "/api/v1/projects/arcadia/assets/docs/design/one%20two.png", headers: { host: "evil.example" } })).status).toBe(403);
      expect(asked).toEqual(["arcadia:docs/design/one two.png", "arcadia:README.md"]);
    }, source);
    // A source without a workspace store answers 404.
    await withServer(async (port) => {
      expect((await raw(port, { path: assetPath("arcadia", "x.png") })).status).toBe(404);
    });
  });
});
