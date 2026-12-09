import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withDatabase } from "../src/db/connection.js";
import { listPendingOperatorPings } from "../src/ping/operatorPing.js";
import { IDLE_FRONT_ROW_SCHEMA, type IdleFrontRow } from "../src/production/idleFront.js";
import {
  budgetLine,
  budgetPingMessage,
  coordinatorRoleOfTitle,
  levelOf,
  nextStepFor,
  readClaudeTranscript,
  readCodexRollout,
  type CoordinatorBudgetMarker,
  type Occupancy
} from "../src/coordinators/budget.js";
import {
  defaultBudgetSources,
  markerPath,
  renderCoordinatorBudgetSuccess,
  runCoordinatorBudgetCheck,
  runCoordinatorBudgetCommand,
  type BudgetSources
} from "../src/commands/coordinatorBudget.js";
import { renderProductionLivenessTimerSuccess, runProductionLivenessTimerCommand } from "../src/commands/productionMomentum.js";
import { seedCustodianGeneration } from "../src/coordinator/generations.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function workspace(): string {
  const root = temp("arcadia-budget-ws-");
  initWorkspace(root);
  mkdirSync(path.join(root, ".arcadia"), { recursive: true });
  return root;
}

const SIGNAL = "11111111-1111-4111-8111-111111111111";
const ROWAN = "22222222-2222-4222-8222-222222222222";
const HELPER = "33333333-3333-4333-8333-333333333333";
const WINDOW = 1_000_000;

interface Turn {
  tokens?: number;
  model?: string;
  sidechain?: boolean;
  id?: string;
  compact?: { pre: number; post: number; at: string };
}

/** A Claude Code transcript in the shape observed on 2026-11-07: title, usage and compaction lines among others. */
function claudeTranscript(sessionId: string, title: string | null, turns: Turn[]): string {
  const lines: string[] = [JSON.stringify({ type: "user", sessionId, isSidechain: false, message: { role: "user", content: "hello" } })];
  turns.forEach((turn, index) => {
    if (turn.compact) {
      lines.push(JSON.stringify({ type: "system", subtype: "compact_boundary", sessionId, isSidechain: false, timestamp: turn.compact.at, compactMetadata: { trigger: "manual", preTokens: turn.compact.pre, postTokens: turn.compact.post } }));
      return;
    }
    const tokens = turn.tokens ?? 0;
    lines.push(JSON.stringify({
      type: "assistant",
      sessionId,
      isSidechain: turn.sidechain ?? false,
      timestamp: `2026-11-07T20:${String(index).padStart(2, "0")}:00.000Z`,
      message: { id: turn.id ?? `msg_${index}`, model: turn.model ?? "claude-opus-5-5", usage: { input_tokens: 4, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens - 1004, output_tokens: 300 } }
    }));
    if (title) lines.push(JSON.stringify({ type: "custom-title", customTitle: title, sessionId }));
  });
  if (title && turns.length === 0) lines.push(JSON.stringify({ type: "custom-title", customTitle: title, sessionId }));
  return `${lines.join("\n")}\n`;
}

function claudeHome(): string {
  return temp("arcadia-budget-claude-");
}

