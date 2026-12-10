import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runQuestionAckCommand, runQuestionAnswerCommand, runQuestionAskCommand, runQuestionShowCommand, runQuestionWithdrawCommand } from "../src/commands/question.js";
import { runReviewRequiredCommand } from "../src/commands/review.js";
import { openDatabase, withDatabase } from "../src/db/connection.js";
import { DECISION_CARD_EXCLUDED_KINDS } from "../src/decisions/card.js";
import { applyMigrations } from "../src/db/schema.js";
import { answerOperatorQuestion } from "../src/operatorQuestions/store.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const NOW = new Date("2026-12-10T12:00:00.000Z");
let root: string;
let workspace: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "arcadia-oq-"));
  workspace = path.join(root, "workspace");
  initWorkspace(workspace);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function question(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asker: "Rowan g49",
    kind: "scope",
    question: "Which route do we take for the Desk?",
    options: [
      { label: "Ship the record first", consequence: "The Desk waits one session; no card changes yet.", cost: "one session", forecloses: "nothing" },
      { label: "Ship both together", consequence: "One larger candidate PR to review." },
      { letter: "C", label: "Defer", consequence: "Nothing is built this week." }
    ],
    recommendation: { letter: "A", confidence: "high", rationale: "Smallest reversible step." },
    blocks: "Plan decision-desk",
    deadline: "2026-12-12T00:00:00Z",
    ...overrides
  };
}

