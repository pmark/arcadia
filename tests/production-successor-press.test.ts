import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runProductionDeactivateCommand } from "../src/commands/production.js";
import { runProductionLivenessTimerCommand } from "../src/commands/productionMomentum.js";
import { withDatabase } from "../src/db/connection.js";
import { ROWAN_OFF_REQUEST, standingGrantStatus, STANDING_SLUG, type DayGrantPressKind, type StandingDecisionSource } from "../src/operatorActions/startRunDayGrant.js";
import { DERIVED_CARD_LIFETIME_MS, deriveStartCard, verifyDerivedCard, type DeriveInput, type DerivePlanAction, type FailedBatchClearance } from "../src/operatorActions/startRunDerive.js";
import { delegatedPressMarker } from "../src/operatorActions/startRunDelegation.js";
import { buildReplayReceipt, checkReplayReceipt, replayCardIdentity, replayReceiptPath } from "../src/operatorActions/startRunReplayReceipt.js";
import { blockingHolds, parseHostLoad1, readWorkerBeat, realSuccessorPorts, sampleWorkerBeats } from "../src/commands/productionSuccessor.js";
import { activateProduction, findTransitionReceipt, fingerprintProductionScope, normalizeProductionScope, readProductionPolicy } from "../src/production/policy.js";
import { HOST_QUIET_MAX_GAP_MS, HOST_QUIET_PAIR_GAP_MS, SUCCESSOR_MAIN_MOVED_RETRY_BOUND, beatGapsNotQuiet, type WorkerBeatSample, SUCCESSOR_PREFLIGHT_TIMEOUT_MS, SUCCESSOR_REPLAY_TIMEOUT_MS, emptySuccessorState, runSuccessorPressStep, successorOffSlug, type SuccessorPorts, type SuccessorProduction, type SuccessorState } from "../src/production/successorPress.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";
import { DAY_PLAN, DAY_RUN, STOP_ID, writeDayApproval, writeDayScenario } from "./helpers/dayGrantFixture.js";

/**
 * The successor-press step of the host timer: while a standing grant is open it mints, checks and presses the next START card
 * after each clean batch. The ports are fakes over one temp library; the card is the real `deriveStartCard` result, the replay
 * receipt is the real one and the delegated marker is the runner's own `delegatedPressMarker`.
 */
const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));
const tempDir = (prefix: string) => { const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix))); directories.push(dir); return dir; };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const T0 = Date.parse("2026-11-17T20:00:30Z");
const MINUTE = 60_000;
const MAIN = "a".repeat(40);
const GRANT_CARD = "approve-standing-grant-fixture";

interface World {
  library: string;
  now: number;
  production: SuccessorProduction;
  batch: { press: string; kind: DayGrantPressKind | "unsettled" } | null;
  checks: { green: boolean; detail: string };
  holds: string[];
  grantOpen: boolean;
  /** Plan Action ids in queue order, and which are done. */
  actions: string[];
  done: Set<string>;
  clearances: Map<string, FailedBatchClearance>;
  pressRefusal: { code: string; message: string } | null;
  replayNoLaunch: boolean;
  pings: Array<{ message: string; key: string }>;
  offs: string[];
  lastCard?: string[];
  minted: Array<{ id: string; at: number }>;
  pressLog: Array<{ card: string; at: number }>;
  /** origin main: derivations pin it, and `originMain` reads it at the failing check. */
  main: string;
  onMint?: () => void;
  /** Host load1 the step reads (Issue #3328); null is a read that fails. */
  load1: number | null;
  /** The worker beat samples the step reads right before the press (Issue #3360). */
  beats: WorkerBeatSample[];
  ports: SuccessorPorts;
}

const ids = (count: number) => Array.from({ length: count }, (_, index) => `action-${String(index).padStart(2, "0")}`);

/** A beat every 4 s, last read 1 s old: what P2 passes. */
const QUIET_BEATS: WorkerBeatSample[] = Array.from({ length: 16 }, (_, index) => ({ at: 1_000_000 + Math.floor(index / 2) * 4_000, ageMs: 1_000 }));

