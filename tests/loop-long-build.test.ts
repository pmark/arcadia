import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stuckFor } from "../apps/web/src/design/work.ts";
import { LoopApi } from "../src/loop/api.js";
import { BUSY_SHARE, lastBusy, parseCpuTime, treeCpu, type PsRow } from "../src/loop/busy.js";
import type { WorkerHandle, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";

const temporary: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-long-build-"));
  temporary.push(dir);
  return dir;
}

const MINUTE = 60_000;

describe("busy check", () => {
  it("reads ps's CPU time on macOS and Linux", () => {
    expect(parseCpuTime("0:01.50")).toBe(1.5);
    expect(parseCpuTime("12:03.00")).toBe(723);
    expect(parseCpuTime("01:02:03")).toBe(3723);
    expect(parseCpuTime("2-00:00:01")).toBe(172_801);
    expect(parseCpuTime("TIME")).toBeNull();
  });

  it("sums the worker's whole process tree and nothing else", () => {
    const rows: PsRow[] = [
      { pid: 10, ppid: 1, cpu: 1 },
      { pid: 11, ppid: 10, cpu: 2 },
      { pid: 12, ppid: 11, cpu: 30 },
      { pid: 99, ppid: 1, cpu: 500 }
    ];
    expect(treeCpu(10, rows)).toEqual({ "10": 1, "11": 2, "12": 30 });
    expect(treeCpu(7, rows)).toEqual({});
  });

  it("calls a tree busy when it used a tenth of a core since the last sample, and an idle one not", () => {
    const dir = tempDir();
    let build = 0;
    const read = () => [{ pid: 10, ppid: 1, cpu: 0.2 }, { pid: 11, ppid: 10, cpu: build }];
    const t0 = Date.parse("2026-12-14T10:00:00Z");
    expect(lastBusy(dir, 10, t0, read)).toBeNull();
    // Ten minutes of a build at full speed.
    build = 600;
    expect(lastBusy(dir, 10, t0 + 10 * MINUTE, read)?.getTime()).toBe(t0 + 10 * MINUTE);
    // A sample too soon after keeps the earlier verdict and is not compared.
    build = 600.01;
    expect(lastBusy(dir, 10, t0 + 10 * MINUTE + 1_000, read)?.getTime()).toBe(t0 + 10 * MINUTE);
    // Then idle: just under the share for ten minutes.
    build = 600 + BUSY_SHARE * 600 - 1;
    expect(lastBusy(dir, 10, t0 + 20 * MINUTE, read)?.getTime()).toBe(t0 + 10 * MINUTE);
    // No reading of ps leaves the last verdict.
    expect(lastBusy(dir, 10, t0 + 30 * MINUTE, () => null)?.getTime()).toBe(t0 + 10 * MINUTE);
  });
});

/**
 * A worker on a long build: its transcript and log stop moving once the build
 * starts, but the build's processes keep using CPU. Only start, poll and stop
 * are faked; lastActivity is the real launcher's.
 */
class BuildLauncher extends CliWorkerLauncher {
  buildCpu = 0;
  building = false;
  stopped: string[] = [];
  started = 0;
  constructor(private readonly runs: string, env: NodeJS.ProcessEnv) {
    super({
      runsDir: runs,
      identity: null,
      // This fixture starts only a synthetic process tree and has no Git checkout to hand over.
      worktree: false,
      env,
      readProcesses: () => [
        { pid: 4242, ppid: 1, cpu: 3 },
        { pid: 4243, ppid: 4242, cpu: this.buildCpu }
      ]
    });
  }
  override async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started += 1;
    const id = `wrk_${this.started}`;
    const dir = path.join(this.runs, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), "{}");
    writeFileSync(path.join(dir, "pid"), "4242");
    writeFileSync(path.join(dir, "out.log"), "");
    return { id };
  }
  override async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
  override async stop(handle: WorkerHandle): Promise<boolean> {
    this.stopped.push(handle.id);
    return true;
  }
  /** Ages the run's files, as if nothing had written to them for this long. */
  quietFiles(id: string, since: Date): void {
    for (const name of ["meta.json", "pid", "out.log"]) utimesSync(path.join(this.runs, id, name), since, since);
  }
}

