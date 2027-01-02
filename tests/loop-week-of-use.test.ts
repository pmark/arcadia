import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { appendConversationHandoff } from "../src/loop/sessionHandoffs.js";
import { weekOfUse, weekOfUseLines } from "../src/loop/weekOfUse.js";

const HOUR = 3_600_000;
const PROOF = Date.parse("2027-01-02T00:00:00.000Z");
/** Hours after the proof passed. */
const at = (hours: number) => new Date(PROOF + hours * HOUR).toISOString();
const NOW = PROOF + 8 * 24 * HOUR;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let dir: string;
let state: string;
let env: NodeJS.ProcessEnv;

const json = (file: string, value: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const said = (id: string, when: string, usage: Record<string, number>) => JSON.stringify({ type: "assistant", timestamp: when, message: { id, usage } });
const transcript = (session: string, lines: string[]) => {
  mkdirSync(path.join(dir, "claude/projects/somewhere"), { recursive: true });
  writeFileSync(path.join(dir, `claude/projects/somewhere/${session}.jsonl`), `${lines.join("\n")}\n`);
};
const run = (id: string) => {
  json(path.join(state, "runs", id, "meta.json"), { harness: "claude" });
  writeFileSync(path.join(state, "runs", id, "out.log"), "");
};
const attempt = (id: string, over: Record<string, unknown>) => ({ id, persona: "ellis", workerId: `wrk_${id}`, startedAt: at(3), endedAt: at(4), outcome: "done", summary: "Did it.", links: [], sessionId: null, ...over });
const task = (id: string, attempts: unknown[], over: Record<string, unknown> = {}) => ({ id, planId: "plan_1", title: `Task ${id}`, acceptance: ["ok"], persona: "ellis", status: "done", dependsOn: [], order: 1, attempts, openCardId: null, createdAt: at(1), updatedAt: at(5), ...over });

function project(slug: string, tasks: unknown[]) {
  new LoopApi(state, env).registerProject({ slug, title: `Project ${slug}`, repoPath: dir });
  const file = path.join(state, `projects/${slug}.json`);
  const stored = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  json(file, { ...stored, plans: [{ id: "plan_1", moduleId: null, title: "The plan", outcome: "x", status: "approved", proposalId: null, priority: 1, approvedAt: at(0), createdAt: at(0), updatedAt: at(0) }], tasks });
}
const message = (slug: string, m: Record<string, unknown>) => {
  mkdirSync(path.join(state, "conversations"), { recursive: true });
  appendFileSync(path.join(state, "conversations", `${slug}.jsonl`), `${JSON.stringify({ project: slug, ...m })}\n`);
};
const op = (id: string, hours: number, text: string, over: Record<string, unknown> = {}) => ({ id, at: at(hours), from: { kind: "operator" }, parts: [{ kind: "text", text }], ...over });
const reply = (id: string, hours: number, parts: unknown[] = [{ kind: "text", text: "On it." }]) => ({ id, at: at(hours), from: { kind: "persona", persona: "rowan" }, parts });
const mark = (event: Record<string, unknown>) => {
  mkdirSync(path.join(state, "operators/operator"), { recursive: true });
  appendFileSync(path.join(state, "operators/operator/threads.jsonl"), `${JSON.stringify(event)}\n`);
};
const report = () => weekOfUse({ stateDir: state, proofPassedAt: new Date(PROOF), env, clock: () => new Date(NOW) });

/** Every file under the folder, with its bytes and time, to prove nothing was written. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const file = path.join(folder, name);
      const stat = statSync(file);
      if (stat.isDirectory()) walk(file);
      else out[path.relative(root, file)] = `${stat.mtimeMs}:${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
    }
  };
  walk(root);
  return out;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "arcadia-week-of-use-"));
  state = path.join(dir, "loop");
  env = { HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, "claude") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("counts the week's messages as filed right, moved or asked, against the plan's bar", () => {
  project("a", []);
  project("b", []);
  message("a", op("before", -1, "Before the week")); // not in the week
  message("a", op("m1", 1, "Fix the reader photos", { about: { kind: "topic", id: "general" }, route: { sure: true, by: "plain" } }));
  message("a", reply("r1", 1.1));
  message("a", op("m2", 2, "And the other one?", { route: { sure: false, by: "none" } }));
  message("a", op("m3", 3, "Put it under the invoice topic", { about: { kind: "topic", id: "general" }, route: { sure: true, by: "model" } }));
  mark({ kind: "move", at: at(3.5), project: "a", messageId: "m3", to: "topic:invoices" });
  message("a", op("m4", 4, "About this card", { about: { kind: "card", id: "card_1" } }));
  message("a", op("m5", 5, "Undone again", { about: { kind: "topic", id: "general" } }));
  mark({ kind: "move", at: at(5.1), project: "a", messageId: "m5", to: "topic:x" });
  mark({ kind: "move", at: at(5.2), project: "a", messageId: "m5", to: "topic:general" });
  // Moved here from another Project by the operator.
  message("b", op("m6", 6, "This is about B", { about: { kind: "topic", id: "this-is-b" }, projectMove: { from: { project: "a", key: "topic:general" }, ids: ["m6"] } }));
  message("a", op("after", 24 * 7 + 1, "After the week"));

  const w = report();
  expect(w.window).toEqual({ from: at(0), to: at(24 * 7) });
  expect(w.messages).toEqual({ operator: 6, named: 1, scored: 5, filedRight: 2, moved: 2, asked: 1, wrongButSure: 2, rightPct: 40, wrongButSurePct: 40, meetsBar: false });
});

it("finds starts in the wrong Project and ideas that started work by themselves", () => {
  project("a", [
    task("t_ok", []),
    task("t_unsure", []),
    task("t_idea", []),
    task("t_start", [], { conversationIdea: { messageId: "m3", context: "x" }, createdAt: at(10) })
  ]);
  project("b", [task("t_b", [])]);
  message("a", op("m1", 1, "Build the intake form"));
  message("a", reply("r1", 1.1, [{ kind: "text", text: "Started." }, { kind: "started", tasks: ["t_ok"] }]));
  message("a", op("m2", 2, "Do that for it", { route: { sure: false, by: "none" } }));
  message("a", reply("r2", 2.1, [{ kind: "started", tasks: ["t_unsure"] }]));
  message("a", op("m3", 3, "Maybe one day a dark theme"));
  message("a", reply("r3", 3.1, [{ kind: "text", text: "Saved here." }, { kind: "start-idea", messageId: "m3" }]));
  // The operator pressed Start later: that start is theirs, not the idea's.
  message("a", reply("r3b", 10, [{ kind: "started", tasks: ["t_start"] }]));
  message("a", op("m4", 11, "An idea: weekly digest"));
  message("a", reply("r4", 11.1, [{ kind: "start-idea", messageId: "m4" }, { kind: "started", tasks: ["t_idea"] }]));
  message("a", op("m5", 12, "Fix it"));
  message("a", reply("r5", 12.1, [{ kind: "ref", ref: { kind: "task", id: "t_b" } }]));

  const w = report();
  expect(w.starts.total).toBe(5);
  expect(w.starts.wrongProject.map((s) => [s.message, s.task])).toEqual([["m2", "t_unsure"], ["m5", "t_b"]]);
  expect(w.starts.wrongProject[1].why).toBe("It started in b, not a.");
  expect(w.ideas).toMatchObject({ saved: 2, startedByStart: 1, startedWork: [{ message: "m4", task: "t_idea" }] });
});

it("counts the week's handoffs, their failures and tokens, and leaves out the rest", () => {
  const context = { reason: "The session reached its context line." };
  for (const id of ["wrk_g", "wrk_late"]) run(id);
  project("a", [
    task("t_fail", [attempt("g", { startedAt: at(3), endedAt: at(4), outcome: "failed", contextHandoff: context, contextFailures: 1, final: true })], { status: "failed" }),
    task("t_late", [attempt("late", { startedAt: at(24 * 7 + 2), endedAt: at(24 * 7 + 3), outcome: "failed", contextHandoff: context, contextFailures: 1, final: true })], { status: "failed" })
  ]);
  appendConversationHandoff(path.join(state, "web"), { at: at(20), project: "a", from: { agent: "Claude Code", session: "s1" }, to: { agent: "Claude Code", session: uuid(3) }, why: "context", tokens: 160_000 });
  transcript(uuid(3), [said("c", at(20.01), { input_tokens: 3_000, cache_read_input_tokens: 1_000, output_tokens: 10 })]);

  const w = report();
  expect(w.handoffs).toMatchObject({ total: 2, worker: 1, conversation: 1, worked: 1, failed: 1, pending: 0, byWhy: { context: 2 } });
  expect(w.handoffs.list.map((h) => [h.at, h.outcome])).toEqual([[at(20), "worked"], [at(4), "failed"]]);
  expect(w.failures.handoffs).toBe(1);
  expect(w.tokens).toMatchObject({ handoffSave: 0, handoffRestart: 4_000, handoffsUnmeasured: 1 });
  expect(w.tokens.sessionsMeasured).toBeGreaterThanOrEqual(1);
});

it("names each time the operator had to choose a session or write a handoff, with the smallest fix", () => {
  for (const id of ["wrk_s1", "wrk_s2", "wrk_h1", "wrk_h2", "wrk_n"]) run(id);
  mkdirSync(path.join(state, "runs/wrk_n/notes"), { recursive: true });
  writeFileSync(path.join(state, "runs/wrk_n/notes", `${String(Date.parse(at(30))).padStart(15, "0")}-abcdef12.md.delivered`), "Write a handoff and start a fresh session\n");
  writeFileSync(path.join(state, "runs/wrk_n/notes", `${String(Date.parse(at(31))).padStart(15, "0")}-arcadia-save.md.delivered`), "Arcadia's own save note: handoff\n");
  project("a", [
    task("t_resume", [
      attempt("s1", { startedAt: at(1), endedAt: at(2), outcome: "failed", summary: "It went quiet." }),
      attempt("s2", { startedAt: at(5), launchedBy: "operator", resumedFrom: "s1" })
    ]),
    task("t_retry", [
      attempt("h1", { startedAt: at(6), endedAt: at(7), outcome: "failed", final: true, summary: "Arcadia stopped the handoff. The daily start limit is reached.\nThe original working copy is reserved." }),
      attempt("h2", { startedAt: at(9), launchedBy: "operator" })
    ]),
    task("t_note", [attempt("n", { startedAt: at(29), endedAt: at(32) })])
  ]);
  message("a", op("m1", 40, "Please resume the old session for this"));
  message("a", op("m2", 41, "Make the button bigger"));
  json(path.join(state, "sessions.json"), { schema: "arcadia-direct-sessions-v1", watch: {}, sessions: [
    { key: `claude:${uuid(7)}`, agent: "claude", sessionId: uuid(7), registeredBy: "found", folder: dir, branch: null, project: "a", taskId: null, planId: null, linkedBy: null, purpose: null, role: null, phase: null, result: null, startedAt: at(50), lastEvidenceAt: at(51), lastEvidence: "transcript", endedAt: at(51) }
  ] });

  const steps = report().operatorSteps;
  expect(steps.map((s) => [s.at, s.kind, s.record])).toEqual([
    [at(5), "resumed-session", "task t_resume, attempt s2"],
    [at(9), "retried-handoff", "task t_retry, attempt h2"],
    [at(30), "wrote-handoff", `task t_note, worker note ${String(Date.parse(at(30))).padStart(15, "0")}-abcdef12`],
    [at(40), "wrote-handoff", "message m1"],
    [at(50), "opened-session", `direct:${uuid(7)}`]
  ]);
  expect(steps[0].fix).toContain("It went quiet.");
  expect(steps[1].fix).toContain("The daily start limit is reached.");
  for (const s of steps) expect(s.fix.length).toBeGreaterThan(20);
  // The report names records, never the operator's words.
  expect(JSON.stringify(steps)).not.toContain("resume the old session");
});

it("uses only Arcadia's records: it writes nothing, raises no card and refuses before the week is over", () => {
  project("a", [task("t1", [attempt("x", { startedAt: at(2) })])]);
  run("wrk_x");
  message("a", op("m1", 1, "Hello", { route: { sure: true, by: "plain" } }));
  appendConversationHandoff(path.join(state, "web"), { at: at(20), project: "a", from: { agent: "Claude Code", session: "s1" }, to: { agent: "Claude Code", session: uuid(3) }, why: "failed" });
  transcript(uuid(3), [said("c", at(20.01), { input_tokens: 10, output_tokens: 1 })]);
  const before = snapshot(dir);
  const cards = new LoopApi(state, env).listCards({ open: false, limit: 50 }).length;

  const w = report();
  expect(weekOfUseLines(w).join("\n")).toContain("Filed right 1 (100%)");
  expect(snapshot(dir)).toEqual(before);
  expect(new LoopApi(state, env).listCards({ open: false, limit: 50 }).length).toBe(cards);
  expect(() => weekOfUse({ stateDir: state, proofPassedAt: new Date(PROOF), env, clock: () => new Date(PROOF + 6 * 24 * HOUR) })).toThrow(/week isn't over/);
});