function world(options: { actions?: number; library?: string } = {}): World {
  const library = options.library ?? tempDir("arcadia-successor-");
  mkdirSync(path.join(library, "reviewed"), { recursive: true });
  const w: World = {
    library, now: T0, production: { desiredState: "inactive", liveAdmissions: 0, scopeComplete: false, revision: 90 }, batch: null, checks: { green: true, detail: "green" }, holds: [], grantOpen: true,
    actions: ids(options.actions ?? 14), done: new Set(), clearances: new Map(), pressRefusal: null, replayNoLaunch: false, pings: [], offs: [], minted: [], pressLog: [], main: MAIN, load1: 1.25, beats: QUIET_BEATS, ports: undefined as never
  };
  const deriveFor = (clearance: FailedBatchClearance | null) => {
    const planActions: DerivePlanAction[] = w.actions.map((id) => ({ id, status: w.done.has(id) ? "done" : "open", dependsOn: [], criteriaErrors: [] }));
    const input: DeriveInput = {
      originMain: w.main, now: new Date(w.now), executorSha256: sha("executor"), workspace: "martianrover", workerLabel: "com.arcadia.local.1.worker", gateCardId: "enable-capacity-gate-20261017", offId: STOP_ID,
      grant: { open: true, plan: DAY_PLAN, approvalCard: GRANT_CARD, approvalRun: DAY_RUN, reason: null },
      plan: { slug: DAY_PLAN, project: "arcadia", status: "active", isProjectActivePlan: true, actions: planActions },
      production: { desiredState: w.production.desiredState, liveAdmissions: w.production.liveAdmissions, revision: w.production.revision, epoch: 50 },
      queue: { revision: 290, orderValid: true, unpositionedCount: 0, keys: w.actions.filter((id) => !w.done.has(id)).map((id) => `arcadia/${id}`) },
      chain: { receiptSha256: "a".repeat(64), pressSha256: "b".repeat(64), attemptsSoFar: w.pressLog.length, latest: w.batch && w.batch.kind !== "unsettled" ? { press: w.batch.press, kind: w.batch.kind } : null },
      consumedHistory: [{ path: "/runs/receipts/consumed-1.json", sha256: "c".repeat(64) }], ...(clearance ? { failedBatchClearance: clearance } : {})
    };
    return deriveStartCard(input);
  };
  w.ports = {
    get now() { return new Date(w.now); },
    grant: () => ({ open: w.grantOpen, plan: DAY_PLAN, approvalCard: GRANT_CARD, approvalRun: DAY_RUN }),
    production: () => ({ ...w.production }),
    batch: () => w.batch,
    originMain: () => w.main,
    mainChecks: () => w.checks,
    holds: () => w.holds,
    hostLoad1: () => w.load1,
    workerBeatSample: () => w.beats,
    clearance: (press) => w.clearances.get(press) ?? null,
    derive: deriveFor,
    mint: (card) => {
      writeFileSync(path.join(library, `${card.id}.json`), card.descriptorBytes);
      writeFileSync(path.join(library, `${card.id}.sh`), card.launcher);
      writeFileSync(path.join(library, "reviewed", `${card.id}.json`), card.manifestBytes);
      w.minted.push({ id: card.id, at: w.now });
      w.onMint?.();
    },
    replay: (card) => {
      const bound = replayCardIdentity(readFileSync(path.join(library, `${card.id}.json`), "utf8"))!;
      const launches = w.replayNoLaunch ? [] : card.actions.map((action, index) => ({ launch: { outcome: "launched", actionKey: `arcadia/${action}` }, index }));
      const receipt = buildReplayReceipt(card.id, bound.identity, "arcadia", { activation: { ok: true }, ticks: launches }, new Date(w.now).toISOString());
      mkdirSync(path.join(library, "replays"), { recursive: true });
      writeFileSync(replayReceiptPath(library, card.id), JSON.stringify(receipt));
      return checkReplayReceipt(readFileSync(replayReceiptPath(library, card.id), "utf8"), bound.identity);
    },
    recordPrePress: (card, pointer) => writeFileSync(path.join(library, "reviewed", `${card.id}.json`), `${JSON.stringify({ ...JSON.parse(card.manifestBytes), premortem: pointer }, null, 2)}\n`),
    preflight: () => ({ ok: true }),
    press: (card) => {
      if (w.pressRefusal) return { ok: false, ...w.pressRefusal };
      const descriptor = JSON.parse(readFileSync(path.join(library, `${card}.json`), "utf8")) as { startRun: { actions: string[]; delegation: never } };
      // The runner records Rowan's press with the marker it derives from the card; an operator press records none.
      const press = delegatedPressMarker(descriptor, { decision: "0173", agent: "rowan" })!;
      const pressId = `${new Date(w.now).toISOString().replace(/[-:.TZ]/g, "")}-${card}`;
      const dir = path.join(library, "runs", "operator", card, pressId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "run.json"), JSON.stringify({ schema: "arcadia-operator-script-run-v1", runId: pressId, scriptId: card, status: "running", startedAt: new Date(w.now).toISOString(), press }));
      w.pressLog.push({ card, at: w.now });
      w.production = { ...w.production, desiredState: "active", liveAdmissions: 1, scopeComplete: false, revision: w.production.revision + 1 };
      w.lastCard = descriptor.startRun.actions;
      return { ok: true, runId: pressId };
    },
    retire: (card) => { for (const file of [`${card}.json`, `${card}.sh`, `reviewed/${card}.json`]) rmSync(path.join(library, file), { force: true }); },
    ping: (input) => { w.pings.push(input); return `ping-${w.pings.length}`; },
    off: (slug) => { w.offs.push(`rowan-off-${slug}`); w.production = { ...w.production, desiredState: "inactive", liveAdmissions: 0, scopeComplete: false, revision: w.production.revision + 1 }; }
  };
  return w;
}

/** The batch the last press started runs to scope complete: its Actions merge, production reads Active with nothing left. */
function finishBatch(w: World, kind: DayGrantPressKind = "clean-batch") {
  for (const id of w.lastCard ?? []) w.done.add(id);
  const last = w.pressLog.at(-1)!;
  w.production = { ...w.production, liveAdmissions: 0, scopeComplete: true };
  w.batch = { press: `${last.card}/run`, kind };
  w.now += 30 * MINUTE;
}
const step = (w: World, state: SuccessorState) => runSuccessorPressStep(w.ports, state);
const cardsInLibrary = (library: string) => readdirSync(library).filter((name) => name.endsWith(".json") && name.startsWith("standing-start-"));
const pressRecords = (library: string) => {
  const root = path.join(library, "runs", "operator");
  const records: Array<{ card: string; press?: { kind: string }; browserPress?: boolean }> = [];
  for (const card of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    for (const run of readdirSync(path.join(root, card.name))) records.push({ card: card.name, ...JSON.parse(readFileSync(path.join(root, card.name, run, "run.json"), "utf8")) });
  }
  return records;
};

