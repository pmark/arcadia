import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { appendConversationHandoff } from "../src/loop/sessionHandoffs.js";
import { SessionsReader } from "../src/loop/sessionsView.js";

const NOW = Date.parse("2026-12-31T18:00:00.000Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let dir: string;
let state: string;
let env: NodeJS.ProcessEnv;

const json = (file: string, value: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const said = (id: string, at: string, usage: Record<string, number>) => JSON.stringify({ type: "assistant", timestamp: at, message: { id, usage } });
const transcript = (session: string, lines: string[]) => {
  mkdirSync(path.join(dir, "claude/projects/somewhere"), { recursive: true });
  writeFileSync(path.join(dir, `claude/projects/somewhere/${session}.jsonl`), `${lines.join("\n")}\n`);
};
const run = (id: string, harness: string, log: string, stoppedHoursAgo: number) => {
  json(path.join(state, "runs", id, "meta.json"), { harness });
  const file = path.join(state, "runs", id, "out.log");
  writeFileSync(file, log);
  // An empty log is one that was only ever opened.
  utimesSync(file, new Date(ago(stoppedHoursAgo)), new Date(ago(stoppedHoursAgo)));
};
const attempt = (id: string, over: Record<string, unknown>) => ({ id, persona: "ellis", workerId: `wrk_${id}`, startedAt: ago(3), endedAt: ago(2), outcome: "done", summary: "Did it.", links: [], sessionId: null, ...over });
const task = (id: string, attempts: unknown[], over: Record<string, unknown> = {}) => ({ id, planId: "plan_1", title: `Task ${id}`, acceptance: ["ok"], persona: "ellis", status: "done", dependsOn: [], order: 1, attempts, openCardId: null, createdAt: ago(90), updatedAt: ago(1), ...over });

function project(tasks: unknown[]) {
  new LoopApi(state, env).registerProject({ slug: "a", title: "Project A", repoPath: dir });
  const file = path.join(state, "projects/a.json");
  const stored = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  json(file, { ...stored, plans: [{ id: "plan_1", moduleId: null, title: "The plan", outcome: "x", status: "approved", proposalId: null, priority: 1, approvedAt: ago(90), createdAt: ago(90), updatedAt: ago(90) }], tasks });
}
const reader = (budgetMs?: number) => new SessionsReader({ stateDir: state, env, clock: () => new Date(NOW), ...(budgetMs === undefined ? {} : { budgetMs }) });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "arcadia-sessions-view-"));
  state = path.join(dir, "loop");
  env = { HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, "claude") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("splits tokens by what was read anew, reread from cache and written, for each agent", () => {
  transcript(uuid(1), [
    said("m1", ago(9), { input_tokens: 999, output_tokens: 999 }), // an earlier attempt of the same session
    said("m2", ago(2.5), { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 1 }),
    said("m2", ago(2.5), { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 })
  ]);
  run("wrk_c", "claude", "", 2);
  run("wrk_x", "codex", `${JSON.stringify({ type: "turn.completed", usage: { input_tokens: 50, cached_input_tokens: 40, output_tokens: 3 } })}\n`, 2);
  run("wrk_n", "claude", "", 2);
  project([task("t1", [attempt("c", { sessionId: uuid(1) })]), task("t2", [attempt("x", {})]), task("t3", [attempt("n", { sessionId: uuid(9) })])]);
  const rows = Object.fromEntries(reader().read(24).sessions.map((s) => [s.id, s]));
  expect(rows["worker:c"]).toMatchObject({ agent: "Claude Code", tokens: { input: 15, cached: 100, output: 7 } });
  expect(rows["worker:x"]).toMatchObject({ agent: "Codex", tokens: { input: 10, cached: 40, output: 3 } });
  // No log: unknown, never zero.
  expect(rows["worker:n"]).not.toHaveProperty("tokens");
});

it("remembers counts across a restart, and says how many are left when time runs out", () => {
  transcript(uuid(1), [said("m", ago(2.5), { input_tokens: 4, output_tokens: 2 })]);
  run("wrk_c", "claude", "", 2);
  project([task("t1", [attempt("c", { sessionId: uuid(1) })])]);
  expect(reader(-1).read(24)).toMatchObject({ counting: 1, sessions: [{ id: "worker:c" }] });
  expect(reader().read(24).counting).toBe(0);
  rmSync(path.join(dir, "claude"), { recursive: true });
  expect(reader(-1).read(24)).toMatchObject({ counting: 0, sessions: [{ tokens: { input: 4, cached: 0, output: 2 } }] });
});

