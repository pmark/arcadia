import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage, DecisionCard, LoopProject, LoopTask, OperatorSource, Persona } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorReport, type CoordinatorRuntime, type CoordinatorTurnInput } from "./coordinator.ts";
import { createTaskReporter, endingReport } from "./taskReports.ts";

const people = [{ id: "ellis", name: "Ellis" }] as Persona[];
const PR = "https://github.com/acme/ppn/pull/12";

function task(over: Partial<LoopTask> = {}): LoopTask {
  return {
    id: "t1",
    planId: "talk",
    title: "Fix the email",
    acceptance: ["It names the practice"],
    persona: "ellis",
    status: "running",
    dependsOn: [],
    order: 1,
    attempts: [{ id: "a1", persona: "ellis", startedAt: "2026-12-11T17:00:00Z", endedAt: null, outcome: null, summary: null, links: [] }],
    openCardId: null,
    ...over
  };
}

function fakeSource(project: LoopProject, cards: DecisionCard[] = []) {
  return {
    portfolio: async () => ({ id: "p", title: "P", brand: null, projects: [{ slug: project.slug }] }),
    project: async () => project,
    personas: async () => people,
    cards: async () => cards
  } as unknown as OperatorSource;
}

function project(tasks: LoopTask[]): LoopProject {
  return {
    slug: "ppn",
    title: "PPN",
    plans: [
      { id: "talk", title: "From the conversation", status: "paused", source: { kind: "conversation" } },
      { id: "gov", title: "Governed", status: "approved", source: null },
      { id: "board", title: "Focus Board", status: "paused", source: { kind: "board" } }
    ],
    tasks
  } as unknown as LoopProject;
}

