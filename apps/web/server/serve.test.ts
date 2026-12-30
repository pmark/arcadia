import { describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { PRODUCT_HEALTH_INTERVAL_MS } from "../../../src/loop/productHealth.ts";
import * as sync from "../../../src/loop/syncMain.ts";
import * as restart from "./selfRestart.ts";
import * as host from "./host.ts";
import * as prFlowModule from "./prFlow.ts";
import { readAsks } from "../../../src/loop/permit.ts";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../../../src/loop/types.ts";
import { serveOperatorApp } from "./serve.ts";

function loop() {
  const stateDir = mkdtempSync(join(tmpdir(), "loop-"));
  const api = new LoopApi(stateDir, {});
  api.registerProject({ slug: "demo", title: "Demo", repoPath: mkdtempSync(join(tmpdir(), "repo-")) });
  return { api, stateDir };
}

/** The PR sweep reads the portfolio, whose first read waits for the reading thread to start: about half a second, more on a busy machine. */
const THREAD_STARTS = { timeout: 15_000 };

describe("arcadia loop serve", () => {
  it("holds off a supervised restart until the worker poll has saved its receipts", async () => {
    const { api, stateDir } = loop();
    const supervisor = vi.spyOn(restart, "createSelfRestart");
    let finish!: () => void;
    const pending = new Promise<null>((resolve) => { finish = () => resolve(null); });
    const poll = vi.spyOn(api, "pollWorkers").mockReturnValue(pending);
    try {
      const served = await serveOperatorApp({
        api, stateDir, port: 0, watchEveryMs: 50,
        env: { ARCADIA_OPERATOR_APP: "1", ARCADIA_SERVE_SUPERVISED: "1" },
        launch: { launcher: new FakeLauncher(), provider: "claude" }
      });
      try {
        const [opts] = supervisor.mock.calls[0];
        await vi.waitFor(() => expect(poll).toHaveBeenCalled());
        expect(opts.busy()).toBe(true);
        finish();
        await vi.waitFor(() => expect(opts.busy()).toBe(false));
      } finally {
        finish();
        await new Promise((r) => served.server.close(r));
      }
    } finally {
      poll.mockRestore();
      supervisor.mockRestore();
    }
  });

  it("lets an update go ahead while a running worker's permission request is open, and still holds for a review, Rowan's reply and the PR sweep", async () => {
    const { api, stateDir } = loop();
    const asks = join(stateDir, "runs", "w1", "asks");
    mkdirSync(asks, { recursive: true });
    const plan = api.addPlan("demo", { title: "P", outcome: "o" });
    const task = api.addTask("demo", { planId: plan.id, title: "T", acceptance: ["works"] });
    api.store.updateProject("demo", (project) => {
      const t = project.tasks.find((item) => item.id === task.id)!;
      t.status = "running";
      t.attempts = [{ id: "att_1", persona: "ellis", workerId: "w1", startedAt: new Date().toISOString(), endedAt: null, outcome: null, summary: null, links: [] }] as unknown as typeof t.attempts;
    });
    // Two questions a live worker is waiting on: this process is the waiter, so neither counts as abandoned.
    for (const id of ["one", "two"]) writeFileSync(join(asks, `${id}.json`), JSON.stringify({ id, tool: "Bash", input: { command: "ls" }, at: new Date().toISOString(), pid: process.pid }));
    let reviewing = 0;
    let turns = 0;
    let sweeping = false;
    const gate = vi.spyOn(host, "reviewGateFor").mockReturnValue({ active: () => reviewing } as unknown as ReturnType<typeof host.reviewGateFor>);
    const chat = vi.spyOn(host, "coordinatorFromEnv").mockReturnValue({ turns: () => turns, status: () => ({ actions: false }) } as unknown as ReturnType<typeof host.coordinatorFromEnv>);
    const flow = vi.spyOn(prFlowModule, "createPrFlow").mockReturnValue({ busy: () => sweeping, sweep: async () => ({}), view: () => ({}), act: async () => ({}) } as unknown as ReturnType<typeof prFlowModule.createPrFlow>);
    const supervisor = vi.spyOn(restart, "createSelfRestart");
    try {
      const served = await serveOperatorApp({
        api, stateDir, port: 0, log: () => {},
        env: { ARCADIA_OPERATOR_APP: "1", ARCADIA_SERVE_SUPERVISED: "1" },
        prFlow: { everyMinutes: 600, list: async () => [] }
      });
      try {
        const [opts] = supervisor.mock.calls[0];
        // The requests are still open: nothing answered them.
        expect(readAsks(asks).map((item) => item.answer)).toEqual([null, null]);
        expect(opts.waitingOn!()).toEqual([]);
        expect(opts.busy()).toBe(false);
        // Rowan still picks up the operator's new agent order without a restart.
        const [rowan] = chat.mock.calls[0];
        api.updatePortfolioSettings({ agents: { order: ["codex", "claude"], split: "in-order" } });
        expect(rowan.agentOrder!()).toEqual(["codex", "claude"]);
        // What lives only in this process still holds the update, each on its own.
        reviewing = 1;
        expect(opts.waitingOn!()).toEqual(["a review"]);
        reviewing = 0;
        turns = 1;
        expect(opts.waitingOn!()).toEqual(["Rowan's reply"]);
        turns = 0;
        // The sweep is where Arcadia merges.
        sweeping = true;
        expect(opts.waitingOn!()).toEqual(["the PR sweep"]);
        sweeping = false;
        expect(opts.busy()).toBe(false);
        // Holding nothing for them never answered them either.
        expect(readAsks(asks).map((item) => item.answer)).toEqual([null, null]);
      } finally {
        await new Promise((r) => served.server.close(r));
      }
    } finally {
      supervisor.mockRestore();
      flow.mockRestore();
      chat.mockRestore();
      gate.mockRestore();
    }
  });

  it("continues pulling later projects if the app restart check fails", async () => {
    const { api, stateDir } = loop();
    const first = mkdtempSync(join(tmpdir(), "app-"));
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: first });
    const later = api.store.requireProject("demo").repoPath;
    const log = vi.fn();
    const pull = vi.spyOn(sync, "syncDefaultBranch").mockResolvedValue({ state: "updated", branch: "main", from: "aaaaaaa", to: "bbbbbbb" });
    const create = restart.createSelfRestart;
    const supervisor = vi.spyOn(restart, "createSelfRestart").mockImplementation((opts) => ({
      ...create(opts),
      owns: (path) => path === first,
      moved: async () => { throw new Error("restart check failed"); }
    }));
    try {
      const served = await serveOperatorApp({
        api, stateDir, port: 0, log,
        env: { ARCADIA_OPERATOR_APP: "1", ARCADIA_SERVE_SUPERVISED: "1" },
        prFlow: { pull: true, everyMinutes: 10, list: async () => [] }
      });
      try {
        await vi.waitFor(() => expect(pull).toHaveBeenNthCalledWith(2, later), THREAD_STARTS);
        expect(pull).toHaveBeenNthCalledWith(1, first);
        expect(log).toHaveBeenCalledWith(expect.stringContaining("restart check failed"));
      } finally {
        await new Promise((r) => served.server.close(r));
      }
    } finally {
      supervisor.mockRestore();
      pull.mockRestore();
    }
  });

  it("asks whether the night is quiet for the PR flow's pings and for the worker watch", async () => {
    const { api, stateDir } = loop();
    const flowQuiet = vi.fn(() => true);
    const watchQuiet = vi.fn(() => true);
    const served = await serveOperatorApp({
      api, stateDir, port: 0, watchEveryMs: 50, log: () => {},
      env: { ARCADIA_OPERATOR_APP: "1" },
      launch: { launcher: new FakeLauncher(), provider: "claude", notify: () => {}, quietNow: watchQuiet },
      prFlow: { everyMinutes: 10, list: async () => [], ping: () => {}, quietNow: flowQuiet }
    });
    try {
      await vi.waitFor(() => {
        expect(flowQuiet).toHaveBeenCalled();
        expect(watchQuiet).toHaveBeenCalled();
      }, THREAD_STARTS);
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });

  it("refuses unless ARCADIA_OPERATOR_APP=1", async () => {
    const { api, stateDir } = loop();
    await expect(serveOperatorApp({ api, stateDir, port: 0, env: {} })).rejects.toThrow(/ARCADIA_OPERATOR_APP=1/);
    await expect(serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "true" } })).rejects.toThrow(/off/);
  });

  it("serves the real loop on loopback, with the coordinator off unless its own flag is set", async () => {
    const { api, stateDir } = loop();
    for (const [env, live] of [
      [{ ARCADIA_OPERATOR_APP: "1" }, false],
      [{ ARCADIA_OPERATOR_APP: "1", ARCADIA_COORDINATOR_CHAT: "echo" }, true]
    ] as const) {
      const served = await serveOperatorApp({ api, stateDir, port: 0, env });
      try {
        expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
        expect(served.coordinator).toBe(live ? "echo" : "off");
        const status = await (await fetch(`${served.url}api/v1/coordinator`)).json();
        expect(status.live).toBe(live);
        const portfolio = await (await fetch(`${served.url}api/v1/portfolio`)).json();
        expect(portfolio.projects.map((p: { slug: string }) => p.slug)).toEqual(["demo"]);
      } finally {
        await new Promise((r) => served.server.close(r));
      }
    }
    // Serving never turns the loop on.
    expect(api.status().gate.state).not.toBe("on");
  });
});

