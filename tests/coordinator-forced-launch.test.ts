import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_SESSION_MARKERS,
  FORCED_LAUNCH_OUTCOME_LOST_MS,
  claimForcedLaunch,
  forcedLaunchRecordPath,
  renderForcedLaunchLines,
  runCoordinatorForcedLaunchStep,
  timerSpendVerdict,
  type BudgetSources,
  type ForcedLaunchDependencies,
  type ForcedLaunchRecord,
  type TimerSpendVerdict
} from "../src/commands/coordinatorBudget.js";
import { runCoordinatorRenewCommand } from "../src/commands/coordinator.js";
import { renderProductionLivenessTimerSuccess, runProductionLivenessTimerCommand } from "../src/commands/productionMomentum.js";
import type { CapsuleSources } from "../src/coordinator/capsule.js";
import { COORDINATOR_ENV, currentCustodian, listGenerations, newestLaunching, seedCustodianGeneration } from "../src/coordinator/generations.js";
import {
  RELAY_LAUNCH_DECISION_ID,
  RELAY_LIMITS,
  claudeProjectSlug,
  readFirstUserMessage,
  readRelayDecision,
  renewCoordinator,
  type RelayDeps,
  type RelayRefusal,
  type RenewResult
} from "../src/coordinator/relay.js";
import { withDatabase } from "../src/db/connection.js";
import { listPendingOperatorPings } from "../src/ping/operatorPing.js";
import { IDLE_FRONT_ROW_SCHEMA, type IdleFrontRow } from "../src/production/idleFront.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

/**
 * Plan D Action `start-the-successor-at-the-forced-line` (#3233, Decision 0284 A, Decision 0191): the liveness
 * timer's forced-line step calls the relay once per custodian generation and pages every refused or failed launch.
 */

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

const PROJECT = "arcadia";
const SESSION = "55555555-5555-4555-8555-555555555555";
const MODEL = "claude-opus-5-5";
const CLEAR: TimerSpendVerdict = { provider: null, verdict: "clear", codes: [], unknown: [], since: "2026-11-29T20:59:00Z" };

/** A Claude Code transcript whose last main-chain turn counts `tokens` input tokens, as the relay counts occupancy. */
function transcript(sessionId: string, tokens: number): string {
  return [
    JSON.stringify({ type: "user", sessionId, isSidechain: false, message: { role: "user", content: "hello" } }),
    JSON.stringify({
      type: "assistant", sessionId, isSidechain: false, timestamp: new Date().toISOString(),
      message: { id: `msg_${tokens}`, model: MODEL, usage: { input_tokens: 4, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens - 1004, output_tokens: 300 } }
    })
  ].join("\n") + "\n";
}

interface Harness {
  ws: string;
  repo: string;
  claude: string;
  file: string;
  setTokens(tokens: number): void;
  renewCalls: Array<{ project: string; role: string; repoRoot: string | null; effort: string }>;
  launches: Array<{ name: string; args: string[] }>;
  killed: string[];
  relayPings: string[];
  host: Partial<Omit<RelayDeps, "ping">>;
  deps(extra?: Partial<ForcedLaunchDependencies>): ForcedLaunchDependencies;
  run(extra?: Partial<ForcedLaunchDependencies>): ReturnType<typeof runCoordinatorForcedLaunchStep>;
  pings(): ReturnType<typeof listPendingOperatorPings>;
}

const capsuleSources: CapsuleSources = {
  plan: () => ({ activePlan: null, currentAction: null, mainSha: "abc" }),
  production: () => ({ status: "inactive", revision: 0, epoch: 0, openEscalations: [], redAlerts: [] }),
  prs: () => [], sessions: () => [], decisions: () => ({ open: [], recentlyAnswered: [], pendingMerge: [] }),
  pings: () => ({ pending: [], recent: [] }), budget: () => null
};