describe("reporting finished work", () => {
  it("takes note of old endings first, then reports each new ending once", async () => {
    const old = task({ id: "t0", status: "done", attempts: [{ id: "a0", persona: "ellis", startedAt: "x", endedAt: "2026-12-11T16:00:00Z", outcome: "done", summary: "Old.", links: [] }] });
    const live = task();
    const other = task({ id: "g1", planId: "gov", status: "done", attempts: [{ id: "g", persona: "ellis", startedAt: "x", endedAt: "2026-12-11T17:10:00Z", outcome: "done", summary: "Not ours.", links: [] }] });
    const p = project([old, live, other]);
    const reports: CoordinatorReport[] = [];
    let answer: "reported" | "busy" = "reported";
    const file = join(mkdtempSync(join(tmpdir(), "reports-")), "task-reports.json");
    const reporter = createTaskReporter({ source: fakeSource(p), chat: { report: async (_slug, r) => (reports.push(r), answer) }, file, now: () => new Date("2026-12-11T17:15:00Z") });

    await reporter.check();
    expect(reports).toHaveLength(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ since: "2026-12-11T17:15:00.000Z", reported: ["a0"], closed: [] });

    // The worker finishes with a pull request.
    Object.assign(live, { status: "done" });
    Object.assign(live.attempts[0], { endedAt: "2026-12-11T17:30:00Z", outcome: "done", summary: "Fixed it.", links: [PR] });
    answer = "busy";
    await reporter.check();
    expect(reports).toHaveLength(1); // tried, but the operator was mid-turn: not marked
    answer = "reported";
    await reporter.check();
    await reporter.check();
    expect(reports).toHaveLength(2);
    expect(reports[1].text).toContain("Task t1, “Fix the email”, done by Ellis, finished.");
    expect(reports[1].fallback).toBe(`Ellis finished “Fix the email”. ${PR} is yours to decide.`);
    expect(reports[1].verbs).toEqual(["raise_card"]);
    expect(reports[1].parts).toMatchObject([{ kind: "ref", ref: { kind: "task", id: "t1" } }, { kind: "outputs", items: [{ kind: "pr", url: PR }] }]);
  });

  it("reports a plan's close-out once, on its own, when the plan closes after its last ending", async () => {
    const step = task({ planId: "drafted", status: "done", pendingMerges: [PR] });
    const p = project([step]);
    // A plan Rowan drafted and the operator approved: the conversation's own holder plan never closes.
    p.plans.push({ id: "drafted", title: "Fix the emails", status: "approved", source: { kind: "coordinator" } } as LoopProject["plans"][number]);
    const reports: CoordinatorReport[] = [];
    const file = join(mkdtempSync(join(tmpdir(), "reports-")), "task-reports.json");
    let answer: "reported" | "busy" = "reported";
    const reporter = createTaskReporter({ source: fakeSource(p), chat: { report: async (_s, r) => (reports.push(r), answer) }, file, now: () => new Date("2026-12-11T17:15:00Z") });
    await reporter.check();
    // The PR merges later and the plan closes.
    const closeout = { closedAt: "2026-12-11T18:00:00Z", headline: "1 of 1 step done; 1 concern.", checks: [], steps: [], concerns: ["Fix the email: slow"], decisions: [], deferred: ["Add a footer"], proposalIds: ["prop_1"] };
    const drafted = p.plans.find((plan) => plan.id === "drafted")!;
    Object.assign(drafted, { status: "done", closeout });
    await reporter.check();
    await reporter.check();
    expect(reports).toHaveLength(1);
    expect(reports[0].text).toContain("The plan “Fix the emails” is finished: 1 of 1 step done; 1 concern.");
    expect(reports[0].text).toContain("Saved as proposals for later: Add a footer");
    expect(reports[0].parts).toEqual([{ kind: "ref", ref: { kind: "plan", id: "drafted" } }]);
    expect(reports[0].verbs).toEqual([]);
    // Closing again (a step resumed) is news again, but not while Rowan is busy.
    answer = "busy";
    Object.assign(drafted, { closeout: { ...closeout, closedAt: "2026-12-11T18:30:00Z" } });
    await reporter.check();
    expect(reports).toHaveLength(2);
    // The same close-out is tried again once Rowan is free, then not again.
    answer = "reported";
    await reporter.check();
    expect(reports).toHaveLength(3);
    await reporter.check();
    expect(reports).toHaveLength(3);
    // A later close is news of its own.
    Object.assign(drafted, { closeout: { ...closeout, closedAt: "2026-12-11T19:00:00Z" } });
    await reporter.check();
    expect(reports).toHaveLength(4);
  });

  it("says nothing when a fresh session takes over, and one exact message, in any plan, when none can", async () => {
    const ended = { persona: "ellis", startedAt: "x", endedAt: "2026-12-11T17:30:00Z", outcome: "failed", links: [] };
    const first = { ...ended, id: "a1", summary: "Reached the context line." };
    const tried = { ...ended, id: "a2", contextFrom: "a1", summary: "Receipt missing" };
    const talk = task({ attempts: [first, tried, { ...ended, id: "a3", contextFrom: "a1", endedAt: null, outcome: null, summary: null }] as LoopTask["attempts"] });
    const stopped = { ...ended, id: "g3", contextFrom: "g1", summary: "This work stopped partway.", handoffFailed: { saved: [], uncertain: [] } };
    const planned = task({ id: "g", planId: "gov", title: "Build the form", status: "needs-you", openCardId: "c1", attempts: [{ ...first, id: "g1" }, { ...tried, id: "g2", contextFrom: "g1" }, stopped] as LoopTask["attempts"] });
    const card = { id: "c1", kind: "failed", title: "Failed", answer: null, options: [{ id: "later", label: "Leave it for now", consequence: "Nothing starts." }] } as unknown as DecisionCard;
    const file = join(mkdtempSync(join(tmpdir(), "reports-")), "task-reports.json");
    writeFileSync(file, JSON.stringify({ since: "2026-12-11T17:00:00Z", reported: [], closed: [] }));
    const reports: CoordinatorReport[] = [];
    const reporter = createTaskReporter({ source: fakeSource(project([talk, planned]), [card]), chat: { report: async (_s, r) => (reports.push(r), "reported") }, file });
    await reporter.check();
    await reporter.check();
    expect(reports).toEqual([{
      text: "", exact: true, fallback: "“Build the form”: This work stopped partway.\n\n**Leave it for now**: Nothing starts.",
      parts: [{ kind: "ref", ref: { kind: "task", id: "g" } }, { kind: "card", cardId: "c1" }], about: { kind: "task", id: "g" }
    }]);
  });

  it("treats plans closed before an older ledger knew close-outs as old news", async () => {
    const p = project([]);
    p.plans.push({ id: "old", title: "Old", status: "done", source: { kind: "coordinator" }, closeout: { closedAt: "2026-12-11T18:00:00Z", headline: "1 of 1 step done; no concerns.", checks: [], steps: [], concerns: [], decisions: [], deferred: [], proposalIds: [] } } as unknown as LoopProject["plans"][number]);
    const file = join(mkdtempSync(join(tmpdir(), "reports-")), "task-reports.json");
    writeFileSync(file, JSON.stringify({ since: "2026-12-11T17:00:00Z", reported: [] }));
    const reports: CoordinatorReport[] = [];
    const reporter = createTaskReporter({ source: fakeSource(p), chat: { report: async (_s, r) => (reports.push(r), "reported") }, file, now: () => new Date("2026-12-11T19:00:00Z") });
    await reporter.check();
    expect(reports).toHaveLength(0);
    expect(JSON.parse(readFileSync(file, "utf8")).closed).toEqual(["old@2026-12-11T18:00:00Z"]);
  });

  it("reports Focus Board launches too, but never what ended before reporting began", async () => {
    const before = task({ id: "b0", planId: "board", status: "done", attempts: [{ id: "x0", persona: "ellis", startedAt: "x", endedAt: "2026-12-11T17:00:00Z", outcome: "done", summary: "Earlier.", links: [] }] });
    const launched = task({ id: "b1", planId: "board", title: "PPN-3: Finish the favicons" });
    const p = project([before, launched]);
    const reports: CoordinatorReport[] = [];
    const dir = mkdtempSync(join(tmpdir(), "reports-"));
    const file = join(dir, "task-reports.json");
    // A ledger written before board launches were reported (no "since").
    writeFileSync(file, JSON.stringify({ reported: [] }));
    const reporter = createTaskReporter({ source: fakeSource(p), chat: { report: async (_s, r) => (reports.push(r), "reported") }, file, now: () => new Date("2026-12-11T17:15:00Z") });
    await reporter.check();
    expect(reports).toHaveLength(0);
    Object.assign(launched, { status: "done" });
    Object.assign(launched.attempts[0], { endedAt: "2026-12-11T17:40:00Z", outcome: "done", summary: "Merged-ready.", links: [PR] });
    await reporter.check();
    // The task, then what its worker delivered (an Outputs part).
    expect(reports.map((r) => r.parts)).toMatchObject([[{ kind: "ref", ref: { kind: "task", id: "b1" } }, { kind: "outputs", items: [{ kind: "pr", url: PR, by: "ellis", task: "b1" }] }]]);
    expect(reports[0].text).toContain("Task b1, “PPN-3: Finish the favicons”");
  });

  it("stays quiet about a stop the operator pressed", async () => {
    const live = task();
    const p = project([live]);
    const reports: CoordinatorReport[] = [];
    const file = join(mkdtempSync(join(tmpdir(), "reports-")), "task-reports.json");
    const reporter = createTaskReporter({ source: fakeSource(p), chat: { report: async (_s, r) => (reports.push(r), "reported") }, file, now: () => new Date("2026-12-11T17:15:00Z") });
    await reporter.check();
    Object.assign(live, { status: "skipped" });
    Object.assign(live.attempts[0], { endedAt: "2026-12-11T17:30:00Z", outcome: "failed", summary: "Cancelled by the operator." });
    await reporter.check();
    expect(reports).toHaveLength(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ reported: ["a1"] });
  });

  it("names the worker's open card and a failure's reason", () => {
    const card = { id: "c1", kind: "failed", title: "Ellis couldn't finish", options: [{ id: "retry", label: "Try again" }], answer: null } as unknown as DecisionCard;
    const failed = task({ status: "needs-you", openCardId: "c1" });
    Object.assign(failed.attempts[0], { endedAt: "x", outcome: "failed", summary: "Tests fail on main." });
    const r = endingReport(failed, failed.attempts[0], [card], people, "demo");
    expect(r.text).toContain("couldn't finish");
    expect(r.text).toContain("Open card c1 (failed): “Ellis couldn't finish”; options: Try again");
    expect(r.fallback).toBe("Ellis couldn't finish “Fix the email”: Tests fail on main.");
  });
});

