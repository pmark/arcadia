import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertNoPromptContent,
  baselineRows,
  beginDispatch,
  classifyStep,
  claudeFirstRequest,
  codexFirstRequest,
  launchStartup,
  multiAgentCases,
  pairMismatches,
  permissionPins,
  queuedSince,
  startupRecord,
  startupRecords,
  summarizeSteps,
  UNKNOWN,
  USEFUL_ACTION_RUBRIC
} from "../src/loop/startupTelemetry.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";
import type { LoopTask } from "../src/loop/types.js";

const tempDir = () => mkdtempSync(path.join(tmpdir(), "startup-"));
const SECRET_BRIEF = "You are Ellis, the Engineer. Build the purple-elephant feature from these private words.";
const SECRET_TOOL = "cat src/purple-elephant.ts";

const claudeLine = (id: string, at: string, usage: Record<string, number>) =>
  JSON.stringify({ type: "assistant", timestamp: at, message: { id, model: "claude-opus-5-5", usage, content: [{ type: "text", text: "private transcript words" }] } });
const codexCount = (at: string, last: Record<string, number>) =>
  JSON.stringify({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: last, last_token_usage: last } } });
const toolLine = (at: string, tool: string, what: string) => JSON.stringify({ at, tool, mode: "auto", what });

const task = (over: Partial<LoopTask> = {}): LoopTask =>
  ({ id: "task_a", persona: "ellis", dependsOn: [], attempts: [], createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z", ...over }) as LoopTask;

describe("first request from the agent's own record", () => {
  it("reads Claude's earliest message input apart: fresh, cache writes and cache reads", () => {
    const text = [
      claudeLine("m0", "2027-01-01T00:00:01.000Z", { input_tokens: 999, cache_read_input_tokens: 1 }),
      claudeLine("m2", "2027-01-01T00:00:20.000Z", { input_tokens: 5, cache_read_input_tokens: 40000 }),
      claudeLine("m1", "2027-01-01T00:00:10.000Z", { input_tokens: 3, cache_creation_input_tokens: 21000, cache_read_input_tokens: 12000, output_tokens: 50 }),
      "not json"
    ].join("\n");
    // m0 belongs to an earlier attempt of a resumed session and doesn't count.
    expect(claudeFirstRequest(text, Date.parse("2027-01-01T00:00:05.000Z"))).toEqual({ total: 33003, uncached: 21003, cached: 12000, at: "2027-01-01T00:00:10.000Z" });
  });

  it("reads Codex's first token_count last_token_usage, whose input already holds cached input", () => {
    const text = [codexCount("2027-01-01T00:00:01.000Z", { input_tokens: 1 }), codexCount("2027-01-01T00:00:12.000Z", { input_tokens: 26380, cached_input_tokens: 13056, output_tokens: 229 }), codexCount("2027-01-01T00:00:22.000Z", { input_tokens: 36700, cached_input_tokens: 26377 })].join("\n");
    expect(codexFirstRequest(text, Date.parse("2027-01-01T00:00:05.000Z"))).toEqual({ total: 26380, uncached: 13324, cached: 13056, at: "2027-01-01T00:00:12.000Z" });
  });

  it("is null, never zero, when the record has no usage", () => {
    expect(claudeFirstRequest("", 0)).toBeNull();
    expect(codexFirstRequest('{"type":"event_msg","payload":{"type":"token_count","info":null}}', 0)).toBeNull();
  });
});

describe("steps and the first useful action", () => {
  it("tells standing-instruction reads and orientation apart from task evidence", () => {
    expect(classifyStep("Bash", "cat AGENTS.md docs/notes-to-self.md .agents/skills/arcadia-guardrail/SKILL.md")).toBe("context");
    expect(classifyStep("Read", "/w/docs/agent-guidance/index.json")).toBe("context");
    expect(classifyStep("Skill", "arcadia-guardrail")).toBe("context");
    expect(classifyStep("Bash", "git status --short")).toBe("orient");
    expect(classifyStep("Bash", "cd /w && pwd")).toBe("orient");
    expect(classifyStep("Bash", "command -v codex claude\nuname -sm\ngit rev-parse --short HEAD")).toBe("orient");
    expect(classifyStep("Bash", "rg -n brief docs/notes-to-self.md | head -40")).toBe("context");
    expect(classifyStep("Bash", "sed -n 1,80p src/loop/workers.ts")).toBe("evidence");
    expect(classifyStep("Bash", "sed -n '1,/^---$/p' PROJECT.md")).toBe("context");
    expect(classifyStep("Bash", "cat CONSTITUTION.md\nsed -n '1,50p' .agents/skills/arcadia-role/SKILL.md")).toBe("context");
    expect(classifyStep("Bash", "cat AGENTS.md\nsed -n '1,50p' src/loop/tick.ts")).toBe("evidence");
    expect(classifyStep("Bash", "gh pr view 12 --json state")).toBe("evidence");
    expect(classifyStep("Read", "/w/src/loop/tick.ts")).toBe("evidence");
    expect(classifyStep("Edit", "/w/src/loop/tick.ts")).toBe("edit");
    expect(classifyStep("apply_patch", "{}")).toBe("edit");
    expect(classifyStep("Bash", "pnpm exec vitest run tests/a.test.ts")).toBe("test");
    expect(classifyStep("Agent", "{}")).toBe("delegate");
    expect(classifyStep("TodoWrite", "{}")).toBe("other");
  });

  it("defines the first useful action in advance for a build, an investigation and a multi-agent request", () => {
    expect(Object.keys(USEFUL_ACTION_RUBRIC).sort()).toEqual(["build", "investigation", "multi-agent"]);
    for (const rule of Object.values(USEFUL_ACTION_RUBRIC)) {
      expect(rule.counts).not.toContain("context");
      expect(rule.counts).not.toContain("orient");
      expect(rule.definition.length).toBeGreaterThan(40);
    }
    expect(USEFUL_ACTION_RUBRIC["multi-agent"].counts).toContain("delegate");
    expect(USEFUL_ACTION_RUBRIC.investigation.counts).not.toContain("edit");
  });

  it("counts context retrievals and finds the first step the case counts", () => {
    const log = [
      toolLine("2027-01-01T00:00:02.000Z", "Bash", "cat CLAUDE.md"),
      toolLine("2027-01-01T00:00:05.000Z", "Skill", "arcadia-guardrail"),
      toolLine("2027-01-01T00:00:06.000Z", "TodoWrite", "{}"),
      toolLine("2027-01-01T00:00:09.000Z", "Bash", "git status"),
      toolLine("2027-01-01T00:00:30.000Z", "Edit", "/w/src/a.ts")
    ].join("\n");
    expect(summarizeSteps(log, "build", 0)).toEqual({ steps: 5, contextRetrievals: 2, firstUseful: { kind: "edit", at: "2027-01-01T00:00:30.000Z" } });
    expect(summarizeSteps(log, "investigation", 0).firstUseful).toBeNull();
  });
});

describe("dispatch stamp", () => {
  it("records queue wait separately from the time dispatch and context selection take", () => {
    const clock = [new Date("2027-01-01T01:00:00.000Z"), new Date("2027-01-01T01:00:00.250Z")];
    const dispatch = beginDispatch(() => clock.shift()!);
    const dep = task({ id: "task_dep", attempts: [{ outcome: "done", endedAt: "2027-01-01T00:30:00.000Z" }] as never, mergedAt: "2027-01-01T00:40:00.000Z" });
    const waiting = task({ dependsOn: ["task_dep"], ask: "Please build the purple elephant" });
    const stamp = dispatch.end({ tasks: [dep, waiting] }, waiting, "loop");
    expect(stamp).toMatchObject({ dispatchedAt: "2027-01-01T01:00:00.000Z", contextMs: 250, queuedSince: "2027-01-01T00:40:00.000Z", persona: "ellis", briefVariant: "current" });
    expect(stamp.request).toMatch(/^[0-9a-f]{16}$/);
    const startup = launchStartup(stamp, 4096, new Date("2027-01-01T01:00:03.000Z"), "abc1234", permissionPins({ autoMode: true, scheduled: false, allowTools: ["Bash(x:*)"], connections: 0 }));
    expect(startup.queueWaitMs).toBe(20 * 60_000);
    expect(startup.briefBytes).toBe(4096);
    expect(JSON.stringify(startup)).not.toContain("purple");
    assertNoPromptContent(startup);
  });

  it("marks an unknown queue wait and revision unknown", () => {
    expect(queuedSince({ tasks: [] }, task({ createdAt: "" }))).toBeNull();
    const startup = launchStartup({ ...beginDispatch().end(null, task(), "operator"), queuedSince: null }, 1, new Date(), null, permissionPins({ autoMode: false, scheduled: false, allowTools: [], connections: 0 }));
    expect(startup.queueWaitMs).toBe(UNKNOWN);
    expect(startup.revision).toBe(UNKNOWN);
  });

  it("the launcher writes the startup record into meta.json without the brief's words", async () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, worktree: false, command: ["true"] });
    const stamp = beginDispatch().end(null, task(), "loop");
    const { id } = await launcher.start({ project: { slug: "shop", repoPath: tempDir() } as never, plan: {} as never, task: { id: "task_1" } as never, attemptId: "att_1", brief: SECRET_BRIEF, startup: stamp });
    const meta = JSON.parse(readFileSync(path.join(runs, id, "meta.json"), "utf8"));
    expect(meta.startup).toMatchObject({ version: 1, briefBytes: Buffer.byteLength(SECRET_BRIEF), dispatchedAt: stamp.dispatchedAt, revision: UNKNOWN, permissions: { autoMode: false, allowTools: 0 } });
    expect(JSON.stringify(meta)).not.toContain("purple");
  });
});

