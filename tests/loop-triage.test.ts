import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { BOARD_SCHEMA, readBoard, writeBoard, type BoardStep } from "../src/loop/board.js";
import { raiseCard } from "../src/loop/cards.js";
import { plainForPermit } from "../src/loop/plain.js";
import {
  foldTriage, handledSince, readTriageRecord, recordTriagePass, triage, triageEnding, triageLevels, triagePath, TRIAGE_KEEP,
  type TriageFacts, type TriageRecord
} from "../src/loop/triage.js";
import type { DecisionCard, LoopProject, LoopTask, TaskAttempt } from "../src/loop/types.js";
import { rankReadyWork } from "../src/loop/workPriority.js";
import type { WorkItem } from "../src/loop/workSnapshot.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const at = "2026-12-24T18:00:00.000Z";
const inAnHour = "2026-12-24T19:00:00.000Z";
const nextWeek = "2026-12-31T18:00:00.000Z";
const yesterday = "2026-12-23T18:00:00.000Z";

function item(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id, project: "a", owner: "operator", title: id, cardId: null, evidence: [], freshness: "fresh",
    move: "answer", tasks: [], steps: [], answer: null, firstActionableAt: null, wait: null,
    request: null, consequences: [], heldTaskIds: [], recommendable: true, withheld: false, consequenceAt: null, effortMinutes: null,
    effort: null, changes: null,
    // The snapshot names what it holds; here a task's id is its title.
    waitsOn: patch.heldTaskIds === undefined ? [] : patch.heldTaskIds && [...patch.heldTaskIds].sort(),
    ...patch
  };
}

function task(id: string, patch: Partial<LoopTask> = {}): LoopTask {
  return {
    id, planId: "plan", title: id, acceptance: ["Done"], persona: "ellis", status: "ready", dependsOn: [], order: 0, attempts: [], openCardId: null,
    ...patch
  } as LoopTask;
}

const linked = (t: LoopTask) => [{ id: t.id, status: t.status, dependsOn: [], complete: false }];
const failedAttempt = (patch: Partial<TaskAttempt>): TaskAttempt => ({
  id: "attempt-1", persona: "ellis", workerId: "w", startedAt: yesterday, endedAt: yesterday, outcome: "failed", summary: "It failed.", links: [], ...patch
});

function run(items: WorkItem[], facts: Partial<TriageFacts> & { tasks?: LoopTask[] } = {}, snapshot: { uncertain?: boolean; waits?: { taskId: string; url: string }[] } = {}) {
  const projects = new Map<string, LoopProject>([["a", { slug: "a", tasks: facts.tasks ?? [] } as unknown as LoopProject]]);
  return triage(
    { observedAt: at, uncertain: snapshot.uncertain ?? false, projects: [{ slug: "a", items, waits: snapshot.waits ?? [], uncertain: snapshot.uncertain ?? false }] } as unknown as Parameters<typeof triage>[0],
    { projects, cards: facts.cards ?? [], board: facts.board ?? [], expectedBackAt: facts.expectedBackAt, launch: facts.launch }
  );
}

const verdicts = (result: ReturnType<typeof run>) => Object.fromEntries(result.items.map((entry) => [entry.key, entry.verdict]));

