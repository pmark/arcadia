import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { createHostReads } from "./hostReads.ts";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((clean) => clean()); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-host-reads-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", repo]);
  // No workspace here: the Way report says so, and the pending Asks can't be read.
  const env = { ...process.env, HOME: dir, ARCADIA_WORKSPACE: join(dir, "none") };
  const api = new LoopApi(join(dir, "state"), env);
  api.registerProject({ slug: "a", title: "Project A", repoPath: repo });
  const inPlace = { pendingAsks: vi.fn(() => []), way: vi.fn(() => api.wayStatus()) };
  return { api, env, inPlace, stateDir: join(dir, "state"), log: vi.fn() };
}

it("gives the same Arcadia Way report as in place, from its own thread", async () => {
  const { api, inPlace, ...rest } = fixture();
  const reads = createHostReads({ ...rest, inPlace });
  cleanups.push(reads.stop);
  const report = await reads.way();
  expect(report.projects.map((project) => project.projectName)).toEqual(["Project A"]);
  expect(report).toEqual(api.wayStatus());
  expect(inPlace.way).not.toHaveBeenCalled();
});

it("reads in place only once its thread was lost too often, so a slow workspace never comes back to the app's own thread", async () => {
  const { api, inPlace, ...rest } = fixture();
  const reads = createHostReads({ ...rest, inPlace, start: () => new Worker("process.exit(1)", { eval: true }) });
  cleanups.push(reads.stop);
  await expect(reads.pendingAsks()).rejects.toThrow();
  await expect(reads.pendingAsks()).rejects.toThrow();
  expect(inPlace.pendingAsks).not.toHaveBeenCalled();
  expect(await reads.pendingAsks()).toEqual([]);
  expect(await reads.way()).toEqual(api.wayStatus());
  expect(rest.log).toHaveBeenCalledWith(expect.stringContaining("so the app reads in place until it restarts"));
});