function writeClaude(home: string, sessionId: string, title: string | null, turns: Turn[], ageMinutes = 1): string {
  const directory = path.join(home, "-Users-someone-project");
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${sessionId}.jsonl`);
  writeFileSync(file, claudeTranscript(sessionId, title, turns));
  const when = new Date(Date.now() - ageMinutes * 60_000);
  utimesSync(file, when, when);
  return file;
}

const sources = (claude: string | null, codex: string | null = null): BudgetSources => ({ claudeProjectsDir: claude, codexHome: codex, claudeStatusLinePath: null });
const pending = (root: string) => withDatabase(root, (db) => listPendingOperatorPings(db));

function check(root: string, src: BudgetSources, nowMs = Date.now()) {
  return runCoordinatorBudgetCheck({ workspace: root, dashboardUrl: "http://arcadia.example.ts.net" }, { now: () => nowMs, sources: src });
}

function marker(root: string, sessionId: string, agent: "claude" | "codex" = "claude"): CoordinatorBudgetMarker {
  return JSON.parse(readFileSync(markerPath(root, agent, sessionId), "utf8")) as CoordinatorBudgetMarker;
}

describe("coordinator titles are the registration", () => {
  it("knows ⭐ Signal and 🚦 Rowan, and nothing else", () => {
    expect(coordinatorRoleOfTitle("⭐ Signal 3: batch 2 running")).toBe("signal");
    expect(coordinatorRoleOfTitle("  🚦 Rowan: pressing")).toBe("rowan");
    expect(coordinatorRoleOfTitle("↳ Ellis: budget pings")).toBeNull();
    expect(coordinatorRoleOfTitle("Signal ⭐")).toBeNull();
    expect(coordinatorRoleOfTitle(null)).toBeNull();
  });
});

describe("reading occupancy from the host's own files", () => {
  it("takes the last main-chain usage as input + cache_creation + cache_read over the registered window", () => {
    const read = readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal 3", [{ tokens: 150_000 }, { tokens: 900_000, sidechain: true }, { tokens: 213_972 }]));
    expect(read.title).toBe("⭐ Signal 3");
    expect(read.sessionId).toBe(SIGNAL);
    expect(read.occupancy).toMatchObject({ kind: "measured", tokens: 213_972, window: WINDOW });
    expect(levelOf(read.occupancy)).toBe("prepare");
  });

  it("starts a new episode at a compaction and uses postTokens until a turn follows", () => {
    const at = "2026-11-07T17:47:56.544Z";
    const justCompacted = readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal", [{ tokens: 950_000 }, { compact: { pre: 977_536, post: 19_697, at } }]));
    expect(justCompacted.episodeStart).toBe(at);
    expect(justCompacted.occupancy).toMatchObject({ kind: "measured", tokens: 19_697, tokensSource: "transcript compact_boundary.postTokens" });
    const later = readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal", [{ tokens: 950_000 }, { compact: { pre: 977_536, post: 19_697, at } }, { tokens: 120_000 }]));
    expect(later.occupancy).toMatchObject({ kind: "measured", tokens: 120_000 });
    expect(later.turns).toBe(1);
  });

  it("is unmeasured, never guessed, without a registered window, with a window below an observed compaction, or with no usage", () => {
    const unknown = readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal", [{ tokens: 100_000, model: "claude-haiku-9" }]));
    expect(unknown.occupancy).toEqual({ kind: "unmeasured", reason: "no registered context window for model claude-haiku-9" });
    const tooSmall = readClaudeTranscript(
      claudeTranscript(SIGNAL, "⭐ Signal", [{ compact: { pre: 977_536, post: 19_697, at: "2026-11-07T17:00:00.000Z" } }, { tokens: 100_000 }]),
      { windows: { "claude-opus-5-5": { tokens: 200_000, evidence: "test" } } }
    );
    expect(tooSmall.occupancy.kind).toBe("unmeasured");
    expect(tooSmall.occupancy.kind === "unmeasured" && tooSmall.occupancy.reason).toMatch(/below an observed compaction of 977,536 tokens/);
    const none = readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal", []));
    expect(none.occupancy.kind).toBe("unmeasured");
    expect(none.noUsageYet).toBe(true);
    expect(levelOf(none.occupancy)).toBe("unmeasured");
  });

  it("prefers the status line's window for its own session only", () => {
    const content = claudeTranscript(SIGNAL, "⭐ Signal", [{ tokens: 150_000 }]);
    expect(readClaudeTranscript(content, { statusLine: { sessionId: SIGNAL, windowSize: 200_000 } }).occupancy).toMatchObject({ window: 200_000, percent: 75 });
    expect(readClaudeTranscript(content, { statusLine: { sessionId: ROWAN, windowSize: 200_000 } }).occupancy).toMatchObject({ window: WINDOW });
  });

  it("reads a Codex rollout's last token_count, and is unmeasured just after a compaction", () => {
    const meta = JSON.stringify({ type: "session_meta", payload: { id: ROWAN } });
    const turn = JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-sol" } });
    const count = (input: number) => JSON.stringify({ type: "event_msg", timestamp: "2026-11-07T21:49:26.693Z", payload: { type: "token_count", info: { last_token_usage: { input_tokens: input, cached_input_tokens: input - 1000 }, model_context_window: 475_000 } } });
    const rateOnly = JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: null } });
    const read = readCodexRollout([meta, turn, count(100_000), turn, count(271_348), rateOnly].join("\n"), "🚦 Rowan");
    expect(read.occupancy).toMatchObject({ kind: "measured", tokens: 271_348, window: 475_000 });
    expect(levelOf(read.occupancy)).toBe("due");
    const compacted = readCodexRollout([meta, turn, count(351_348), JSON.stringify({ type: "compacted", timestamp: "2026-11-07T21:50:00.000Z", payload: {} })].join("\n"));
    expect(compacted.occupancy).toEqual({ kind: "unmeasured", reason: "compacted since its last token count" });
    expect(compacted.episodeStart).toBe("2026-11-07T21:50:00.000Z");
  });
});

describe("Decision 0284 A's absolute handoff lines", () => {
  const level = (tokens: number, statusWindow?: number) => levelOf(readClaudeTranscript(
    claudeTranscript(SIGNAL, "⭐ Signal", [{ tokens }]),
    statusWindow ? { statusLine: { sessionId: SIGNAL, windowSize: statusWindow } } : {}
  ).occupancy);

  it("puts a 1M-window session at no level below 200,000 tokens, and at prepare 200,000, due 260,000, forced 320,000 and ceiling 400,000", () => {
    expect(level(199_999)).toBe("ok");
    expect(level(200_000)).toBe("prepare");
    expect(level(259_999)).toBe("prepare");
    expect(level(260_000)).toBe("due");
    expect(level(319_999)).toBe("due");
    expect(level(320_000)).toBe("forced");
    expect(level(399_999)).toBe("forced");
    expect(level(400_000)).toBe("ceiling");
    expect(level(900_000)).toBe("ceiling");
    expect(["prepare", "due", "forced", "ceiling"].map((line) => budgetLine(line as "prepare", WINDOW))).toEqual([200_000, 260_000, 320_000, 400_000]);
  });

  it("names the absolute line crossed and the session's token count in each page", () => {
    const at = (tokens: number) => ({ ...readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal 3", [{ tokens }])), sessionId: SIGNAL });
    expect(budgetPingMessage(at(200_000), "prepare")).toMatch(/^👆 HANDOFF PREPARE: ⭐ Signal 3 at 200,000 tokens, past the 200,000-token prepare line — .*the handoff is due at 260,000 tokens\./);
    expect(budgetPingMessage(at(260_001), "due")).toMatch(/^👆👆 HANDOFF DUE: ⭐ Signal 3 at 260,001 tokens, past the 260,000-token due line — start its successor: /);
    expect(budgetPingMessage(at(321_500), "forced")).toMatch(/^👆👆👆 HANDOFF OVERDUE: ⭐ Signal 3 at 321,500 tokens, past the 320,000-token forced line — start its successor now: /);
    const ceiling = budgetPingMessage(at(412_345), "ceiling");
    expect(ceiling).toMatch(/^👆👆👆 HANDOFF OVERDUE: ⭐ Signal 3 at 412,345 tokens, past the 400,000-token ceiling — start its successor now: /);
    expect(ceiling).toContain("412,345 of 1,000,000 tokens, 41%");
    expect(ceiling).toContain("(budget ceiling claude:");
    expect(ceiling.length).toBeLessThanOrEqual(500);
    expect(nextStepFor("prepare")).toBe("Bring your handoff notes up to date now; the handoff is due at 260,000 tokens.");
  });

  it("pages the ceiling once on a jump past every line, and marks the lower lines paged with it", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, ROWAN, "🚦 Rowan: pressing", [{ tokens: 410_000 }]);
    expect(check(root, sources(home)).data.coordinators[0]).toMatchObject({ level: "ceiling", page: "ceiling", handoffDue: true });
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    expect(pending(root).map((ping) => ping.message.split(" — ")[0])).toEqual(["👆👆👆 HANDOFF OVERDUE: 🚦 Rowan: pressing at 410,000 tokens, past the 400,000-token ceiling"]);
    expect(marker(root, ROWAN)).toMatchObject({ level: "ceiling", handoff_due: true, tokens: 410_000 });
    expect(Object.keys(marker(root, ROWAN).pings).sort()).toEqual(["ceiling", "due", "forced", "prepare"]);
    expect(renderCoordinatorBudgetSuccess(runCoordinatorBudgetCommand({ workspace: root, session: ROWAN }, { sources: sources(home), env: {} }))[0])
      .toMatch(/^👆👆👆 HANDOFF OVERDUE for this session: .*410,000 tokens of context .*· ceiling · paged: .*You are past the session ceiling/);
  });

  it("keeps a window too small for a token line reachable: the smaller of the percent line and the token line", () => {
    // A 200k window: Decision 0191 A's 50/60/75% (100k, 120k, 150k) stay, and the ceiling sits at 90% (180k), under the window's own limit.
    expect(level(99_999, 200_000)).toBe("ok");
    expect(level(100_000, 200_000)).toBe("prepare");
    expect(level(120_000, 200_000)).toBe("due");
    expect(level(150_000, 200_000)).toBe("forced");
    expect(level(179_999, 200_000)).toBe("forced");
    expect(level(180_000, 200_000)).toBe("ceiling");
    const small = { ...readClaudeTranscript(claudeTranscript(SIGNAL, "⭐ Signal 3", [{ tokens: 151_000 }]), { statusLine: { sessionId: SIGNAL, windowSize: 200_000 } }), sessionId: SIGNAL };
    expect(budgetPingMessage(small, "forced")).toMatch(/at 151,000 tokens, past the 150,000-token forced line \(75% of its 200,000-token window\) — /);
    expect(nextStepFor("prepare", 200_000)).toBe("Bring your handoff notes up to date now; the handoff is due at 120,000 tokens.");
    // A Codex window of 300k lowers every line; one of 475k lowers none.
    const codex = (tokens: number, window: number): Occupancy => ({ kind: "measured", tokens, window, percent: (tokens / window) * 100, tokensSource: "rollout token_count", windowSource: "rollout model_context_window", at: null });
    expect([149_999, 150_000, 180_000, 225_000, 270_000].map((tokens) => levelOf(codex(tokens, 300_000)))).toEqual(["ok", "prepare", "due", "forced", "ceiling"]);
    expect([199_999, 200_000, 260_000, 320_000, 400_000].map((tokens) => levelOf(codex(tokens, 475_000)))).toEqual(["ok", "prepare", "due", "forced", "ceiling"]);
  });
});

describe("the liveness timer pages each threshold once per session", () => {
  it("pages prepare at 200k tokens, due at 260k with the loud first line, and never repeats", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 210_000 }]);
    const first = check(root, sources(home));
    expect(first.data.coordinators).toHaveLength(1);
    expect(first.data.coordinators[0]).toMatchObject({ level: "prepare", page: "prepare", handoffDue: false });
    expect(pending(root)).toHaveLength(1);
    expect(pending(root)[0]?.message).toMatch(/^👆 HANDOFF PREPARE: ⭐ Signal 3 at 210,000 tokens, past the 200,000-token prepare line — .*the handoff is due at 260,000 tokens\./);
    expect(marker(root, SIGNAL)).toMatchObject({ level: "prepare", handoff_due: false, percent: 21, tokens: 210_000 });

    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    expect(pending(root)).toHaveLength(1);

    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 210_000 }, { tokens: 262_345 }]);
    const due = check(root, sources(home));
    expect(due.data.coordinators[0]).toMatchObject({ level: "due", page: "due", handoffDue: true });
    const message = pending(root)[1]?.message ?? "";
    expect(message).toMatch(/^👆👆 HANDOFF DUE: ⭐ Signal 3 at 262,345 tokens, past the 260,000-token due line — start its successor: /);
    expect(message).toContain("262,345 of 1,000,000 tokens");
    expect(message).toContain("arcadia coordinator budget");
    expect(message.length).toBeLessThanOrEqual(500);
    expect(pending(root)[1]?.agent).toBe("Coordinator budget");
    expect(marker(root, SIGNAL)).toMatchObject({ level: "due", handoff_due: true });
    expect(Object.keys(marker(root, SIGNAL).pings).sort()).toEqual(["due", "prepare"]);

    for (let run = 0; run < 3; run += 1) check(root, sources(home));
    expect(pending(root)).toHaveLength(2);
  });

  it("pages only the highest line on a jump, and never the lower ones later", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, ROWAN, "🚦 Rowan: pressing", [{ tokens: 150_000 }]);
    check(root, sources(home));
    expect(pending(root)).toHaveLength(0);
    expect(existsSync(markerPath(root, "claude", ROWAN))).toBe(false);
    writeClaude(home, ROWAN, "🚦 Rowan: pressing", [{ tokens: 150_000 }, { tokens: 350_000 }]);
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBe("forced");
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    expect(pending(root).map((ping) => ping.message.split(":")[0])).toEqual(["👆👆👆 HANDOFF OVERDUE"]);
  });

  it("says unmeasured plainly, once, and treats it as due", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 100_000, model: "claude-haiku-9" }]);
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBe("unmeasured");
    // The state file, not only the outbox's episode key, holds the second run.
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    const pings = pending(root);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^👆👆 HANDOFF DUE: ⭐ Signal 3 context unmeasured — treat it as due/);
    expect(pings[0]?.message).toContain("no registered context window for model claude-haiku-9");
    expect(pings[0]?.message).not.toMatch(/\d%/);
    expect(marker(root, SIGNAL)).toMatchObject({ level: "unmeasured", handoff_due: true, percent: null });
  });

  it("holds the unmeasured page for a fresh session with no usage yet, then pages after an hour", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 4", []);
    check(root, sources(home));
    expect(pending(root)).toHaveLength(0);
    check(root, sources(home), Date.now() + 61 * 60_000);
    expect(pending(root)).toHaveLength(1);
    expect(pending(root)[0]?.message).toContain("no main-chain assistant usage in the transcript yet");
  });

  it("ignores helpers, untitled sessions and transcripts idle past the live window", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, HELPER, "↳ Ellis: budget", [{ tokens: 900_000 }]);
    writeClaude(home, ROWAN, "🚦 Rowan: stale", [{ tokens: 900_000 }], 180);
    writeClaude(home, "44444444-4444-4444-8444-444444444444", null, [{ tokens: 900_000 }]);
    expect(check(root, sources(home)).data.coordinators).toEqual([]);
    expect(pending(root)).toHaveLength(0);
  });

  it("does not page twice after the state file is lost: the outbox's episode key holds", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 280_000 }]);
    check(root, sources(home));
    rmSync(path.join(root, ".arcadia", "coordinator-budget", "state.json"));
    const again = check(root, sources(home));
    expect(pending(root)).toHaveLength(1);
    // The deduplicated page is recorded as sent, and not reported as queued again (R1-1).
    expect(again.data.coordinators[0]).toMatchObject({ page: null, message: null });
    expect(Object.keys(again.data.coordinators[0]?.pings ?? {}).sort()).toEqual(["due", "prepare"]);
  });

  it("drops a session's marker with its state after a week unseen (R1-6)", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 650_000 }]);
    check(root, sources(home));
    expect(existsSync(markerPath(root, "claude", SIGNAL))).toBe(true);
    rmSync(path.join(home, "-Users-someone-project", `${SIGNAL}.jsonl`));
    check(root, sources(home), Date.now() + 24 * 60 * 60_000);
    expect(existsSync(markerPath(root, "claude", SIGNAL))).toBe(true);
    check(root, sources(home), Date.now() + 8 * 24 * 60 * 60_000);
    expect(existsSync(markerPath(root, "claude", SIGNAL))).toBe(false);
  });

  it("opens a new episode after a compaction, so a later crossing pages again", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 280_000 }]);
    check(root, sources(home));
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 280_000 }, { compact: { pre: 700_000, post: 20_000, at: new Date().toISOString() } }, { tokens: 270_000 }]);
    check(root, sources(home));
    expect(pending(root).map((ping) => ping.message.split(":")[0])).toEqual(["👆👆 HANDOFF DUE", "👆👆 HANDOFF DUE"]);
  });

  it("retries a page that could not be queued on the next run", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 280_000 }]);
    expect(() => runCoordinatorBudgetCheck({ workspace: root }, { sources: sources(home), queuePing: () => { throw new Error("outbox locked"); } }))
      .toThrow(/due page for claude:1111.*will be retried.*outbox locked/);
    check(root, sources(home));
    expect(pending(root)).toHaveLength(1);
  });

  it("measures a 🚦 Codex coordinator from its rollout, titled in the session index", () => {
    const root = workspace();
    const codex = temp("arcadia-budget-codex-");
    writeFileSync(path.join(codex, "session_index.jsonl"), `${JSON.stringify({ id: ROWAN, thread_name: "🚦 Rowan (codex)", updated_at: "2026-11-07T21:09:03Z" })}\n`);
    const directory = path.join(codex, "sessions", "2026", "11", "07");
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, `rollout-2026-11-07T12-09-46-${ROWAN}.jsonl`), [
      JSON.stringify({ type: "session_meta", payload: { id: ROWAN } }),
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-sol" } }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 300_000 }, model_context_window: 475_000 } } })
    ].join("\n"));
    const response = check(root, sources(null, codex));
    expect(response.data.coordinators[0]).toMatchObject({ agent: "codex", sessionId: ROWAN, level: "due", page: "due" });
    expect(pending(root)[0]?.message).toMatch(/^👆👆 HANDOFF DUE: 🚦 Rowan \(codex\) at 300,000 tokens, past the 260,000-token due line/);
  });

  function codexRollout(lines: unknown[]): { root: string; codex: string; file: string } {
    const root = workspace();
    const codex = temp("arcadia-budget-codex-");
    writeFileSync(path.join(codex, "session_index.jsonl"), `${JSON.stringify({ id: ROWAN, thread_name: "🚦 Rowan (codex)" })}\n`);
    const directory = path.join(codex, "sessions", "2026", "11", "07");
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `rollout-2026-11-07T12-09-46-${ROWAN}.jsonl`);
    writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n"));
    return { root, codex, file };
  }

  it("holds the unmeasured page for 10 minutes after a Codex compaction, then pages (R1-2)", () => {
    const compactedAt = new Date().toISOString();
    const { root, codex } = codexRollout([
      { type: "session_meta", payload: { id: ROWAN } },
      { type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 100_000 }, model_context_window: 475_000 } } },
      { type: "compacted", timestamp: compactedAt, payload: {} }
    ]);
    expect(check(root, sources(null, codex)).data.coordinators[0]).toMatchObject({ level: "unmeasured", page: null });
    expect(check(root, sources(null, codex), Date.now() + 11 * 60_000).data.coordinators[0]?.page).toBe("unmeasured");
    expect(pending(root)[0]?.message).toContain("compacted since its last token count");
  });

  it("pages unmeasured for a titled coordinator whose session file cannot be read (R1-3)", () => {
    const { root, codex, file } = codexRollout([{ type: "session_meta", payload: { id: ROWAN } }]);
    chmodSync(file, 0o000);
    try {
      expect(() => check(root, sources(null, codex))).toThrow(/Codex rollout .* could not be read/);
      expect(pending(root)).toHaveLength(1);
      expect(pending(root)[0]?.message).toMatch(/^👆👆 HANDOFF DUE: 🚦 Rowan \(codex\) context unmeasured .*could not be read/);
    } finally {
      chmodSync(file, 0o644);
    }
  });
});

const CUSTODIAN = "55555555-5555-4555-8555-555555555555";

/** Registers `sessionId` as the arcadia rowan custodian, as `coordinator register` does for a desktop session. */
function seedCustodian(root: string, sessionId: string | null, transcriptPath: string | null, provider = "claude"): void {
  withDatabase(root, (db) => seedCustodianGeneration(db, root, {
    project: "arcadia", role: "rowan", provider, model: "claude-sonnet-5-5", tier: "standard", identity: "Claudia Atlas", nativeSessionId: sessionId, transcriptPath
  }));
}

/** The synthetic API-error reply Claude Code writes when a turn no longer fits (observed in the 11-22 Rowan g2 transcript). */
function apiError(sessionId: string, said: string, at: string): string {
  return JSON.stringify({
    type: "assistant", sessionId, isSidechain: false, timestamp: at, isApiErrorMessage: true, error: "invalid_request",
    message: { id: `err_${at}`, model: "<synthetic>", role: "assistant", content: [{ type: "text", text: said }], usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } }
  });
}

function writeRaw(home: string, sessionId: string, content: string, mtime: Date): string {
  const directory = path.join(home, "-Users-someone-project");
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${sessionId}.jsonl`);
  writeFileSync(file, content);
  utimesSync(file, mtime, mtime);
  return file;
}

