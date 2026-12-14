/**
 * Velocity through the app's routes: the loop's own counts (src/loop/velocity.ts)
 * reach the app through createLoopSource and the two read routes (dispatched
 * by the shared route table, as server/handler.ts does), and an older loop
 * without them is refused in words. src/contract/routes.test.ts covers the
 * HTTP round trip for the route table as a whole.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource, type LoopApiLike } from "./loopSource.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import type { OperatorSource, PortfolioVelocity, VelocityView } from "../src/contract/operator.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-velocity-"));
  temporary.push(dir);
  return dir;
};

/** GET a path the way the handler does: match it, then call the route. */
async function get<T>(source: OperatorSource, path: string): Promise<T> {
  const hit = matchRoute("GET", path);
  if (!hit) throw new Error(`No route for ${path}`);
  return (await ROUTES[hit.name].call(source, hit.params, new URLSearchParams(), undefined)) as T;
}

describe("velocity routes", () => {
  it("serve a Project's and the portfolio's planned and merged points per day", async () => {
    // Sunday 13 Dec 2026, noon Pacific.
    const now = new Date("2026-12-13T20:00:00Z");
    const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => now);
    for (const slug of ["ppn", "arcadia"]) api.registerProject({ slug, title: slug.toUpperCase(), repoPath: tempDir() });
    const plan = api.addPlan("ppn", { title: "Booking", outcome: "Clients book" });
    const big = api.addTask("ppn", { planId: plan.id, title: "Booking page", acceptance: ["It books"], size: "L" });
    api.addTask("ppn", { planId: plan.id, title: "Copy", acceptance: ["It reads well"], size: null });
    api.setPlanStatus("ppn", plan.id, "approved");
    api.store.updateProject("ppn", (project) => {
      const task = project.tasks.find((t) => t.id === big.id)!;
      task.status = "done";
      task.pendingMerges = [];
      task.mergedAt = now.toISOString();
    });
    const source = createLoopSource(api as unknown as LoopApiLike, { conversationsDir: tempDir() });

    const ppn = await get<VelocityView>(source, "/projects/ppn/velocity");
    expect(ppn.days).toHaveLength(7);
    expect(ppn.today).toBe("2026-12-13");
    expect(ppn.days.at(-1)).toMatchObject({ day: "2026-12-13", planned: 5, merged: 5, plannedTasks: 2, unsizedPlanned: 1 });
    expect(ppn.thisWeek).toMatchObject({ planned: 5, merged: 5 });
    expect(ppn.unsizedTasks.map((t) => t.title)).toEqual(["Copy"]);

    const all = await get<PortfolioVelocity>(source, "/velocity");
    expect(all.project).toBeNull();
    expect(all.thisWeek.merged).toBe(5);
    expect(all.projects.map((p) => p.project)).toEqual(["ppn", "arcadia"]);

    await expect(get(source, "/projects/nope/velocity")).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuse in words on a loop that can't count velocity", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-13T20:00:00Z"));
    const older = new Proxy(api, { get: (target, key) => (key === "projectVelocity" || key === "portfolioVelocity" ? undefined : Reflect.get(target, key, target)) });
    const source = createLoopSource(older as unknown as LoopApiLike, { conversationsDir: tempDir() });
    expect(source.velocity).toBeUndefined();
    await expect(get(source, "/velocity")).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/can't count velocity/) });
  });
});