describe("triage pass", () => {
  it("never tells the operator about a step they chose to leave for now, but still puts an open question to them", () => {
    const held = task("held", { onHold: { at: yesterday, choice: "Not yet" } });
    const result = run([
      item("a held step", { owner: "arcadia", move: "check-launch", tasks: linked(held) }),
      item("a question", { tasks: linked(held) })
    ], { tasks: [held], launch: true });
    expect(verdicts(result)).toEqual({ "a held step": "watch", "a question": "tell-brief" });
  });

  it("gives a level only on evidence: release, held work, unknown, nice to have", () => {
    const deploy = task("deploy", { boardCode: "DEPLOY-1" });
    const result = run([
      item("holds a release", { heldTaskIds: ["deploy"] }),
      item("is a release step", { steps: [{ code: "DEPLOY-2", checked: [] }], move: "do-step" }),
      item("holds two steps", { heldTaskIds: ["x", "y"] }),
      item("holds nothing"),
      item("not established", { heldTaskIds: null })
    ], { tasks: [deploy], board: [{ project: "a", code: "DEPLOY-2" } as BoardStep] });
    const levels = Object.fromEntries(result.items.map((entry) => [entry.key, entry.level]));
    expect(levels).toEqual({ "holds a release": 2, "is a release step": 2, "holds two steps": 3, "holds nothing": 4, "not established": null });
    expect(result.items.find((entry) => entry.key === "holds two steps")!.why).toContain("“x” and “y” wait on it");
    expect(result.items.find((entry) => entry.key === "holds a release")!.why).toContain("It stops a release reaching customers (“deploy” waits on it)");
    // No record names anything waiting, which is no proof that nothing does: the line is left out.
    expect(result.items.find((entry) => entry.key === "holds nothing")!.why).toBe("No date is on record, so it waits for your next visit.");
    expect(result.items.map((entry) => entry.why).join(" ")).not.toMatch(/nothing (else )?waits/i);
    expect(result.items.find((entry) => entry.key === "not established")!.why).toContain("records disagree, so what it holds up isn't counted");
    expect(result.items.map((entry) => entry.why).join(" ")).not.toMatch(/unknown/i);
    // Unknown sorts after "stops other work" and before "would be good"; no item claims level 1 without a source for it.
    expect(result.items.map((entry) => entry.key)).toEqual(["holds a release", "is a release step", "holds two steps", "not established", "holds nothing"]);
    expect(result.items.some((entry) => entry.level === 1)).toBe(false);
  });

  it("tells now only when harm lands before the operator is next expected", () => {
    const items = [
      item("passed", { consequenceAt: yesterday }),
      item("in an hour", { consequenceAt: inAnHour }),
      item("next week", { consequenceAt: nextWeek }),
      item("invalid date", { consequenceAt: "not a date" }),
      item("no date", { heldTaskIds: ["x"] })
    ];
    expect(verdicts(run(items))).toEqual({ "passed": "tell-now", "in an hour": "tell-now", "next week": "tell-brief", "no date": "tell-brief", "invalid date": "tell-brief" });
    expect(run(items).items.find((entry) => entry.key === "invalid date")?.urgency).toEqual({ kind: "none" });
    expect(run(items).items[0]).toMatchObject({ key: "passed", urgency: { kind: "now", since: yesterday } });
    // Back in half an hour: the hour away can wait for the visit.
    expect(verdicts(run(items, { expectedBackAt: "2026-12-24T18:30:00.000Z" }))["in an hour"]).toBe("tell-brief");
    // Away past next week: that one is told now too.
    expect(verdicts(run(items, { expectedBackAt: "2027-01-02T00:00:00.000Z" }))["next week"]).toBe("tell-now");
  });

  it("keeps an operator-only decision visible even without a deadline or dependent work", () => {
    const nice = item("nice", { request: { id: "r1" } as WorkItem["request"] });
    expect(verdicts(run([nice]))).toEqual({ nice: "tell-brief" });
    const both = run([nice, item("blocker", { heldTaskIds: ["x"] }), item("dated nice", { consequenceAt: nextWeek })]);
    expect(verdicts(both)).toEqual({ blocker: "tell-brief", "dated nice": "tell-brief", nice: "tell-brief" });
    expect(both.forOperator).toEqual(["blocker", "dated nice", "nice"]);
    expect(both.counts).toMatchObject({ "tell-brief": 3, "let-go": 0 });
  });

  it("keeps Arcadia's own work and outside waits away from the operator", () => {
    const running = task("running", { status: "running" });
    const merging = task("merging", { status: "done", pendingMerges: ["https://github.com/o/r/pull/1"] });
    const recovering = task("recovering", { status: "failed", attempts: [failedAttempt({ recovering: true })] });
    const sandbox = task("sandbox", { status: "failed", attempts: [failedAttempt({ cause: "blocked", summary: "The sandbox denied the write." })] });
    const real = task("real", { status: "failed", attempts: [failedAttempt({ cause: "spec" })] });
    const usage = task("usage", { status: "ready", attempts: [failedAttempt({ usageLimited: true })] });
    const agent = (t: LoopTask, move: WorkItem["move"]) => item(t.id, { owner: "agent", move, tasks: linked(t) });
    const result = run([
      agent(running, "wait"), agent(merging, "wait"), agent(recovering, "review-task"), agent(sandbox, "review-task"),
      agent(real, "review-task"), agent(usage, "wait"),
      item("parked", { owner: "agent", move: "wait", steps: [{ code: "P-1", checked: null }] })
    ], {
      tasks: [running, merging, recovering, sandbox, real, usage],
      board: [{ project: "a", code: "P-1", parked: { at, wake: { kind: "someday" } } } as unknown as BoardStep]
    }, { waits: [{ taskId: "merging", url: "https://github.com/o/r/pull/1" }] });
    expect(Object.fromEntries(result.items.map((entry) => [entry.key, [entry.actor, entry.verdict]]))).toEqual({
      running: ["arcadia", "handle"], merging: ["outside", "watch"], recovering: ["arcadia", "handle"], sandbox: ["arcadia", "handle"],
      real: ["operator", "tell-brief"], usage: ["outside", "watch"], parked: ["arcadia", "watch"]
    });
    expect(result.forOperator).toEqual(["real"]);
    expect(result.unread).toBe(false);
  });

  it("puts a confirmed outage first at level 1 whatever its start time says", () => {
    const outage = (id: string, consequenceAt: string | null) =>
      item(id, { move: "review-outage", heldTaskIds: null, consequenceAt, outage: "Customers are affected." });
    // Missing, unreadable (the snapshot turns a bad date into null), future and past start times alike.
    const result = run([item("urgent", { heldTaskIds: ["x"], consequenceAt: yesterday }), outage("o-missing", null), outage("o-future", nextWeek), outage("o-past", yesterday)]);
    expect(result.items.slice(0, 3).map((entry) => entry.key).sort()).toEqual(["o-future", "o-missing", "o-past"]);
    for (const entry of result.items.slice(0, 3)) {
      expect(entry).toMatchObject({ level: 1, verdict: "tell-now", actor: "operator", why: `${entry.title}. Customers are affected.` });
    }
    expect(result.items[3]).toMatchObject({ key: "urgent", level: 3 });
    expect(result.forOperator).toEqual(expect.arrayContaining(["o-missing", "o-future", "o-past"]));
    // An outage whose records can't be read still reads as unread, never as calm.
    expect(run([outage("o-torn", null)].map((entry) => ({ ...entry, freshness: "stale" as const, withheld: true }))).items[0]).toMatchObject({ verdict: "unread" });
  });

  it("never reads calm over records it couldn't read", () => {
    const result = run([item("torn", { freshness: "contradictory", move: "refresh", withheld: true, consequenceAt: yesterday }), item("fine")]);
    expect(result.items[0]).toMatchObject({ key: "torn", verdict: "unread" });
    expect(result.unread).toBe(true);
    expect(result.forOperator).toEqual(["fine"]);
    expect(run([], {}, { uncertain: true }).unread).toBe(true);
    // A settled item is not triaged at all.
    expect(run([item("done", { move: "none" })]).items).toEqual([]);
  });

  it("makes one item of one broken setup behind several cards, naming every project and source", () => {
    const fix = (id: string, project: string): DecisionCard => ({
      id, project, kind: "fix-it", fixIt: { check: "github-jobs", cause: "unpaid", blocks: ["Checks"] }, recommended: null
    } as unknown as DecisionCard);
    const a = fix("c1", "a");
    const cards = [{ ...a, fixIt: { ...a.fixIt!, blocks: [] } }, fix("c2", "b")];
    const projects = new Map<string, LoopProject>();
    const result = triage({
      observedAt: at, uncertain: false, projects: [
        { slug: "b", waits: [], items: [item("card:b:c2", { project: "b", cardId: "c2", move: "wait", heldTaskIds: null, request: { id: "r2" } as WorkItem["request"] })] },
        { slug: "a", waits: [], items: [item("card:a:c1", { cardId: "c1", move: "check-setup", heldTaskIds: null, consequenceAt: inAnHour })] }
      ]
    } as unknown as Parameters<typeof triage>[0], { projects, cards, board: [] });
    expect(result.items).toHaveLength(1);
    expect(result.items[0].why).toBe("It stops other work, and its date comes before you are next expected.");
    expect(result.items[0]).toMatchObject({
      key: "fix:github-jobs:unpaid", move: "check-setup", projects: ["a", "b"], level: 3, verdict: "tell-now", urgency: { kind: "date", at: inAnHour },
      source: { itemIds: ["card:a:c1", "card:b:c2"], cardIds: ["c1", "c2"], requestIds: ["r2"] }
    });
    expect([...triageLevels(result)]).toEqual([["card:a:c1", 3], ["card:b:c2", 3]]);
    const ending = triageEnding({ projects, board: [], cards: [{ ...cards[0], answer: { by: "arcadia" } } as DecisionCard] });
    expect(ending("fix:github-jobs:unpaid")).toBe("arcadia");
    expect(ending("fix:github-jobs:other")).toBeNull();
  });

  it("never hides a setup card whose effect isn't on record, and never merges one it couldn't read", () => {
    const fix = (id: string): DecisionCard => ({ id, project: "a", kind: "fix-it", fixIt: { check: "ntfy", cause: "down", blocks: [] }, recommended: null } as unknown as DecisionCard);
    const setup = (id: string, patch: Partial<WorkItem> = {}) => item(`card:a:${id}`, { cardId: id, move: "check-setup", heldTaskIds: null, ...patch });
    const result = run([setup("c1"), setup("c2", { freshness: "stale", move: "refresh", withheld: true }), item("blocker", { heldTaskIds: ["x"] })], { cards: [fix("c1"), fix("c2")] });
    expect(result.items.map((entry) => [entry.key, entry.level, entry.verdict])).toEqual([
      ["card:a:c2", null, "unread"], ["blocker", 3, "tell-brief"], ["fix:ntfy:down", null, "tell-brief"]
    ]);
  });

  it("does not hand the operator a step that isn't theirs to act on yet", () => {
    const mine = task("mine", { owner: "operator" });
    const items = [
      item("task:a:mine", { move: "wait", tasks: linked(mine) }),
      item("refused launch", { move: "check-launch", recommendable: false }),
      item("launch", { move: "check-launch" })
    ];
    const pick = (result: ReturnType<typeof run>) => Object.fromEntries(result.items.map((entry) => [entry.key, [entry.actor, entry.verdict]]));
    expect(pick(run(items, { tasks: [mine] }))).toEqual({
      "task:a:mine": ["operator", "watch"], "refused launch": ["arcadia", "watch"], "launch": ["operator", "tell-brief"]
    });
    expect(run(items, { tasks: [mine] }).forOperator).toEqual(["launch"]);
    // A step the operator can't act on yet never hides one they can.
    expect(verdicts(run([{ ...items[0], heldTaskIds: ["x"] }, item("nice")], { tasks: [mine] }))).toEqual({ "task:a:mine": "watch", nice: "tell-brief" });
    // Where the app can't start agents' steps, none of them is the operator's.
    expect(pick(run(items, { tasks: [mine], launch: false })).launch).toEqual(["arcadia", "watch"]);
  });

  it("is the same list whatever order the items arrive in", () => {
    const items = [item("b", { heldTaskIds: ["x"] }), item("a", { heldTaskIds: ["x"] }), item("c", { consequenceAt: inAnHour })];
    const first = run(items);
    expect(run([...items].reverse())).toEqual(first);
    expect(first.items.map((entry) => entry.key)).toEqual(["c", "a", "b"]);
  });
});

