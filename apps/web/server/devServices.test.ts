import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { checkLaunchers, createDevServices, readLaunchers, type DevServicesOptions, type Spawner } from "./devServices.ts";
import { OperatorError } from "../src/contract/operator.ts";
import type { DevServiceState } from "../src/contract/devServices.ts";

const TAILNET = "https://mac.example-tailnet.ts.net:4324/";

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "dev-services-"));
}

/** A host file with the given launchers for project "ppn", owner-only. */
function hostFile(dir: string, launchers: Record<string, unknown>): string {
  const file = join(dir, "dev-services.json");
  writeFileSync(file, JSON.stringify({ projects: { ppn: launchers } }));
  chmodSync(file, 0o600);
  return file;
}

const designSystem = { start: ["scripts/services.sh", "run-service", "design-system"], cwd: ".", port: 4324, url: TAILNET, readyTimeoutSeconds: 5 };

/** A fake child: `exit(code)` ends it. */
function fakeChild(): ChildProcess & { end(code: number): void } {
  const child = new EventEmitter() as ChildProcess & { end(code: number): void };
  Object.assign(child, { pid: undefined, exitCode: null, end: (code: number) => child.emit("exit", code, null) });
  return child;
}

/**
 * A fake host: the port answers once a spawned service has been asked
 * `bootChecks` times, or always when `running` starts true.
 */
function fakeHost(opts: { running?: boolean; bootChecks?: number; listeners?: (port: number) => Promise<string[] | null> } = {}) {
  let up = opts.running ?? false;
  let checksSinceSpawn = 0;
  const spawned: { argv: string[]; cwd: string; env: Record<string, string>; child: ReturnType<typeof fakeChild> }[] = [];
  const spawn: Spawner = (argv, o) => {
    const child = fakeChild();
    spawned.push({ argv, cwd: o.cwd, env: o.env, child });
    checksSinceSpawn = 0;
    return child;
  };
  const probe = async () => {
    if (spawned.length && !up) {
      checksSinceSpawn += 1;
      if (opts.bootChecks !== undefined && checksSinceSpawn >= opts.bootChecks) up = true;
    }
    return up ? 200 : null;
  };
  return { spawned, spawn, probe, stop: () => (up = false), listeners: opts.listeners };
}

function services(file: string, host: ReturnType<typeof fakeHost>, more: Partial<DevServicesOptions> = {}) {
  return createDevServices({
    file,
    repoOf: (slug) => (slug === "ppn" ? "/repos/ppn" : null),
    logDir: join(scratch(), "logs"),
    probe: host.probe,
    spawn: host.spawn,
    listeners: host.listeners,
    sleep: () => new Promise((r) => setImmediate(r)),
    pollMs: 100,
    quickMs: 0,
    env: { PATH: "/usr/bin:/bin", HOME: "/Users/op", ARCADIA_PUSHOVER_TOKEN: "secret", CLAUDE_CODE_OAUTH_TOKEN: "secret" },
    ...more
  });
}