describe("New project over HTTP", () => {
  it("browses inside the root, makes the project, and opens its room with a note", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "loop-"));
    const root = realpathSync(mkdtempSync(join(tmpdir(), "root-")));
    mkdirSync(join(root, "kites"));
    const api = new LoopApi(stateDir, { ARCADIA_PROJECTS_ROOT: root });
    const served = await serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" } });
    const post = (path: string, body: unknown) => fetch(`${served.url}api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      const listing = await (await fetch(`${served.url}api/v1/folders`)).json();
      expect(listing.folders.map((f: { name: string }) => f.name)).toEqual(["kites"]);
      const outside = await fetch(`${served.url}api/v1/folders?path=${encodeURIComponent(tmpdir())}`);
      expect(outside.status).toBe(400);
      const made = await post("/projects", { path: join(root, "kites"), title: "Kites", slug: "kites", accent: "#2f8f8a", mark: "🪁", goal: "Fly.", startGit: false });
      expect(made.status).toBe(200);
      expect((await made.json()).did).toContain("Put it on the Focus Board.");
      // Pressing again on the same folder and short name finishes the same project; another short name is refused.
      const again = await post("/projects", { path: join(root, "kites"), title: "Kites", slug: "kites", accent: "#2f8f8a", mark: "🪁", goal: "Fly.", startGit: false });
      expect(again.status).toBe(200);
      expect((await again.json()).did).toContain("Kites was already registered with Arcadia.");
      const other = await post("/projects", { path: join(root, "kites"), title: "Kites 2", slug: "kites-two", accent: "#2f8f8a", mark: "", goal: "", startGit: false });
      expect(other.status).toBe(409);
      const home = await post("/projects", { path: root, title: "Home", slug: "home", accent: "#2f8f8a", mark: "", goal: "", startGit: false });
      expect(home.status).toBe(400);
      const portfolio = await (await fetch(`${served.url}api/v1/portfolio`)).json();
      expect(portfolio.projects).toEqual([expect.objectContaining({ slug: "kites", brand: expect.objectContaining({ accent: "#2f8f8a", mark: { kind: "emoji", value: "🪁" } }) })]);
      const room = await (await fetch(`${served.url}api/v1/projects/kites/conversation`)).json();
      expect(room).toEqual([expect.objectContaining({ from: { kind: "system" }, parts: [{ kind: "text", text: expect.stringMatching(/^Kites is new\. It's for: Fly\./) }] })]);
      const board = await (await fetch(`${served.url}api/v1/board`)).json();
      expect(board.projects.map((p: { slug: string }) => p.slug)).toEqual(["kites"]);
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });

  it("is off when the host says ARCADIA_NEW_PROJECT=0", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "loop-"));
    const served = await serveOperatorApp({ api: new LoopApi(stateDir, {}), stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1", ARCADIA_NEW_PROJECT: "0" } });
    try {
      const res = await fetch(`${served.url}api/v1/folders`);
      expect(res.status).toBe(503);
      expect((await res.json()).message).toMatch(/ARCADIA_NEW_PROJECT/);
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });
});

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  outcome: WorkerOutcome | null = null;
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `w${this.started.length}` };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return this.outcome;
  }
}

const BOARD = {
  projects: [{ slug: "demo", title: "Demo", goal: "Ship it.", stand: [] }],
  steps: [
    { code: "D-1", project: "demo", group: "Next", kind: "agent", title: "Write the docs", detail: "Docs exist." },
    { code: "D-2", project: "demo", group: "Next", kind: "you", title: "Read them", detail: "", instructions: ["Open the PR.", "Read it."] }
  ]
};

const post = (url: string, body: unknown = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("the Focus Board over HTTP", () => {
  it("shows the board with Launch off unless the host turned it on, and still lets the operator tick steps", async () => {
    const { api, stateDir } = loop();
    api.importBoard(BOARD);
    const served = await serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" } });
    try {
      const board = await (await fetch(`${served.url}api/v1/board`)).json();
      expect(board.launch).toEqual({ on: false, reason: expect.stringMatching(/ARCADIA_BOARD_LAUNCH=1/) });
      expect(board.steps.map((s: { code: string }) => s.code)).toEqual(["D-1", "D-2"]);
      const refused = await post(`${served.url}api/v1/board/D-1/launch`);
      expect(refused.status).toBe(503);
      const ticked = await (await post(`${served.url}api/v1/board/D-2/mark`, { checked: [1] })).json();
      expect(ticked.checked).toEqual([1]);
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });

  it("launches a worker on the press and records its result by watching, without ticking the loop", async () => {
    const { api, stateDir } = loop();
    api.importBoard(BOARD);
    const launcher = new FakeLauncher();
    const served = await serveOperatorApp({
      api,
      stateDir,
      port: 0,
      env: { ARCADIA_OPERATOR_APP: "1" },
      launch: { launcher, provider: "claude" },
      watchEveryMs: 50
    });
    // The real spend guard probes the host; this test is about the wiring, so it is cleared.
    const original = api.launchBoardStep.bind(api);
    api.launchBoardStep = (code, deps) => original(code, { ...deps, spendCheck: () => ({ ok: true as const }) });
    try {
      const step = await (await post(`${served.url}api/v1/board/D-1/launch`)).json();
      expect(step.task).toMatchObject({ status: "running" });
      expect(launcher.started).toHaveLength(1);
      // The launch joins the Project's conversation, drawn as the task's row.
      const convo = (await (await fetch(`${served.url}api/v1/projects/demo/conversation`)).json()) as { from: { kind: string }; parts: unknown[] }[];
      expect(convo.at(-1)).toMatchObject({ from: { kind: "system" }, parts: [{ kind: "text", text: "Launched from the Focus Board: D-1, Write the docs" }, { kind: "ref", ref: { kind: "task", id: step.task.id } }] });
      const again = await post(`${served.url}api/v1/board/D-1/launch`);
      expect(again.status).toBe(409);
      expect((await again.json()).message).toMatch(/already running/);
      launcher.outcome = { kind: "done", summary: "Docs written." };
      let status = "running";
      for (let i = 0; i < 40 && status === "running"; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        status = (await (await fetch(`${served.url}api/v1/board`)).json()).steps[0].task.status;
      }
      expect(status).toBe("done");
      expect(api.status().gate.state).toBe("disabled");
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });
});

describe("refreshing the Focus Board over HTTP", () => {
  const PR = "https://github.com/acme/docs/pull/5";
  const withPr = { ...BOARD, steps: [{ ...BOARD.steps[0], prs: [PR] }, BOARD.steps[1]] };

  it("is off unless the host turned it on", async () => {
    const { api, stateDir } = loop();
    api.importBoard(withPr);
    const served = await serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" } });
    try {
      const board = await (await fetch(`${served.url}api/v1/board`)).json();
      expect(board.refresh).toEqual({ on: false, reason: expect.stringMatching(/ARCADIA_BOARD_REFRESH=1/), everyMinutes: null });
      expect(board.refreshedAt).toBeNull();
      expect((await post(`${served.url}api/v1/board/refresh`)).status).toBe(503);
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });

  it("reads GitHub at start and on the press, and marks a merged step done", async () => {
    const { api, stateDir } = loop();
    api.importBoard(withPr);
    let state: "open" | "merged" = "open";
    let reads = 0;
    const reader = async (url: string) => {
      reads += 1;
      return { url, repo: "acme/docs", number: 5, title: "Docs", state, checks: "passing" as const, mergeable: "clean" as const, mergedAt: state === "merged" ? "2026-12-11T04:00:00Z" : null };
    };
    const served = await serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" }, refresh: { reader, everyMinutes: 15 } });
    try {
      for (let i = 0; i < 40 && reads === 0; i += 1) await new Promise((r) => setTimeout(r, 25));
      await new Promise((r) => setTimeout(r, 25));
      let board = await (await fetch(`${served.url}api/v1/board`)).json();
      expect(board.refresh).toEqual({ on: true, reason: null, everyMinutes: 15 });
      expect(board.refreshedAt).toEqual(expect.any(String));
      expect(board.steps[0].live.prs[0]).toMatchObject({ number: 5, state: "open" });
      state = "merged";
      board = await (await post(`${served.url}api/v1/board/refresh`)).json();
      expect(board.steps[0]).toMatchObject({ doneBy: "merged", doneAt: "2026-12-11T04:00:00Z" });
      expect(api.status().gate.state).toBe("disabled");
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });

  it("samples product health at startup and every five minutes with board refresh off", async () => {
    const { api, stateDir } = loop();
    const check = vi.fn(async () => {});
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const served = await serveOperatorApp({
        api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" },
        productHealth: { check, everyMs: PRODUCT_HEALTH_INTERVAL_MS }
      });
      try {
        expect(check).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
        expect(check).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(check).toHaveBeenCalledTimes(2);
      } finally {
        await new Promise((resolve) => served.server.close(resolve));
      }
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads releases on the refresh timer, and a failed read only logs", async () => {
    const { api, stateDir } = loop();
    api.importBoard(withPr);
    let reads = 0;
    const lines: string[] = [];
    const releases = async () => {
      reads += 1;
      throw new Error("The App Store answered 503.");
    };
    const reader = async (url: string) => ({ url, repo: "acme/docs", number: 5, title: "Docs", state: "open" as const, checks: "passing" as const, mergeable: "clean" as const, mergedAt: null });
    const served = await serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" }, refresh: { reader, releases, everyMinutes: 15 }, log: (line) => lines.push(line) });
    try {
      for (let i = 0; i < 40 && !lines.some((line) => line.startsWith("Reading releases")); i += 1) await new Promise((r) => setTimeout(r, 25));
      expect(reads).toBe(1);
      expect(lines).toContain("Reading releases failed: The App Store answered 503.");
    } finally {
      await new Promise((r) => served.server.close(r));
    }
  });
});

describe("task sessions over HTTP", () => {
  it("are off by default, read-only with ARCADIA_TASK_SESSIONS=1, and resume only when launching is on too", async () => {
    const { api, stateDir } = loop();
    const { task } = api.addQuickTask("demo", "Write the docs -- Docs exist");
    const launcher = new (class extends FakeLauncher {
      override async start(request: WorkerStartRequest): Promise<WorkerHandle> {
        await super.start(request);
        return { id: `w${this.started.length}`, sessionId: "0f9e6c1a-3b2d-4c5e-8f70-112233445566" };
      }
    })();
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("demo", task.id, deps);
    launcher.outcome = { kind: "done", summary: "Docs written." };
    await api.pollWorkers(deps);
    const original = api.resumeTask.bind(api);
    api.resumeTask = (slug, id, message, d) => original(slug, id, message, { ...d, spendCheck: () => ({ ok: true as const }) });
    const url = (served: { url: string }) => `${served.url}api/v1/projects/demo/tasks/${task.id}`;

    for (const [env, launch, mode] of [
      [{ ARCADIA_OPERATOR_APP: "1" }, false, "off"],
      [{ ARCADIA_OPERATOR_APP: "1", ARCADIA_TASK_SESSIONS: "1" }, false, "read"],
      [{ ARCADIA_OPERATOR_APP: "1", ARCADIA_TASK_SESSIONS: "1" }, true, "resume"]
    ] as const) {
      const served = await serveOperatorApp({ api, stateDir, port: 0, env, launch: launch ? { launcher, provider: "claude" } : undefined });
      try {
        expect(served.sessions).toBe(mode);
        const read = await fetch(`${url(served)}/session`);
        expect(read.status).toBe(mode === "off" ? 503 : 200);
        if (mode === "read") expect((await read.json()).resumeRefusal).toMatch(/ARCADIA_BOARD_LAUNCH=1/);
        const resumed = await post(`${url(served)}/resume`, { message: "Add an example." });
        expect(resumed.ok).toBe(mode === "resume");
      } finally {
        await new Promise((r) => served.server.close(r));
      }
    }
    expect(launcher.started.at(-1)?.resume).toMatchObject({ sessionId: "0f9e6c1a-3b2d-4c5e-8f70-112233445566", workerId: "w1" });
  });
});
