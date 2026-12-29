import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createSelfRestart, needsRestart } from "./selfRestart.ts";

function harness(opts: { changed?: string[]; busy?: boolean; buildOk?: boolean; busyAfterBuild?: boolean } = {}) {
  const root = mkdtempSync(`${tmpdir()}/app-root-`);
  const ran: string[] = [];
  const logs: string[] = [];
  let exits = 0;
  let busy = opts.busy ?? false;
  const restart = createSelfRestart({
    root,
    busy: () => busy,
    exit: () => void (exits += 1),
    log: (l) => void logs.push(l),
    everyMs: 60 * 60_000,
    run: async (cmd, args) => {
      ran.push(`${cmd} ${args.join(" ")}`);
      if (cmd === "git" && args[0] === "rev-parse") return { ok: true, out: "bbbbbbb\n" };
      if (cmd === "git") return { ok: true, out: (opts.changed ?? ["src/loop/prFlow.ts"]).join("\n") };
      if (args.includes("build") && opts.busyAfterBuild) busy = true;
      if (args.includes("build")) return { ok: opts.buildOk ?? true, out: opts.buildOk === false ? "error TS2322" : "" };
      return { ok: true, out: "" };
    }
  });
  return { restart, root, ran, logs, exits: () => exits, setBusy: (b: boolean) => (busy = b) };
}