it("ends a run when its log stopped, not when it was read again days later", () => {
  run("wrk_late", "codex", "x", 50);
  run("wrk_in", "codex", "x", 5);
  project([task("t1", [attempt("late", { startedAt: ago(51), endedAt: ago(1) })]), task("t2", [attempt("in", { startedAt: ago(6), endedAt: ago(1) })])]);
  const rows = reader().read(24).sessions;
  expect(rows.map((r) => [r.id, r.endedAt])).toEqual([["worker:in", ago(5)]]);
  expect(reader().read(168).sessions).toHaveLength(2);
});

it("shows each handoff with its reason, whether the session carried on or a fresh one took over", () => {
  project([
    task("t1", [attempt("1", { outcome: "failed", usageLimited: true, startedAt: ago(9), endedAt: ago(8) }), attempt("2", { resumedFrom: "1", startedAt: ago(7), endedAt: ago(6), outcome: "failed", stalled: true }), attempt("3", { startedAt: ago(5), endedAt: ago(4), recovery: { situation: "stalled", of: "2" } })]),
    task("t2", [attempt("4", { outcome: "needs-you", startedAt: ago(4), endedAt: ago(3.5) }), attempt("5", { resumedFrom: "4", endedAt: null, outcome: null })], { status: "running" })
  ]);
  appendConversationHandoff(path.join(state, "web"), { at: ago(1), project: "a", from: { agent: "Claude Code", session: "s1" }, to: { agent: "Codex", session: "s2" }, why: "unavailable" });
  const view = reader().read(24);
  expect(view.handoffs.map((h) => [h.to, h.why, h.fresh])).toEqual([
    ["conversation:s2", "unavailable", true], ["worker:5", "answered", false], ["worker:3", "stalled", true], ["worker:2", "usage", false]
  ]);
  const state3 = Object.fromEntries(view.sessions.map((s) => [s.id, s.state]));
  expect(state3).toMatchObject({ "worker:1": "settled", "worker:2": "settled", "worker:3": "done", "worker:5": "working" });
});

it("shows a handoff at the context line once, with its tries, the save's and the restart's tokens, and whether it worked", () => {
  const watch = (id: string, sentAt: string) => json(path.join(state, "runs", id, "context-watch.json"), { version: 1, sessionId: null, checkedAt: sentAt, size: { kind: "measured", tokens: 210_000, window: 1_000_000, line: 200_000, at: sentAt }, sent: { save: sentAt } });
  const received = (id: string) => writeFileSync(path.join(state, "runs", id, "handoff-received"), `${NOW}\n`);
  // Worked on the second try: the first replacement never confirmed the saved work.
  transcript(uuid(1), [said("before", ago(2.8), { input_tokens: 900, output_tokens: 90 }), said("save", ago(2.55), { input_tokens: 10, cache_read_input_tokens: 200, output_tokens: 30 })]);
  transcript(uuid(2), [said("first", ago(1.9), { input_tokens: 40, cache_creation_input_tokens: 2_000, cache_read_input_tokens: 8_000, output_tokens: 5 }), said("later", ago(1.5), { input_tokens: 99_999, output_tokens: 1 })]);
  for (const id of ["wrk_s", "wrk_r1", "wrk_r2"]) run(id, "claude", "", 1);
  watch("wrk_s", ago(2.6));
  received("wrk_r2");
  // Failed: Arcadia stopped it after its one retry, and no new session ever started on the other.
  for (const id of ["wrk_f", "wrk_f1", "wrk_g"]) run(id, "claude", "", 1);
  // Under way: the new session hasn't confirmed yet.
  for (const id of ["wrk_p", "wrk_p1"]) run(id, "codex", "", 1);
  const context = { reason: "The session reached its context line." };
  project([
    task("t1", [
      attempt("s", { sessionId: uuid(1), startedAt: ago(3), endedAt: ago(2.5), outcome: "failed", contextHandoff: context, contextFailures: 0 }),
      attempt("r1", { startedAt: ago(2.4), endedAt: ago(2.1), outcome: "failed", contextFrom: "s", contextFailures: 0 }),
      attempt("r2", { sessionId: uuid(2), startedAt: ago(2), endedAt: ago(1), outcome: "done", contextFrom: "s", contextFailures: 1 })
    ]),
    task("t2", [
      attempt("f", { startedAt: ago(3), endedAt: ago(2.5), outcome: "failed", contextHandoff: context }),
      attempt("f1", { startedAt: ago(2.4), endedAt: ago(2), outcome: "failed", contextFrom: "f", contextFailures: 1, final: true })
    ], { status: "failed" }),
    task("t3", [attempt("g", { startedAt: ago(3), endedAt: ago(2.2), outcome: "failed", contextHandoff: context, contextFailures: 1, final: true })], { status: "failed" }),
    task("t4", [
      attempt("p", { startedAt: ago(3), endedAt: ago(0.5), outcome: "failed", contextHandoff: context }),
      attempt("p1", { startedAt: ago(0.4), endedAt: null, outcome: null, contextFrom: "p", contextFailures: 0 })
    ], { status: "running" })
  ]);
  appendConversationHandoff(path.join(state, "web"), { at: ago(0.2), project: "a", from: { agent: "Claude Code", session: "s1" }, to: { agent: "Claude Code", session: uuid(3) }, why: "context", tokens: 160_000 });
  transcript(uuid(3), [said("c", ago(0.21), { input_tokens: 3_000, cache_read_input_tokens: 1_000, output_tokens: 10 })]);
  const view = reader().read(24);
  expect(view.handoffs.map((h) => [h.key, h.from, h.to, h.why, h.outcome, h.retried, h.saveStep])).toEqual([
    [`conversation:${uuid(3)}:${ago(0.2)}`, "conversation:s1", `conversation:${uuid(3)}`, "context", "worked", false, false],
    ["context:p", "worker:p", "worker:p1", "context", "pending", false, true],
    ["context:s", "worker:s", "worker:r2", "context", "worked", true, true],
    ["context:g", "worker:g", null, "context", "failed", true, true],
    ["context:f", "worker:f", "worker:f1", "context", "failed", true, true]
  ]);
  const by = Object.fromEntries(view.handoffs.map((h) => [h.key, h]));
  // The save: only what the old session used after Arcadia's note. The restart: all the new session's first request read.
  expect(by["context:s"]).toMatchObject({ at: ago(2), agents: ["Claude Code", "Claude Code"], taskId: "t1", tokens: { save: 240, restart: 10_040 } });
  expect(by[`conversation:${uuid(3)}:${ago(0.2)}`].tokens).toEqual({ restart: 4_000 });
  // No log: unknown, never zero.
  expect(by["context:f"]).not.toHaveProperty("tokens");
  // The sessions each side held are still listed, and the new one says where it came from.
  expect(view.sessions.find((r) => r.id === "worker:r2")).toMatchObject({ from: "worker:s" });
});