describe("successor press: two batches on one Plan", () => {
  it("runs two consecutive batches to scope complete with exactly 1 operator press, the standing grant, and both START presses delegated", () => {
    const w = world({ actions: 14 });
    // The operator's one press: the standing-grant approval, written as the /actions runner records a browser press.
    writeDayApproval(w.library, { standing: true, card: GRANT_CARD, run: DAY_RUN, pressedAt: T0 - 60 * MINUTE });
    let state = emptySuccessorState();

    const first = step(w, state); state = first.state;
    expect(first.outcome).toMatchObject({ kind: "pressed" });
    expect((first.outcome as { actions: string[] }).actions).toEqual(ids(14).slice(0, 12));
    expect(step(w, state).outcome).toMatchObject({ kind: "skipped", reason: "PRODUCTION_NOT_OFF" });

    finishBatch(w);
    const second = step(w, state); state = second.state;
    expect(second.outcome).toMatchObject({ kind: "pressed", offIssued: true });
    expect((second.outcome as { actions: string[] }).actions).toEqual(ids(14).slice(12));

    finishBatch(w);
    const third = step(w, state);
    expect(third.outcome).toMatchObject({ kind: "skipped", reason: "NOTHING_READY", offIssued: true });
    expect(w.offs).toEqual([`rowan-off-${successorOffSlug(91)}`, `rowan-off-${successorOffSlug(93)}`]);
    expect(w.done.size).toBe(14);

    const records = pressRecords(w.library);
    const operator = records.filter((record) => record.card === GRANT_CARD && record.browserPress === true && record.press === undefined);
    const delegated = records.filter((record) => record.press?.kind === "delegated");
    expect(operator).toHaveLength(1);
    expect(delegated).toHaveLength(2);
    expect(records).toHaveLength(3);
    for (const record of delegated) expect(record.press).toMatchObject({ agent: "rowan", decision: "0173" });
  });

  it("mints the next unfinished Actions in queue order, at most 12, and presses in the same run, leaving no unpressed card", () => {
    const w = world({ actions: 30 });
    w.done.add("action-00");
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "pressed" });
    expect((result.outcome as { actions: string[] }).actions).toEqual(ids(30).slice(1, 13));
    expect(w.minted).toHaveLength(1);
    expect(w.pressLog).toEqual([{ card: w.minted[0].id, at: w.minted[0].at }]);
    // Every card in the library has a press record: none is waiting, so none can age past its 10 minutes.
    const pressed = new Set(pressRecords(w.library).map((record) => record.card));
    expect(cardsInLibrary(w.library).map((name) => name.slice(0, -".json".length)).filter((id) => !pressed.has(id))).toEqual([]);
  });
});

describe("successor press: when it presses", () => {
  const cases: Array<[string, (w: World) => void, string]> = [
    ["production is not Off", (w) => { w.production = { ...w.production, desiredState: "active", liveAdmissions: 1 }; }, "PRODUCTION_NOT_OFF"],
    ["the previous batch has not finished", (w) => { w.batch = { press: "x/y", kind: "unsettled" }; }, "BATCH_NOT_CLEAN"],
    ["main's required checks are not green", (w) => { w.checks = { green: false, detail: "lint (in_progress)" }; }, "MAIN_CHECKS_NOT_GREEN"],
    ["a card hold exists", (w) => { w.holds = ["START card held-card is held"]; }, "CARD_HELD"],
    ["no standing grant is open", (w) => { w.grantOpen = false; }, "GRANT_NOT_OPEN"]
  ];
  for (const [label, arrange, reason] of cases) {
    it(`records one named skip and presses nothing when ${label}`, () => {
      const w = world();
      arrange(w);
      const result = step(w, emptySuccessorState());
      expect(result.outcome).toMatchObject({ kind: "skipped", reason });
      expect(w.minted).toEqual([]);
      expect(w.pressLog).toEqual([]);
      expect(w.pings).toEqual([]);
      expect(cardsInLibrary(w.library)).toEqual([]);
    });
  }

  it("presses when every condition holds", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "pressed" });
  });
});

describe("successor press: the host must be quiet before it mints and presses (Issue #3328)", () => {
  // The margin under P2's refusal (load1 over 8): above it the step skips without minting, pressing or counting a refusal.
  const HIGH = 6.5;

  it("skips HOST_NOT_QUIET before minting when load1 is above the margin: no card, no press, no ping, nothing ended", () => {
    const w = world({ actions: 3 });
    w.load1 = HIGH;
    const state = emptySuccessorState();
    const result = step(w, state);
    expect(result.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect((result.outcome as { detail: string }).detail).toContain("load1 6.5");
    expect(w.minted).toEqual([]);
    expect(w.pressLog).toEqual([]);
    expect(w.pings).toEqual([]);
    expect(cardsInLibrary(w.library)).toEqual([]);
    expect(result.state.ended).toBeNull();
    expect(result.state.pressed).toEqual([]);
  });

  it("does not count the skip toward the re-press budget: repeated skips never end the step, and a quiet later tick presses", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    let state = emptySuccessorState();
    for (let tick = 0; tick < 3; tick += 1) {
      w.load1 = HIGH;
      const skipped = step(w, state);
      expect(skipped.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
      state = skipped.state;
      w.now += 5 * MINUTE;
    }
    expect(state.ended).toBeNull();
    w.load1 = 1.25;
    expect(step(w, state).outcome).toMatchObject({ kind: "pressed" });
    expect(w.pressLog).toHaveLength(1);
  });

  it("presses exactly as before when load1 is at or below the margin", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    w.load1 = 6;
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "pressed" });
    expect(w.pressLog).toHaveLength(1);
  });

  it("reads load1 the way P2 does: the first field of `sysctl -n vm.loadavg`, and null for anything else", () => {
    expect(parseHostLoad1("{ 1.23 1.45 1.67 }\n")).toBe(1.23);
    expect(parseHostLoad1("{ 8.11 7.00 6.00 }")).toBe(8.11);
    expect(parseHostLoad1("{ 0 0 0 }")).toBe(0);
    expect(parseHostLoad1("sysctl: unknown oid")).toBeNull();
    expect(parseHostLoad1("")).toBeNull();
  });

  it("skips HOST_NOT_QUIET when load1 cannot be read, fail closed and still uncounted", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    w.load1 = null;
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect(w.minted).toEqual([]);
    expect(result.state.ended).toBeNull();
  });

  it("skips before the press when load1 rises after the step's own replay, retiring the minted card and pressing nothing", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    const replay = w.ports.replay.bind(w.ports);
    w.ports.replay = (card) => { const check = replay(card); w.load1 = HIGH; return check; };
    const result = step(w, emptySuccessorState());
    expect(w.minted).toHaveLength(1);
    expect(result.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect(w.pressLog).toEqual([]);
    expect(w.pings).toEqual([]);
    expect(cardsInLibrary(w.library)).toEqual([]);
    expect(result.state.ended).toBeNull();
  });

  it("skips before the press when load1 rises during the card's preflight, the read right before the press", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    const preflight = w.ports.preflight.bind(w.ports);
    w.ports.preflight = (card) => { const check = preflight(card); w.load1 = HIGH; return check; };
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect(w.pressLog).toEqual([]);
    expect(cardsInLibrary(w.library)).toEqual([]);
  });
});