describe("restarting the app to run newly pulled code", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("queues a new release even while the previous build is reporting failure", async () => {
    let installs = 0;
    let exits = 0;
    const app = createSelfRestart({
      root: tmpdir(), busy: () => false, exit: () => { exits++; },
      log: (line) => {
        if (line.includes("not restarting")) app.restart("bbbbbbb", "second");
      },
      run: async (_cmd, args) => {
        if (args.includes("install")) installs++;
        return { ok: installs > 1, out: "offline" };
      }
    });
    app.restart("aaaaaaa", "first");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.pending()).toBe("bbbbbbb");
    expect(app.restart("bbbbbbb", "second")).toBeNull();
    await vi.advanceTimersToNextTimerAsync();
    expect(installs).toBe(2);
    expect(exits).toBe(1);
    app.stop();
  });

  it("queues a busy release and reports the idle build failure to that attempt", async () => {
    const h = harness({ busy: true, buildOk: false });
    expect(h.restart.restart("bbbbbbb", "first")).toBeNull();
    expect(h.restart.pending()).toBe("bbbbbbb");
    h.setBusy(false);
    await vi.advanceTimersToNextTimerAsync();
    expect(h.restart.restart("bbbbbbb", "first")).toContain("TS2322");
    h.restart.stop();
  });

  it("lets a new release retry the same revision after a transient build failure", async () => {
    const options = { buildOk: false };
    const h = harness(options);
    expect(h.restart.restart("bbbbbbb", "first")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.restart.restart("bbbbbbb", "first")).toContain("TS2322");
    expect(h.exits()).toBe(0);
    options.buildOk = true;
    expect(h.restart.restart("bbbbbbb", "second")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("builds a Focus Board release without pulling another revision", async () => {
    const h = harness();
    expect(h.restart.restart("bbbbbbb", "deploy")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.ran).toEqual(["pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("returns from a checkout move before the idle timer installs, builds and exits", async () => {
    const h = harness();
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.ran).toEqual(["git rev-parse HEAD", "git diff --name-only aaaaaaa bbbbbbb"]);
    expect(h.restart.pending()).toBe("bbbbbbb");
    await vi.advanceTimersToNextTimerAsync();
    expect(h.ran).toEqual(["git rev-parse HEAD", "git diff --name-only aaaaaaa bbbbbbb", "pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("waits while a review or sweep runs", async () => {
    const h = harness({ busy: true });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    await vi.advanceTimersToNextTimerAsync();
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBe("bbbbbbb");
    expect(h.restart.restart("ccccccc", "deploy")).toContain("Another app revision");
    h.restart.stop();
  });

  it("builds once, then waits for a quiet moment without building again", async () => {
    const h = harness({ busyAfterBuild: true });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    await vi.advanceTimersToNextTimerAsync();
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBe("bbbbbbb");
    h.setBusy(false);
    await vi.advanceTimersToNextTimerAsync();
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual(["pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("ignores a ref-only update that leaves the checked-out commit where it was", async () => {
    const h = harness();
    await h.restart.moved(h.root, "aaaaaaa", "ccccccc");
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual([]);
    expect(h.restart.pending()).toBeNull();
    h.restart.stop();
  });

  it("ignores other checkouts and docs-only moves", async () => {
    const other = harness();
    await other.restart.moved(mkdtempSync(`${tmpdir()}/other-`), "a", "b");
    expect(other.ran).toEqual([]);
    const docs = harness({ changed: ["docs/loop.md", "README.md"] });
    await docs.restart.moved(docs.root, "a", "b");
    expect(docs.exits()).toBe(0);
    other.restart.stop();
    docs.restart.stop();
  });

  it("keeps the old app running when the build fails", async () => {
    const h = harness({ buildOk: false });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    await vi.advanceTimersToNextTimerAsync();
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBeNull();
    expect(h.logs.at(-1)).toMatch(/not restarting; the build failed: error TS2322/);
    h.restart.stop();
  });

  it("restarts for code and dependencies, not docs", () => {
    expect(needsRestart(["apps/web/server/prFlow.ts"])).toBe(true);
    expect(needsRestart(["pnpm-lock.yaml"])).toBe(true);
    expect(needsRestart(["docs/loop.md", "AGENTS.md"])).toBe(false);
    expect(needsRestart(["apps/web/README.md"])).toBe(false);
  });
});

/** A checkout running aaaaaaa whose upstream has moved to `latest`, with `behind` app changes between. */
function pressHarness(opts: { latest?: string; behind?: number; pulls?: boolean; busy?: string[]; buildOk?: boolean; head?: string } = {}) {
  const root = mkdtempSync(`${tmpdir()}/app-root-`);
  const ran: string[] = [];
  let exits = 0;
  let head = opts.head ?? "aaaaaaa";
  let waiting = opts.busy ?? [];
  let latest = opts.latest ?? "ddddddd";
  const restart = createSelfRestart({
    root,
    running: "aaaaaaa",
    busy: () => waiting.length > 0,
    waitingOn: () => waiting,
    sync: async () => {
      if (opts.pulls === false) return { state: "skipped", why: "the working tree has changes" };
      head = latest;
      return { state: "updated" };
    },
    exit: () => void (exits += 1),
    log: () => {},
    everyMs: 60 * 60_000,
    run: async (cmd, args) => {
      ran.push(`${cmd} ${args.join(" ")}`);
      if (cmd === "git" && args[0] === "rev-parse" && args[1] === "HEAD") return { ok: true, out: `${head}\n` };
      if (cmd === "git" && args[0] === "rev-parse") return { ok: true, out: `${latest}\n` };
      if (cmd === "git" && args[0] === "rev-list") return { ok: true, out: `${opts.behind ?? 3}\n` };
      if (cmd === "git") return { ok: true, out: "" };
      if (args.includes("build")) return { ok: opts.buildOk ?? true, out: opts.buildOk === false ? "error TS2322" : "" };
      return { ok: true, out: "" };
    }
  });
  return { restart, ran, exits: () => exits, settle: () => new Promise((r) => setTimeout(r, 0)), setWaiting: (w: string[]) => (waiting = w), merge: (sha: string) => (latest = sha) };
}

describe("the operator's Update press", () => {
  it("shows a checkout reserved by a release as waiting without a pull failure", async () => {
    const restart = createSelfRestart({
      root: tmpdir(), running: "aaaaaaa", busy: () => false, exit: () => {}, log: () => {},
      sync: async () => ({ state: "deferred" }),
      run: async () => ({ ok: true, out: "aaaaaaa" })
    });
    expect(await restart.update()).toMatchObject({ state: "waiting", waitingOn: ["the current checkout update or release"] });
    expect((await restart.view()).error).toBeUndefined();
    restart.stop();
  });

  it("counts the merged app changes the running app is behind, docs left out", async () => {
    const h = pressHarness({ behind: 3 });
    const v = await h.restart.view();
    expect(v).toMatchObject({ on: true, running: "aaaaaaa", latest: "ddddddd", behind: 3, state: "behind", waitingOn: [] });
    expect(h.ran.find((c) => c.startsWith("git rev-list"))).toContain(":(exclude,glob)**/*.md");
    h.restart.stop();
  });

  it("reads as current when nothing that changes the app was merged", async () => {
    const h = pressHarness({ behind: 0 });
    expect((await h.restart.view()).state).toBe("current");
    h.restart.stop();
  });

  it("is off without the commit the app started on", async () => {
    const restart = createSelfRestart({ root: tmpdir(), busy: () => false, exit: () => {}, log: () => {}, everyMs: 60 * 60_000, run: async () => ({ ok: true, out: "" }) });
    expect((await restart.view()).on).toBe(false);
    restart.stop();
  });

  it("pulls, installs, builds and restarts when nothing is running", async () => {
    const h = pressHarness();
    await h.restart.update();
    await h.settle();
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual(["pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    expect((await h.restart.view()).state).toBe("restarting");
    h.restart.stop();
  });

  it("waits for a review or Rowan's reply and says so, then restarts", async () => {
    const h = pressHarness({ busy: ["a review", "Rowan's reply"] });
    await h.restart.update();
    await h.settle();
    expect(h.exits()).toBe(0);
    expect(await h.restart.view()).toMatchObject({ state: "waiting", waitingOn: ["a review", "Rowan's reply"] });
    h.setWaiting([]);
    await h.restart.moved("/elsewhere", "a", "b"); // not its checkout: changes nothing
    expect(h.exits()).toBe(0);
    h.restart.stop();
  });

  it("holds for a permission request that opens during the build, then restarts once without building again", async () => {
    vi.useFakeTimers();
    try {
      let waiting: string[] = [];
      let exits = 0;
      let builds = 0;
      const restart = createSelfRestart({
        root: tmpdir(), running: "aaaaaaa", busy: () => waiting.length > 0, waitingOn: () => waiting,
        sync: async () => ({ state: "updated" }), exit: () => void (exits += 1), log: () => {}, everyMs: 1_000,
        run: async (_cmd, args) => {
          if (args.includes("build")) {
            builds += 1;
            waiting = ["an open permission request", "Rowan's reply"];
          }
          return { ok: true, out: args[0] === "rev-list" ? "1\n" : "ddddddd\n" };
        }
      });
      await restart.update();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await restart.view()).toMatchObject({ state: "waiting", waitingOn: ["an open permission request", "Rowan's reply"] });
      waiting = ["Rowan's reply"]; // either one alone still holds it
      await vi.advanceTimersByTimeAsync(3_000);
      waiting = ["an open permission request"];
      await vi.advanceTimersByTimeAsync(3_000);
      expect(exits).toBe(0);
      waiting = [];
      await vi.advanceTimersByTimeAsync(1_000);
      expect({ exits, builds }).toEqual({ exits: 1, builds: 1 });
      restart.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why when the pull can't move the checkout", async () => {
    const h = pressHarness({ pulls: false });
    const v = await h.restart.update();
    expect(v.state).toBe("failed");
    expect(v.error).toMatch(/working tree has changes/);
    expect(h.exits()).toBe(0);
    h.restart.stop();
  });

  it("never restarts onto a checkout the pull refused to move, even when it differs from what runs", async () => {
    const h = pressHarness({ pulls: false, head: "lllllll" });
    const v = await h.restart.update();
    await h.settle();
    expect(v.state).toBe("failed");
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual([]);
    expect(h.exits()).toBe(0);
    h.restart.stop();
  });

  it("offers newer merged code afresh after a failure", async () => {
    const h = pressHarness({ pulls: false });
    expect((await h.restart.update()).state).toBe("failed");
    h.merge("eeeeeee");
    expect((await h.restart.view()).state).toBe("behind");
    h.restart.stop();
  });

  it("keeps the old app and shows the failure when the build fails", async () => {
    const h = pressHarness({ buildOk: false });
    await h.restart.update();
    await h.settle();
    await h.settle();
    const v = await h.restart.view();
    expect(h.exits()).toBe(0);
    expect(v.state).toBe("failed");
    expect(v.error).toMatch(/The build failed: error TS2322/);
    h.restart.stop();
  });

  it("ignores a second press while one is on its way", async () => {
    const h = pressHarness({ busy: ["a review"] });
    await h.restart.update();
    await h.restart.update();
    expect(h.ran.filter((c) => c.startsWith("git rev-parse HEAD"))).toHaveLength(1);
    h.restart.stop();
  });
});
