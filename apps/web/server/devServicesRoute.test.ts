import { describe, expect, it } from "vitest";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import type { DevServiceState } from "../src/contract/devServices.ts";

const URL_ = "https://mac.example-tailnet.ts.net:4324/";

/** The operator API, on a loopback port, with a recording dev-service starter. */
async function withServer(source: OperatorSource, fn: (send: (o: { method?: string; path: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; body: string }>) => Promise<void>) {
  const server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist", allowedHosts: ["mac.example-tailnet.ts.net"] }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(
      (o) =>
        new Promise((resolve, reject) => {
          const req = request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (res) => {
            let body = "";
            res.on("data", (c: Buffer) => (body += c.toString()));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          });
          req.on("error", reject);
          if (o.body) req.write(o.body);
          req.end();
        })
    );
  } finally {
    server.close();
  }
}

function recording() {
  const opens: string[] = [];
  const source: OperatorSource = {
    ...createFixtureSource(),
    openDevService: async (slug, service): Promise<DevServiceState> => {
      opens.push(`${slug}/${service}`);
      return { service, state: "starting", url: URL_, since: "2026-12-16T00:00:00.000Z" };
    },
    devServiceStatus: async (_slug, service): Promise<DevServiceState> => ({ service, state: "idle", url: URL_ })
  };
  return { source, opens };
}

describe("the dev service tap's route", () => {
  it("starts only on a same-origin JSON POST; a prefetch or any GET never starts one", async () => {
    const { source, opens } = recording();
    await withServer(source, async (send) => {
      const open = "/api/v1/projects/ppn/services/design-system/open";
      // A link prefetch is a GET: no route answers it, and nothing starts.
      expect((await send({ path: open, headers: { "sec-purpose": "prefetch" } })).status).toBe(404);
      expect((await send({ method: "HEAD", path: open })).status).toBe(404);
      // The status read never starts.
      const status = await send({ path: "/api/v1/projects/ppn/services/design-system" });
      expect(status.status).toBe(200);
      expect(JSON.parse(status.body)).toMatchObject({ state: "idle" });
      expect(opens).toEqual([]);
      // The operator's tap.
      const tap = await send({ method: "POST", path: open, headers: { "content-type": "application/json" }, body: "{}" });
      expect(tap.status).toBe(200);
      expect(JSON.parse(tap.body)).toMatchObject({ state: "starting", url: URL_ });
      expect(opens).toEqual(["ppn/design-system"]);
    });
  });

  it("refuses an unauthorized launch: a form post, another site, or a foreign host name", async () => {
    const { source, opens } = recording();
    await withServer(source, async (send) => {
      const open = { method: "POST", path: "/api/v1/projects/ppn/services/design-system/open", body: "{}" };
      expect((await send({ ...open, headers: { "content-type": "application/x-www-form-urlencoded" } })).status).toBe(403);
      expect((await send({ ...open, headers: { "content-type": "text/plain" } })).status).toBe(403);
      expect((await send({ ...open, headers: { "content-type": "application/json", origin: "https://evil.example" } })).status).toBe(403);
      expect((await send({ ...open, headers: { "content-type": "application/json", host: "evil.example" } })).status).toBe(403);
      expect(opens).toEqual([]);
      // The Mac's own Tailnet name, from its own page, is the operator.
      const ok = await send({ ...open, headers: { "content-type": "application/json", host: "mac.example-tailnet.ts.net", origin: "https://mac.example-tailnet.ts.net" } });
      expect(ok.status).toBe(200);
      expect(opens).toEqual(["ppn/design-system"]);
    });
  });

  it("answers that starting is off on a host that can't", async () => {
    const cannot: OperatorSource = createFixtureSource();
    delete cannot.openDevService;
    delete cannot.devServiceStatus;
    await withServer(cannot, async (send) => {
      const res = await send({ method: "POST", path: "/api/v1/projects/ppn/services/design-system/open", headers: { "content-type": "application/json" }, body: "{}" });
      expect(res.status).toBe(503);
    });
  });
});