/** A saved Claude run folder plus its transcript, the way a finished worker leaves them. */
function claudeRun(runs: string, config: string, name: string, over: { startup?: object; resumes?: string; brief?: string; tools?: string[]; transcript?: string[]; outcome?: string } = {}) {
  const dir = path.join(runs, name);
  mkdirSync(dir, { recursive: true });
  const session = `00000000-0000-4000-8000-${Buffer.from(name).toString("hex").slice(-12)}`;
  writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ project: "p", task: `task_${name}`, attempt: `att_${name}`, sessionId: session, startedAt: "2027-01-01T00:00:00.000Z", harness: "claude", asked: { model: null, effort: null }, ...(over.resumes ? { resumes: over.resumes } : {}), ...(over.startup ? { startup: over.startup } : {}) }));
  writeFileSync(path.join(dir, "brief.md"), over.brief ?? SECRET_BRIEF);
  writeFileSync(path.join(dir, "tool-log.jsonl"), (over.tools ?? [toolLine("2027-01-01T00:00:04.000Z", "Bash", "cat AGENTS.md"), toolLine("2027-01-01T00:00:08.000Z", "Bash", SECRET_TOOL)]).join("\n"));
  writeFileSync(path.join(dir, "out.log"), over.outcome ?? '{"kind":"done","summary":"Built it"}');
  writeFileSync(path.join(dir, "exit"), "0\n");
  utimesSync(path.join(dir, "exit"), new Date("2027-01-01T00:10:00.000Z"), new Date("2027-01-01T00:10:00.000Z"));
  mkdirSync(path.join(config, "projects", "w"), { recursive: true });
  writeFileSync(path.join(config, "projects", "w", `${session}.jsonl`), (over.transcript ?? [claudeLine("m1", "2027-01-01T00:00:03.000Z", { input_tokens: 2, cache_creation_input_tokens: 20000, output_tokens: 10 }), claudeLine("m2", "2027-01-01T00:00:09.000Z", { input_tokens: 2, cache_read_input_tokens: 20000, output_tokens: 90 })]).join("\n"));
  return dir;
}