it("calls work stuck only when nothing will pick it up", () => {
  const failed = (id: string, over: Record<string, unknown> = {}) => attempt(id, { outcome: "failed", summary: "Broke.", ...over });
  project([
    task("stuck", [failed("1")], { status: "failed" }),
    task("asked", [failed("2")], { status: "needs-you" }),
    task("held", [failed("3")], { status: "failed", onHold: { at: ago(1), choice: "leave" } }),
    task("retrying", [failed("4", { recovering: true })], { status: "failed" }),
    task("queued", [failed("7")], { status: "ready" }),
    task("just", [failed("5", { endedAt: ago(0.1) })], { status: "failed" }),
    task("old", [failed("6", { startedAt: ago(300), endedAt: ago(299) })], { status: "failed" })
  ]);
  json(path.join(state, "cards.json"), { schema: 1, batches: [], cards: [{ id: "c1", project: "a", taskId: "asked", kind: "failed", questionKey: "task:asked", title: "What now?", body: "", links: [], options: [{ id: "retry", label: "Retry", consequence: "" }], recommended: null, createdAt: ago(1), batchId: null, answer: null }] });
  json(path.join(state, "pr-flow.json"), { prs: { "me/a#7": { stage: "needs-fix", headSha: "x", since: ago(2) }, "me/a#8": { stage: "needs-fix", headSha: "x", since: ago(0.1) } } });
  const view = reader().read(24);
  expect(view.stuck.map((s) => s.key).sort()).toEqual(["pr:me/a#7", "worker:1", "worker:6"]);
  expect(view.sessions.find((s) => s.id === "worker:2")?.state).toBe("waiting");
});