function harness(options: { role?: string; provider?: string; tokens: number; deliver?: boolean[]; relayNow?: string; capturePath?: string | null }): Harness {
  const ws = temp("arcadia-forced-ws-");
  initWorkspace(ws);
  const repo = temp("arcadia-forced-repo-");
  const claude = temp("arcadia-forced-claude-");
  const relayProjects = temp("arcadia-forced-relay-projects-");
  const role = options.role ?? "rowan";
  const folder = path.join(claude, "-Users-someone-project");
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${SESSION}.jsonl`);
  writeFileSync(file, transcript(SESSION, options.tokens));
  withDatabase(ws, (db) => seedCustodianGeneration(db, ws, {
    project: PROJECT, role, provider: options.provider ?? "claude", model: MODEL, tier: "heavy", identity: "Claudia Atlas",
    nativeSessionId: SESSION, transcriptPath: file
  }));
  let clock = new Date(options.relayNow ?? "2026-11-29T21:00:00Z").getTime();
  let attempt = 0;
  let ids = 0;
  const h: Harness = {
    ws, repo, claude, file,
    setTokens: (tokens) => { writeFileSync(file, transcript(SESSION, tokens)); },
    renewCalls: [], launches: [], killed: [], relayPings: [],
    host: {
      tmux: {
        hasSession: () => false,
        launch(input) {
          h.launches.push({ name: input.name, args: input.args });
          if ((options.deliver ?? [true])[attempt++] ?? false) {
            const sessionId = input.args[input.args.indexOf("--session-id") + 1];
            const out = path.join(relayProjects, claudeProjectSlug(input.cwd), `${sessionId}.jsonl`);
            mkdirSync(path.dirname(out), { recursive: true });
            writeFileSync(out, `${JSON.stringify({ type: "user", isSidechain: false, message: { content: input.args.at(-1) } })}\n`);
          }
        },
        killSession: (name) => { h.killed.push(name); }
      },
      decision: () => ({ inForce: true, reason: "test decision" }),
      createWorktree: (_repo, directory) => { mkdirSync(directory, { recursive: true }); },
      firstUserMessage: readFirstUserMessage,
      claudeProjectsDirectory: relayProjects,
      sleep: (ms) => { clock += ms; },
      now: () => new Date(clock),
      newSessionId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
      sources: () => capsuleSources,
      startPressInProgress: () => ({ inProgress: false, detail: "none" }),
      folderTrust: () => ({ trusted: true, trustedFolder: "/trusted", detail: "test trust" })
    },
    deps(extra = {}) {
      return {
        env: {},
        sources: { claudeProjectsDir: claude, codexHome: null, claudeStatusLinePath: options.capturePath ?? null } satisfies BudgetSources,
        repoRoot: () => repo,
        spend: () => CLEAR,
        capacity: () => () => ({ admitted: true, reason: "ok" }),
        relayHost: h.host,
        renew: (db, workspace, input, relay) => {
          h.renewCalls.push({ project: input.project, role: input.role, repoRoot: input.repoRoot, effort: input.effort });
          return renewCoordinator(db, workspace, input, { ...relay, ping: (message) => { h.relayPings.push(message); relay.ping(message); } });
        },
        ...extra
      };
    },
    run: (extra) => runCoordinatorForcedLaunchStep({ workspace: ws, dashboardUrl: "http://arcadia.example.ts.net" }, h.deps(extra)),
    pings: () => withDatabase(ws, (db) => listPendingOperatorPings(db))
  };
  return h;
}

const record = (h: Harness, generation = 1): ForcedLaunchRecord => JSON.parse(readFileSync(forcedLaunchRecordPath(h.ws, PROJECT, "rowan", generation), "utf8")) as ForcedLaunchRecord;

describe("the forced line starts the successor once per generation", () => {
  it("a Claude rowan custodian at 320000 gets exactly one renewCoordinator call with the primary repository, role and project; a second run in the same generation calls nothing", () => {
    const h = harness({ tokens: 320_000 });
    const first = h.run();
    expect(h.renewCalls).toEqual([{ project: PROJECT, role: "rowan", repoRoot: h.repo, effort: "e3_deep" }]);
    expect(first.failures).toEqual([]);
    expect(first.entries).toMatchObject([{ role: "rowan", generation: 1, tokens: 320_000, action: "launched", outcome: "launched" }]);
    const generations = withDatabase(h.ws, (db) => listGenerations(db, PROJECT, "rowan"));
    expect(generations.map((row) => [row.generation, row.status])).toEqual([[1, "custodian"], [2, "launching"]]);
    expect(record(h)).toMatchObject({ outcome: "launched", successor: 2, tokens: 320_000, repoRoot: h.repo });
    // A launch is not paged: the acceptance watchdog follows it.
    expect(h.pings()).toEqual([]);

    const second = h.run();
    expect(h.renewCalls).toHaveLength(1);
    expect(second.entries).toEqual([]);
    expect(h.launches).toHaveLength(1);
  });

  it("the same custodian at 319999 is not launched", () => {
    const h = harness({ tokens: 319_999 });
    expect(h.run().entries).toEqual([]);
    expect(h.renewCalls).toEqual([]);
    expect(existsSync(forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1))).toBe(false);
  });

  it("a relay-hosted signal custodian is launched the same way, once", () => {
    const h = harness({ role: "signal", tokens: 320_000 });
    h.run();
    h.run();
    expect(h.renewCalls).toEqual([{ project: PROJECT, role: "signal", repoRoot: h.repo, effort: "e3_deep" }]);
    expect(withDatabase(h.ws, (db) => newestLaunching(db, PROJECT, "signal"))?.generation).toBe(2);
  });

  it("calls nothing for a codex custodian or for any role other than rowan and signal", () => {
    const codex = harness({ provider: "codex", tokens: 500_000 });
    expect(codex.run().entries).toEqual([]);
    expect(codex.renewCalls).toEqual([]);
    const builder = harness({ role: "builder", tokens: 500_000 });
    expect(builder.run().entries).toEqual([]);
    expect(builder.renewCalls).toEqual([]);
  });

  it("between 260000 and 319999 the custodian is paged as due by the budget step and nothing is launched", async () => {
    for (const tokens of [260_000, 300_000, 319_999]) {
      const h = harness({ tokens });
      const response = await runProductionLivenessTimerCommand(
        { workspace: h.ws },
        {
          liveness: { readProductionActive: () => false },
          momentum: { readRow: async () => closedRow() },
          budget: { sources: h.deps().sources, forcedLaunch: h.deps() }
        }
      );
      expect(h.renewCalls).toEqual([]);
      expect(response.data.forcedLaunch).toEqual({ entries: [], failures: [] });
      const pings = h.pings();
      expect(pings).toHaveLength(1);
      expect(pings[0]?.message).toMatch(/^👆👆 HANDOFF DUE: rowan g1 custodian \(arcadia\)/);
    }
  });

  it("runs on the liveness timer after the budget step, which still pages its OVERDUE line", async () => {
    const h = harness({ tokens: 320_000 });
    const response = await runProductionLivenessTimerCommand(
      { workspace: h.ws },
      { liveness: { readProductionActive: () => false }, momentum: { readRow: async () => closedRow() }, budget: { sources: h.deps().sources, forcedLaunch: h.deps() } }
    );
    expect(h.renewCalls).toHaveLength(1);
    expect(response.data.forcedLaunch?.entries).toMatchObject([{ action: "launched", generation: 1 }]);
    expect(renderProductionLivenessTimerSuccess(response).some((line) => /forced launch rowan generation 1 \(arcadia\): launched\. generation 2 launched/.test(line))).toBe(true);
    expect(h.pings().map((ping) => ping.message)).toEqual([expect.stringMatching(/^👆👆👆 HANDOFF OVERDUE: rowan g1 custodian/)]);
  });

  it("skips the budget step and the forced launch when generation-handoff is parked (ARCADIA_PARK)", async () => {
    const h = harness({ tokens: 320_000 });
    const response = await runProductionLivenessTimerCommand(
      { workspace: h.ws },
      { liveness: { readProductionActive: () => false }, momentum: { readRow: async () => closedRow() }, budget: { sources: h.deps().sources, forcedLaunch: h.deps() }, env: { ARCADIA_PARK: "generation-handoff" } }
    );
    expect(h.renewCalls).toEqual([]);
    expect(response.data.forcedLaunch).toBeNull();
    expect(response.data.coordinatorBudget).toBeNull();
    expect(response.data.predecessorStop).toBeNull();
    expect(h.pings()).toEqual([]);
  });

  it("a test process that injects no forced-launch seam never runs the step", async () => {
    const h = harness({ tokens: 320_000 });
    const response = await runProductionLivenessTimerCommand(
      { workspace: h.ws },
      { liveness: { readProductionActive: () => false }, momentum: { readRow: async () => closedRow() }, budget: { sources: h.deps().sources } }
    );
    expect(response.data.forcedLaunch).toBeNull();
    expect(withDatabase(h.ws, (db) => listGenerations(db, PROJECT, "rowan"))).toHaveLength(1);
  });

  it("waits, without a call or a claim, while another launch of the role is still fresh", () => {
    const h = harness({ tokens: 330_000 });
    // A launch started by hand (coordinator renew) a moment ago.
    const manual = withDatabase(h.ws, (db) => renewCoordinator(db, h.ws, { project: PROJECT, role: "rowan", repoRoot: h.repo, effort: "e3_deep" }, { ...(h.host as RelayDeps), ping: () => {}, signIn: () => null, capacity: () => ({ admitted: true, reason: "ok" }) }));
    expect(manual.outcome).toBe("launched");
    // The timer runs a minute after that launch was claimed (the harness relay clock starts at 21:00Z).
    const result = h.run({ now: () => Date.parse("2026-11-29T21:02:00Z") });
    expect(h.renewCalls).toEqual([]);
    expect(result.entries).toMatchObject([{ action: "launch_pending" }]);
    expect(renderForcedLaunchLines(result)).toEqual([]);
    expect(existsSync(forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1))).toBe(false);
  });
});

const REFUSALS: RelayRefusal[] = [
  "decision_pending", "decision_not_in_force", "role_not_allowed", "no_custodian", "provider_unsupported", "renewal_limit",
  "sign_in", "spend", "capacity", "launch_in_progress", "repository_unresolved", "start_in_progress", "folder_untrusted"
];

describe("every refused or failed launch pages once per generation", () => {
  for (const reason of REFUSALS) {
    it(`pages once for a ${reason} refusal, naming the role, generation, reason and token count`, () => {
      const h = harness({ tokens: 321_500 });
      const stub = (): RenewResult => ({ outcome: "refused", reason, detail: `stub detail for ${reason}` });
      const first = h.run({ renew: () => { h.renewCalls.push({ project: PROJECT, role: "rowan", repoRoot: h.repo, effort: "e3_deep" }); return stub(); } });
      expect(first.entries).toMatchObject([{ action: "paged", outcome: "refused", reason }]);
      expect(first.entries[0]?.pingId).toMatch(/^ping_/);
      const pings = h.pings();
      expect(pings).toHaveLength(1);
      expect(pings[0]?.kind).toBe("attention");
      expect(pings[0]?.message).toMatch(/^👆👆👆 FORCED LAUNCH REFUSED: rowan g1 \(arcadia\) at 321,500 input tokens \(forced line 320,000\);/);
      expect(pings[0]?.message).toContain(`relay refused, reason ${reason}.`);
      expect(pings[0]?.message).toContain(`stub detail for ${reason}`);
      expect(pings[0]?.message).toContain("Predecessor keeps custody, not stopped.");
      expect(pings[0]?.message).toContain(`--repo ${h.repo}`);
      expect(pings[0]?.message).toContain("[forced-launch arcadia/rowan/g1]");
      expect(pings[0]?.message.length).toBeLessThanOrEqual(500);
      expect(record(h)).toMatchObject({ outcome: "refused", reason, page: { pingId: pings[0]?.id } });
      // The same generation: no second call, no second page.
      h.run({ renew: () => { throw new Error("must not be called"); } });
      expect(h.renewCalls).toHaveLength(1);
      expect(h.pings()).toHaveLength(1);
    });
  }

  it("pages once for a failed launch (both attempts undelivered), in place of the relay's own ping", () => {
    const h = harness({ tokens: 320_000, deliver: [false, false] });
    const result = h.run();
    expect(h.launches).toHaveLength(2); // Decision 0191's 2 attempts per renewal
    expect(h.killed).toEqual(["arcadia-coord-rowan-g2", "arcadia-coord-rowan-g3"]); // only its own failed sessions
    expect(h.relayPings).toHaveLength(1); // the relay pinged; the step collected it rather than queueing it
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "failed", reason: "failed" }]);
    const pings = h.pings();
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^👆👆👆 FORCED LAUNCH FAILED: rowan g1 \(arcadia\) at 320,000 input tokens.*launch failed, reason failed\./);
    expect(record(h).relayPings).toEqual(h.relayPings);
    h.run();
    expect(h.renewCalls).toHaveLength(1);
    expect(h.pings()).toHaveLength(1);
  });

  it("pages once when the launch raises, and never throws out of the step", () => {
    const h = harness({ tokens: 320_000 });
    const result = h.run({ renew: () => { throw new Error("database is locked"); } });
    expect(result.failures).toEqual([]);
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "error", reason: "error" }]);
    expect(h.pings()[0]?.message).toMatch(/^👆👆👆 FORCED LAUNCH ERROR: .*database is locked/);
  });

  it("repository_unresolved through the default primary-checkout lookup pages once", () => {
    const h = harness({ tokens: 320_000 });
    const deps = h.deps();
    delete deps.repoRoot;
    runCoordinatorForcedLaunchStep({ workspace: h.ws }, deps);
    expect(h.renewCalls).toEqual([{ project: PROJECT, role: "rowan", repoRoot: null, effort: "e3_deep" }]);
    expect(h.relayPings).toHaveLength(1);
    const pings = h.pings();
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toContain("reason repository_unresolved.");
    expect(pings[0]?.message).toContain("--repo <primary checkout>");
  });

  it("retries a page that could not be queued, without a second launch", () => {
    const h = harness({ tokens: 320_000 });
    const refused = (): RenewResult => ({ outcome: "refused", reason: "capacity", detail: "cap" });
    const first = h.run({ renew: refused, queuePing: () => { throw new Error("hourly cap"); } });
    expect(first.failures.join(" ")).toMatch(/was not queued and will be retried/);
    expect(h.pings()).toEqual([]);
    h.run({ renew: () => { throw new Error("must not be called"); } });
    expect(h.pings()).toHaveLength(1);
    h.run({ renew: () => { throw new Error("must not be called"); } });
    expect(h.pings()).toHaveLength(1);
  });

  it("pages once when a claimed launch never recorded an outcome", () => {
    const h = harness({ tokens: 320_000 });
    const file = forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1);
    mkdirSync(path.dirname(file), { recursive: true });
    const claimedAt = new Date(Date.now() - FORCED_LAUNCH_OUTCOME_LOST_MS - 1_000).toISOString();
    writeFileSync(file, JSON.stringify({ schema: "arcadia-coordinator-forced-launch-v1", project: PROJECT, role: "rowan", generation: 1, claimedAt, tokens: 320_000, window: 1_000_000, level: "forced", capturePath: null, captureAgeMs: null, repoRoot: h.repo, outcome: null, reason: null, detail: null, successor: null, relayPings: [], page: null, pageError: null, ceiling: null }));
    h.run({ renew: () => { throw new Error("must not be called"); } });
    expect(h.pings()).toHaveLength(1);
    expect(h.pings()[0]?.message).toContain("reason outcome_unrecorded.");
    h.run({ renew: () => { throw new Error("must not be called"); } });
    expect(h.pings()).toHaveLength(1);
  });
});

describe("a stale status-line capture is paged with its age and file; nothing is probed or refreshed", () => {
  it("reads the capture age before the call, pages a capacity refusal with it, and makes no usage, sign-in or credential call", () => {
    const bin = temp("arcadia-forced-bin-");
    const marks = temp("arcadia-forced-marks-");
    // Any sign-in probe, keychain read or other provider's usage read would run one of these and leave a mark.
    for (const tool of ["claude", "security", "codex", "curl"]) {
      const script = path.join(bin, tool);
      writeFileSync(script, `#!/bin/sh\necho "$0 $*" >> ${JSON.stringify(path.join(marks, tool))}\nexit 1\n`);
      chmodSync(script, 0o755);
    }
    vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
    const capture = path.join(temp("arcadia-forced-capture-"), "claude-code.json");
    const capturedAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const body = `${JSON.stringify({ arcadia_captured_at: capturedAt, rate_limits: { five_hour: { used_percentage: 10, resets_at: Math.floor(Date.now() / 1000) + 3 * 3600 }, seven_day: { used_percentage: 20, resets_at: Math.floor(Date.now() / 1000) + 3 * 86_400 } } })}\n`;
    writeFileSync(capture, body);
    const before = statSync(capture).mtimeMs;
    vi.stubEnv("ARCADIA_CLAUDE_USAGE_PATH", capture);
    const h = harness({ tokens: 330_000, capturePath: capture });
    let ageAtCall: number | null = null;
    const deps = h.deps({
      renew: (db, workspace, input, relay) => {
        // The claim, with the capture age, is on disk before the relay runs.
        ageAtCall = record(h).captureAgeMs;
        h.renewCalls.push({ project: input.project, role: input.role, repoRoot: input.repoRoot, effort: input.effort });
        return renewCoordinator(db, workspace, input, relay);
      }
    });
    // The real capacity and spend-from-timer gates, and the default sign-in stand-in.
    delete deps.capacity;
    const result = runCoordinatorForcedLaunchStep({ workspace: h.ws }, deps);
    expect(ageAtCall).toBeGreaterThanOrEqual(20 * 60_000);
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "refused", reason: "capacity" }]);
    const message = h.pings()[0]?.message ?? "";
    expect(message).toContain(`Status-line capture ${capture} is 20 min old (limit 15 min); nothing refreshed it.`);
    expect(message).toContain("relay refused, reason capacity.");
    // The relay's own capacity gate refused on the stale observation.
    expect(record(h).detail).toMatch(/past the 15-minute freshness limit for unattended admission/);
    expect(h.pings()).toHaveLength(1);
    // Nothing probed, read a credential or read another provider's usage, and the capture is untouched.
    for (const tool of ["claude", "security", "codex", "curl"]) expect(existsSync(path.join(marks, tool))).toBe(false);
    expect(readFileSync(capture, "utf8")).toBe(body);
    expect(statSync(capture).mtimeMs).toBe(before);
  });

  it("the spend gate reads the liveness timer's own recorded verdict: risk, unknown and stale refuse; a fresh clear passes", () => {
    const ws = temp("arcadia-forced-spend-");
    const now = new Date("2026-11-29T21:00:00Z");
    const state = (value: Record<string, unknown>) => {
      mkdirSync(path.join(ws, ".arcadia"), { recursive: true });
      writeFileSync(path.join(ws, ".arcadia", "production-liveness.json"), JSON.stringify({ schema: "arcadia-production-liveness-v1", ...value }));
    };
    expect(timerSpendVerdict(ws, now)).toMatchObject({ verdict: "unknown" });
    state({ spend: { alertedAt: "2026-11-10T06:09:43.178Z", pingId: "ping_x", codes: ["paid_model_route"] }, spendUnknownSince: null, spendCheckedAt: "2026-11-29T20:59:00Z" });
    expect(timerSpendVerdict(ws, now)).toEqual({ provider: null, verdict: "risk", codes: ["paid_model_route"], unknown: [], since: "2026-11-10T06:09:43.178Z" });
    state({ spend: null, spendUnknownSince: "2026-11-29T20:00:00Z", spendCheckedAt: "2026-11-29T20:59:00Z" });
    expect(timerSpendVerdict(ws, now)).toMatchObject({ verdict: "unknown", since: "2026-11-29T20:00:00Z" });
    state({ spend: null, spendUnknownSince: null, spendCheckedAt: "2026-11-29T20:20:00Z" });
    expect(timerSpendVerdict(ws, now)).toMatchObject({ verdict: "unknown", unknown: ["liveness_timer_spend:not_checked_recently"], since: "2026-11-29T20:20:00Z" });
    state({ spend: null, spendUnknownSince: null, spendCheckedAt: "2026-11-29T20:50:00Z" });
    expect(timerSpendVerdict(ws, now)).toEqual({ provider: null, verdict: "clear", codes: [], unknown: [], since: "2026-11-29T20:50:00Z" });
  });

  it("a spend risk recorded by the timer refuses the launch through the relay's own spend gate, and pages once, saying it covers all providers and since when", () => {
    const h = harness({ tokens: 320_000 });
    const result = h.run({ spend: () => ({ provider: null, verdict: "risk", codes: ["paid_model_route"], unknown: [], since: "2026-11-10T06:09:43.178Z" }) });
    expect(h.launches).toEqual([]);
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "refused", reason: "spend" }]);
    const message = h.pings()[0]?.message ?? "";
    expect(message).toContain("relay refused, reason spend.");
    expect(message).toContain("Spend: the liveness timer's check covers all providers; it reads risk (paid_model_route) in an episode open since 2026-11-10T06:09:43.178Z.");
    // The relay's own wording ("the spend check for this provider") does not reach the page.
    expect(message).not.toContain("for this provider");
    expect(message.length).toBeLessThanOrEqual(500);
    expect(record(h).spend).toEqual({ verdict: "risk", codes: ["paid_model_route"], since: "2026-11-10T06:09:43.178Z" });
    expect(h.pings()).toHaveLength(1);
  });

  it("an unknown spend verdict pages with the time it became unknown", () => {
    const h = harness({ tokens: 320_000 });
    h.run({ spend: () => ({ provider: null, verdict: "unknown", codes: [], unknown: ["liveness_timer_spend:unknown"], since: "2026-11-29T20:00:00Z" }) });
    expect(h.pings()[0]?.message).toContain("Spend: the liveness timer's check covers all providers; it reads unknown since 2026-11-29T20:00:00Z.");
  });
});

