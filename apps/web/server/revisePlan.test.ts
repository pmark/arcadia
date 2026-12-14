/**
 * Revise on a draft plan, end to end: the app's route (dispatched by the
 * shared route table, as server/handler.ts does) reaches the real loop
 * (src/loop/api.ts revisePlan) through createLoopSource, and the loop's
 * refusals come back in its own words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "./loopSource.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import type { OperatorSource } from "../src/contract/operator.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-revise-"));
  temporary.push(dir);
  return dir;
};

async function post(source: OperatorSource, path: string, body: unknown): Promise<unknown> {
  const hit = matchRoute("POST", path);
  if (!hit) throw new Error(`No route for ${path}`);
  return ROUTES[hit.name].call(source, hit.params, new URLSearchParams(), body);
}

describe("the revisePlan route on the real loop", () => {
  it("revises a draft in place and refuses a started plan", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-14T01:00:00Z"));
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: tempDir() });
    const plan = api.draftPlan("ppn", { title: "Booking", outcome: "Clients book", acceptance: ["It books"], steps: [{ title: "Page", acceptance: ["shows"] }, { title: "Email", acceptance: ["sends"] }] });
    const [page, email] = api.getProject("ppn").tasks;
    const source = createLoopSource(api, { conversationsDir: tempDir() });

    const revised = await post(source, `/projects/ppn/plans/${plan.id}/revise`, { acceptance: ["A client books in two taps"], steps: [{ id: email.id, title: "Confirmation email", acceptance: ["sends within a minute"] }] });
    expect(revised).toMatchObject({ id: plan.id, status: "draft", acceptance: ["A client books in two taps"] });
    const tasks = api.getProject("ppn").tasks;
    expect(tasks.find((t) => t.id === email.id)).toMatchObject({ title: "Confirmation email", acceptance: ["sends within a minute"], order: 1, dependsOn: [] });
    expect(tasks.find((t) => t.id === page.id)).toMatchObject({ withdrawn: true, status: "skipped" });
    expect(api.getProject("ppn").plans).toHaveLength(1);

    await expect(post(source, `/projects/ppn/plans/nope/revise`, { acceptance: ["x"], steps: [{ id: email.id, title: "x", acceptance: ["x"] }] })).rejects.toMatchObject({ code: "not_found" });
    api.setPlanStatus("ppn", plan.id, "approved");
    await expect(post(source, `/projects/ppn/plans/${plan.id}/revise`, { acceptance: ["x"], steps: [{ id: email.id, title: "x", acceptance: ["x"] }] })).rejects.toMatchObject({
      code: "conflict",
      message: expect.stringMatching(/only a draft plan's steps can be revised/)
    });
  });
});
