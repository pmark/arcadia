/**
 * Customers through the app's route: a Project's usage (src/loop/productUsage.ts)
 * reaches the app through createLoopSource and the shared route table, read
 * from a made-up report in a temporary folder; an older loop is refused in words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "./loopSource.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import type { OperatorSource, ProductUsageView, SiteCountingView } from "../src/contract/operator.ts";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { operatorAppHandler } from "./host.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-usage-"));
  temporary.push(dir);
  return dir;
};

async function get<T>(source: OperatorSource, path: string): Promise<T> {
  const hit = matchRoute("GET", path);
  if (!hit) throw new Error(`No route for ${path}`);
  return (await ROUTES[hit.name].call(source, hit.params, new URLSearchParams(), undefined)) as T;
}

describe("usage route", () => {
  it("serves a Project's customers from the host's report", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-30T18:00:00Z"));
    api.registerProject({ slug: "meadow", title: "Meadow", repoPath: tempDir() });
    const reports = tempDir();
    const report = join(reports, "latest.json");
    api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }], usage: [{ kind: "site-analytics", report, site: "meadow" }] });
    const source = createLoopSource(api, { conversationsDir: tempDir() });

    const before = await get<ProductUsageView>(source, "/projects/meadow/usage");
    expect(before.lines.find((line) => line.key === "visitors")?.metric).toMatchObject({ state: "not-connected" });

    mkdirSync(reports, { recursive: true });
    writeFileSync(report, JSON.stringify({ format: 1, reportDay: "2026-12-29", status: "Collected", sites: [{ key: "meadow", status: "Collected",
      traffic: { value: { history: [{ kind: "weekly", start: "2026-12-23T00:00:00Z", end: "2026-12-30T00:00:00Z", visits: 9 }] } }, events: { skipped: true } }] }));
    const after = await get<ProductUsageView>(source, "/projects/meadow/usage");
    expect(after.lines.find((line) => line.key === "visitors")?.metric).toMatchObject({ state: "measured", asOf: "2026-12-29", weeks: [{ value: 9 }] });
    await expect(get(source, "/projects/nope/usage")).rejects.toMatchObject({ code: "not_found" });
  });

  it("lists each live product's counting, checked against the report, and opens the full daily report sandboxed", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-30T18:00:00Z"));
    api.registerProject({ slug: "meadow", title: "Meadow", repoPath: tempDir() });
    api.registerProject({ slug: "pocket", title: "Pocket", repoPath: tempDir() });
    const reports = tempDir();
    const report = join(reports, "latest.json");
    writeFileSync(report, JSON.stringify({ format: 1, reportDay: "2026-12-29", status: "Collected", sites: [{ key: "meadow", status: "Collected",
      traffic: { value: { history: [{ kind: "weekly", start: "2026-12-23T00:00:00Z", end: "2026-12-30T00:00:00Z", visits: 0 }] } },
      events: { value: { rows: [{ event: "game_played", week: 3 }] } } }] }));
    writeFileSync(join(reports, "latest.html"), "<h1>Made-up daily report</h1><script>alert(1)</script>");
    api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }], usage: [{ kind: "site-analytics", report, site: "meadow" }], counting: { choice: "counted" } });
    api.updateSettings("pocket", { releases: [{ kind: "app-store", bundleId: "com.example.pocket" }] });
    const source = createLoopSource(api, { conversationsDir: tempDir() });

    const list = await get<SiteCountingView>(source, "/counting");
    expect(list.products.map((product) => [product.slug, product.counting.choice, product.counting.check])).toEqual([["meadow", "counted", "no-visits"], ["pocket", "needs-choice", null]]);
    const usage = await get<ProductUsageView>(source, "/projects/meadow/usage");
    expect(usage.events).toMatchObject({ state: "measured", events: [{ name: "game_played", value: 3 }] });
    expect(usage.fullReport).toEqual({ day: "2026-12-29" });

    const server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist" }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const fetchRaw = (path: string) => new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      }).on("error", reject).end();
    });
    try {
      const ok = await fetchRaw("/api/v1/projects/meadow/usage/report");
      expect(ok.status).toBe(200);
      expect(ok.headers["content-type"]).toBe("text/html; charset=utf-8");
      // Its script never runs in the app's origin.
      expect(ok.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
      expect(ok.headers["cache-control"]).toBe("private, no-store");
      expect(ok.body).toContain("Made-up daily report");
      expect((await fetchRaw("/api/v1/projects/pocket/usage/report")).status).toBe(404);
      expect((await fetchRaw("/api/v1/projects/nope/usage/report")).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it("is absent on a loop that can't read usage", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-30T18:00:00Z"));
    const older = new Proxy(api, { get: (target, key) => (key === "productUsage" ? undefined : Reflect.get(target, key, target)) });
    const source = createLoopSource(older, { conversationsDir: tempDir() });
    expect(Reflect.get(source, "usage")).toBeUndefined();
    await expect(get(source, "/projects/x/usage")).rejects.toMatchObject({ code: "unavailable" });
  });
});