describe("the registered custodian is measured whatever its title or silence (M4a, #3077)", () => {
  it("lists a custodian with no 🚦 title, found by its session id when the registry records no path", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, CUSTODIAN, null, [{ tokens: 150_000 }]);
    seedCustodian(root, CUSTODIAN, null);
    const rows = check(root, sources(home)).data.coordinators;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sessionId: CUSTODIAN, role: "rowan", level: "ok", page: null, custodian: { project: "arcadia", role: "rowan", generation: 1 } });
    expect(pending(root)).toHaveLength(0);
    // The read-only view opens no workspace database, so it measures an untitled custodian only by --session.
    const view = runCoordinatorBudgetCommand({ workspace: root, session: CUSTODIAN }, { sources: sources(home), env: {} });
    expect(view.data.selfRow).toMatchObject({ sessionId: CUSTODIAN, level: "ok" });
  });

  it("shows an untitled custodian the timer measured as a coordinator in the read-only view, never as no live coordinator (#3383)", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, CUSTODIAN, null, [{ tokens: 330_000 }]);
    seedCustodian(root, CUSTODIAN, null);
    expect(check(root, sources(home)).data.coordinators[0]).toMatchObject({ sessionId: CUSTODIAN, role: "rowan", level: "forced", page: "forced" });
    const view = runCoordinatorBudgetCommand({ workspace: root, session: CUSTODIAN }, { sources: sources(home), env: {} });
    expect(view.data.selfRow).toMatchObject({ sessionId: CUSTODIAN, role: "rowan", level: "forced", handoffDue: true });
    expect(view.data.coordinators.map((row) => row.sessionId)).toEqual([CUSTODIAN]);
    const text = renderCoordinatorBudgetSuccess(view).join("\n");
    expect(text).toContain("HANDOFF OVERDUE for this session");
    expect(text).not.toMatch(/No live coordinator/);
    // With no marker and no title the view says what it did not check, and does not claim no custodian is registered.
    const empty = renderCoordinatorBudgetSuccess(runCoordinatorBudgetCommand({ workspace: workspace() }, { sources: sources(home), env: {} })).join("\n");
    expect(empty).toMatch(/does not read the custody registry/);
    expect(empty).not.toMatch(/or registered custodian was found/);
  });

  it("lists a custodian silent for 3 h and pages it once, at the unmeasured level", () => {
    const root = workspace();
    const home = claudeHome();
    const file = writeClaude(home, CUSTODIAN, null, [{ tokens: 300_000 }], 180);
    seedCustodian(root, CUSTODIAN, file);
    const first = check(root, sources(home)).data.coordinators;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ sessionId: CUSTODIAN, level: "unmeasured", page: "unmeasured", handoffDue: true });
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    const pings = pending(root);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^👆👆 HANDOFF DUE: rowan g1 custodian \(arcadia\) context unmeasured — treat it as due/);
    expect(pings[0]?.message).toContain("written nothing for 180 min");
    expect(pings[0]?.agent).toBe("Coordinator budget");
  });

  it("pages a \"Context limit reached\" tail at forced once, and deduplicates on the next tick", () => {
    const root = workspace();
    const home = claudeHome();
    const content = `${claudeTranscript(CUSTODIAN, null, [{ tokens: 400_000 }])}${apiError(CUSTODIAN, "Context limit reached · /compact or /clear to continue", new Date().toISOString())}\n`;
    seedCustodian(root, CUSTODIAN, writeRaw(home, CUSTODIAN, content, new Date()));
    const first = check(root, sources(home)).data.coordinators[0];
    expect(first).toMatchObject({ level: "forced", page: "forced", handoffDue: true, percent: null });
    expect(check(root, sources(home)).data.coordinators[0]?.page).toBeNull();
    const pings = pending(root);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^👆👆👆 HANDOFF OVERDUE: rowan g1 custodian \(arcadia\) hit its context limit — start its successor now: /);
    expect(pings[0]?.message).toContain("Context limit reached");
    expect(marker(root, CUSTODIAN)).toMatchObject({ level: "forced", handoff_due: true });
  });

  it("clears the context limit once a real turn or a compaction follows it", () => {
    const limit = apiError(CUSTODIAN, "Prompt is too long", "2026-11-23T01:24:52.452Z");
    const base = claudeTranscript(CUSTODIAN, null, [{ tokens: 400_000 }]);
    expect(levelOf(readClaudeTranscript(`${base}${limit}\n`).occupancy)).toBe("forced");
    const after = claudeTranscript(CUSTODIAN, null, [{ tokens: 120_000 }]).split("\n").slice(1).join("\n");
    expect(readClaudeTranscript(`${base}${limit}\n${after}`).occupancy).toMatchObject({ kind: "measured", tokens: 120_000 });
    // A tool result quoting the phrase is not the session's own limit.
    const quoted = JSON.stringify({ type: "user", sessionId: CUSTODIAN, message: { role: "user", content: "pattern: /context limit reached|prompt is too long/" } });
    expect(readClaudeTranscript(`${base}${quoted}\n`).occupancy.kind).toBe("measured");
  });

  it("pages unmeasured, on its own row, when the custodian's registered transcript cannot be read, and the run succeeds", () => {
    const root = workspace();
    const home = claudeHome();
    seedCustodian(root, CUSTODIAN, path.join(home, "gone", `${CUSTODIAN}.jsonl`));
    const response = check(root, sources(home));
    expect(response.data.problems).toEqual([]);
    expect(response.data.coordinators[0]).toMatchObject({ sessionId: CUSTODIAN, level: "unmeasured", page: "unmeasured" });
    expect(response.data.coordinators[0]?.unmeasuredReason).toMatch(/could not be read/);
    expect(pending(root)).toHaveLength(1);
    expect(pending(root)[0]?.message).toMatch(/^👆👆 HANDOFF DUE: rowan g1 custodian \(arcadia\) context unmeasured .*could not be read/);
  });

  it("reports a custodian with no transcript path and no session id unmeasured on its own row once, and the run succeeds (review N2)", () => {
    const root = workspace();
    const home = claudeHome();
    seedCustodian(root, null, null);
    const ticks = [check(root, sources(home)), check(root, sources(home))];
    for (const response of ticks) {
      expect(response.ok).toBe(true);
      expect(response.data.problems).toEqual([]);
      expect(response.data.coordinators).toHaveLength(1);
      expect(response.data.coordinators[0]).toMatchObject({ sessionId: "arcadia-rowan-g1", level: "unmeasured", handoffDue: true, custodian: { project: "arcadia", role: "rowan", generation: 1 } });
      expect(response.data.coordinators[0]?.unmeasuredReason).toMatch(/no transcript path and none was found/);
    }
    expect(ticks.map((response) => response.data.coordinators[0]?.page)).toEqual(["unmeasured", null]);
    expect(pending(root)).toHaveLength(1);
    expect(pending(root)[0]?.message).toMatch(/^👆👆 HANDOFF DUE: rowan g1 custodian \(arcadia\) context unmeasured — treat it as due/);
  });

  it("reports a custodian whose provider has no transcript reader unmeasured on its own row, without reading Claude's projects (review N2)", () => {
    const root = workspace();
    const home = claudeHome();
    // A Claude transcript under the same id must not be taken for the opencode session's own.
    writeClaude(home, CUSTODIAN, null, [{ tokens: 300_000 }]);
    seedCustodian(root, CUSTODIAN, null, "opencode");
    const response = check(root, sources(home));
    expect(response.data.problems).toEqual([]);
    expect(response.data.coordinators).toHaveLength(1);
    expect(response.data.coordinators[0]).toMatchObject({ sessionId: CUSTODIAN, level: "unmeasured", page: "unmeasured", transcript: "" });
    expect(response.data.coordinators[0]?.unmeasuredReason).toMatch(/provider opencode has no transcript reader/);
    expect(pending(root)).toHaveLength(1);
  });

  it("pages a custodian a second time when it writes again after a silence page and later falls silent (review N1)", () => {
    const root = workspace();
    const home = claudeHome();
    const start = Date.now();
    const at = (minutes: number) => start + minutes * 60_000;
    const file = writeRaw(home, CUSTODIAN, claudeTranscript(CUSTODIAN, null, [{ tokens: 150_000 }]), new Date(at(-180)));
    seedCustodian(root, CUSTODIAN, file);
    const first = check(root, sources(home), at(0)).data.coordinators[0];
    expect(first).toMatchObject({ level: "unmeasured", page: "unmeasured" });
    expect(check(root, sources(home), at(5)).data.coordinators[0]?.page).toBeNull();
    // It wakes and writes again: measured, quiet.
    writeRaw(home, CUSTODIAN, claudeTranscript(CUSTODIAN, null, [{ tokens: 150_000 }, { tokens: 160_000 }]), new Date(at(10)));
    expect(check(root, sources(home), at(20)).data.coordinators[0]).toMatchObject({ level: "ok", page: null });
    // Then it falls silent again past the bound: a new silence, so a second page.
    const second = check(root, sources(home), at(200)).data.coordinators[0];
    expect(second).toMatchObject({ level: "unmeasured", page: "unmeasured" });
    expect(second?.pingId).not.toBe(first?.pingId);
    expect(check(root, sources(home), at(205)).data.coordinators[0]?.page).toBeNull();
    const pings = pending(root);
    expect(pings).toHaveLength(2);
    expect(pings.map((ping) => ping.message.match(/written nothing for (\d+) min/)?.[1])).toEqual(["180", "190"]);
  });

  it("still ignores an untitled session that is not the custodian", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, "44444444-4444-4444-8444-444444444444", null, [{ tokens: 900_000 }]);
    writeClaude(home, ROWAN, "🚦 Rowan: stale", [{ tokens: 900_000 }], 180);
    seedCustodian(root, CUSTODIAN, writeClaude(home, CUSTODIAN, null, [{ tokens: 150_000 }]));
    expect(check(root, sources(home)).data.coordinators.map((row) => row.sessionId)).toEqual([CUSTODIAN]);
    expect(pending(root)).toHaveLength(0);
  });

  it("marks a 🚦-titled live custodian once, not twice", () => {
    const root = workspace();
    const home = claudeHome();
    seedCustodian(root, ROWAN, writeClaude(home, ROWAN, "🚦 Rowan g8", [{ tokens: 280_000 }]));
    const rows = check(root, sources(home)).data.coordinators;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sessionId: ROWAN, title: "🚦 Rowan g8", page: "due", custodian: { generation: 1 } });
  });

  it("replays 11-22: the untitled Rowan g2 custodian past its context limit pages forced once, not 3 h 13 min of silence", () => {
    const root = workspace();
    const home = claudeHome();
    const fixture = readFileSync(path.join(__dirname, "fixtures", "coordinator-budget", "rowan-g2-context-limit-20261122.jsonl"), "utf8");
    const session = "f9544a39-cb57-499c-aa80-21bd49fdb873";
    const file = writeRaw(home, session, fixture, new Date("2026-11-23T02:41:26.825Z"));
    seedCustodian(root, session, file);
    // Before the fix `coordinator budget` did not list it at all: "rowan g2" has no 🚦.
    const ticks = ["2026-11-23T01:30:00.000Z", "2026-11-23T02:45:00.000Z", "2026-11-23T04:30:00.000Z"].map((at) => check(root, sources(home), Date.parse(at)).data.coordinators);
    expect(ticks.map((rows) => rows.map((row) => [row.title, row.level, row.page]))).toEqual([
      [["rowan g2", "forced", "forced"]],
      [["rowan g2", "forced", null]],
      [["rowan g2", "forced", null]]
    ]);
    const pings = pending(root);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toMatch(/^👆👆👆 HANDOFF OVERDUE: rowan g2 hit its context limit/);
    expect(pings[0]?.message).toContain("Prompt is too long");
  });
});