describe("importance in the shared order", () => {
  it("leads with the level when given, and leaves the order as it was without it", () => {
    const items = [
      item("many steps", { heldTaskIds: ["x", "y", "z"], cardId: "1" }),
      item("release", { heldTaskIds: ["deploy"], cardId: "2" }),
      item("unknown", { heldTaskIds: null, cardId: "3" }),
      item("nice", { cardId: "4" })
    ];
    expect(rankReadyWork(items, []).ranked.map(({ id }) => id)).toEqual(["many steps", "release", "nice", "unknown"]);
    expect(rankReadyWork(items, []).ranked[0]).not.toHaveProperty("level");
    const result = run(items, { tasks: [task("deploy", { boardCode: "DEPLOY-1" })] });
    const ranked = rankReadyWork(items, [], true, triageLevels(result)).ranked;
    expect(ranked.map(({ id, level }) => [id, level])).toEqual([["release", 2], ["many steps", 3], ["unknown", null], ["nice", 4]]);
  });
});

describe("triage record", () => {
  const empty: TriageRecord = { schema: 1, updatedAt: "", entries: [] };
  const pass = (items: WorkItem[], observedAt: string, tasks: LoopTask[] = []) => ({ ...run(items, { tasks }), observedAt });

  it("counts what Arcadia finished without it ever being the operator's", () => {
    const work = task("work", { status: "running" });
    const agent = item("task:a:work", { owner: "agent", move: "wait", tasks: linked(work) });
    const asked = item("question:a:q", { heldTaskIds: ["x"] });
    let record = foldTriage(empty, pass([agent, asked], at, [work]), () => null);
    expect(record.entries.map((entry) => [entry.key, entry.verdict, entry.reachedOperator])).toEqual([["question:a:q", "tell-brief", true], ["task:a:work", "handle", false]]);
    record = foldTriage(record, pass([], inAnHour), (key) => key.startsWith("task:") ? "arcadia" : "operator");
    expect(record.entries.map((entry) => [entry.key, entry.ending, entry.endedAt])).toEqual([["question:a:q", "operator", inAnHour], ["task:a:work", "arcadia", inAnHour]]);
    expect(handledSince(record, at).map((entry) => entry.key)).toEqual(["task:a:work"]);
    expect(handledSince(record, nextWeek)).toEqual([]);
  });

  it("does not count work that reached the operator first, and keeps the earlier verdicts", () => {
    const failed = task("t", { status: "failed", attempts: [failedAttempt({ cause: "spec" })] });
    const retrying = task("t", { status: "failed", attempts: [failedAttempt({ recovering: true })] });
    const entry = (t: LoopTask) => item("task:a:t", { owner: "agent", move: "review-task", tasks: linked(t) });
    let record = foldTriage(empty, pass([entry(failed)], at, [failed]), () => null);
    record = foldTriage(record, pass([entry(retrying)], inAnHour, [retrying]), () => null);
    expect(record.entries[0]).toMatchObject({ verdict: "handle", reachedOperator: true, changedAt: inAnHour, earlier: [{ verdict: "tell-brief", until: inAnHour }] });
    record = foldTriage(record, pass([], nextWeek), () => "arcadia");
    expect(handledSince(record, at)).toEqual([]);
  });

  it("ends nothing on a pass that couldn't read everything, and opens a new entry when a key returns", () => {
    const open = item("step:a:S-1", { move: "do-step" });
    let record = foldTriage(empty, pass([open], at), () => null);
    const partial = { ...run([], {}, { uncertain: true }), observedAt: inAnHour };
    expect(partial.readable).toEqual([]);
    record = foldTriage(record, partial, () => "operator");
    expect(record.entries[0].endedAt).toBeNull();
    record = foldTriage(record, pass([], inAnHour), () => null);
    expect(record.entries[0]).toMatchObject({ ending: "gone", endedAt: inAnHour });
    record = foldTriage(record, pass([open], nextWeek), () => null);
    expect(record.entries).toHaveLength(1);
    expect(record.entries[0]).toMatchObject({ firstSeenAt: at, endedAt: null, ending: null });
    expect(handledSince(record, yesterday)).toEqual([]);
  });

  it("never counts a task the operator answered a question for", () => {
    const work = task("work", { status: "needs-you" });
    const asking = item("question:a:q", { tasks: linked(work), heldTaskIds: ["x"] });
    const back = item("task:a:work", { owner: "agent", move: "wait", tasks: linked(work) });
    // The task is seen alone, then its question stands in for it, then it returns and finishes.
    let record = foldTriage(empty, pass([back], yesterday, [work]), () => null);
    record = foldTriage(record, pass([asking], at, [work]), () => null);
    expect(record.entries.find((entry) => entry.key === "task:a:work")).toMatchObject({ ending: "gone", reachedOperator: true });
    record = foldTriage(record, pass([back], inAnHour, [work]), (key) => key.startsWith("question:") ? "operator" : null);
    expect(record.entries.find((entry) => entry.key === "task:a:work")).toMatchObject({ endedAt: null, reachedOperator: true });
    record = foldTriage(record, pass([], nextWeek), () => "arcadia");
    expect(record.entries.filter((entry) => entry.ending === "arcadia")).toHaveLength(1);
    expect(handledSince(record, yesterday)).toEqual([]);
  });

  it("withdraws the handled count when an ended key returns and repairs old duplicate entries", () => {
    const work = item("task:a:work", { owner: "agent", move: "wait" });
    const first = foldTriage(empty, pass([work], yesterday), () => null);
    const finished = foldTriage(first, pass([], at), () => "arcadia");
    expect(handledSince(finished, yesterday)).toHaveLength(1);

    const reopened = foldTriage(finished, pass([work], inAnHour), () => null);
    expect(reopened.entries).toHaveLength(1);
    expect(reopened.entries[0]).toMatchObject({ firstSeenAt: yesterday, endedAt: null, ending: null });
    expect(handledSince(reopened, yesterday)).toEqual([]);

    const legacy = { ...reopened, entries: [...finished.entries, { ...reopened.entries[0], firstSeenAt: inAnHour }] };
    expect(handledSince(legacy, yesterday)).toEqual([]);
    expect(foldTriage(legacy, pass([work], nextWeek), () => null).entries).toEqual(reopened.entries);
  });

  it("knows a task reached the operator even when its question was open before the task was first seen", () => {
    const work = task("work", { status: "needs-you" });
    const asking = item("question:a:q", { tasks: linked(work), heldTaskIds: ["x"] });
    const back = item("task:a:work", { owner: "agent", move: "wait", tasks: linked(work) });
    let record = foldTriage(empty, pass([asking], at, [work]), () => null);
    expect(record.entries[0].marks).toEqual(["task:a:work"]);
    record = foldTriage(record, pass([back], inAnHour, [work]), () => "operator");
    record = foldTriage(record, pass([], nextWeek), () => "arcadia");
    expect(record.entries.map((entry) => [entry.key, entry.ending, entry.reachedOperator])).toEqual([
      ["question:a:q", "operator", true], ["task:a:work", "arcadia", true]
    ]);
    expect(handledSince(record, yesterday)).toEqual([]);
  });

  it("never counts a task whose question was only ever seen unread", () => {
    const work = task("work", { status: "needs-you" });
    const torn = item("question:a:q", { tasks: linked(work), freshness: "contradictory", move: "refresh", withheld: true });
    const back = item("task:a:work", { owner: "agent", move: "wait", tasks: linked(work) });
    let record = foldTriage(empty, { ...run([torn], { tasks: [work] }, { uncertain: true }), observedAt: at }, () => null);
    record = foldTriage(record, pass([back], inAnHour, [work]), () => "operator");
    record = foldTriage(record, pass([], nextWeek), () => "arcadia");
    expect(record.entries.map((entry) => [entry.key, entry.reachedOperator])).toEqual([["question:a:q", true], ["task:a:work", true]]);
    expect(handledSince(record, yesterday)).toEqual([]);
  });

  it("never counts what it only saw on a pass that couldn't read the project", () => {
    const torn = item("task:a:old", { owner: "agent", freshness: "stale", move: "refresh" });
    let record = foldTriage(empty, { ...run([torn], {}, { uncertain: true }), observedAt: at }, () => null);
    expect(record.entries[0]).toMatchObject({ verdict: "unread", endedAt: null });
    record = foldTriage(record, pass([], inAnHour), () => "arcadia");
    expect(record.entries[0]).toMatchObject({ ending: "arcadia", reachedOperator: false });
    expect(handledSince(record, yesterday)).toEqual([]);
  });

  it("ends a removed project's entries only when the whole portfolio was read", () => {
    const record = foldTriage(empty, pass([item("step:a:S-1", { move: "do-step" })], at), () => null);
    const elsewhere = (whole: boolean) => ({ ...run([]), observedAt: inAnHour, readable: ["b"], whole });
    expect(foldTriage(record, elsewhere(false), () => null).entries[0].endedAt).toBeNull();
    expect(foldTriage(record, elsewhere(true), () => null).entries[0]).toMatchObject({ endedAt: inAnHour, ending: "gone" });
  });

  it("keeps every open entry and only the newest ended ones", () => {
    const entries = Array.from({ length: TRIAGE_KEEP + 5 }, (_, index) => ({
      key: `k${index}`, projects: ["a"], title: "t", firstSeenAt: at, verdict: "handle" as const, level: 4 as const, why: "", changedAt: at, earlier: [],
      reachedOperator: false, endedAt: new Date(Date.parse(at) + index * 1000).toISOString(), ending: "arcadia" as const
    }));
    const record = foldTriage({ schema: 1, updatedAt: at, entries }, pass([item("open")], nextWeek), () => null);
    expect(record.entries).toHaveLength(TRIAGE_KEEP + 1);
    expect(record.entries[0].key).toBe("k5");
    expect(record.entries.at(-1)).toMatchObject({ key: "open", endedAt: null });
  });
});