describe("successor press: a hold only blocks a card that can still be pressed (Issue #2976)", () => {
  const HELD = "start-run-plan-f-day-finish-allocate-wire-20261120a";
  /** A world whose hold port is the real one over the temp library, holding `HELD`, with the card descriptor `descriptor` (null: none). */
  const heldWorld = (descriptor: string | null, now = "2026-11-20T12:00:00Z") => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    w.now = Date.parse(now);
    writeFileSync(path.join(w.library, `${HELD}.held.json`), JSON.stringify({ schema: "arcadia-card-held-v1", id: HELD, reason: "superseded", evidence: "docs/x.md", heldAt: "2026-11-20T12:00:00Z", heldBy: "rowan" }));
    if (descriptor !== null) writeFileSync(path.join(w.library, `${HELD}.json`), descriptor);
    w.ports.holds = () => blockingHolds(w.library, readdirSync(w.library), new Date(w.now));
    return w;
  };
  const card = (expiresAt: string) => JSON.stringify({ startRun: {}, expires_at: expiresAt });

  it("names a held card that has not expired and presses nothing", () => {
    const w = heldWorld(card("2026-11-21T07:27:00Z"));
    const outcome = step(w, emptySuccessorState()).outcome;
    expect(outcome).toMatchObject({ kind: "skipped", reason: "CARD_HELD", detail: `START card ${HELD} is held` });
    expect(w.minted).toEqual([]);
  });

  it("does not skip for a held card whose descriptor has expired", () => {
    const w = heldWorld(card("2026-11-21T07:27:00Z"), "2026-11-21T07:27:01Z");
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "pressed" });
  });

  it("does not skip for the 2026-11-22 shape: a hold from 2026-11-20 on a card that expired 2026-11-21T07:27Z", () => {
    const w = heldWorld(card("2026-11-21T07:27:00Z"), "2026-11-22T15:00:00Z");
    expect(w.ports.holds()).toEqual([]);
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "pressed" });
  });

  it("does not skip for a held card that is consumed, or whose descriptor is gone", () => {
    const consumed = heldWorld(card("2026-11-21T07:27:00Z"));
    writeFileSync(path.join(consumed.library, `${HELD}.consumed.json`), "{}");
    expect(consumed.ports.holds()).toEqual([]);
    expect(step(consumed, emptySuccessorState()).outcome).toMatchObject({ kind: "pressed" });
    expect(heldWorld(null).ports.holds()).toEqual([]);
  });

  it("treats `expires_at == now` as expired and `expires_at == now + 1 ms` as still held (start-run.sh check_expiry: Date.now() < expires_at)", () => {
    const w = heldWorld(card("2026-11-22T00:00:00.000Z"), "2026-11-22T00:00:00.000Z");
    expect(w.ports.holds()).toEqual([]);
    writeFileSync(path.join(w.library, `${HELD}.json`), card("2026-11-22T00:00:00.001Z"));
    expect(w.ports.holds()).toEqual([`START card ${HELD} is held`]);
  });

  it("drops the hold only when the descriptor is absent (ENOENT); a descriptor that cannot be read keeps it", () => {
    const w = heldWorld(null, "2026-11-22T15:00:00Z");
    expect(w.ports.holds()).toEqual([]);
    // EISDIR: the descriptor path is a directory.
    mkdirSync(path.join(w.library, `${HELD}.json`));
    expect(w.ports.holds()).toEqual([`START card ${HELD} is held`]);
    rmSync(path.join(w.library, `${HELD}.json`), { recursive: true });
    // EACCES: an unreadable file (root ignores the mode, so skip this half there).
    if (process.getuid?.() !== 0) {
      writeFileSync(path.join(w.library, `${HELD}.json`), card("2026-11-21T07:27:00Z"), { mode: 0o000 });
      expect(w.ports.holds()).toEqual([`START card ${HELD} is held`]);
    }
  });

  it("the real `holds` port over a temp library names only the holds on cards that can still be pressed", async () => {
    const workspace = path.join(tempDir("arcadia-successor-ws-"), "workspace");
    const { initWorkspace } = await import("../src/workspace/initWorkspace.js");
    initWorkspace(workspace);
    const library = tempDir("arcadia-successor-lib-");
    const hold = (id: string, expiresAt: string) => {
      writeFileSync(path.join(library, `${id}.held.json`), "{}");
      writeFileSync(path.join(library, `${id}.json`), card(expiresAt));
    };
    hold("live-card", "2026-11-23T00:00:00Z");
    hold("expired-card", "2026-11-21T07:27:00Z");
    const ports = realSuccessorPorts({ workspace, repository: tempDir("arcadia-successor-repo-"), library }, new Date("2026-11-22T15:00:00Z"), () => ({ id: "ping" }));
    expect(ports.holds()).toEqual(["START card live-card is held"]);
  });

  it.each([["unreadable", "{not json"], ["without expires_at", JSON.stringify({ startRun: {} })], ["with an unparseable expires_at", card("soon")]])("keeps the hold when the descriptor is %s (fail closed)", (_label, descriptor) => {
    const w = heldWorld(descriptor, "2026-11-22T15:00:00Z");
    expect(w.ports.holds()).toEqual([`START card ${HELD} is held`]);
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "skipped", reason: "CARD_HELD" });
  });
});