it("counts a pull request as finished when its last review passed and it is no longer open", () => {
  project([]);
  const review = (number: number, verdict: string, hours: number) => `${JSON.stringify({ repo: "me/a", number, headSha: "h", verdict, findings: [{}], sessionId: null, startedAt: ago(hours + 0.1), endedAt: ago(hours) })}\n`;
  mkdirSync(path.join(state, "web"));
  appendFileSync(path.join(state, "web/reviews.jsonl"), `${review(1, "blocking", 5)}${review(1, "pass", 4)}${review(2, "pass", 4)}${review(2, "blocking", 3)}${review(3, "pass", 2)}not json\n`);
  json(path.join(state, "pr-flow.json"), { prs: { "me/a#3": { stage: "ready", headSha: "h", since: ago(1) } }, sweptAt: ago(0.1), landed: [{ repo: "me/a", number: 1, title: "Add it", project: "a", at: ago(3) }] });
  const view = reader().read(24);
  expect(view.finishedPrs).toEqual([{ pr: "me/a#1", project: "a", title: "Add it", at: ago(4) }]);
  // Without a sweep since, nobody knows it closed.
  json(path.join(state, "pr-flow.json"), { prs: {}, sweptAt: ago(10) });
  expect(reader().read(24).finishedPrs).toEqual([]);
  expect(view.sessions.find((s) => s.pr === "me/a#2" && s.state === "changes")).toMatchObject({ project: "a", title: "Pull request #2", summary: "1 finding" });
});

it("lists each Project's conversation, with only what it used in the chosen time", () => {
  project([]);
  transcript(uuid(5), [said("old", ago(70), { input_tokens: 100, output_tokens: 1 }), said("new", ago(1), { input_tokens: 7, output_tokens: 2 })]);
  json(path.join(state, "web/coordinator-sessions.agent-sdk.json"), { a: { session: uuid(5) } });
  json(path.join(state, "web/coordinator-sessions.codex.json"), { a: { session: uuid(8) } });
  const r = reader();
  expect(r.read(24).sessions).toMatchObject([{ kind: "conversation", state: "open", startedAt: ago(70), endedAt: ago(1), tokens: { input: 7, output: 2 } }]);
  expect(r.read(168).sessions[0].tokens).toMatchObject({ input: 107, output: 3 });
  expect(r.read(24).gaps[0]).toContain("1 conversation has no log here");
});

it("lists a session per topic from a file keyed by Project and topic", () => {
  project([]);
  transcript(uuid(5), [said("new", ago(1), { input_tokens: 7, output_tokens: 2 })]);
  json(path.join(state, "web/coordinator-sessions.agent-sdk.json"), { "a|topic:reader-photos": { session: uuid(5), project: "a", thread: "topic:reader-photos" } });
  expect(reader().read(24).sessions).toMatchObject([{ kind: "conversation", project: "a", state: "open" }]);
});

it("says a conversation is being answered while its log is being written", () => {
  project([]);
  transcript(uuid(5), [said("new", ago(1 / 60), { input_tokens: 7, output_tokens: 2 })]);
  json(path.join(state, "web/coordinator-sessions.agent-sdk.json"), { a: { session: uuid(5) } });
  expect(reader().read(24).sessions).toMatchObject([{ kind: "conversation", state: "working", endedAt: null, tokens: { input: 7 } }]);
});

it("follows a long conversation as its log grows, and keeps its start", () => {
  project([]);
  const file = path.join(dir, `claude/projects/somewhere/${uuid(6)}.jsonl`);
  transcript(uuid(6), [said("old", ago(5), { input_tokens: 1, output_tokens: 1 })]);
  json(path.join(state, "web/coordinator-sessions.agent-sdk.json"), { a: { session: uuid(6) } });
  const r = reader();
  expect(r.read(24).sessions).toMatchObject([{ state: "open", startedAt: ago(5), endedAt: ago(5) }]);
  const long = "x".repeat(300_000);
  appendFileSync(file, `\n{"text":"${long}"}\n{"timestamp":"${ago(2)}"}\n`);
  expect(r.read(24).sessions).toMatchObject([{ state: "open", startedAt: ago(5), endedAt: ago(2) }]);
  // A last line longer than the part read: the whole log still gives its last time.
  appendFileSync(file, `{"timestamp":"${ago(1)}","text":"${long}"}\n`);
  expect(r.read(24).sessions).toMatchObject([{ startedAt: ago(5), endedAt: ago(1) }]);
});

it("keeps the end of a worker that was stopped before it wrote anything", () => {
  // Claude Code writes its run log only with its last answer, so a stopped run's log is as old as its start.
  run("wrk_k", "claude", "", 8);
  transcript(uuid(1), [said("m", ago(5), { input_tokens: 9, output_tokens: 1 })]);
  utimesSync(path.join(dir, `claude/projects/somewhere/${uuid(1)}.jsonl`), new Date(ago(2.2)), new Date(ago(2.2)));
  project([task("t1", [attempt("k", { sessionId: uuid(1), startedAt: ago(8), outcome: "failed", stalled: true })])]);
  expect(reader().read(24).sessions[0]).toMatchObject({ endedAt: ago(2), tokens: { input: 9, output: 1 } });
});