describe("the timer path, the custody guard and the host-timer limit", () => {
  it("calls the real renewCoordinator by default: the generations table records the launch", () => {
    const h = harness({ tokens: 320_000 });
    const deps = h.deps();
    delete deps.renew;
    runCoordinatorForcedLaunchStep({ workspace: h.ws }, deps);
    expect(withDatabase(h.ws, (db) => newestLaunching(db, PROJECT, "rowan"))).toMatchObject({ generation: 2, relayLaunched: true });
  });

  it("launches only for the registered custodian, never for a titled session that is not the custodian", () => {
    const h = harness({ tokens: 100_000 });
    const other = "66666666-6666-4666-8666-666666666666";
    writeFileSync(path.join(h.claude, "-Users-someone-project", `${other}.jsonl`), `${transcript(other, 390_000)}${JSON.stringify({ type: "custom-title", customTitle: "🚦 Rowan 99", sessionId: other })}\n`);
    expect(h.run().entries).toEqual([]);
    expect(h.renewCalls).toEqual([]);
  });

  it("launches nothing outside the host timer: any agent session marker in the environment holds it, with no claim", () => {
    for (const marker of AGENT_SESSION_MARKERS) {
      const h = harness({ tokens: 320_000 });
      const result = h.run({ env: { [marker]: "1" } });
      expect(h.renewCalls).toEqual([]);
      expect(result.entries).toMatchObject([{ action: "not_host_timer" }]);
      expect(existsSync(forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1))).toBe(false);
      // The host timer's own run then launches it.
      h.run();
      expect(h.renewCalls).toHaveLength(1);
    }
    expect(AGENT_SESSION_MARKERS).toEqual(expect.arrayContaining(["CLAUDECODE", "CODEX_SANDBOX", "OPENCODE_SESSION_ID", COORDINATOR_ENV.role, COORDINATOR_ENV.token]));
  });

  it("an OpenCode session's marker holds the launch", () => {
    const h = harness({ tokens: 320_000 });
    expect(h.run({ env: { OPENCODE_SESSION_ID: "ses_123" } }).entries).toMatchObject([{ action: "not_host_timer", detail: expect.stringContaining("OPENCODE_SESSION_ID is set") }]);
    expect(h.renewCalls).toEqual([]);
  });

  it("the exclusive-create claim refuses a record that already exists and leaves it untouched", () => {
    const h = harness({ tokens: 320_000 });
    const file = forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1);
    const claim = { schema: "arcadia-coordinator-forced-launch-v1", project: PROJECT, role: "rowan", generation: 1, claimedAt: "2026-11-29T21:00:00.000Z", tokens: 320_000, window: 1_000_000, level: "forced", capturePath: null, captureAgeMs: null, repoRoot: null, outcome: null, reason: null, detail: null, successor: null, relayPings: [], page: null, pageError: null, ceiling: null } as ForcedLaunchRecord;
    expect(claimForcedLaunch(file, claim)).toBe(true);
    const first = readFileSync(file, "utf8");
    expect(claimForcedLaunch(file, { ...claim, claimedAt: "2026-11-29T21:05:00.000Z" })).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(first);
  });

  it("a claim made by a concurrent run between this run's read and its claim wins: this run calls nothing", () => {
    const h = harness({ tokens: 320_000 });
    const file = forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1);
    const concurrent = JSON.stringify({ schema: "arcadia-coordinator-forced-launch-v1", project: PROJECT, role: "rowan", generation: 1, claimedAt: new Date().toISOString(), tokens: 320_000, window: 1_000_000, level: "forced", capturePath: null, captureAgeMs: null, repoRoot: h.repo, outcome: null, reason: null, detail: null, successor: null, relayPings: [], page: null, pageError: null, ceiling: null });
    // The environment is read after this run found no record and before it claims: another run claims there.
    let written = false;
    const env: NodeJS.ProcessEnv = new Proxy({}, {
      get() {
        if (!written) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, concurrent); written = true; }
        return undefined;
      }
    });
    expect(h.run({ env }).entries).toEqual([]);
    expect(written).toBe(true);
    expect(h.renewCalls).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(concurrent);
  });

  it("re-reads the custodian from the generations table just before the call: one that changed since it was measured is not launched", () => {
    for (const change of ["UPDATE coordinator_generations SET status = 'handed_off' WHERE generation = 1", "UPDATE coordinator_generations SET provider = 'codex' WHERE generation = 1"]) {
      const h = harness({ tokens: 320_000 });
      // Between the registry read that measured it and the call, custody moves (or the row changes provider).
      let changed = false;
      const env: NodeJS.ProcessEnv = new Proxy({}, {
        get() {
          if (!changed) { withDatabase(h.ws, (db) => db.prepare(change).run()); changed = true; }
          return undefined;
        }
      });
      expect(h.run({ env }).entries).toEqual([]);
      expect(changed).toBe(true);
      expect(h.renewCalls).toEqual([]);
      expect(existsSync(forcedLaunchRecordPath(h.ws, PROJECT, "rowan", 1))).toBe(false);
    }
  });

  it("leaves the custody guard as it was: its source is pinned, and the CLI's renew refuses a Signal session, a non-custodian Rowan and an undeclared caller with today's text", () => {
    const source = readFileSync(path.join(import.meta.dirname, "..", "src", "coordinator", "generations.ts"), "utf8");
    const guard = source.slice(source.indexOf("export function assertCoordinatorCustody("), source.indexOf("\n}\n", source.indexOf("export function assertCoordinatorCustody(")) + 3);
    expect(createHash("sha256").update(guard).digest("hex")).toBe(GUARD_SHA256);
    const h = harness({ tokens: 320_000 });
    const held = `rowan custody for arcadia is held by generation 1 (session ${SESSION})`;
    const renew = (env: NodeJS.ProcessEnv) => () => runCoordinatorRenewCommand({ workspace: h.ws, project: PROJECT, role: "rowan", repo: h.repo, env, deps: { ...(h.host as RelayDeps), ping: () => {}, signIn: () => null, capacity: () => ({ admitted: true, reason: "ok" }) } });
    expect(renew({ [COORDINATOR_ENV.role]: "signal", [COORDINATOR_ENV.generation]: "3", [COORDINATOR_ENV.token]: "t" }))
      .toThrow("Coordinator custody refused for renew: this caller (signal generation 3) holds no matching custody token; no generation of signal holds custody. Stand down: the custodian runs this.");
    expect(renew({ [COORDINATOR_ENV.role]: "rowan", [COORDINATOR_ENV.generation]: "1", [COORDINATOR_ENV.token]: "not-the-token" }))
      .toThrow(`Coordinator custody refused for renew: this caller (rowan generation 1) holds no matching custody token; ${held}. Stand down: the custodian runs this.`);
    expect(renew({ [COORDINATOR_ENV.role]: "rowan" }))
      .toThrow(`Coordinator custody refused for renew: this caller (rowan generation unset) holds no matching custody token; ${held}. Stand down: the custodian runs this.`);
    expect(withDatabase(h.ws, (db) => listGenerations(db, PROJECT, "rowan"))).toHaveLength(1);
  });
});