describe("a run folder's startup record", () => {
  it("measures a Claude run from its saved evidence, with no prompt content in it", () => {
    const runs = tempDir();
    const config = tempDir();
    const dir = claudeRun(runs, config, "wrk_claude000001", {
      startup: { version: 1, dispatchedAt: "2026-12-31T23:59:58.000Z", launchedAt: "2027-01-01T00:00:00.000Z", contextMs: 40, queueWaitMs: 5000, briefBytes: 1234, persona: "ellis", request: null, briefVariant: "current", revision: "abc1234", permissions: { fingerprint: "f00d" } }
    });
    // The Claude harness reads outcomes from out.log's result event; a plain outcome line still parses.
    const record = startupRecord(dir, { env: { CLAUDE_CONFIG_DIR: config } })!;
    expect(record).toMatchObject({
      kind: "build",
      clock: "dispatch",
      start: "fresh",
      cache: "cold",
      briefBytes: 1234,
      queueWaitMs: 5000,
      contextMs: 40,
      launchMs: 2000,
      firstRequest: { total: 20002, uncached: 20002, cached: 0 },
      msToFirstRequest: 5000,
      firstUseful: { kind: "evidence", ms: 10000 },
      steps: 2,
      contextRetrievals: 1,
      wholeAttemptMs: 602000,
      wholeTokens: 40104,
      pins: { revision: "abc1234", harness: "claude", model: "claude-opus-5-5", effort: UNKNOWN, permissions: "f00d" }
    });
    assertNoPromptContent(record);
    const text = JSON.stringify(record);
    for (const secret of ["purple", "private", "AGENTS.md", "Built it"]) expect(text).not.toContain(secret);
  });

  it("marks missing telemetry unknown on an older folder, timed from its launch", () => {
    const runs = tempDir();
    const config = tempDir();
    const dir = claudeRun(runs, config, "wrk_claude000002", { transcript: [], resumes: "wrk_earlier", tools: [toolLine("2027-01-01T00:00:04.000Z", "Bash", "cat AGENTS.md")], outcome: "gave up" });
    const record = startupRecord(dir, { env: { CLAUDE_CONFIG_DIR: config } })!;
    expect(record).toMatchObject({ clock: "launch", start: "resumed", cache: UNKNOWN, firstRequest: UNKNOWN, msToFirstRequest: UNKNOWN, queueWaitMs: UNKNOWN, contextMs: UNKNOWN, launchMs: UNKNOWN, wholeTokens: UNKNOWN, firstUseful: "none", outcome: "no-outcome", pins: { revision: UNKNOWN, permissions: UNKNOWN } });
    expect(record.briefBytes).toBe(Buffer.byteLength(SECRET_BRIEF));
  });

  it("reads an older folder's revision from its branch's creation in the checkout's reflog", () => {
    const runs = tempDir();
    const config = tempDir();
    const repo = tempDir();
    const dir = claudeRun(runs, config, "wrk_claude000003");
    const logs = path.join(repo, ".git", "logs", "refs", "heads", "loop");
    mkdirSync(logs, { recursive: true });
    const sha = "0b4e9b0ac78b9c0ae57f1263cc0be9f1ceab1c69";
    writeFileSync(path.join(logs, "task_wrk_claude000003-att_wrk_claude000003"), `${"0".repeat(40)} ${sha} A <a@b> 1 -0800\tbranch: Created from ${sha}\n`);
    expect(startupRecord(dir, { env: { CLAUDE_CONFIG_DIR: config }, repo })!.pins.revision).toBe(sha);
    expect(startupRecord(dir, { env: { CLAUDE_CONFIG_DIR: config } })!.pins.revision).toBe(UNKNOWN);
  });

  it("measures a Codex run from its event log and rollout", () => {
    const runs = tempDir();
    const home = tempDir();
    const dir = path.join(runs, "wrk_codex0000001");
    mkdirSync(dir, { recursive: true });
    const thread = "01a2d013-4471-7d20-b4dc-80a25ca0ab41";
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ project: "p", task: "task_c", attempt: "att_c", sessionId: null, startedAt: "2027-01-01T00:00:00.000Z", harness: "codex", asked: { model: null, effort: null } }));
    writeFileSync(path.join(dir, "brief.md"), "You are Mira, the investigator. Secret words.");
    writeFileSync(path.join(dir, "out.log"), [JSON.stringify({ type: "thread.started", thread_id: thread }), JSON.stringify({ type: "turn.completed", usage: { input_tokens: 60000, cached_input_tokens: 40000, output_tokens: 500 } })].join("\n"));
    writeFileSync(path.join(dir, "last-message.txt"), '{"kind":"needs-you","summary":"Which?","question":"Which?","questionKey":"k","options":[{"id":"a","label":"A","consequence":"c"},{"id":"b","label":"B","consequence":"d"}],"recommended":"a"}');
    writeFileSync(path.join(dir, "tool-log.jsonl"), [toolLine("2027-01-01T00:00:03.000Z", "Bash", "cat .agents/skills/arcadia-guardrail/SKILL.md"), toolLine("2027-01-01T00:00:07.000Z", "Bash", "gh run view 5 --log-failed")].join("\n"));
    writeFileSync(path.join(dir, "exit"), "0\n");
    const day = path.join(home, "sessions", "2027", "01", "01");
    mkdirSync(day, { recursive: true });
    writeFileSync(
      path.join(day, `rollout-2027-01-01T00-00-00-${thread}.jsonl`),
      [JSON.stringify({ timestamp: "2027-01-01T00:00:01.000Z", type: "turn_context", payload: { model: "gpt-5.5-codex", effort: "medium" } }), codexCount("2027-01-01T00:00:02.000Z", { input_tokens: 26380, cached_input_tokens: 13056, output_tokens: 229 })].join("\n")
    );
    const record = startupRecord(dir, { env: { CODEX_HOME: home } })!;
    expect(record).toMatchObject({ kind: "investigation", cache: "warm", firstRequest: { total: 26380, uncached: 13324, cached: 13056 }, msToFirstRequest: 2000, firstUseful: { kind: "evidence", ms: 7000 }, contextRetrievals: 1, wholeTokens: 60500, outcome: "needs-you", pins: { harness: "codex", model: "gpt-5.5-codex", effort: "medium" } });
    assertNoPromptContent(record);
  });
});

