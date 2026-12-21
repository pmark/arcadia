/**
 * REQ-11 milestone moments, host side (src/loop/milestoneMoments.ts): one
 * durable presentation claim per win, confirmed before any animation, under a
 * fake clock. Two screens woken together, racing claims, losing the preferred
 * screen, replayed proof, reloads, the 30-second window, the 10-minute group
 * and storage that cannot be used.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MOMENT_GROUP_MS,
  MOMENT_PREFERRED_GRACE_MS,
  MOMENT_WINDOW_MS,
  MomentClaims,
  checkMomentClaim,
  decideMomentClaim,
  type MomentClaimContext,
  type MomentWin
} from "../src/loop/milestoneMoments.js";

const T0 = Date.parse("2026-12-21T18:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const win = (id: string, at: number, milestone = "M1"): MomentWin => ({ id, project: "arcadia", milestone, at: iso(at) });
const alone: MomentClaimContext = { preferred: false, preferredPresent: false };
const stage: MomentClaimContext = { preferred: true, preferredPresent: false };
/** Another screen, while the paired big screen is connected. */
const phoneWithStage: MomentClaimContext = { preferred: false, preferredPresent: true };
const ask = (w: string, device: string, eligible = true) => ({ project: "arcadia", win: w, device, eligible });

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(d, 0o700);
    } catch {
      /* already gone */
    }
    rmSync(d, { recursive: true, force: true });
  }
});

/** A ledger file and a fake clock the test moves. */
function host() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "moments-"));
  dirs.push(dir);
  const file = path.join(dir, "visions", "milestone-moments.json");
  const clock = { now: T0 };
  const claims = () => new MomentClaims(file, () => new Date(clock.now));
  return { dir, file, clock, claims, ledger: () => JSON.parse(readFileSync(file, "utf8")) as { claims: Array<{ win: string; device: string }> } };
}

describe("one durable claim per win", () => {
  it("grants exactly one of two screens woken together and racing, and writes it before answering", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 2_000;
    // Two hosts' worth of instances on one file, as two requests would be.
    const answers = [h.claims().claim(wins, ask("w1", "desk"), alone), h.claims().claim(wins, ask("w1", "tablet"), alone)];
    expect(answers.filter((a) => a.status === "granted")).toHaveLength(1);
    expect(answers[1]).toEqual({ status: "recap-only", win: "w1", reason: "claimed" });
    expect(h.ledger().claims).toEqual([{ win: "w1", device: "desk", at: iso(T0 + 2_000) }]);
  });

  it("never replays: a reload, a host restart and replayed proof (the same event) are all refused", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim(wins, ask("w1", "desk"), stage).status).toBe("granted");
    h.clock.now = T0 + 3_000;
    // Reload on the same screen, then a fresh ledger reader after a host restart, then the proof re-reported.
    expect(h.claims().claim(wins, ask("w1", "desk"), stage)).toMatchObject({ status: "recap-only", reason: "claimed" });
    expect(h.claims().claim([win("w1", T0)], ask("w1", "desk"), stage)).toMatchObject({ status: "recap-only", reason: "claimed" });
    expect(h.ledger().claims).toHaveLength(1);
  });

  it("refuses an unknown win, a win from another project and a time it cannot trust", () => {
    const h = host();
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim([win("w1", T0)], ask("nope", "desk"), alone)).toMatchObject({ reason: "unknown" });
    expect(h.claims().claim([win("w1", T0)], { ...ask("w1", "desk"), project: "garden" }, alone)).toMatchObject({ reason: "unknown" });
    expect(h.claims().claim([{ ...win("w2", T0), at: "not a time" }], ask("w2", "desk"), alone)).toMatchObject({ reason: "uncertain" });
    expect(h.claims().claim([win("w3", T0 + 60_000)], ask("w3", "desk"), alone)).toMatchObject({ reason: "uncertain" });
  });
});

describe("timing", () => {
  it("expires 30 seconds after the verified achievement", () => {
    const wins = [win("w1", T0)];
    expect(decideMomentClaim({ claims: [] }, wins, ask("w1", "desk"), alone, T0 + MOMENT_WINDOW_MS - 1).answer)
      .toEqual({ status: "granted", win: "w1", remainingMs: 1 });
    expect(decideMomentClaim({ claims: [] }, wins, ask("w1", "desk"), alone, T0 + MOMENT_WINDOW_MS).answer)
      .toEqual({ status: "recap-only", win: "w1", reason: "expired" });
  });

  it("refuses a screen that is not eligible, without using up the win for an eligible one", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim(wins, ask("w1", "desk", false), alone)).toMatchObject({ reason: "ineligible" });
    expect(h.claims().claim(wins, ask("w1", "tablet"), alone).status).toBe("granted");
  });
});