describe("triage on a host", () => {
  const options = [{ id: "yes", label: "Yes", consequence: "Keep it" }, { id: "no", label: "No", consequence: "Leave it" }];

  function host() {
    const dir = mkdtempSync(path.join(tmpdir(), "arcadia-triage-"));
    dirs.push(dir);
    let now = new Date(at);
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, () => now);
    api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
    api.setEnabled(true);
    const plan = api.addPlan("midi", { title: "Ship", outcome: "Shipped" });
    const first = api.addTask("midi", { planId: plan.id, title: "Build it", acceptance: ["Built"] });
    api.addTask("midi", { planId: plan.id, title: "Check it", acceptance: ["Checked"], dependsOn: [first.id] });
    api.setPlanStatus("midi", plan.id, "approved");
    const card = api.store.updateCards((file) => raiseCard(file, {
      project: "midi", taskId: first.id, kind: "needs-you", questionKey: "device", title: "Use this device?", body: "Found one", options, recommended: "yes"
    }, now).card);
    api.store.updateProject("midi", (project) => Object.assign(project.tasks.find((t) => t.id === first.id)!, { status: "needs-you", openCardId: card.id }), now);
    return { api, dir, card, first, advance: (to: string) => { now = new Date(to); } };
  }

  it("is on by default, can switch both ways without restart, and changes only the triage setting", () => {
    const on = host();
    expect(on.api.portfolioSettings().triage).toBe(true);
    const view = on.api.triage()!;
    expect(view.items.map((entry) => [entry.title, entry.actor, entry.verdict, entry.level, entry.recommended])).toEqual([
      ["Use this device?", "operator", "tell-brief", 3, "yes"], ["Check it", "arcadia", "handle", 4, null]
    ]);
    expect(view.items[0].source).toMatchObject({ cardIds: [on.card.id], taskIds: [on.first.id] });
    expect(view.handled).toEqual({ since: yesterday, count: 0, entries: [] });
    expect(() => readTriageRecord(on.dir)).not.toThrow();
    expect(readTriageRecord(on.dir).entries).toEqual([]);
    const config = on.api.store.readConfig();
    const cards = on.api.store.readCards();
    expect(on.api.updatePortfolioSettings({ triage: false }).triage).toBe(false);
    expect(on.api.triage()).toBeNull();
    expect(on.api.updatePortfolioSettings({ triage: true }).triage).toBe(true);
    expect(on.api.triage()!.items).toEqual(view.items);
    expect(on.api.store.readConfig()).toEqual({ ...config, triage: true });
    expect(on.api.store.readCards()).toEqual(cards);
    expect(existsSync(triagePath(on.dir))).toBe(false);
  });

  it("uses the priority snapshot's evidence without rereading projects or cards", () => {
    const { api, card } = host();
    const snapshot = api.workSnapshot();
    const readCards = vi.spyOn(api.store, "readCards");
    const readProject = vi.spyOn(api.store, "readProject");
    expect(api.triagePass(snapshot, true)?.items[0]).toMatchObject({ recommended: "yes", source: { cardIds: [card.id] } });
    expect(readCards).not.toHaveBeenCalled();
    expect(readProject).not.toHaveBeenCalled();
  });

  it.each([3, 4])("rates a permission request as stopping its running task (task level %i) with its own deadline", (level) => {
    const { api, dir, card, first } = host();
    const board = readBoard(dir) ?? { schema: BOARD_SCHEMA, title: "Sample board", asOf: null, updatedAt: at, projects: [], steps: [] };
    board.steps.push({
      code: "BUILD-1", project: "midi", group: "Build", kind: "agent", title: "Build it", detail: "Build a sample",
      taskId: first.id, consequenceAt: yesterday
    });
    writeBoard(dir, board);
    api.store.updateCards((file) => { file.cards[0].answer = { by: "arcadia", optionId: null, note: null, answeredAt: yesterday }; });
    api.store.updateProject("midi", (project) => {
      Object.assign(project.tasks[0], { status: "running", openCardId: null });
      if (level === 4) project.tasks[1].dependsOn = [];
    });
    const live = new LoopApi(dir, { ARCADIA_LOOP: "1", ARCADIA_PERMIT_WAIT_MINUTES: "1440" }, () => new Date(at));
    const running = live.triage()!.items.find((entry) => entry.key === `task:midi:${first.id}`);
    expect(running).toMatchObject({ level, urgency: { kind: "now", since: yesterday } });
    api.store.updateCards((file) => Object.assign(file.cards[0], {
      answer: null, questionKey: "permit:worker:permission", permissionRequestedAt: yesterday
    }));
    const pass = live.triage()!;
    const request = pass.items.find((entry) => entry.source.cardIds.includes(card.id))!;
    // The running worker is stopped and is turned down when the wait runs out: never "would be good" (Issue 3880).
    expect(request).toMatchObject({ actor: "operator", level: 3, verdict: "tell-now", urgency: { kind: "now", since: at } });
    expect(request.why).toContain(level === 4 ? "“Build it” waits on it" : "“Build it” and “Check it” wait on it");
    expect(request.why).not.toMatch(/nothing/i);
    expect(pass.forOperator).toContain(request.key);
    expect(api.store.readCards().cards[0].answer).toBeNull();
  });

  describe("says what a request really holds up (Issues 3876 to 3880)", () => {
    const requestOf = (api: LoopApi, cardId: string) => api.triage()!.items.find((entry) => entry.source.cardIds.includes(cardId))!;
    const itemOf = (api: LoopApi, cardId: string) => api.workSnapshot().projects[0].items.find((entry) => entry.cardId === cardId)!;
    const retitle = (api: LoopApi, title: string) => api.store.updateCards((file) => { file.cards[0].title = title; });
    // Nothing else waits behind the asking task, so only its own stopped task can say what waits.
    const alone = (api: LoopApi) => api.store.updateProject("midi", (project) => { project.tasks[1].dependsOn = []; });

    it("rates a worker's release question, with no plain words and no deploy step, as stopping a release (3876)", () => {
      const { api, card } = host();
      alone(api);
      retitle(api, "Sample: Release PR #12 can't merge because the previous one was squash-merged. Should I open a repair PR or cut a fresh release?");
      expect(card.plain).toBeUndefined();
      const request = requestOf(api, card.id);
      expect(request).toMatchObject({ level: 2, verdict: "tell-brief" });
      expect(request.why).toContain("It stops a release reaching customers (“Build it” waits on it)");
      retitle(api, "Sample: Should the production deploy wait for the morning?");
      expect(requestOf(api, card.id).level).toBe(2);
      // Release notes are no release: the question stops its own task, level 3.
      retitle(api, "Sample: Should the release notes mention the new icon?");
      expect(requestOf(api, card.id)).toMatchObject({ level: 3, why: expect.stringContaining("“Build it” waits on it") });
      // Arcadia's own card naming a plan isn't a question about a release.
      const stranded = api.store.updateCards((file) => raiseCard(file, {
        project: "midi", taskId: null, kind: "needs-you", questionKey: "stranded:plan", title: "\"Release checklist\" is marked done with agent tasks left",
        body: "- Build it", options
      }, new Date(at)).card);
      expect(requestOf(api, stranded.id).level).toBe(4);
    });

    it("names the work a broken-setup question from a worker stops (3877)", () => {
      const { api, card, first } = host();
      alone(api);
      retitle(api, "Sample: GitHub Actions won't start any jobs on this account because of billing. Will you fix billing so CI can run?");
      expect(itemOf(api, card.id)).toMatchObject({ heldTaskIds: [], stoppedTaskIds: [first.id], waitsOn: ["Build it"] });
      const request = requestOf(api, card.id);
      expect(request).toMatchObject({ level: 3, waitsOn: ["Build it"] });
      expect(request.why).toBe("“Build it” waits on it. No date is on record, so it waits for your next visit.");
    });

    it("says a start-plan request holds up the whole plan, and rates it as stopping work (3878)", () => {
      const { api } = host();
      const draft = api.addPlan("midi", { title: "Sample plan: offline capture", outcome: "Nothing typed is lost" });
      const keep = api.addTask("midi", { planId: draft.id, title: "Keep unsent text", acceptance: ["Kept"] });
      api.addTask("midi", { planId: draft.id, title: "Outbox", acceptance: ["Sent later"], dependsOn: [keep.id] });
      const other = api.addPlan("midi", { title: "Sample plan: icons", outcome: "Icons" });
      api.addTask("midi", { planId: other.id, title: "Draw", acceptance: ["Drawn"] });
      const raise = (questionKey: string, title: string) => api.store.updateCards((file) => raiseCard(file, {
        project: "midi", taskId: null, kind: "needs-you", questionKey, title, body: "Ready to start.",
        options: [{ id: "start-all", label: "Start it", consequence: "It starts" }, { id: "later", label: "Not now", consequence: "Nothing starts" }]
      }, new Date(at)).card);
      const one = raise(`momentum:asked:${draft.id}`, `Start "${draft.title}"?`);
      const request = requestOf(api, one.id);
      expect(itemOf(api, one.id)).toMatchObject({ heldTaskIds: [], stoppedTaskIds: expect.arrayContaining([keep.id]) });
      expect(request).toMatchObject({ level: 3, waitsOn: ["Sample plan: offline capture, all 2 steps"] });
      expect(request.why).toContain("“Sample plan: offline capture, all 2 steps” waits on it");
      const both = raise(`momentum:drafts:${[draft.id, other.id].sort().join(",")}`, "Start 2 planned pieces of work in MIDI Opener?");
      expect(requestOf(api, both.id)).toMatchObject({ level: 3, waitsOn: ["Sample plan: icons, its one step", "Sample plan: offline capture, all 2 steps"] });
    });

    it("rates a failed task's card that nothing else waits behind as stopping its own task (3880)", () => {
      const { api, first } = host();
      alone(api);
      const failed = api.store.updateCards((file) => raiseCard(file, {
        project: "midi", taskId: first.id, kind: "failed", questionKey: `task:${first.id}:failed`, title: "Failed: Build it", body: "It failed.",
        options: [{ id: "retry", label: "Try again", consequence: "A fresh worker tries" }, { id: "skip", label: "Skip it", consequence: "Set aside" }]
      }, new Date(at)).card);
      api.store.updateCards((file) => { file.cards[0].answer = { by: "operator", optionId: "yes", note: null, answeredAt: at }; });
      api.store.updateProject("midi", (project) => Object.assign(project.tasks[0], { status: "failed", openCardId: failed.id }));
      const request = requestOf(api, failed.id);
      expect(request).toMatchObject({ level: 3, verdict: "tell-brief" });
      expect(request.why).toBe("“Build it” waits on it. No date is on record, so it waits for your next visit.");
    });

    it("leaves the line out when no record says what waits, and never says nothing waits", () => {
      const { api } = host();
      const loose = api.store.updateCards((file) => raiseCard(file, {
        project: "midi", taskId: null, kind: "needs-you", questionKey: "colour", title: "Sample: Which colour for the icon?", body: "Pick one",
        options: [{ id: "blue", label: "Blue", consequence: "Make the icon blue" }, { id: "green", label: "Green", consequence: "Make the icon green" }]
      }, new Date(at)).card);
      expect(itemOf(api, loose.id)).toMatchObject({ heldTaskIds: [], stoppedTaskIds: [], waitsOn: [] });
      const request = requestOf(api, loose.id);
      expect(request).toMatchObject({ level: 4, why: "No date is on record, so it waits for your next visit." });
      const ranked = rankReadyWork(api.workSnapshot().projects[0].items, []).ranked.find((work) => work.target.id === loose.id)!;
      expect(ranked.explanation).toBe("");
      for (const entry of api.triage()!.items) expect(entry.why).not.toMatch(/nothing (else )?waits/i);
    });
  });

  it("rates a classified deploy permission as a release blocker even without task or board impact", () => {
    const { api, card } = host();
    const plain = plainForPermit("Bash", { command: "wrangler deploy" });
    expect(plain.tier).toBe("always-ask");
    api.store.updateProject("midi", (project) => Object.assign(project.tasks[0], { status: "ready", openCardId: null }));
    api.store.updateCards((file) => Object.assign(file.cards[0], { questionKey: "permit:worker:deploy", taskId: null, plain }));
    const request = api.triage()!.items.find((entry) => entry.source.cardIds.includes(card.id));
    expect(request).toMatchObject({
      level: 2, verdict: "tell-now", urgency: { kind: "date", at: "2026-12-24T18:30:00.000Z" },
      why: expect.stringContaining("It stops a release reaching customers"), source: { taskIds: [], stepCodes: [] }
    });
    expect(api.store.readCards().cards[0].answer).toBeNull();
  });

  it("records each pass and says who ended what", () => {
    const { api, dir, card, first, advance } = host();
    recordTriagePass(api.store, { ARCADIA_LOOP: "1" }, new Date(at));
    expect(readTriageRecord(dir).entries.map((entry) => entry.verdict)).toEqual(["tell-brief", "handle"]);
    api.answerCard(card.id, { optionId: "yes" });
    advance(inAnHour);
    api.store.updateProject("midi", (project) => {
      for (const t of project.tasks) Object.assign(t, { status: "done", openCardId: null });
    }, new Date(inAnHour));
    const facts = { projects: new Map([["midi", api.store.requireProject("midi")]]), cards: api.store.readCards().cards, board: [] };
    const ending = triageEnding(facts);
    expect(ending(readTriageRecord(dir).entries[0].key)).toBe("operator");
    expect(ending(`task:midi:${first.id}`)).toBe("arcadia");
    expect(ending("task:midi:missing")).toBeNull();
    recordTriagePass(api.store, { ARCADIA_LOOP: "1" }, new Date(inAnHour));
    expect(readTriageRecord(dir).entries.map((entry) => entry.ending)).toEqual(["operator", "arcadia"]);
    expect(api.triage()!.handled).toMatchObject({ count: 1, entries: [{ title: "Check it" }] });
    // Since the operator's last visit: what ended at or after it counts, what ended before it doesn't.
    expect(api.triage(undefined, true, at)!.handled).toMatchObject({ since: at, count: 1 });
    advance(nextWeek);
    expect(api.triage(undefined, true, inAnHour)!.handled).toMatchObject({ since: inAnHour, count: 1, entries: [{ title: "Check it" }] });
    expect(api.triage(undefined, true, "2026-12-30T00:00:00.000Z")!.handled).toMatchObject({ count: 0, entries: [] });
    // No visit, an unreadable one or one in the future: the last day.
    expect(api.triage()!.handled).toMatchObject({ since: "2026-12-30T18:00:00.000Z", count: 0 });
    expect(api.triage(undefined, true, "soon")!.handled?.since).toBe("2026-12-30T18:00:00.000Z");
    expect(api.triage(undefined, true, "2027-01-01T00:00:00.000Z")!.handled?.since).toBe("2026-12-30T18:00:00.000Z");
  });

  it("writes the record from a tick only while switched on, and drops a pass older than the record", async () => {
    const deps = { launcher: {} as never, provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "open" as const };
    const off = host();
    off.api.updatePortfolioSettings({ triage: false });
    await off.api.tick(deps);
    expect(existsSync(triagePath(off.dir))).toBe(false);
    const on = off;
    on.api.updatePortfolioSettings({ triage: true });
    on.advance(inAnHour);
    await on.api.tick(deps);
    const written = readTriageRecord(on.dir);
    expect(written.updatedAt).toBe(inAnHour);
    expect(written.entries.map((entry) => entry.title)).toEqual(["Use this device?", "Check it"]);
    recordTriagePass(on.api.store, { ARCADIA_LOOP: "1" }, new Date(at));
    expect(readTriageRecord(on.dir)).toEqual(written);
  });

  it("answers the list with handled as null when the record can't be read", () => {
    const { api, dir } = host();
    writeFileSync(triagePath(dir), "{");
    const view = api.triage()!;
    expect(view.handled).toBeNull();
    expect(view.items).toHaveLength(2);
  });
});