describe("cases, pairs and the baseline", () => {
  it("groups workers sharing one request into a multi-agent case and numbers retries", () => {
    const runs = tempDir();
    const config = tempDir();
    const shared = { version: 1, dispatchedAt: "2026-12-31T23:59:59.000Z", launchedAt: "2027-01-01T00:00:00.000Z", briefBytes: 10, persona: "ellis", request: "feedbeeffeedbeef", briefVariant: "current" };
    claudeRun(runs, config, "wrk_multi0000001", { startup: shared });
    claudeRun(runs, config, "wrk_multi0000002", { startup: { ...shared, persona: "mira" }, tools: [toolLine("2027-01-01T00:00:02.000Z", "Agent", "{}")] });
    const records = startupRecords(runs, { env: { CLAUDE_CONFIG_DIR: config } });
    expect(records).toHaveLength(2);
    const [together] = multiAgentCases(records);
    expect(together).toMatchObject({ kind: "multi-agent", firstUseful: { kind: "evidence", ms: 9000 }, wholeAttemptMs: 601000 });
  });

  it("refuses a pair whose pins aren't known and equal, or whose start or cache state differ", () => {
    const runs = tempDir();
    const config = tempDir();
    const pinned = { version: 1, dispatchedAt: "2027-01-01T00:00:00.000Z", launchedAt: "2027-01-01T00:00:00.000Z", briefBytes: 10, persona: "ellis", request: null, revision: "abc1234", permissions: { fingerprint: "f00d" } };
    const a = startupRecord(claudeRun(runs, config, "wrk_pair00000001", { startup: { ...pinned, briefVariant: "current" } }), { env: { CLAUDE_CONFIG_DIR: config } })!;
    const b = startupRecord(claudeRun(runs, config, "wrk_pair00000002", { startup: { ...pinned, briefVariant: "lean" } }), { env: { CLAUDE_CONFIG_DIR: config } })!;
    // Claude records no effort, so effort must be pinned by the launch before a pair counts.
    expect(pairMismatches(a, b)).toEqual(["effort not recorded"]);
    expect(pairMismatches({ ...a, pins: { ...a.pins, effort: "high" } }, { ...b, pins: { ...b.pins, effort: "high" } })).toEqual([]);
    expect(pairMismatches({ ...a, pins: { ...a.pins, effort: "high" } }, { ...b, start: "resumed", cache: "warm", pins: { ...b.pins, effort: "high", revision: "def5678" } })).toEqual(["revision differs", "fresh against resumed", "cold against warm"]);
  });

  it("reports fresh and resumed, cold and warm separately, with unknowns counted", () => {
    const runs = tempDir();
    const config = tempDir();
    claudeRun(runs, config, "wrk_base00000001");
    claudeRun(runs, config, "wrk_base00000002", { resumes: "wrk_base00000001" });
    claudeRun(runs, config, "wrk_base00000003", { transcript: [] });
    const rows = baselineRows(startupRecords(runs, { env: { CLAUDE_CONFIG_DIR: config } }));
    expect(rows.map((row) => `${row.start}/${row.cache}`).sort()).toEqual(["fresh/cold", "fresh/unknown", "resumed/cold"]);
    const unknown = rows.find((row) => row.cache === UNKNOWN)!;
    expect(unknown.known.firstRequest).toBe(0);
    expect(unknown.median.firstRequestUncached).toBeNull();
    assertNoPromptContent(rows);
  });

  it("the guard refuses free text", () => {
    expect(() => assertNoPromptContent({ a: SECRET_BRIEF })).toThrow(/free text/);
  });
});
