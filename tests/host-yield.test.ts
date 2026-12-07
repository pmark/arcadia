import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  runHostYieldPauseCommand,
  runHostYieldRenewCommand,
  runHostYieldResumeCommand,
  runHostYieldStatusCommand,
  runHostYieldTimerStep
} from "../src/commands/hostYield.js";
import {
  HOST_YIELD_SCHEMA,
  type HostYieldLease,
  parseLaunchctlList,
  parsePs,
  parseTmuxPanes,
  parseTtlMinutes,
  readLease,
  selectTargets,
  type HostProcess,
  type HostYieldHost
} from "../src/hostYield/hostYield.js";

const APP = "/Applications/Codex.app/Contents/MacOS/Codex";
const APP_SERVER = "/Applications/Codex.app/Contents/Resources/codex app-server";
const T = "Mon Dec 7 05:00:00 2026";

function proc(pid: number, ppid: number, args: string, startedAt = T): HostProcess {
  return { pid, ppid, args, startedAt };
}

/**
 * launchd(1) ─┬─ Codex.app(100) ── app-server(101) ─┬─ zsh(102) ── pnpm test(103) ── vitest(104)
 *             │                                     └─ zsh(105) ── pnpm install(106)
 *             ├─ arcadia worker(200, protected) ── codex exec(201) ── node(202)
 *             ├─ tmux server(300) ─┬─ arcadia-rowan pane(301, protected) ── claude(302)
 *             │                    └─ pmark pane(310) ── codex(311) ── pnpm build(312)
 *             └─ signal shell(400) ── arcadia host-yield(401, self)
 */
function fixture(): HostProcess[] {
  return [
    proc(1, 0, "/sbin/launchd"),
    proc(100, 1, APP),
    proc(101, 100, APP_SERVER),
    proc(102, 101, "/bin/zsh -lc pnpm test"),
    proc(103, 102, "node /opt/pnpm/bin/pnpm.cjs test"),
    proc(104, 103, "node /repo/node_modules/.bin/vitest run"),
    proc(105, 101, "/bin/zsh -lc pnpm install"),
    proc(106, 105, "pnpm install"),
    proc(200, 1, "node /Users/p/arcadia/dist/cli.js worker run"),
    proc(201, 200, "codex exec --json --sandbox workspace-write"),
    proc(202, 201, "node build.js"),
    proc(300, 1, "tmux new-session -d"),
    proc(301, 300, "-zsh"),
    proc(302, 301, "claude"),
    proc(310, 300, "-zsh"),
    proc(311, 310, "/opt/homebrew/bin/codex"),
    proc(312, 311, "pnpm build"),
    proc(400, 1, "-zsh"),
    proc(401, 400, "node arcadia host-yield pause")
  ];
}

interface FakeHost extends HostYieldHost {
  processes: HostProcess[];
  calls: string[];
  clock: { now: Date };
}

function fakeHost(processes = fixture()): FakeHost {
  const clock = { now: new Date("2026-12-07T06:00:00Z") };
  const calls: string[] = [];
  const host: FakeHost = {
    processes,
    calls,
    clock,
    now: () => clock.now,
    selfPid: 401,
    listProcesses: () => host.processes,
    protectedRoots: () => [200, 301],
    background: (pid, on) => { calls.push(`${on ? "bg" : "unbg"} ${pid}`); },
    signal: (pid, signal) => { calls.push(`${signal} ${pid}`); }
  };
  return host;
}

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "arcadia-host-yield-"));
  file = path.join(dir, "host-yield.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("target selection", () => {
  it("acts only under the Codex app, never on the app's own processes, Arcadia's protected roots or the caller", () => {
    const targets = selectTargets(fixture(), "throttle", [200, 301], 401);
    expect(targets.map((target) => target.pid)).toEqual([102, 103, 104, 105, 106]);
    expect(targets.every((target) => target.action === "background")).toBe(true);
  });

  it("selects a freeze level exactly as throttle: no target is ever a stop", () => {
    const targets = selectTargets(fixture(), "freeze", [200, 301], 401);
    expect(targets.map((target) => target.pid)).toEqual([102, 103, 104, 105, 106]);
    expect(targets.every((target) => target.action === "background")).toBe(true);
    expect(targets).toEqual(selectTargets(fixture(), "throttle", [200, 301], 401));
  });

  it("reaches codex CLI work only with includeCli, and never under Arcadia's worker or arcadia-* panes", () => {
    const targets = selectTargets(fixture(), "throttle", [200, 301], 401, { includeCli: true });
    expect(targets.map((target) => target.pid)).toEqual([102, 103, 104, 105, 106, 312]);
  });

  it("acts on nothing at the yield level", () => {
    expect(selectTargets(fixture(), "yield", [], 401)).toEqual([]);
  });

  it("excludes the caller's own ancestry even when it runs inside the Codex app", () => {
    const processes = [...fixture(), proc(500, 101, "/bin/zsh -lc arcadia host-yield pause"), proc(501, 500, "node arcadia")];
    expect(selectTargets(processes, "throttle", [], 501).map((target) => target.pid)).not.toContain(500);
  });
});