/** Production Off with nothing waiting: the momentum alarm's window is closed, so it pages nobody. */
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

describe("liveness-check runs the budget on the same timer", () => {
  it("renders the handoff page with the worker and momentum checks", async () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 280_000 }]);
    const response = await runProductionLivenessTimerCommand(
      { workspace: root },
      {
        liveness: { readProductionActive: () => false },
        momentum: { readRow: async () => { throw new Error("status read failed"); } },
        budget: { sources: sources(home) }
      }
    ).catch((error: Error) => error);
    // The momentum read failure makes the run exit non-zero, but the budget page still went out and is in the log line.
    expect(response).toBeInstanceOf(Error);
    expect((response as Error).message).toMatch(/👆👆 HANDOFF DUE: ⭐ Signal 3 at 280,000 tokens, past the 260,000-token due line/);
    expect(pending(root).filter((ping) => ping.agent === "Coordinator budget")).toHaveLength(1);
  });

  it("keeps the budget quiet when there is no coordinator, and adds its data to --json", async () => {
    const root = workspace();
    const response = await runProductionLivenessTimerCommand(
      { workspace: root },
      { liveness: { readProductionActive: () => false }, momentum: { readRow: async () => closedRow() }, budget: { sources: sources(claudeHome()) } }
    );
    expect(response.data.coordinatorBudget).toEqual({ coordinators: [], problems: [] });
    expect(renderProductionLivenessTimerSuccess(response)).toEqual([]);
  });

  it("adds an unresolvable custodian's row to --json and exits 0 (review N2)", async () => {
    const root = workspace();
    seedCustodian(root, null, null);
    const response = await runProductionLivenessTimerCommand(
      { workspace: root },
      { liveness: { readProductionActive: () => false }, momentum: { readRow: async () => closedRow() }, budget: { sources: sources(claudeHome()) } }
    );
    expect(response.ok).toBe(true);
    expect(response.data.coordinatorBudget?.problems).toEqual([]);
    expect(response.data.coordinatorBudget?.coordinators).toHaveLength(1);
    expect(response.data.coordinatorBudget?.coordinators[0]).toMatchObject({ sessionId: "arcadia-rowan-g1", level: "unmeasured", page: "unmeasured" });
  });

  it("never reads a developer's real sessions from a test process", () => {
    expect(defaultBudgetSources({ VITEST: "true" })).toEqual({ claudeProjectsDir: null, codexHome: null, claudeStatusLinePath: null });
  });
});

