import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { createSessionReads } from "./sessionReads.ts";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((clean) => clean()); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-session-reads-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, "claude") };
  const api = new LoopApi(join(dir, "state"), env);
  api.registerProject({ slug: "a", title: "Project A", repoPath: dir });
  return { stateDir: join(dir, "state"), env, log: vi.fn() };
}

it("reads on its own thread, and one reading serves the pages that ask soon after", async () => {
  const reads = createSessionReads(fixture());
  cleanups.push(reads.stop);
  const day = await reads.read(24);
  expect(day).toMatchObject({ hours: 24, projects: [{ slug: "a", title: "Project A" }], sessions: [], counting: 0 });
  expect(await reads.read(24)).toBe(day);
  expect((await reads.read(168)).hours).toBe(168);
});

it("says it failed when its thread is lost, and never reads in the app's own thread", async () => {
  const reads = createSessionReads({ ...fixture(), start: () => new Worker("process.exit(1)", { eval: true }) });
  cleanups.push(reads.stop);
  await expect(reads.read(24)).rejects.toThrow();
});