describe("the coordinator's report turn", () => {
  function chat(runtime: CoordinatorRuntime) {
    const log: ConversationMessage[] = [];
    const source = createFixtureSource();
    const c = createCoordinatorChat({ source, log: { append: (m) => void log.push(m) }, runtime });
    return { c, log };
  }
  const report: CoordinatorReport = { text: "The host reports: …", fallback: "Ellis finished “Fix the email”.", parts: [{ kind: "ref", ref: { kind: "task", id: "talk-email" } }], verbs: ["raise_card"] };

  it("puts the coordinator's sentence in the conversation, with the task", async () => {
    const seen: CoordinatorTurnInput[] = [];
    const { c, log } = chat({
      async *turn(input) {
        seen.push(input);
        yield { kind: "done", text: "Ellis finished the email fix; PR 12 is yours to merge." };
      }
    });
    expect(await c.report("ppn", report)).toBe("reported");
    expect(seen[0].text).toBe(report.text);
    expect(seen[0].actions).toBeUndefined(); // no verbs on this host, so none in the turn
    expect(log.at(-1)).toMatchObject({ from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Ellis finished the email fix; PR 12 is yours to merge." }, report.parts![0]] });
  });

  it("falls back to the plain sentence when the coordinator can't answer", async () => {
    const { c, log } = chat({
      // eslint-disable-next-line require-yield
      async *turn() {
        throw new Error("signed out");
      }
    });
    expect(await c.report("ppn", report)).toBe("fallback");
    expect(log.at(-1)).toMatchObject({ from: { kind: "system" }, parts: [{ kind: "text", text: report.fallback }, report.parts![0]] });
  });

  it("says an exact report word for word, with no coordinator turn", async () => {
    const { c, log } = chat({ async *turn() { throw new Error("No turn should run"); yield { kind: "done", text: "" }; } });
    expect(await c.report("ppn", { ...report, exact: true })).toBe("reported");
    expect(log).toMatchObject([{ from: { kind: "system" }, parts: [{ kind: "text", text: report.fallback }, report.parts![0]] }]);
  });
});