function ask(body: unknown, workspacePath = workspace) {
  const file = path.join(root, `q-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(body));
  return runQuestionAskCommand({ workspace: workspacePath, file, now: NOW }).data.question;
}

/** Row counts of every table except operator_questions, so a test can prove nothing else was written. */
function otherTableCounts(): Record<string, number> {
  return withDatabase(workspace, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    return Object.fromEntries(tables.filter((t) => t !== "operator_questions").map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
  });
}

function questionRows(): unknown[] {
  return withDatabase(workspace, (db) => db.prepare("SELECT * FROM operator_questions ORDER BY id").all());
}

describe("operator_questions table", () => {
  it("is additive: it carries the planned columns and leaves review_items and the other tables unchanged", () => {
    const columns = withDatabase(workspace, (db) => (db.prepare("PRAGMA table_info(operator_questions)").all() as Array<{ name: string }>).map((c) => c.name));
    for (const required of ["id", "revision", "status", "asker", "kind", "question", "options", "recommendation", "deadline", "blocks", "answer", "ack", "created_at", "updated_at"]) {
      expect(columns).toContain(required);
    }
    // Re-applying the migrations is a no-op for every other table, review_items included.
    const schemaOf = () => withDatabase(workspace, (db) => db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '%operator_questions%' ORDER BY name").all());
    const before = schemaOf();
    withDatabase(workspace, (db) => applyMigrations(db));
    expect(schemaOf()).toEqual(before);
    expect(before.some((entry) => (entry as { name: string }).name === "review_items")).toBe(true);
  });
});

describe("question ask", () => {
  it("files an open question at revision 1 with letters, consequences and the recommendation", () => {
    const filed = ask(question());
    expect(filed).toMatchObject({ revision: 1, status: "open", asker: "Rowan g49", kind: "scope", answer: null, ack: null, blocks: "Plan decision-desk" });
    expect(filed.id).toMatch(/^oq-[0-9a-f]{8}$/);
    expect(filed.options.map((o) => o.letter)).toEqual(["A", "B", "C"]);
    expect(filed.recommendation).toEqual({ letter: "A", confidence: "high", rationale: "Smallest reversible step." });
    expect(filed.deadline).toBe("2026-12-12T00:00:00.000Z");
  });

  const refusals: Array<[string, Record<string, unknown>, RegExp]> = [
    ["more than 4 options", { options: ["A", "B", "C", "D", "E"].map((l) => ({ label: l, consequence: `c${l}` })) }, /at most 4 options/],
    ["an option with no consequence", { options: [{ label: "x", consequence: "y" }, { label: "no consequence" }] }, /consequence is required/],
    ["an option with a blank consequence", { options: [{ label: "x", consequence: "y" }, { label: "blank", consequence: "  " }] }, /consequence is required/],
    ["a top-level default", { default: "A" }, /never closed by silence/],
    ["an auto_decide field", { auto_decide: true }, /never closed by silence/],
    ["a settle_default field", { settle_default: "B" }, /never closed by silence/],
    ["a camelCase autoDecide field", { autoDecide: "A" }, /never closed by silence/],
    ["a default inside an option", { options: [{ label: "x", consequence: "y", default: true }, { label: "z", consequence: "w" }] }, /never closed by silence/],
    ["a default inside the recommendation", { recommendation: { letter: "A", confidence: "high", default: "A" } }, /never closed by silence/],
    ["an unknown field", { priority: "urgent" }, /Unknown question field/],
    ["a recommendation for a missing option", { recommendation: { letter: "D", confidence: "high" } }, /does not have/],
    ["a missing recommendation", { recommendation: undefined }, /recommendation must be a JSON object/],
    ["one option only", { options: [{ label: "x", consequence: "y" }] }, /at least 2 options/]
  ];
  for (const [name, overrides, message] of refusals) {
    it(`refuses ${name} and writes nothing`, () => {
      const before = otherTableCounts();
      expect(() => ask(question(overrides))).toThrow(message);
      expect(questionRows()).toEqual([]);
      expect(otherTableCounts()).toEqual(before);
    });
  }

  it("refuses every kind in DECISION_CARD_EXCLUDED_KINDS, in any case, and writes nothing", () => {
    expect(DECISION_CARD_EXCLUDED_KINDS.size).toBeGreaterThan(0);
    for (const kind of DECISION_CARD_EXCLUDED_KINDS) {
      expect(() => ask(question({ kind }))).toThrow(/is refused/);
      expect(() => ask(question({ kind: kind.toUpperCase() }))).toThrow(/is refused/);
      expect(() => ask(question({ kind: kind.replaceAll("-", "_") }))).toThrow(/is refused/);
      expect(() => ask(question({ kind: ` ${kind.replaceAll("-", " ")} ` }))).toThrow(/is refused/);
    }
    expect(questionRows()).toEqual([]);
  });

  it("refuses to supersede a question that is not answered, and replaces an answered one without editing it", () => {
    const first = ask(question());
    expect(() => ask(question({ supersedes: first.id }))).toThrow(/is open; only an answered question/);
    expect(() => ask(question({ supersedes: "oq-00000000" }))).toThrow(/does not exist/);
    const answered = runQuestionAnswerCommand({ workspace, id: first.id, letter: "a", expectRevision: "1", now: NOW }).data.question;
    const replacement = ask(question({ supersedes: first.id, question: "Revised question?" }));
    expect(replacement).toMatchObject({ status: "open", revision: 1, supersedes: first.id });
    const old = runQuestionShowCommand({ workspace, id: first.id }).data.questions[0];
    expect(old.supersededBy).toEqual([replacement.id]);
    expect({ ...old, supersededBy: [] }).toEqual({ ...answered, supersededBy: [] });
  });
});

describe("question answer", () => {
  it("records only the selection, bumps the revision and refuses a second answer", () => {
    const filed = ask(question());
    const answered = runQuestionAnswerCommand({ workspace, id: filed.id, letter: "b", expectRevision: "1", channel: "chat", now: NOW }).data.question;
    expect(answered).toMatchObject({ status: "answered", revision: 2, answer: { letter: "B", channel: "chat", at: NOW.toISOString() } });
    expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "2" })).toThrow(/already answered/);
    expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "1" })).toThrow(/already answered/);
    expect(runQuestionShowCommand({ workspace, id: filed.id }).data.questions[0].answer?.letter).toBe("B");
  });

  it("refuses the desk channels and any unknown channel from the CLI, writing nothing", () => {
    const filed = ask(question());
    const before = JSON.stringify(questionRows());
    for (const channel of ["desk", "desk-press", "Desk", "carrier-pigeon"]) {
      expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "1", channel })).toThrow(/--channel must be one of cli, chat, discord/);
    }
    expect(JSON.stringify(questionRows())).toBe(before);
    for (const channel of ["cli", "chat", "discord"]) {
      const other = ask(question());
      expect(runQuestionAnswerCommand({ workspace, id: other.id, letter: "A", expectRevision: "1", channel }).data.question.answer?.channel).toBe(channel);
    }
  });

  it("refuses a stale revision, an unknown letter and an unknown id, writing nothing", () => {
    const filed = ask(question());
    const before = JSON.stringify(questionRows());
    expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "7" })).toThrow(/revision 1, not 7/);
    expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "D", expectRevision: "1" })).toThrow(/no option D/);
    expect(() => runQuestionAnswerCommand({ workspace, id: "oq-deadbeef", letter: "A", expectRevision: "1" })).toThrow(/does not exist/);
    expect(() => runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "one" })).toThrow(/whole number/);
    expect(JSON.stringify(questionRows())).toBe(before);
  });

  it("refuses the second of two answers that both hold revision 1, on separate connections", () => {
    const filed = ask(question());
    const first = openDatabase(workspace);
    const second = openDatabase(workspace);
    try {
      // Both callers hold revision 1; the conditional UPDATE lets the first through and refuses the stale second. The real race is the CLI test below.
      const outcomes = [
        () => answerOperatorQuestion(first, { id: filed.id, letter: "A", expectRevision: 1, channel: "cli", now: NOW }),
        () => answerOperatorQuestion(second, { id: filed.id, letter: "B", expectRevision: 1, channel: "chat", now: NOW })
      ].map((attempt) => { try { return attempt(); } catch (error) { return error as Error; } });
      const winners = outcomes.filter((o) => !(o instanceof Error));
      expect(winners).toHaveLength(1);
      expect(outcomes.filter((o) => o instanceof Error)).toHaveLength(1);
      const stored = runQuestionShowCommand({ workspace, id: filed.id }).data.questions[0];
      expect(stored.revision).toBe(2);
      expect(stored.answer?.channel).toBe("cli");
    } finally {
      first.close();
      second.close();
    }
  });

  it("lets exactly one of two concurrent CLI processes win", async () => {
    const filed = ask(question());
    const cli = path.resolve("src/cli.ts");
    const run = (letter: string) => new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(process.execPath, ["--import", "tsx", cli, "question", "answer", filed.id, letter, "--expect-revision", "1", "--workspace", workspace, "--json"], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (chunk) => { out += String(chunk); });
      child.stderr.on("data", (chunk) => { out += String(chunk); });
      child.on("close", (code) => resolve({ code, out }));
    });
    const results = await Promise.all([run("A"), run("B")]);
    expect(results.filter((r) => r.code === 0)).toHaveLength(1);
    expect(results.filter((r) => r.code !== 0)).toHaveLength(1);
    const stored = runQuestionShowCommand({ workspace, id: filed.id }).data.questions[0];
    expect(stored).toMatchObject({ status: "answered", revision: 2 });
  }, 60_000);
});

describe("question withdraw", () => {
  it("withdraws an open question and refuses once answered or already withdrawn", () => {
    const open = ask(question());
    expect(runQuestionWithdrawCommand({ workspace, id: open.id, now: NOW }).data.question).toMatchObject({ status: "withdrawn", revision: 2 });
    expect(() => runQuestionWithdrawCommand({ workspace, id: open.id })).toThrow(/already withdrawn/);
    expect(() => runQuestionAnswerCommand({ workspace, id: open.id, letter: "A", expectRevision: "2" })).toThrow(/already withdrawn/);

    const answered = ask(question());
    runQuestionAnswerCommand({ workspace, id: answered.id, letter: "A", expectRevision: "1" });
    const before = JSON.stringify(questionRows());
    expect(() => runQuestionWithdrawCommand({ workspace, id: answered.id })).toThrow(/already answered/);
    expect(JSON.stringify(questionRows())).toBe(before);
  });
});

describe("question ack", () => {
  it("records the acknowledging session on show and touches no answer field", () => {
    const filed = ask(question());
    expect(() => runQuestionAckCommand({ workspace, id: filed.id, session: "Rowan g49" })).toThrow(/only an answered question/);
    const answered = runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "1", now: NOW }).data.question;
    const acked = runQuestionAckCommand({ workspace, id: filed.id, session: "Rowan g49", now: new Date("2026-12-10T13:00:00.000Z") }).data;
    expect(acked.created).toBe(true);
    const shown = runQuestionShowCommand({ workspace, id: filed.id }).data.questions[0];
    expect(shown.ack).toEqual({ session: "Rowan g49", at: "2026-12-10T13:00:00.000Z" });
    const { ack: _ack, updatedAt: _updated, ...unchanged } = shown;
    const { ack: _before, updatedAt: _beforeUpdated, ...answeredFields } = answered;
    expect(unchanged).toEqual(answeredFields);

    const again = runQuestionAckCommand({ workspace, id: filed.id, session: "Rowan g49", now: new Date("2026-12-10T14:00:00.000Z") }).data;
    expect(again.created).toBe(false);
    expect(again.question.ack?.at).toBe("2026-12-10T13:00:00.000Z");
  });

  it("refuses an acknowledgement from any session but the asker and writes nothing", () => {
    const filed = ask(question());
    runQuestionAnswerCommand({ workspace, id: filed.id, letter: "A", expectRevision: "1" });
    const before = JSON.stringify(questionRows());
    expect(() => runQuestionAckCommand({ workspace, id: filed.id, session: "someone else" })).toThrow(/only that session acknowledges/);
    expect(JSON.stringify(questionRows())).toBe(before);
  });

  it("refuses to acknowledge a withdrawn question", () => {
    const filed = ask(question());
    runQuestionWithdrawCommand({ workspace, id: filed.id });
    expect(() => runQuestionAckCommand({ workspace, id: filed.id, session: "Rowan g49" })).toThrow(/only an answered question/);
  });
});

describe("question show", () => {
  it("lists open questions only when no id is given", () => {
    const open = ask(question());
    const answered = ask(question());
    runQuestionAnswerCommand({ workspace, id: answered.id, letter: "A", expectRevision: "1" });
    expect(runQuestionShowCommand({ workspace }).data.questions.map((q) => q.id)).toEqual([open.id]);
    expect(() => runQuestionShowCommand({ workspace, id: "oq-nope0000" })).toThrow(/does not exist/);
  });
});

describe("record only", () => {
  it("creates no Action, Agent Ask, Run, review item or operator interaction through ask, answer, withdraw and ack", () => {
    const before = otherTableCounts();
    const a = ask(question());
    runQuestionAnswerCommand({ workspace, id: a.id, letter: "A", expectRevision: "1" });
    runQuestionAckCommand({ workspace, id: a.id, session: "Rowan g49" });
    const b = ask(question());
    runQuestionWithdrawCommand({ workspace, id: b.id });
    expect(otherTableCounts()).toEqual(before);
    expect(withDatabase(workspace, (db) => db.prepare("SELECT COUNT(*) AS n FROM operator_questions").get())).toEqual({ n: 2 });
  });

  it("is invisible to the review listing", () => {
    ask(question());
    const review = runReviewRequiredCommand({ workspace });
    expect(review.data.count).toBe(0);
    expect(JSON.stringify(review.data)).not.toContain("operator_questions");
    expect(JSON.stringify(review.data)).not.toContain("Which route do we take");
  });

  it("is referenced by no review, todo, dispatch or other source path", () => {
    const allowed = new Set(["src/operatorQuestions/store.ts", "src/commands/question.ts", "src/db/schema.ts", "src/cli.ts", "src/workspace/experimentGuard.ts"]);
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) {
          const relative = path.relative(process.cwd(), full).split(path.sep).join("/");
          if (!allowed.has(relative) && /operator_questions|operatorQuestions|runQuestion\w*Command|"question (ask|answer|withdraw|ack|show)"/.test(readFileSync(full, "utf8"))) offenders.push(relative);
        }
      }
    };
    walk(path.resolve("src"));
    walk(path.resolve("apps"));
    expect(offenders).toEqual([]);
  });
});

describe("arcadia question through the CLI program", () => {
  it("runs ask, show, answer and ack end to end in a throwaway workspace", async () => {
    const { buildProgram } = await import("../src/cli.js");
    const file = path.join(root, "q.json");
    writeFileSync(file, JSON.stringify(question()));
    const run = async (...args: string[]): Promise<{ ok: boolean; data?: { question?: { id: string; revision: number }; questions?: Array<{ id: string }> }; error?: { message: string } }> => {
      const chunks: string[] = [];
      const original = process.stdout.write.bind(process.stdout);
      process.stdout.write = ((chunk: string | Uint8Array) => { chunks.push(String(chunk)); return true; });
      try {
        await buildProgram().parseAsync(["node", "arcadia", "question", ...args, "--workspace", workspace, "--json"]);
      } finally {
        process.stdout.write = original;
      }
      return JSON.parse(chunks.join("")) as never;
    };
    const asked = await run("ask", "--file", file);
    const id = asked.data!.question!.id;
    expect((await run("show")).data!.questions!.map((q) => q.id)).toEqual([id]);
    expect((await run("answer", id, "A", "--expect-revision", "1")).data!.question!.revision).toBe(2);
    const acked = await run("ack", id, "--session", "Rowan g49");
    expect(acked.ok).toBe(true);
    process.exitCode = 0;
  });
});
