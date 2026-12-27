/**
 * Releases through the app's routes: the loop's own record (src/loop/releases.ts,
 * finishedWaiting.ts) reaches the app through createLoopSource and GET
 * /releases, and an older loop without it is refused in words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { recordFile } from "../../../src/loop/releases.ts";
import { createLoopSource } from "./loopSource.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import type { OperatorSource, ReleasesView } from "../src/contract/operator.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-releases-"));
  temporary.push(dir);
  return dir;
};

async function get<T>(source: OperatorSource, path: string): Promise<T> {
  const hit = matchRoute("GET", path);
  if (!hit) throw new Error(`No route for ${path}`);
  return (await ROUTES[hit.name].call(source, hit.params, new URLSearchParams(), undefined)) as T;
}

describe("the releases route", () => {
  it("serves this week's releases by product with links, the four weeks before, and what waits", async () => {
    const state = tempDir();
    const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => new Date("2026-12-27T20:00:00Z"));
    api.registerProject({ slug: "trek", title: "Number Trek", repoPath: tempDir() });
    api.updateSettings("trek", { releases: [{ kind: "app-store", bundleId: "com.example.trek" }] });
    mkdirSync(state, { recursive: true });
    appendFileSync(recordFile(state), `${JSON.stringify({
      kind: "release", project: "trek", product: "Number Trek", channel: "app-store:com.example.trek", version: "1.4", previous: "1.3", changes: "Daily trek.",
      firstUsableAt: "2026-12-25T17:00:00Z", recordedAt: "2026-12-25T18:00:00Z", link: "https://apps.apple.com/app/id1",
      evidence: { read: "https://itunes.apple.com/lookup?bundleId=com.example.trek&country=us", at: "2026-12-25T18:00:00Z", saw: "version 1.4" }
    })}\n`);
    const view = await get<ReleasesView>(createLoopSource(api, { conversationsDir: tempDir() }), "/releases");
    expect(view.weeks).toHaveLength(5);
    expect(view.weeks[0]).toMatchObject({ from: "2026-12-21", to: "2026-12-27", count: 1 });
    expect(view.weeks[0].products[0].releases[0]).toMatchObject({ version: "1.4", link: "https://apps.apple.com/app/id1" });
    expect(view.waiting).toEqual([]);
  });

  it("says in words when the loop has no releases view", async () => {
    const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => new Date());
    const source = createLoopSource(Object.assign(Object.create(api) as LoopApi, { releaseWeeks: undefined }), { conversationsDir: tempDir() });
    await expect(get(source, "/releases")).rejects.toThrow(/can't show releases yet/);
  });
});