/** sha256 of `assertCoordinatorCustody` at base 1565c02cf; this Action admits no change to it (#3233). */
const GUARD_SHA256 = "6f98294207e4deb62886b75e45b8f4a5c1795ce9140441f111ed55a034f4d0cb";

describe("the predecessor keeps custody; the ceiling pages once; Decision 0191's gates hold through the timer path", () => {
  it("never stops or kills the predecessor at the forced line, and it keeps custody until accept", () => {
    const h = harness({ tokens: 320_000 });
    h.run();
    expect(h.killed).toEqual([]);
    expect(withDatabase(h.ws, (db) => currentCustodian(db, PROJECT, "rowan"))).toMatchObject({ generation: 1, status: "custodian", nativeSessionId: SESSION });
    for (const launch of h.launches) expect(launch.name).not.toBe("arcadia-coord-rowan-g1");
  });

  it("a launch refused at or past 400000 sends one distinct ceiling page saying the predecessor still holds custody", () => {
    const h = harness({ tokens: 400_000 });
    h.run({ renew: () => ({ outcome: "refused", reason: "capacity", detail: "cap" }) });
    h.run();
    const pings = h.pings();
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^🚨🚨🚨 CEILING: rowan g1 \(arcadia\) at 400,000 input tokens \(ceiling 400,000\); relay refused, reason capacity: the predecessor still holds custody, no successor is running\./);
    expect(pings[0]?.message).toContain("[forced-launch-ceiling arcadia/rowan/g1]");
  });

  it("a launch refused at the forced line pages once, and once more, distinctly, when the custodian later passes the ceiling", () => {
    const h = harness({ tokens: 330_000 });
    h.run({ renew: () => ({ outcome: "refused", reason: "start_in_progress", detail: "press" }) });
    h.setTokens(410_000);
    h.run({ renew: () => { throw new Error("must not be called"); } });
    h.run({ renew: () => { throw new Error("must not be called"); } });
    const messages = h.pings().map((ping) => ping.message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(/^👆👆👆 FORCED LAUNCH REFUSED: rowan g1 \(arcadia\) at 330,000/);
    expect(messages[1]).toMatch(/^🚨🚨🚨 CEILING: rowan g1 \(arcadia\) at 410,000 input tokens.*relay refused, reason start_in_progress: the predecessor still holds custody/);
  });

  it("a failed launch past the ceiling pages the ceiling once, through the real relay", () => {
    const h = harness({ tokens: 450_000, deliver: [false, false] });
    h.run();
    h.run();
    const pings = h.pings();
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^🚨🚨🚨 CEILING: .*launch failed, reason failed: the predecessor still holds custody/);
  });

  it("Decision 0191's expiry (RELAY_LIMITS.expiryDays): before it the timer launches; after it the step pages decision_not_in_force and never errors", () => {
    const stem = RELAY_LAUNCH_DECISION_ID as string;
    const onMain = `---\nid: "0191"\nslug: ${stem.slice(5)}\nstatus: approved\nanswer: "A. Yes, pinned: the relay launches successor coordinators without an operator step"\ndecided: 2026-11-07\n---\n`;
    const decision = (_repo: string, now: Date) => readRelayDecision(_repo, now, stem, () => onMain);
    // Derived from the constant, not a literal day count: the limit has changed before (30 to 90, Decision 0246 A, PR #3248).
    const atDay = (days: number): string => new Date(Date.parse("2026-11-07T12:00:00Z") + days * 24 * 60 * 60 * 1000).toISOString();
    const before = harness({ tokens: 320_000, relayNow: atDay(RELAY_LIMITS.expiryDays - 1) });
    before.host.decision = decision;
    expect(before.run().entries).toMatchObject([{ action: "launched" }]);

    const after = harness({ tokens: 320_000, relayNow: atDay(RELAY_LIMITS.expiryDays + 1) });
    after.host.decision = decision;
    const result = after.run();
    expect(result.failures).toEqual([]);
    expect(after.launches).toEqual([]);
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "refused", reason: "decision_not_in_force" }]);
    expect(after.pings()[0]?.message).toMatch(new RegExp(`relay refused, reason decision_not_in_force\\..*\\(decided 2026-11-07\\) expired after ${RELAY_LIMITS.expiryDays} days\\.`));
    after.run();
    expect(after.pings()).toHaveLength(1);
  });

  it("6 renewals a day: a role at its daily attempt limit is refused renewal_limit and paged once", () => {
    const h = harness({ tokens: 320_000, deliver: Array.from({ length: 12 }, () => false) });
    for (let index = 0; index < 6; index += 1) {
      const result = withDatabase(h.ws, (db) => renewCoordinator(db, h.ws, { project: PROJECT, role: "rowan", repoRoot: h.repo, effort: "e3_deep" }, { ...(h.host as RelayDeps), ping: () => {}, signIn: () => null, capacity: () => ({ admitted: true, reason: "ok" }) }));
      expect(result.outcome).toBe("failed");
    }
    const result = h.run();
    expect(result.entries).toMatchObject([{ action: "paged", outcome: "refused", reason: "renewal_limit" }]);
    expect(h.pings()).toHaveLength(1);
  });

  it("the START-press hold and the folder-trust check refuse through the timer path, each paged once", () => {
    const press = harness({ tokens: 320_000 });
    press.host.startPressInProgress = () => ({ inProgress: true, detail: "card/press running" });
    expect(press.run().entries).toMatchObject([{ outcome: "refused", reason: "start_in_progress" }]);
    expect(press.launches).toEqual([]);
    expect(press.pings()).toHaveLength(1);

    const trust = harness({ tokens: 320_000 });
    trust.host.folderTrust = () => ({ trusted: false, trustedFolder: null, detail: "not trusted" });
    expect(trust.run().entries).toMatchObject([{ outcome: "refused", reason: "folder_untrusted" }]);
    expect(trust.launches).toEqual([]);
    expect(trust.relayPings).toHaveLength(1);
    expect(trust.pings()).toHaveLength(1);
  });
});

function closedRow(): IdleFrontRow {
  return {
    schema: IDLE_FRONT_ROW_SCHEMA,
    ts: new Date().toISOString(),
    critical_path: { state: "idle", label: "Inactive · Idle", desired_state: "inactive", revision: 106, epoch: 58, live_admissions: 0 },
    blocker_class: "no_ready_work",
    blocked_since: null,
    detected_at: null,
    route_at: null,
    tap_ready: null,
    ready_actions: 0,
    blockers: [],
    idle_minutes: 0,
    idle_minutes_by_cause: { detection_lag: 0, no_route: 0, waiting_on_operator: 0, no_ready_work: 0 },
    armed_wakes: [],
    no_armed_wake: true,
    missing_wakes: [],
    notes: []
  } as IdleFrontRow;
}