describe("successor press: the pre-press check", () => {
  it("after a clean batch the manifest carries the replay receipt as its pre-press check and the press passes", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    // What the press-time re-derivation returns for this state: the same bytes the step minted, before the press moved production.
    const expected = w.ports.derive(null);
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "pressed" });
    const card = (result.outcome as { card: string }).card;
    const manifest = JSON.parse(readFileSync(path.join(w.library, "reviewed", `${card}.json`), "utf8")) as { premortem: string };
    expect(manifest.premortem).toBe(`replays/${card}.json`);
    expect(JSON.parse(readFileSync(path.join(w.library, manifest.premortem), "utf8"))).toMatchObject({ schema: "arcadia-start-run-replay-receipt-v1", card });
    // The press-time re-derivation still accepts the card with that one extra manifest key.
    expect(expected.ok).toBe(true);
    const onDisk = { descriptor: readFileSync(path.join(w.library, `${card}.json`), "utf8"), launcher: readFileSync(path.join(w.library, `${card}.sh`), "utf8"), manifest: readFileSync(path.join(w.library, "reviewed", `${card}.json`), "utf8") };
    expect(verifyDerivedCard(expected, onDisk)).toMatchObject({ verified: true, differs: [] });
  });

  it("refuses the press after a failed batch until an independent pre-mortem pointer and a merged fix are recorded, then presses with that pointer", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "failed-attempt" };
    const refused = step(w, emptySuccessorState());
    expect(refused.outcome).toMatchObject({ kind: "refused", code: "FAILED_BATCH_NEEDS_FIX" });
    expect(w.pressLog).toEqual([]);
    expect(w.pings).toHaveLength(1);
    // Replays add neither a press nor a ping while the cause stays unrecorded.
    const replayed = step(w, refused.state);
    expect(replayed.outcome).toMatchObject({ kind: "skipped", reason: "STEP_ENDED" });
    expect(w.pings).toHaveLength(1);

    w.clearances.set("x/y", {
      cause: "worker-merge-race", premortem: "https://github.com/pmark/arcadia/issues/1#issuecomment-9",
      fix: { pullRequest: "https://github.com/pmark/arcadia/pull/2", commit: "c".repeat(40), reproduction: "src/production/workerMerge.ts" }
    });
    const resumed = step(w, replayed.state);
    expect(resumed.outcome).toMatchObject({ kind: "pressed" });
    const card = (resumed.outcome as { card: string }).card;
    const manifest = JSON.parse(readFileSync(path.join(w.library, "reviewed", `${card}.json`), "utf8")) as { premortem: string };
    expect(manifest.premortem).toBe("https://github.com/pmark/arcadia/issues/1#issuecomment-9");
    const descriptor = JSON.parse(readFileSync(path.join(w.library, `${card}.json`), "utf8")) as { startRun: { delegation: { previous: { kind: string; clearance: { kind: string; cause: string } } } } };
    expect(descriptor.startRun.delegation.previous).toMatchObject({ kind: "failed-attempt", clearance: { kind: "merged-fix", cause: "worker-merge-race" } });
  });
});