describe("arcadia coordinator budget", () => {
  it("shows this session's level from the environment and writes nothing", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 262_000 }]);
    writeClaude(home, ROWAN, "🚦 Rowan", [{ tokens: 150_000 }]);
    const response = runCoordinatorBudgetCommand({ workspace: root }, { sources: sources(home), env: { CLAUDE_CODE_SESSION_ID: SIGNAL } });
    expect(response.data.selfRow).toMatchObject({ sessionId: SIGNAL, level: "due", handoffDue: true });
    expect(response.data.coordinators.map((row) => row.level)).toEqual(["due", "ok"]);
    const lines = renderCoordinatorBudgetSuccess(response);
    expect(lines[0]).toMatch(/^👆👆 HANDOFF DUE for this session: ⭐ Signal 3 .*262,000 tokens of context \(26% of 1,000,000\)/);
    expect(existsSync(path.join(root, ".arcadia", "coordinator-budget"))).toBe(false);
    expect(pending(root)).toHaveLength(0);
  });

  it("reports the pages the timer sent, from its marker", () => {
    const root = workspace();
    const home = claudeHome();
    writeClaude(home, SIGNAL, "⭐ Signal 3", [{ tokens: 262_000 }]);
    check(root, sources(home));
    const before = readdirSync(path.join(root, ".arcadia", "coordinator-budget")).sort();
    const response = runCoordinatorBudgetCommand({ workspace: root, session: SIGNAL }, { sources: sources(home), env: {} });
    expect(Object.keys(response.data.selfRow?.pings ?? {}).sort()).toEqual(["due", "prepare"]);
    expect(readdirSync(path.join(root, ".arcadia", "coordinator-budget")).sort()).toEqual(before);
  });

  it("says unmeasured when it cannot find this session's transcript", () => {
    const root = workspace();
    const response = runCoordinatorBudgetCommand({ workspace: root, session: SIGNAL }, { sources: sources(claudeHome()), env: {} });
    expect(response.data.selfRow).toBeNull();
    expect(renderCoordinatorBudgetSuccess(response)[0]).toMatch(/unmeasured/);
  });
});