describe("host parsers", () => {
  it("parses ps lstart rows, including a space-padded day", () => {
    const rows = parsePs("  101   100 Mon Dec  7 05:32:56 2026     /Applications/Codex.app/Contents/Resources/codex app-server\n garbage\n");
    expect(rows).toEqual([{ pid: 101, ppid: 100, startedAt: "Mon Dec 7 05:32:56 2026", args: "/Applications/Codex.app/Contents/Resources/codex app-server" }]);
  });

  it("finds running com.arcadia.* agents and arcadia-* tmux panes", () => {
    expect(parseLaunchctlList("PID\tStatus\tLabel\n812\t0\tcom.arcadia.worker\n-\t0\tcom.arcadia.ingress.x\n9\t0\tcom.apple.x\n")).toEqual([812]);
    expect(parseTmuxPanes("arcadia-rowan-g4 9001\npmark 9002\n")).toEqual([9001]);
  });

  it("bounds the lease length", () => {
    expect(parseTtlMinutes(undefined)).toBe(90);
    expect(parseTtlMinutes("2h")).toBe(120);
    expect(() => parseTtlMinutes("5h")).toThrow(/between/);
    expect(() => parseTtlMinutes("soon")).toThrow(/look like/);
  });
});

describe("pause, renew and resume", () => {
  it("writes a lease, throttles current targets, and resume reverts them and clears the lease", () => {
    const host = fakeHost();
    const paused = runHostYieldPauseCommand({ reason: "production run card a" }, { host, file });
    expect(paused.data.lease.level).toBe("throttle");
    expect(host.calls).toEqual(["bg 102", "bg 103", "bg 104", "bg 105", "bg 106"]);
    expect(readLease(file)?.applied).toHaveLength(5);
    expect(readLease(file)?.expiresAt).toBe("2026-12-07T07:30:00.000Z");

    host.calls.length = 0;
    const resumed = runHostYieldResumeCommand({}, { host, file });
    expect(resumed.data.reverted.map((entry) => entry.pid)).toEqual([102, 103, 104, 105, 106]);
    expect(host.calls).toEqual(["unbg 102", "unbg 103", "unbg 104", "unbg 105", "unbg 106"]);
    expect(existsSync(file)).toBe(false);
  });

  it("refuses --level freeze on pause, before writing a lease or touching a process", () => {
    const host = fakeHost();
    expect(() => runHostYieldPauseCommand({ reason: "r", level: "freeze" }, { host, file })).toThrow(/freeze is not available until a Decision records it/);
    expect(() => runHostYieldPauseCommand({ reason: "r", level: "freeze", dryRun: true }, { host, file })).toThrow(/freeze is not available/);
    expect(() => runHostYieldPauseCommand({ reason: "r", level: "bogus" }, { host, file })).toThrow(/yield, throttle/);
    expect(host.calls).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("refuses --level freeze on renew and leaves the lease untouched", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r", ttl: "30m" }, { host, file });
    const before = readFileSync(file, "utf8");
    expect(() => runHostYieldRenewCommand({ ttl: "1h", level: "freeze" }, { host, file })).toThrow(/freeze is not available until a Decision records it/);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  /** A lease an earlier version (or a hand) wrote at the freeze level, with one process already stopped. */
  function writeFreezeLease(): void {
    const lease: HostYieldLease = {
      schema: HOST_YIELD_SCHEMA,
      id: "hy-old-freeze",
      reason: "old",
      owner: "signal",
      level: "freeze",
      setAt: "2026-12-07T05:55:00.000Z",
      expiresAt: "2026-12-07T07:30:00.000Z",
      applied: [{ pid: 104, startedAt: T, action: "stop", command: "node vitest" }]
    };
    writeFileSync(file, `${JSON.stringify(lease)}\n`);
  }

  it("enforces a freeze-level lease found on disk as throttle and never sends SIGSTOP", () => {
    const host = fakeHost();
    writeFreezeLease();
    const step = runHostYieldTimerStep({ host, file });
    expect(step).toMatchObject({ state: "active", newlyApplied: 4 });
    expect(host.calls).toEqual(["bg 102", "bg 103", "bg 105", "bg 106"]);
    expect(host.calls.some((call) => call.startsWith("SIGSTOP"))).toBe(false);
    expect(readLease(file)?.applied.filter((entry) => entry.action === "stop").map((entry) => entry.pid)).toEqual([104]);
  });

  it("renew turns a freeze lease on disk into throttle and keeps its stop record for resume", () => {
    const host = fakeHost();
    writeFreezeLease();
    runHostYieldRenewCommand({ ttl: "1h" }, { host, file });
    expect(readLease(file)).toMatchObject({ level: "throttle", applied: [{ pid: 104, action: "stop" }] });
    host.calls.length = 0;
    runHostYieldResumeCommand({}, { host, file });
    expect(host.calls[0]).toBe("SIGCONT 104");
  });

  it("resume still sends SIGCONT first to a pid an earlier freeze stopped", () => {
    const host = fakeHost();
    writeFreezeLease();
    const resumed = runHostYieldResumeCommand({}, { host, file });
    expect(host.calls[0]).toBe("SIGCONT 104");
    expect(host.calls).toContain("unbg 104");
    expect(host.calls.some((call) => call.startsWith("SIGSTOP"))).toBe(false);
    expect(resumed.data.reverted.map((entry) => entry.pid)).toContain(104);
    expect(existsSync(file)).toBe(false);
  });

  it("never touches a recycled pid on resume, but reverts children that inherited background priority", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r" }, { host, file });
    host.calls.length = 0;
    host.processes = host.processes
      .filter((entry) => entry.pid !== 104)
      .map((entry) => (entry.pid === 103 ? { ...entry, ppid: 1, startedAt: "Mon Dec 7 06:10:00 2026", args: "unrelated" } : entry));
    host.processes.push(proc(107, 102, "node child-started-later"));
    const resumed = runHostYieldResumeCommand({}, { host, file });
    expect(host.calls).not.toContain("unbg 103");
    expect(host.calls).toContain("unbg 107");
    expect(resumed.data.skipped).toBe(2);
  });

  it("refuses a second pause while one is active, and requires a reason", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r" }, { host, file });
    expect(() => runHostYieldPauseCommand({ reason: "again" }, { host, file })).toThrow(/already active/);
    expect(() => runHostYieldPauseCommand({ reason: " " }, { host, file })).toThrow(/--reason/);
  });

  it("dry run lists targets and writes and touches nothing", () => {
    const host = fakeHost();
    const result = runHostYieldPauseCommand({ reason: "r", dryRun: true }, { host, file });
    expect(result.data.targets).toHaveLength(5);
    expect(host.calls).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("renews from now and refuses with no lease", () => {
    const host = fakeHost();
    expect(() => runHostYieldRenewCommand({}, { host, file })).toThrow(/No active/);
    runHostYieldPauseCommand({ reason: "r", ttl: "30m" }, { host, file });
    host.clock.now = new Date("2026-12-07T06:20:00Z");
    runHostYieldRenewCommand({ ttl: "1h" }, { host, file });
    expect(readLease(file)?.expiresAt).toBe("2026-12-07T07:20:00.000Z");
  });

  it("resume with no lease is a no-op", () => {
    expect(runHostYieldResumeCommand({}, { host: fakeHost(), file }).data.hadLease).toBe(false);
  });

  it("resume --force clears an unreadable lease", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r" }, { host, file });
    rmSync(file);
    writeFileSync(file, "{not json");
    expect(() => runHostYieldResumeCommand({}, { host, file })).toThrow(/unreadable/);
    runHostYieldResumeCommand({ force: true }, { host, file });
    expect(existsSync(file)).toBe(false);
  });
});

describe("expiry and the host timer", () => {
  it("the timer throttles Codex commands started after the pause", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r" }, { host, file });
    host.calls.length = 0;
    host.processes.push(proc(108, 102, "node tsc -b"));
    const step = runHostYieldTimerStep({ host, file });
    expect(step).toMatchObject({ state: "active", newlyApplied: 1 });
    expect(host.calls).toEqual(["bg 108"]);
    expect(readLease(file)?.applied.map((entry) => entry.pid)).toContain(108);
    host.calls.length = 0;
    expect(runHostYieldTimerStep({ host, file })).toMatchObject({ newlyApplied: 0 });
    expect(host.calls).toEqual([]);
  });

  it("the timer undoes its own sweep when a resume lands while it runs", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r" }, { host, file });
    host.processes.push(proc(109, 102, "node vitest run --watch=false"));
    const list = (): HostProcess[] => host.processes;
    let resumed = false;
    host.listProcesses = () => {
      // The sweep's own ps read: a resume lands right after it.
      if (!resumed) {
        resumed = true;
        const snapshot = list();
        runHostYieldResumeCommand({}, { host: { ...host, listProcesses: list }, file });
        return snapshot;
      }
      return list();
    };
    host.calls.length = 0;
    const step = runHostYieldTimerStep({ host, file });
    expect(host.calls).toContain("bg 109");
    expect(host.calls.lastIndexOf("unbg 109")).toBeGreaterThan(host.calls.indexOf("bg 109"));
    expect(host.calls.some((call) => call.startsWith("SIGSTOP"))).toBe(false);
    expect(step).toMatchObject({ newlyApplied: 0, reverted: 1 });
    expect(existsSync(file)).toBe(false);
  });

  it("an unreadable process table never clears a lease", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r", ttl: "10m" }, { host, file });
    host.clock.now = new Date("2026-12-07T06:30:00Z");
    host.processes = [];
    expect(runHostYieldTimerStep({ host, file })).toMatchObject({ state: "expired_reverted", errors: [expect.stringMatching(/empty/)] });
    expect(existsSync(file)).toBe(true);
  });

  it("forced resume also continues stopped Codex processes whose record was lost", () => {
    const host = fakeHost();
    writeFileSync(file, "{not json");
    runHostYieldResumeCommand({ force: true }, { host, file });
    expect(host.calls).toContain("SIGCONT 104");
    expect(host.calls).toContain("unbg 104");
  });

  it("the timer reverts and clears an expired lease even if Signal never resumes", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "r", ttl: "10m" }, { host, file });
    host.calls.length = 0;
    host.clock.now = new Date("2026-12-07T06:10:00Z");
    expect(runHostYieldTimerStep({ host, file })).toMatchObject({ state: "expired_reverted", reverted: 5 });
    expect(existsSync(file)).toBe(false);
    expect(runHostYieldTimerStep({ host, file })).toBeNull();
  });

  it("status reaps an expired lease and reports an active one", () => {
    const host = fakeHost();
    expect(runHostYieldStatusCommand({ host, file }).data.state).toBe("none");
    runHostYieldPauseCommand({ reason: "r", ttl: "10m" }, { host, file });
    expect(runHostYieldStatusCommand({ host, file }).data).toMatchObject({ state: "active", minutesLeft: 10 });
    host.clock.now = new Date("2026-12-07T06:11:00Z");
    expect(runHostYieldStatusCommand({ host, file }).data.state).toBe("expired_reverted");
    expect(existsSync(file)).toBe(false);
  });

  it("a pause over an expired lease reverts it first", () => {
    const host = fakeHost();
    runHostYieldPauseCommand({ reason: "old", ttl: "10m" }, { host, file });
    host.clock.now = new Date("2026-12-07T07:00:00Z");
    host.calls.length = 0;
    runHostYieldPauseCommand({ reason: "new" }, { host, file });
    expect(host.calls.filter((call) => call.startsWith("unbg"))).toHaveLength(5);
    expect(JSON.parse(readFileSync(file, "utf8")).reason).toBe("new");
  });
});
