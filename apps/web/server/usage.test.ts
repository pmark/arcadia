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
import type { OperatorSource, ProductUsageView } from "../src/contract/operator.ts";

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

  it("is absent on a loop that can't read usage", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-30T18:00:00Z"));
    const older = new Proxy(api, { get: (target, key) => (key === "productUsage" ? undefined : Reflect.get(target, key, target)) });
    const source = createLoopSource(older, { conversationsDir: tempDir() });
    expect(Reflect.get(source, "usage")).toBeUndefined();
    await expect(get(source, "/projects/x/usage")).rejects.toMatchObject({ code: "unavailable" });
  });
});