describe("a long build", () => {
  function setup() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
    const state = tempDir();
    const env = { CLAUDE_CONFIG_DIR: tempDir() };
    const api = new LoopApi(state, env);
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Build the intake page -- Page loads");
    const launcher = new BuildLauncher(path.join(state, "runs"), env);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    const started = new Date();
    // The timer's watch: a tick every ten minutes, the build using a full core in between.
    const tick = async (minutes: number) => {
      for (let i = 0; i < minutes; i += 10) {
        vi.setSystemTime(new Date(Date.now() + 10 * MINUTE));
        if (launcher.building) launcher.buildCpu += 600;
        await api.pollWorkers(deps);
      }
    };
    const current = () => api.getProject("ppn").tasks.find((item) => item.id === task.id)!;
    return { api, launcher, deps, tick, current, started };
  }

  it("is not stopped or shown stuck while its build is busy, for hours, and still stalls once the build goes idle", async () => {
    const { api, launcher, deps, tick, current, started } = setup();
    await api.pollWorkers(deps);
    await api.launchTask("ppn", current().id, deps);
    // The build starts at once and writes nothing to the transcript or log for three hours.
    launcher.quietFiles("wrk_1", started);
    launcher.building = true;
    await tick(180);
    expect(launcher.stopped).toEqual([]);
    expect(current().status).toBe("running");
    expect(current().attempts).toHaveLength(1);
    // The app's Work list reads the same activity: working, not stuck.
    const activeAt = api.taskActiveAt(current());
    expect(Date.parse(activeAt!)).toBe(Date.now());
    expect(stuckFor({ ...current(), activeAt: activeAt! }, api.getProject("ppn").settings)).toBeNull();

    // The build hangs without using the CPU: that is quiet, and the stall check still stops it.
    launcher.building = false;
    await tick(10);
    expect(launcher.stopped).toEqual([]);
    expect(stuckFor({ ...current(), activeAt: api.taskActiveAt(current())! }, api.getProject("ppn").settings)).toBeNull();
    await tick(10);
    expect(launcher.stopped).toEqual(["wrk_1"]);
    expect(current().attempts[0]).toMatchObject({ outcome: "failed", stalled: true });
  });

  it("without CPU use, a silent worker is still stopped after stallMinutes", async () => {
    const { api, launcher, deps, tick, current, started } = setup();
    await api.pollWorkers(deps);
    await api.launchTask("ppn", current().id, deps);
    launcher.quietFiles("wrk_1", started);
    await tick(10);
    expect(launcher.stopped).toEqual([]);
    await tick(10);
    expect(launcher.stopped).toEqual(["wrk_1"]);
  });
});

describe("the app's activity for a running task", () => {
  it("counts a subagent's transcript, so a worker whose subagent runs the build isn't stuck", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const state = tempDir();
    const config = tempDir();
    const api = new LoopApi(state, { CLAUDE_CONFIG_DIR: config });
    const session = "0f9e6c1a-3b2d-4c5e-8f70-112233445566";
    const dir = path.join(config, "projects", "x");
    mkdirSync(path.join(dir, session, "subagents"), { recursive: true });
    writeFileSync(path.join(dir, `${session}.jsonl`), "{}\n");
    writeFileSync(path.join(dir, session, "subagents", "agent-1.jsonl"), "{}\n");
    const now = Date.now();
    const old = new Date(now - 60 * MINUTE);
    utimesSync(path.join(dir, `${session}.jsonl`), old, old);
    vi.setSystemTime(now);
    const task = {
      id: "t", planId: "p", title: "T", acceptance: [], persona: "ellis" as const, status: "running" as const, dependsOn: [], order: 1, openCardId: null,
      attempts: [{ id: "a1", persona: "ellis" as const, startedAt: old.toISOString(), endedAt: null, outcome: null, summary: null, links: [], workerId: null, sessionId: session }]
    };
    const activeAt = api.taskActiveAt(task as never, { env: { CLAUDE_CONFIG_DIR: config } });
    expect(Date.parse(activeAt!)).toBeGreaterThan(now - MINUTE);
    expect(stuckFor({ ...(task as never as Parameters<typeof stuckFor>[0]), activeAt: activeAt! }, undefined, now)).toBeNull();
  });
});