describe("the paired big screen goes first", () => {
  it("lets the paired big screen claim at once while another screen waits", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim(wins, ask("w1", "phone"), phoneWithStage)).toEqual({ status: "wait", win: "w1", retryInMs: MOMENT_PREFERRED_GRACE_MS - 1_000 });
    expect(h.claims().claim(wins, ask("w1", "stage"), stage).status).toBe("granted");
    h.clock.now = T0 + MOMENT_PREFERRED_GRACE_MS;
    expect(h.claims().claim(wins, ask("w1", "phone"), phoneWithStage)).toMatchObject({ reason: "claimed" });
  });

  it("treats presence as no claim: a connected big screen that never claims gives way after the grace", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + MOMENT_PREFERRED_GRACE_MS - 1;
    expect(h.claims().claim(wins, ask("w1", "phone"), phoneWithStage).status).toBe("wait");
    h.clock.now = T0 + MOMENT_PREFERRED_GRACE_MS;
    expect(h.claims().claim(wins, ask("w1", "phone"), phoneWithStage).status).toBe("granted");
  });

  it("gives way at once when the preferred screen is lost before playback", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim(wins, ask("w1", "phone"), phoneWithStage).status).toBe("wait");
    // The big screen's stream closes: the host no longer sees it present.
    expect(h.claims().claim(wins, ask("w1", "phone"), alone).status).toBe("granted");
  });

  it("never transfers a claimed animation after the claiming screen disconnects", () => {
    const h = host();
    const wins = [win("w1", T0)];
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim(wins, ask("w1", "stage"), stage).status).toBe("granted");
    h.clock.now = T0 + 2_000;
    expect(h.claims().claim(wins, ask("w1", "phone"), alone)).toMatchObject({ status: "recap-only", reason: "claimed" });
    expect(h.ledger().claims.map((c) => c.device)).toEqual(["stage"]);
  });
});

describe("the 10-minute group", () => {
  it("permits at most one animation for wins within ten minutes, and a new one after", () => {
    const h = host();
    const wins = [win("a", T0), win("b", T0 + 3 * 60_000, "M2"), win("c", T0 + MOMENT_GROUP_MS - 1, "M3"), win("d", T0 + MOMENT_GROUP_MS + 60_000, "M4")];
    const at = (ms: number) => { h.clock.now = ms; };
    at(T0 + 1_000);
    expect(h.claims().claim(wins, ask("a", "desk"), alone).status).toBe("granted");
    at(T0 + 3 * 60_000 + 1_000);
    expect(h.claims().claim(wins, ask("b", "desk"), alone)).toMatchObject({ reason: "grouped" });
    at(T0 + MOMENT_GROUP_MS);
    expect(h.claims().claim(wins, ask("c", "desk"), alone)).toMatchObject({ reason: "grouped" });
    at(T0 + MOMENT_GROUP_MS + 61_000);
    expect(h.claims().claim(wins, ask("d", "desk"), alone).status).toBe("granted");
    expect(h.ledger().claims.map((c) => c.win)).toEqual(["a", "d"]);
  });

  it("lets a later win in the group animate when the first one expired unclaimed", () => {
    const h = host();
    const wins = [win("a", T0), win("b", T0 + 2 * 60_000)];
    h.clock.now = T0 + 2 * 60_000 + 1_000;
    expect(h.claims().claim(wins, ask("a", "desk"), alone)).toMatchObject({ reason: "expired" });
    expect(h.claims().claim(wins, ask("b", "desk"), alone).status).toBe("granted");
    expect(h.claims().claim(wins, ask("a", "desk"), alone)).toMatchObject({ reason: "expired" });
  });
});

describe("storage that cannot be used", () => {
  it("keeps the recap only when the ledger cannot be read", () => {
    const h = host();
    mkdirSync(path.dirname(h.file), { recursive: true });
    writeFileSync(h.file, "{ not json");
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim([win("w1", T0)], ask("w1", "desk"), alone)).toEqual({ status: "recap-only", win: "w1", reason: "storage" });
  });

  it("never grants a claim it could not write", () => {
    const h = host();
    mkdirSync(path.dirname(h.file), { recursive: true });
    // The ledger's place is taken by a directory: nothing can be written there.
    mkdirSync(h.file);
    h.clock.now = T0 + 1_000;
    expect(h.claims().claim([win("w1", T0)], ask("w1", "desk"), alone)).toMatchObject({ status: "recap-only", reason: "storage" });
  });
});

describe("input", () => {
  it("checks a screen's claim and never takes pairing or presence from it", () => {
    expect(checkMomentClaim({ project: "arcadia", win: "abc", device: "p-1", eligible: true, preferred: true }))
      .toEqual({ project: "arcadia", win: "abc", device: "p-1", eligible: true });
    expect(checkMomentClaim({ project: "arcadia", win: "abc", device: "p 1", eligible: true })).toBe("device is invalid");
    expect(checkMomentClaim({ project: "arcadia", win: "abc", device: "p1" })).toBe("eligible must be true or false");
  });
});
