import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runHostYieldPauseCommand, runHostYieldRenewCommand, runHostYieldStatusCommand } from "../src/commands/hostYield.js";
import type { HostYieldHost } from "../src/hostYield/hostYield.js";
import { isParked, PARKABLE_PARTS, parkedParts } from "../src/parked/parked.js";

describe("ARCADIA_PARK", () => {
  it("parks nothing when unset or empty, so the default changes no behavior", () => {
    expect(parkedParts({}).size).toBe(0);
    expect(parkedParts({ ARCADIA_PARK: "  " }).size).toBe(0);
    expect(isParked("host-yield", {})).toBe(false);
  });

  it("parks the named parts, case and spaces ignored", () => {
    expect([...parkedParts({ ARCADIA_PARK: " Host-Yield , generation-handoff" })].sort()).toEqual(["generation-handoff", "host-yield"]);
  });

  it("parks every part with all", () => {
    expect([...parkedParts({ ARCADIA_PARK: "all" })].sort()).toEqual(Object.keys(PARKABLE_PARTS).sort());
  });

  it("refuses an unknown word instead of ignoring it", () => {
    expect(() => parkedParts({ ARCADIA_PARK: "host-yeild" })).toThrow(/unknown part\(s\): host-yeild/);
  });
});

describe("host-yield when parked", () => {
  let dir: string;
  let file: string;
  const host: HostYieldHost = {
    now: () => new Date("2026-12-07T06:00:00Z"),
    selfPid: 1,
    listProcesses: () => [],
    protectedRoots: () => [],
    background: () => {},
    signal: () => {}
  };
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "arcadia-parked-"));
    file = path.join(dir, "host-yield.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses pause and renew, while status still answers", () => {
    const env = { ARCADIA_PARK: "host-yield" };
    expect(() => runHostYieldPauseCommand({ reason: "night run" }, { host, file, env })).toThrow(/host-yield is parked/);
    expect(() => runHostYieldRenewCommand({}, { host, file, env })).toThrow(/host-yield is parked/);
    expect(runHostYieldStatusCommand({ host, file, env }).data.state).toBe("none");
  });

  it("pauses as before when nothing is parked", () => {
    const response = runHostYieldPauseCommand({ reason: "night run", dryRun: true }, { host, file, env: {} });
    expect(response.data.dryRun).toBe(true);
  });
});