describe("successor press: a refused press", () => {
  it("sends exactly one operator ping naming the refusal code, ends the step for that grant, and a replay adds no second press or ping", () => {
    const w = world({ actions: 3 });
    w.pressRefusal = { code: "PREVIOUS_UNSETTLED", message: "the latest START press has not finished" };
    const first = step(w, emptySuccessorState());
    expect(first.outcome).toMatchObject({ kind: "refused", code: "PREVIOUS_UNSETTLED", pingId: "ping-1" });
    expect(w.pings).toHaveLength(1);
    expect(w.pings[0].message).toContain("PREVIOUS_UNSETTLED");
    expect(w.pressLog).toEqual([]);
    // The refused card is retired, so the library holds no unpressed delegated card.
    expect(cardsInLibrary(w.library)).toEqual([]);

    w.pressRefusal = null;
    const again = step(w, first.state);
    const third = step(w, again.state);
    expect(again.outcome).toMatchObject({ kind: "skipped", reason: "STEP_ENDED" });
    expect(third.outcome).toMatchObject({ kind: "skipped", reason: "STEP_ENDED" });
    expect(w.pings).toHaveLength(1);
    expect(w.pressLog).toEqual([]);
    expect(w.minted).toHaveLength(1);
  });

  it("retries only an undelivered ping, never a press", () => {
    const w = world({ actions: 3 });
    w.pressRefusal = { code: "PRESS_UNREACHABLE", message: "connection refused" };
    let fail = true;
    const realPing = w.ports.ping.bind(w.ports);
    w.ports.ping = (input) => { if (fail) throw new Error("outbox locked"); return realPing(input); };
    const first = step(w, emptySuccessorState());
    expect(first.outcome).toMatchObject({ kind: "refused", pingId: null });
    fail = false;
    const retried = step(w, first.state);
    expect(retried.outcome).toMatchObject({ kind: "skipped", reason: "STEP_ENDED" });
    expect(w.pings).toHaveLength(1);
    expect(retried.state.ended?.pingId).toBe("ping-1");
    expect(w.pressLog).toEqual([]);
  });

  describe("when main moves between derive and press", () => {
    const NEW_MAIN = "b".repeat(40);
    const notDerived = { code: "CARD_NOT_DERIVED", message: "this card is not what the deriver returns for the current state" };

    it("retires the card with a receipt naming both revisions, does not end the step, and derives fresh at the new main on a later tick", () => {
      const w = world({ actions: 3 });
      w.pressRefusal = notDerived;
      w.onMint = () => { w.main = NEW_MAIN; w.onMint = undefined; };
      const first = step(w, emptySuccessorState());
      expect(first.outcome).toMatchObject({ kind: "skipped", reason: "MAIN_MOVED" });
      expect((first.outcome as { detail: string }).detail).toContain(MAIN.slice(0, 12));
      expect((first.outcome as { detail: string }).detail).toContain(NEW_MAIN.slice(0, 12));
      expect(first.state.ended).toBeNull();
      expect(first.state.mainMoved).toMatchObject({ count: 1, last: { from: MAIN, to: NEW_MAIN } });
      expect(w.pings).toEqual([]);
      expect(cardsInLibrary(w.library)).toEqual([]);

      w.pressRefusal = null;
      w.now += MINUTE;
      const later = step(w, first.state);
      expect(later.outcome).toMatchObject({ kind: "pressed" });
      expect(w.minted).toHaveLength(2);
      const pinned = (JSON.parse(readFileSync(path.join(w.library, `${w.pressLog[0].card}.json`), "utf8")) as { startRun: { reviewedRevision: string } }).startRun.reviewedRevision;
      expect(pinned).toBe(NEW_MAIN);
      expect(later.state.mainMoved?.count).toBe(0);
    });

    it("retries a replay or preflight CARD_NOT_DERIVED the same way, and stays sticky when main has not moved", () => {
      const w = world({ actions: 3 });
      w.ports.preflight = () => ({ ok: false, code: "CARD_NOT_DERIVED", message: "differing field: actions" });
      w.onMint = () => { w.main = NEW_MAIN; w.onMint = undefined; };
      expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "skipped", reason: "MAIN_MOVED" });

      const sticky = world({ actions: 3 });
      sticky.pressRefusal = notDerived;
      const result = step(sticky, emptySuccessorState());
      expect(result.outcome).toMatchObject({ kind: "refused", code: "CARD_NOT_DERIVED" });
      expect(result.state.ended).not.toBeNull();
      expect(sticky.pings).toHaveLength(1);
    });

    it("keeps every other refusal code sticky even when main moved", () => {
      const w = world({ actions: 3 });
      w.pressRefusal = { code: "PREVIOUS_UNSETTLED", message: "unfinished" };
      w.onMint = () => { w.main = NEW_MAIN; };
      expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "refused", code: "PREVIOUS_UNSETTLED" });
    });

    it("tolerates SUCCESSOR_MAIN_MOVED_RETRY_BOUND consecutive moves, then ends with exactly one ping naming the cause", () => {
      const w = world({ actions: 3 });
      w.pressRefusal = notDerived;
      let move = 0;
      w.onMint = () => { move += 1; w.main = String(move).padStart(40, "c"); };
      let state = emptySuccessorState();
      for (let attempt = 1; attempt <= SUCCESSOR_MAIN_MOVED_RETRY_BOUND; attempt += 1) {
        w.now += MINUTE;
        const result = step(w, state);
        expect(result.outcome).toMatchObject({ kind: "skipped", reason: "MAIN_MOVED" });
        state = result.state;
      }
      expect(w.pings).toEqual([]);
      w.now += MINUTE;
      const over = step(w, state);
      expect(over.outcome).toMatchObject({ kind: "refused", code: "CARD_NOT_DERIVED" });
      expect(w.pings).toHaveLength(1);
      expect(w.pings[0].message).toContain("retry bound");
      expect(step(w, over.state).outcome).toMatchObject({ kind: "skipped", reason: "STEP_ENDED" });
      expect(w.pings).toHaveLength(1);
    });
  });

  it("keeps a derived card alive through its own replay and preflight timeouts, and moves the three constants together", () => {
    expect(SUCCESSOR_REPLAY_TIMEOUT_MS).toBe(30 * MINUTE);
    expect(SUCCESSOR_PREFLIGHT_TIMEOUT_MS).toBe(10 * MINUTE);
    expect(DERIVED_CARD_LIFETIME_MS).toBeGreaterThanOrEqual(SUCCESSOR_REPLAY_TIMEOUT_MS + SUCCESSOR_PREFLIGHT_TIMEOUT_MS);
  });

  it("refuses a card whose replay predicts no launch, naming the replay's code", () => {
    const w = world({ actions: 3 });
    w.replayNoLaunch = true;
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "refused", code: "REPLAY_PREDICTS_NO_LAUNCH" });
    expect(w.pressLog).toEqual([]);
    expect(cardsInLibrary(w.library)).toEqual([]);
  });
});

