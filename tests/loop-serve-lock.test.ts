import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crashBackoffMs } from "../src/commands/loop.js";
import { claimServeLock, describeServeHolder, operatorPort, SERVE_LOCK_FILE } from "../src/loop/serveLock.js";

const temporary: string[] = [];
const releases: Array<() => void> = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function stateDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "serve-lock-"));
  temporary.push(dir);
  return dir;
}

describe("the operator app's serve lock", () => {
  it("lets the first start claim the state and refuses a second while the first runs", () => {
    const dir = stateDir();
    const first = claimServeLock(dir, 3031, { pid: 101, isServe: () => true });
    expect(first.ok).toBe(true);
    if (first.ok) releases.push(first.release);
    const second = claimServeLock(dir, 3032, { pid: 202, isServe: (pid) => pid === 101 });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.holder.pid).toBe(101);
      expect(second.holder.port).toBe(3031);
      expect(describeServeHolder(second.holder)).toMatch(/already running.*pid 101.*port 3031/);
    }
  });

  it("takes over a lock whose holder died or whose pid is now another program", () => {
    const dir = stateDir();
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), JSON.stringify({ pid: 999_999, port: 3031, startedAt: "2026-12-18T00:00:00Z", cwd: "/x" }));
    const claim = claimServeLock(dir, 3031, { pid: 303, isServe: () => false });
    expect(claim.ok).toBe(true);
    if (claim.ok) releases.push(claim.release);
    expect(JSON.parse(readFileSync(path.join(dir, SERVE_LOCK_FILE), "utf8")).pid).toBe(303);
  });

  it("says which port the app runs on, or nothing without a lock it can read", () => {
    const dir = stateDir();
    expect(operatorPort(dir)).toBeNull();
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), "not json");
    expect(operatorPort(dir)).toBeNull();
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), JSON.stringify({ pid: process.pid, port: 3031 }));
    expect(operatorPort(dir)).toBe(3031);
    // The app has gone: another program may answer on its port.
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), JSON.stringify({ pid: 999_999_999, port: 3031 }));
    expect(operatorPort(dir)).toBeNull();
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), JSON.stringify({ pid: process.pid, port: 70_000 }));
    expect(operatorPort(dir)).toBeNull();
  });

  it("takes over an unreadable lock file", () => {
    const dir = stateDir();
    writeFileSync(path.join(dir, SERVE_LOCK_FILE), "not json");
    const claim = claimServeLock(dir, 3031, { pid: 404, isServe: () => true });
    expect(claim.ok).toBe(true);
    if (claim.ok) releases.push(claim.release);
  });

  it("names the supervised app's pid and removes only its own lock on release", () => {
    const dir = stateDir();
    const file = path.join(dir, SERVE_LOCK_FILE);
    const claim = claimServeLock(dir, 3031, { pid: 505, isServe: () => true });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    claim.setChild(506);
    expect(JSON.parse(readFileSync(file, "utf8")).child).toBe(506);
    // A later start took the lock over (this holder looked dead): releasing must leave theirs alone.
    writeFileSync(file, JSON.stringify({ pid: 707, port: 3031, startedAt: "2026-12-18T00:00:00Z", cwd: "/y" }));
    claim.release();
    expect(existsSync(file)).toBe(true);
    rmSync(file);
    const again = claimServeLock(dir, 3031, { pid: 808, isServe: () => true });
    expect(again.ok).toBe(true);
    if (again.ok) {
      again.release();
      expect(existsSync(file)).toBe(false);
    }
  });
});

describe("the supervisor's crash backoff", () => {
  it("backs off quick failures up to a minute and starts fresh after a long run", () => {
    expect(crashBackoffMs(1, 1_000)).toBe(2_000);
    expect(crashBackoffMs(2, 1_000)).toBe(4_000);
    expect(crashBackoffMs(5, 1_000)).toBe(32_000);
    expect(crashBackoffMs(9, 1_000)).toBe(60_000);
    expect(crashBackoffMs(9, 11 * 60_000)).toBe(2_000);
  });
});

describe("a racing takeover of a stale lock", () => {
  it("never deletes a fresh claim: the start whose rename landed last wins, the other sees it running", () => {
    const dir = stateDir();
    const file = path.join(dir, SERVE_LOCK_FILE);
    writeFileSync(file, JSON.stringify({ pid: 999_999, port: 3031, startedAt: "2026-12-18T00:00:00Z", cwd: "/x" }));
    // Start A judges the holder stale; while A checks, start B already took the lock over.
    let raced = false;
    const claim = claimServeLock(dir, 3031, {
      pid: 111,
      isServe: (pid) => {
        if (pid === 999_999 && !raced) {
          raced = true;
          writeFileSync(file, JSON.stringify({ pid: 222, port: 3031, startedAt: "2026-12-18T00:00:01Z", cwd: "/y" }));
          return false;
        }
        return pid === 222;
      }
    });
    expect(claim.ok).toBe(false);
    if (!claim.ok) expect(claim.holder.pid).toBe(222);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(222);
  });
});