it("counts only what a worker did, not a release the loop drove or work finished another way", () => {
  project([
    task("t1", [attempt("h", { workerId: null, endedAt: null, outcome: null, hostDeploy: { phase: "waiting" } })], { status: "running" }),
    task("t2", [attempt("1", { outcome: "failed", startedAt: ago(5), endedAt: ago(4) }), attempt("m", { workerId: null })])
  ]);
  const view = reader().read(24);
  expect(view.sessions.map((s) => [s.id, s.state])).toEqual([["worker:1", "settled"]]);
  expect(view.handoffs).toEqual([]);
});

it("shows every session that held a conversation, on either agent, and a review under way", () => {
  project([]);
  transcript(uuid(5), [said("m", ago(6), { input_tokens: 7, output_tokens: 2 })]);
  const day = path.join(dir, "codex/sessions/2026/12/31");
  mkdirSync(day, { recursive: true });
  const total = (at: string, input: number, cached: number, output: number) => JSON.stringify({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } } });
  writeFileSync(path.join(day, `rollout-2026-12-31T08-00-00-${uuid(8)}.jsonl`), [total(ago(30), 100, 0, 10), total(ago(3), 150, 40, 12), total(ago(2), 150, 40, 12), total(ago(1), 260, 100, 20)].join("\n"));
  env.CODEX_HOME = path.join(dir, "codex");
  json(path.join(state, "web/coordinator-sessions.codex.json"), { a: { session: uuid(8) } });
  appendConversationHandoff(path.join(state, "web"), { at: ago(4), project: "a", from: { agent: "Claude Code", session: uuid(5) }, to: { agent: "Codex", session: uuid(8) }, why: "unavailable" });
  const view = reader().read(24, [{ repo: "me/a", number: 4, headSha: "h", startedAt: ago(0.1) }]);
  expect(view.sessions.map((s) => [s.kind, s.agent, s.state, s.tokens])).toEqual([
    ["review", undefined, "working", undefined],
    ["conversation", "Codex", "open", { input: 60, cached: 100, output: 10 }],
    ["conversation", "Claude Code", "done", { input: 7, cached: 0, output: 2 }]
  ]);
});

it("lists watched sessions for the whole period, and counts every kind of yes as one", () => {
  project([]);
  json(path.join(state, "sessions.json"), { schema: "arcadia-direct-sessions-v1", watch: {}, sessions: [{ key: "claude:w", agent: "claude", sessionId: "w", registeredBy: "reported", folder: null, branch: null, project: "a", taskId: null, planId: null, linkedBy: null, purpose: "Look around", role: null, phase: null, result: null, startedAt: ago(50), lastEvidenceAt: ago(48), lastEvidence: "Reported", endedAt: ago(48) }] });
  const permit = (id: string, optionId: string) => ({ id, project: "a", taskId: null, kind: "needs-you", questionKey: `permit:${id}`, title: "Ellis wants to run git", body: "", links: [], options: [], recommended: null, createdAt: ago(1), batchId: null, answer: { optionId, note: null, answeredAt: ago(1), by: "operator" } });
  json(path.join(state, "cards.json"), { schema: 1, batches: [], cards: ["allow", "always", "standing", "deny"].map((o) => permit(o, o)) });
  expect(reader().read(24).sessions).toEqual([]);
  const week = reader().read(168);
  expect(week.sessions).toMatchObject([{ kind: "direct", title: "Look around", state: "done" }]);
  expect(week.permits.map((p) => p.allowed)).toEqual([true, true, true, false]);
});

it("doesn't let a session picked up again later move the end of the run before it, nor blame it for a try that never started", () => {
  run("wrk_1", "claude", "x", 20);
  transcript(uuid(1), [said("m", ago(20.5), { input_tokens: 9, output_tokens: 1 }), said("n", ago(1), { input_tokens: 5, output_tokens: 1 })]);
  project([task("t1", [
    attempt("1", { sessionId: uuid(1), startedAt: ago(21), endedAt: ago(5), outcome: "failed" }),
    attempt("2", { workerId: null, startedAt: ago(4.5), endedAt: ago(4.5), outcome: "failed" }),
    attempt("3", { sessionId: uuid(1), resumedFrom: "1", recovery: { situation: "no-start", of: "2" } })
  ])]);
  const view = reader().read(24);
  expect(view.sessions.find((s) => s.id === "worker:1")).toMatchObject({ endedAt: ago(20), tokens: { input: 9 } });
  expect(view.handoffs).toMatchObject([{ from: "worker:1", to: "worker:3", why: "resumed" }]);
});