describe("successor press: the Off at scope complete", () => {
  it("issues the Off through the rowan-off route, which does not end the standing grant", () => {
    const w = world({ actions: 2 });
    writeDayApproval(w.library, { standing: true, card: GRANT_CARD, run: DAY_RUN, pressedAt: T0 - 60 * MINUTE });
    w.production = { desiredState: "active", liveAdmissions: 0, scopeComplete: true, revision: 91 };
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ offIssued: true });
    expect(w.offs).toEqual([`rowan-off-${successorOffSlug(91)}`]);
    expect(w.offs[0]).toMatch(ROWAN_OFF_REQUEST);
    // The same Off in production's record leaves the grant open; any other request id ends it.
    const decision: StandingDecisionSource = { paths: [`docs/decisions/0241-${STANDING_SLUG}.md`], read: () => `---\nid: "0241"\nstatus: approved\nanswer: E. Standing grant\n---\n` };
    const status = (offId: string) => {
      const library = tempDir("arcadia-successor-grant-");
      const written = writeDayScenario(library, { label: "", code: "", approval: { standing: true }, steps: [{ off: offId }] }, T0);
      return standingGrantStatus({ library, now: new Date(T0), evidence: written.evidence, offId: STOP_ID, standingDecision: decision });
    };
    expect(status(w.offs[0]).open).toBe(true);
    expect(status("operator-off-by-hand").open).toBe(false);
    expect(status("operator-off-by-hand").endedBy).toBe("operator-off");
  });

  it("issues the Off once per policy revision, and never while Sessions are live or scope is not complete", () => {
    const w = world({ actions: 2 });
    w.production = { desiredState: "active", liveAdmissions: 1, scopeComplete: true, revision: 91 };
    step(w, emptySuccessorState());
    w.production = { desiredState: "active", liveAdmissions: 0, scopeComplete: false, revision: 91 };
    step(w, emptySuccessorState());
    expect(w.offs).toEqual([]);
  });
});