async function settled(dev: ReturnType<typeof createDevServices>, service = "design-system"): Promise<DevServiceState> {
  for (let i = 0; i < 1000; i += 1) {
    const state = dev.status("ppn", service);
    if (state.state !== "starting") return state;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("never settled");
}

describe("dev service launchers (the operator's host file)", () => {
  it("accepts an explicit launcher and refuses a shell string, a loop or an unknown dependency", () => {
    expect(checkLaunchers({ "design-system": designSystem })[0]).toMatchObject({ service: "design-system", port: 4324, readyPath: "/", owner: null, dependsOn: [] });
    expect(() => checkLaunchers({ web: { ...designSystem, start: "pnpm dev && curl evil" } })).toThrow(/without a shell/);
    expect(() => checkLaunchers({ web: { ...designSystem, cwd: "../other" } })).toThrow(/relative/);
    expect(() => checkLaunchers({ a: { ...designSystem, dependsOn: ["b"] }, b: { ...designSystem, port: 1, dependsOn: ["a"] } })).toThrow(/loop back/);
    expect(() => checkLaunchers({ a: { ...designSystem, dependsOn: ["nope"] } })).toThrow(/no launcher/);
  });

  it("reads none from a missing file and refuses a file other users can change", () => {
    const dir = scratch();
    expect(readLaunchers(join(dir, "absent.json"), "ppn")).toEqual({ launchers: [] });
    const file = hostFile(dir, { "design-system": designSystem });
    expect(readLaunchers(file, "ppn")).toMatchObject({ launchers: [{ service: "design-system" }] });
    expect(readLaunchers(file, "other")).toEqual({ launchers: [] });
    chmodSync(file, 0o666);
    expect(readLaunchers(file, "ppn")).toMatchObject({ problem: expect.stringMatching(/other users/) });
  });
});

describe("starting a dev service from a tap", () => {
  it("cold: shows starting, starts the configured launcher once in the project's folder, then opens the Tailnet address", async () => {
    const host = fakeHost({ bootChecks: 3 });
    const dev = services(hostFile(scratch(), { "design-system": designSystem }), host);
    const first = await dev.open("ppn", "design-system");
    expect(first).toMatchObject({ state: "starting", url: TAILNET });
    const end = await settled(dev);
    expect(end).toMatchObject({ state: "ready", url: TAILNET, relaunched: true });
    expect(host.spawned).toHaveLength(1);
    expect(host.spawned[0].argv).toEqual(["scripts/services.sh", "run-service", "design-system"]);
    expect(host.spawned[0].cwd).toBe("/repos/ppn");
    // The service gets the basics, never the app's keys.
    expect(host.spawned[0].env).toEqual({ PATH: "/usr/bin:/bin", HOME: "/Users/op" });
  });

  it("warm: an already running service opens at the same address without relaunching", async () => {
    const host = fakeHost({ running: true });
    const dev = services(hostFile(scratch(), { "design-system": designSystem }), host, { quickMs: 50 });
    const state = await dev.open("ppn", "design-system");
    expect(state).toMatchObject({ state: "ready", url: TAILNET, relaunched: false });
    expect(host.spawned).toHaveLength(0);
  });

  it("simultaneous taps share one startup", async () => {
    const host = fakeHost({ bootChecks: 5 });
    const dev = services(hostFile(scratch(), { "design-system": designSystem }), host);
    const taps = await Promise.all([dev.open("ppn", "design-system"), dev.open("ppn", "design-system"), dev.open("ppn", "design-system")]);
    expect(taps.every((t) => t.state === "starting")).toBe(true);
    expect(new Set(taps.map((t) => (t.state === "starting" ? t.since : "")))).toHaveProperty("size", 1);
    expect(await settled(dev)).toMatchObject({ state: "ready" });
    expect(host.spawned).toHaveLength(1);
  });

  it("failure, then retry: a launcher that exits early is reported with retry, and the next tap starts it again", async () => {
    const host = fakeHost({ bootChecks: 4 });
    const dev = services(hostFile(scratch(), { "design-system": designSystem }), host);
    await dev.open("ppn", "design-system");
    host.spawned[0].child.end(1);
    const failed = await settled(dev);
    expect(failed).toMatchObject({ state: "failed", retry: true, message: expect.stringMatching(/exited with code 1 before it was ready/) });
    await dev.open("ppn", "design-system");
    expect(await settled(dev)).toMatchObject({ state: "ready", relaunched: true });
    expect(host.spawned).toHaveLength(2);
  });

  it("times out within its bound and says so, with retry", async () => {
    const host = fakeHost({});
    const dev = services(hostFile(scratch(), { "design-system": { ...designSystem, readyTimeoutSeconds: 1 } }), host);
    await dev.open("ppn", "design-system");
    expect(await settled(dev)).toMatchObject({ state: "failed", retry: true, message: expect.stringMatching(/didn't answer on port 4324 within 1 s, so it was stopped/) });
  });

  it("reports missing configuration with no retry, and an unknown project", async () => {
    const host = fakeHost({});
    const dev = services(hostFile(scratch(), { "design-system": designSystem }), host);
    await expect(dev.open("ppn", "intake")).rejects.toMatchObject({ code: "not_found", message: expect.stringMatching(/Starting intake from here isn't set up/) });
    await expect(dev.open("nope", "design-system")).rejects.toBeInstanceOf(OperatorError);
    expect(host.spawned).toHaveLength(0);
    expect(dev.list("ppn")).toEqual([{ service: "design-system", url: TAILNET, port: 4324 }]);
  });

  it("never opens another checkout holding the port", async () => {
    const host = fakeHost({ running: true, listeners: async () => ["/private/tmp/ppn-about-portrait-left/apps/design-system-preview"] });
    const dev = services(hostFile(scratch(), { "design-system": { ...designSystem, owner: "apps/design-system-preview" } }), host, { quickMs: 50 });
    const state = await dev.open("ppn", "design-system");
    expect(state).toMatchObject({ state: "failed", retry: true, message: expect.stringMatching(/held by another checkout \(\/private\/tmp\/ppn-about-portrait-left/) });
    expect(host.spawned).toHaveLength(0);
  });

  it("opens its own checkout's listener as running", async () => {
    const host = fakeHost({ running: true, listeners: async () => ["/repos/ppn/apps/design-system-preview"] });
    const dev = services(hostFile(scratch(), { "design-system": { ...designSystem, owner: "apps/design-system-preview" } }), host, { quickMs: 50 });
    expect(await dev.open("ppn", "design-system")).toMatchObject({ state: "ready", relaunched: false });
  });

  it("starts a permitted dependency first, and only what the file names", async () => {
    const order: string[] = [];
    const ready = new Set<number>();
    const spawn: Spawner = (argv) => {
      order.push(argv[2]);
      ready.add(argv[2] === "api" ? 5001 : 4324);
      return fakeChild();
    };
    const dev = createDevServices({
      file: hostFile(scratch(), { "design-system": { ...designSystem, dependsOn: ["api"] }, api: { ...designSystem, start: ["scripts/services.sh", "run-service", "api"], port: 5001, url: "https://mac.example-tailnet.ts.net:5001/" } }),
      repoOf: () => "/repos/ppn",
      logDir: join(scratch(), "logs"),
      probe: async (url) => (ready.has(Number(new URL(url).port)) ? 200 : null),
      spawn,
      sleep: () => new Promise((r) => setImmediate(r)),
      quickMs: 0,
      env: {}
    });
    await dev.open("ppn", "design-system");
    expect(await settled(dev)).toMatchObject({ state: "ready" });
    expect(order).toEqual(["api", "design-system"]);
  });
});

/** A free loopback port. */
async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => done(port));
    });
  });
}

describe("a real cold and warm start", () => {
  it("starts a real server detached, waits until it answers, and opens it warm without a second start", async () => {
    const port = await freePort();
    const repo = scratch();
    mkdirSync(join(repo, "app"));
    const marker = join(repo, "starts.log");
    writeFileSync(
      join(repo, "app", "serve.mjs"),
      `import { createServer } from "node:http"; import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marker)}, "start\\n"); appendFileSync(${JSON.stringify(marker + ".pid")}, process.pid + "\\n");\nsetTimeout(() => createServer((q, s) => s.end("design system")).listen(${port}, "127.0.0.1"), 300);\n`
    );
    const dir = scratch();
    const dev = createDevServices({
      file: hostFile(dir, { "design-system": { start: [process.execPath, "serve.mjs"], cwd: "app", port, url: TAILNET, readyTimeoutSeconds: 20 } }),
      repoOf: () => repo,
      logDir: join(dir, "logs"),
      quickMs: 0,
      pollMs: 100
    });

    try {
      expect((await dev.open("ppn", "design-system")).state).toBe("starting");
      let state = dev.status("ppn", "design-system");
      for (let i = 0; i < 200 && state.state === "starting"; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        state = dev.status("ppn", "design-system");
      }
      expect(state).toMatchObject({ state: "ready", relaunched: true, url: TAILNET });
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("design system");
      // Warm, even from a freshly started app that remembers nothing: the first answer is ready, nothing relaunched.
      const fresh = createDevServices({ file: join(dir, "dev-services.json"), repoOf: () => repo, logDir: join(dir, "logs") });
      expect(await fresh.open("ppn", "design-system")).toMatchObject({ state: "ready", relaunched: false, url: TAILNET });
      const { readFileSync } = await import("node:fs");
      expect(readFileSync(marker, "utf8")).toBe("start\n");
    } finally {
      // Stop every detached test server this test started, by the pid each wrote.
      const { readFileSync } = await import("node:fs");
      let pids: number[] = [];
      try {
        pids = readFileSync(`${marker}.pid`, "utf8").split("\n").filter(Boolean).map(Number);
      } catch {
        // None started.
      }
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // Gone already.
        }
      }
    }
  }, 30_000);
});