describe("successor press: each scope-complete Off is its own request", () => {
  const scopeCompleteAt = (w: World, revision: number) => { w.production = { desiredState: "active", liveAdmissions: 0, scopeComplete: true, revision }; };

  it("issues a different Rowan Off id for each activation, and the same one when the tick for one activation is retried", () => {
    const w = world({ actions: 2 });
    scopeCompleteAt(w, 91);
    const first = step(w, emptySuccessorState());
    expect(first.outcome).toMatchObject({ offIssued: true });
    // The same grant opens a second activation (the fake Off and press moved the revision); it too reaches scope complete.
    scopeCompleteAt(w, 95);
    const second = step(w, first.state);
    expect(second.outcome).toMatchObject({ offIssued: true });
    expect(w.offs).toHaveLength(2);
    expect(new Set(w.offs).size).toBe(2);
    for (const id of w.offs) expect(id).toMatch(ROWAN_OFF_REQUEST);

    // A tick whose Off failed writes no state, so its retry reads the same activation again and must name the same request.
    const retry = world({ actions: 2 });
    scopeCompleteAt(retry, 91);
    const slugs: string[] = [];
    const flaky: SuccessorPorts = { ...retry.ports, off: (slug) => { slugs.push(slug); if (slugs.length === 1) throw new Error("the Off command was killed"); } };
    expect(() => runSuccessorPressStep(flaky, emptySuccessorState())).toThrow("killed");
    runSuccessorPressStep(flaky, emptySuccessorState());
    expect(slugs).toHaveLength(2);
    expect(slugs[1]).toBe(slugs[0]);
  });

  it("turns production Off after each of two consecutive scope completes on the real policy store", () => {
    const workspace = path.join(tempDir("arcadia-successor-policy-"), "workspace");
    initWorkspace(workspace);
    const policy = () => withDatabase(workspace, (db) => readProductionPolicy(db));
    const scope = normalizeProductionScope({ intent: "Successor press proof.", projects: ["demo"], plans: ["demo/queue-plan"], actions: [], providers: ["claude-code-cli"], maxConcurrentSessions: 1, mechanicalTransitions: [] });
    const w = world({ actions: 14 });
    const fakePorts = { ...w.ports };
    const pressFake = (card: string) => fakePorts.press(card);
    const afterOff: Array<{ state: string; receipt: boolean }> = [];
    // Production is the real policy row; only the press and the Off reach it, as in the timer (press activates, `--rowan-off` deactivates).
    w.ports.production = () => { const read = policy(); w.production = { ...w.production, desiredState: read.desiredState === "active" ? "active" : "inactive", revision: read.revision }; return { ...w.production }; };
    w.ports.press = (card) => {
      const pressed = pressFake(card);
      if (pressed.ok) withDatabase(workspace, (db) => activateProduction(db, { requestId: `press-${card}`, scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" }));
      return pressed;
    };
    w.ports.off = (slug) => {
      runProductionDeactivateCommand({ workspace, rowanOff: slug, reason: "scope complete" });
      afterOff.push({ state: policy().desiredState, receipt: withDatabase(workspace, (db) => findTransitionReceipt(db, `rowan-off-${slug}`)) !== undefined });
    };

    let state = emptySuccessorState();
    const first = step(w, state); state = first.state;
    expect(first.outcome).toMatchObject({ kind: "pressed" });
    expect(policy().desiredState).toBe("active");
    finishBatch(w);
    const second = step(w, state); state = second.state;
    expect(second.outcome).toMatchObject({ kind: "pressed", offIssued: true });
    expect(policy().desiredState).toBe("active");
    finishBatch(w);
    const third = step(w, state);
    expect(third.outcome).toMatchObject({ offIssued: true });

    expect(afterOff).toEqual([{ state: "inactive", receipt: true }, { state: "inactive", receipt: true }]);
    expect(policy().desiredState).toBe("inactive");
  });
});

describe("successor press: runs from the existing timer", () => {
  it("is a step of `production liveness-check --successor-press`, with no agent session, and is off without the flag", async () => {
    const workspace = path.join(tempDir("arcadia-successor-ws-"), "workspace");
    const { initWorkspace } = await import("../src/workspace/initWorkspace.js");
    initWorkspace(workspace);
    const w = world({ actions: 2 });
    const calls: string[] = [];
    const run = (successorPress: boolean) => runProductionLivenessTimerCommand(
      { workspace, successorPress },
      { successor: { ports: () => { calls.push("ports"); return w.ports; } } }
    );
    const off = await run(false).catch((error: unknown) => error);
    expect(calls).toEqual([]);
    const on = await run(true).catch((error: unknown) => error);
    expect(calls).toEqual(["ports"]);
    // The liveness and momentum checks may fail on a bare workspace; the step still ran and recorded its outcome.
    if (!(on instanceof Error)) expect((on as { data: { successor: { outcome: { kind: string } } } }).data.successor.outcome.kind).toBe("pressed");
    else expect(w.pressLog).toHaveLength(1);
    void off;
    expect(JSON.parse(readFileSync(path.join(workspace, ".arcadia", "successor-press.json"), "utf8")).pressed).toHaveLength(1);
  });
});

describe("successor press: a beat-gap sample right before the press (Issue #3360)", () => {
  const beat = (at: number, ageMs: number): WorkerBeatSample => ({ at, ageMs });

  it("mirrors P2's bounds: 25 s for one gap and 22 s for two in a row, in step with scripts/start-run.sh", () => {
    const executor = readFileSync(path.resolve(__dirname, "..", "scripts", "start-run.sh"), "utf8");
    expect(executor).toContain(`QUIET_HOST_MAX_GAP_MS=${HOST_QUIET_MAX_GAP_MS}`);
    expect(executor).toContain(`QUIET_HOST_PAIR_GAP_MS=${HOST_QUIET_PAIR_GAP_MS}`);
  });

  it("passes steady beats, and judges the open gap at the last read as P2 does", () => {
    expect(beatGapsNotQuiet(QUIET_BEATS)).toBeNull();
    expect(beatGapsNotQuiet([beat(0, 1_000), beat(20_000, 2_000)])).toBeNull();
    expect(beatGapsNotQuiet([beat(0, 1_000), beat(0, 26_000)])).toContain("a beat gap of 26 s");
  });

  it("fails a single gap over 25 s, two consecutive gaps over 22 s, and any unreadable or missing sample", () => {
    expect(beatGapsNotQuiet([beat(0, 0), beat(30_000, 1_000)])).toContain("a beat gap of 30 s");
    expect(beatGapsNotQuiet([beat(0, 0), beat(23_000, 0), beat(46_000, 1_000)])).toContain("two consecutive beat gaps above 22 s");
    expect(beatGapsNotQuiet([beat(0, 0), beat(23_000, 0), beat(27_000, 0), beat(50_000, 1_000)])).toBeNull();
    expect(beatGapsNotQuiet([beat(0, 0), { at: null, ageMs: null }])).toContain("could not be read at 1 of 2 samples");
    expect(beatGapsNotQuiet([])).toContain("not sampled");
  });

  it("skips HOST_NOT_QUIET before the press when load1 passes but the beat gaps would fail P2: the card is retired, nothing pressed, counted or ended", () => {
    const w = world({ actions: 3 });
    w.batch = { press: "x/y", kind: "clean-batch" };
    w.load1 = 4.2;
    w.beats = [beat(0, 0), beat(30_000, 1_000)];
    const result = step(w, emptySuccessorState());
    expect(result.outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect((result.outcome as { detail: string }).detail).toContain("a beat gap of 30 s");
    expect(w.minted).toHaveLength(1);
    expect(w.pressLog).toEqual([]);
    expect(w.pings).toEqual([]);
    expect(cardsInLibrary(w.library)).toEqual([]);
    expect(result.state.ended).toBeNull();
    w.beats = QUIET_BEATS;
    expect(step(w, result.state).outcome).toMatchObject({ kind: "pressed" });
  });

  it("does not sample the beat when an earlier check already skips (the load read is first and cheap)", () => {
    const w = world({ actions: 3 });
    w.load1 = 6.5;
    let sampled = 0;
    w.ports.workerBeatSample = () => { sampled += 1; return QUIET_BEATS; };
    expect(step(w, emptySuccessorState()).outcome).toMatchObject({ kind: "skipped", reason: "HOST_NOT_QUIET" });
    expect(sampled).toBe(0);
  });

  it("reads the beat the way P2 does, and samples it within the window", () => {
    const workspace = tempDir("arcadia-beat-");
    mkdirSync(path.join(workspace, ".arcadia"));
    expect(readWorkerBeat(workspace, 5_000)).toEqual({ at: null, ageMs: null });
    writeFileSync(path.join(workspace, ".arcadia", "worker-claude-usage-heartbeat.json"), JSON.stringify({ at: 1_000, binding: {} }));
    expect(readWorkerBeat(workspace, 5_000)).toEqual({ at: 1_000, ageMs: 4_000 });
    writeFileSync(path.join(workspace, ".arcadia", "worker-claude-usage-heartbeat.json"), "{");
    expect(readWorkerBeat(workspace, 5_000)).toEqual({ at: null, ageMs: null });
    const samples = sampleWorkerBeats(workspace, 40, 20);
    expect(samples.length).toBeGreaterThanOrEqual(2);
    expect(samples.length).toBeLessThanOrEqual(3);
  });
});
