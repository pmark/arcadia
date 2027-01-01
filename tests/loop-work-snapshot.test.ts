import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { boardFile, readBoard, writeBoard } from "../src/loop/board.js";
import { batchPending, raiseCard } from "../src/loop/cards.js";
import { nextReadyTask } from "../src/loop/model.js";
import { operatorStepCode } from "../src/loop/operatorSteps.js";
import type { DecisionCard, LoopTask, TaskAttempt } from "../src/loop/types.js";
import { projectWorkSnapshot, workSnapshotReads, type WorkSnapshotReads } from "../src/loop/workSnapshot.js";
import { rankReadyWork } from "../src/loop/workPriority.js";
import { digestPing } from "../src/loop/notify.js";
import { withWorkStatus } from "../src/loop/workStatus.js";
import * as storeWrites from "../src/loop/store.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const time = new Date("2026-12-18T18:00:00Z");
const later = new Date("2026-12-18T18:05:00Z");
const env = { ARCADIA_LOOP: "1" };
const options = [{ id: "yes", label: "Yes", consequence: "Keep the change" }, { id: "no", label: "No", consequence: "Leave it as it was" }];

function setup(withBoard = true) {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-work-snapshot-"));
  dirs.push(dir);
  let now = time;
  const restart = () => new LoopApi(dir, env, () => now);
  const api = restart();
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir, settings: { maxConcurrent: 3 } });
  api.registerProject({ slug: "second", title: "Second", repoPath: dir });
  api.setEnabled(true);
  if (withBoard) api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [] });
  const add = (slug: string, operator = false) => {
    const plan = api.addPlan(slug, { title: "Test readiness", outcome: "Verified" });
    const task = api.addTask(slug, {
      planId: plan.id, title: "Check MIDI input", acceptance: ["Verified"],
      ...(operator ? { owner: "operator" as const, instructions: [{ text: "Play a note" }] } : {})
    });
    api.setPlanStatus(slug, plan.id, "approved");
    return task;
  };
  return { api, dir, add, restart, advance: (at = later) => { now = at; } };
}

function patchTask(api: LoopApi, taskId: string, patch: Partial<LoopTask>, slug = "midi") {
  api.store.updateProject(slug, (project) => Object.assign(project.tasks.find((t) => t.id === taskId)!, patch), later);
}

describe("the live focus firewall", () => {
  it("protects a reserved creative block only from its start and holds urgency without harm or a cost inside the block", async () => {
    const { api, add, restart, advance } = setup();
    const at = (minutes: number) => new Date(time.getTime() + minutes * 60_000);
    const facts = [
      { code: "MO-1", title: "Urgent routine review", consequenceAt: at(20).toISOString() },
      { code: "MO-2", title: "Exact return", waitingCost: "A slot expires.", consequenceAt: at(40).toISOString() },
      { code: "MO-3", title: "Too late", waitingCost: "A second slot expires.", consequenceAt: at(41).toISOString() },
      { code: "MO-4", title: "Cost inside the block", waitingCost: "The window closes.", consequenceAt: at(39).toISOString() },
      { code: "MO-5", title: "Customers harmed now", customerHarm: "Checkout is down." },
    ];
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: facts.map((fact) => ({ ...fact, project: "midi", kind: "agent" })) });
    const reserve = () => api.beginFocus({ kind: "creative", project: "midi", title: "Compose a new lesson", startsAt: at(10).toISOString(), minutes: 30 });
    const first = reserve().period;
    expect(api.endFocus(first.since, first.id)).toEqual({ held: [], gaps: [] });
    const { period } = reserve();
    expect(api.endFocus(first.since, first.id)).toEqual({ held: [], gaps: [] });
    expect(restart().protectedFocus()).toMatchObject({ scheduled: true, period });
    expect(api.holdFocusNotices([])).toBe(false);
    const cards = facts.map((fact) => {
      const task = add("midi");
      const card = api.store.updateCards((file) => raiseCard(file, {
        project: "midi", taskId: task.id, kind: "needs-you", title: fact.title, questionKey: fact.code,
        body: "", links: [], options, recommended: null,
      }, at(10)).card);
      patchTask(api, task.id, { status: "needs-you", boardCode: fact.code, openCardId: card.id });
      return card;
    });
    advance(at(10));
    expect(api.holdFocusNotices([])).toBe(true);
    expect(restart().protectedFocus()).toMatchObject({ held: [{ cardId: cards[0].id }] });
    const reasons = [cards[3].id, cards[4].id];
    const view = restart().protectedFocus()!;
    expect([view.alert, ...(view.more ?? [])].map((alert) => alert?.cardId).sort()).toEqual(reasons.sort());
    const change = { since: period.since, id: period.id };
    expect(() => api.changeFocusInterruption({ ...change, cardId: cards[0].id, reason: "Urgent" })).toThrow("no longer shown");
    api.changeFocusInterruption({ ...change, cardId: cards[3].id, reason: "There is a fee to rebook this slot." });
    api.changeFocusInterruption({ ...change, cardId: cards[4].id, reason: null });
    const notify = vi.fn();
    const deps: Parameters<LoopApi["pollWorkers"]>[0] = {
      launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null },
      provider: "test", notify,
    };
    await restart().pollWorkers(deps);
    await restart().pollWorkers(deps);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ cardIds: [cards[3].id], focusAlert: { waitingCost: "There is a fee to rebook this slot." } });
    expect(restart().endFocus(period.since, period.id).held.map(({ id }) => id).sort()).toEqual(
      [cards[0].id, cards[1].id, cards[2].id, cards[4].id].sort()
    );
  });

  it("keeps decisions available after the daily goal while the worker watch finishes agent work", async () => {
    const { api, add, restart, advance } = setup();
    api.updatePortfolioSettings({ pings: { questions: true } });
    const task = add("midi");
    patchTask(api, task.id, { status: "running", attempts: [{
      id: "att_WORK", persona: "ellis", workerId: "worker", startedAt: time.toISOString(),
      endedAt: null, outcome: null, summary: null, links: [],
    }] });
    const { day } = api.dailyGoal();
    api.changeDailyGoal({ day, action: "set", title: "Check MIDI input" });
    api.changeDailyGoal({ day, action: "meet" });
    const decision = api.store.updateCards((file) => raiseCard(file, {
      project: "second", taskId: null, kind: "needs-you", title: "Choose the wording", questionKey: "wording",
      body: "", links: [], options, recommended: null,
    }, later)).card;
    const notify = vi.fn();
    const deps: Parameters<LoopApi["pollWorkers"]>[0] = {
      launcher: {
        name: "test", start: async () => { throw new Error("No launch expected"); },
        poll: async () => ({ kind: "done", summary: "Build verified", links: [] }),
      },
      provider: "test", notify,
    };
    advance(later);
    await restart().pollWorkers(deps);
    expect(api.getProject("midi").tasks[0].status).toBe("done");
    expect(api.listCards().find(({ id }) => id === decision.id)).toMatchObject({ answer: null, batchId: null });
    expect(restart().holdFocusNotices([{ id: "pr:12", title: "Review PR", project: "midi" }])).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    expect(restart().dailyGoal().state).toBe("met");

    restart().changeDailyGoal({ day, action: "continue" });
    await restart().pollWorkers(deps);
    await restart().pollWorkers(deps);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(api.listCards().find(({ id }) => id === decision.id)?.batchId).toBeTruthy();
    expect(restart().holdFocusNotices([])).toBe(false);
  });

  it("shows an observed restart even when the watch gap is shorter than twenty minutes", () => {
    const { api, advance } = setup();
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", kind: "you", title: "Protected step" }
    ] });
    const { period } = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 });
    api.store.observeWatch(time);
    api.store.observeWatch(later, 20, later.getTime() - 1000);
    advance(later);
    expect(api.endFocus(period.since).gaps).toEqual([{ from: time.toISOString(), to: later.toISOString() }]);
  });

  it("uses verified customer harm even without a deadline and withholds it when the operator cannot act", () => {
    const { api, add } = setup();
    const task = add("midi");
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", kind: "you", title: "Protected step" },
      { code: "MO-2", project: "midi", kind: "agent", title: "Restore payments", customerHarm: "Customers can't complete checkout." }
    ] });
    api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 });
    const request = api.store.updateCards((file) => raiseCard(file, { project: "midi", taskId: task.id, kind: "needs-you",
      title: "Restore payments?", questionKey: "restore-payments", body: "", options, recommended: null }, time)).card;
    patchTask(api, task.id, { status: "needs-you", boardCode: "MO-2", openCardId: request.id });
    expect(api.protectedFocus()?.alert).toMatchObject({
      cardId: request.id, dueAt: null, why: "Customers are being harmed now.", waitingCost: "Customers can't complete checkout."
    });
    patchTask(api, task.id, { dependsOn: ["missing"] });
    expect(api.protectedFocus()?.alert).toBeNull();
    patchTask(api, task.id, { dependsOn: [] });
    const since = api.protectedFocus()!.period.since;
    expect(api.endFocus(since).unanswered).toMatchObject([{ cardId: request.id }]);
    expect(api.listCards()[0].answer).toBeNull();
  });

  it("holds a decision that has only a date before the return, with its date, and interrupts only for a recorded cost", async () => {
    const { api, add, restart, advance } = setup();
    const dated = add("midi");
    const costly = add("midi");
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", kind: "you", title: "Protected step" },
      { code: "MO-2", project: "midi", kind: "agent", title: "Dated only", consequenceAt: "2026-12-18T18:30:00Z" },
      { code: "MO-3", project: "midi", kind: "agent", title: "Costly", consequenceAt: "2026-12-18T18:40:00Z", waitingCost: "The store review slot is lost." }
    ] });
    const focus = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 });
    const pings: string[] = [];
    const deps: Parameters<LoopApi["pollWorkers"]>[0] = {
      launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null },
      provider: "test",
      notify: (batch, cards) => { pings.push(digestPing(batch, cards).message); }
    };
    const raise = (title: string, taskId: string) =>
      api.store.updateCards((file) => raiseCard(file, { project: "midi", taskId, kind: "needs-you", title, questionKey: title, body: "", links: [], options, recommended: null }, later)).card;
    const dateOnly = raise("Dated decision", dated.id);
    patchTask(api, dated.id, { status: "needs-you", boardCode: "MO-2", openCardId: dateOnly.id });
    advance(later);
    // A date alone: no alert, no ping, shown as held with its date.
    expect(restart().protectedFocus()).toMatchObject({ alert: null, held: [{ cardId: dateOnly.id, title: "Dated decision", dueAt: "2026-12-18T18:30:00.000Z" }] });
    await api.pollWorkers(deps);
    expect(pings).toEqual([]);

    const expiring = raise("Costly decision", costly.id);
    patchTask(api, costly.id, { status: "needs-you", boardCode: "MO-3", openCardId: expiring.id });
    const view = restart().protectedFocus()!;
    expect(view.alert).toEqual({ cardId: expiring.id, title: "Costly decision", why: "Its cost of waiting lands before your planned return.",
      dueAt: "2026-12-18T18:40:00.000Z", waitingCost: "The store review slot is lost." });
    expect(view.held).toEqual([{ cardId: dateOnly.id, title: "Dated decision", dueAt: "2026-12-18T18:30:00.000Z" }]);
    await api.pollWorkers(deps);
    expect(pings).toEqual(["Costly decision · By 2026-12-18 18:40 UTC. Its cost of waiting lands before your planned return. Cost of waiting: The store review slot is lost."]);

    // An outage can't be answered out of the way, so the decision stays in view beside it.
    const outage = api.store.updateCards((file) => raiseCard(file, { project: "second", taskId: null, kind: "product-outage", title: "Site is having a problem", questionKey: "outage", body: "Customers are affected." }, later)).card;
    expect(restart().protectedFocus()).toMatchObject({ alert: { cardId: outage.id }, more: [{ cardId: expiring.id }] });

    const recap = restart().endFocus(focus.period.since);
    expect(recap.held).toEqual([{ id: dateOnly.id, title: "Dated decision", project: "midi", dueAt: "2026-12-18T18:30:00.000Z" }]);
    expect(recap.unanswered).toMatchObject([{ cardId: outage.id }, { cardId: expiring.id }]);
    expect(api.listCards().every((card) => card.answer === null)).toBe(true);
  });

  it("returns a date-only decision as held even when it was asked and delivered before the focus", async () => {
    const { api, add, advance } = setup();
    const dated = add("midi");
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", kind: "you", title: "Protected step" },
      { code: "MO-2", project: "midi", kind: "agent", title: "Dated only", consequenceAt: "2026-12-18T18:30:00Z" }
    ] });
    const card = api.store.updateCards((file) => {
      const raised = raiseCard(file, { project: "midi", taskId: dated.id, kind: "needs-you", title: "Dated decision", questionKey: "dated", body: "", links: [], options, recommended: null }, time).card;
      batchPending(file, time);
      return raised;
    });
    patchTask(api, dated.id, { status: "needs-you", boardCode: "MO-2", openCardId: card.id });
    advance(later);
    const { period } = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 });
    expect(api.protectedFocus()?.held).toMatchObject([{ cardId: card.id }]);
    expect(api.endFocus(period.since).held).toEqual([{ id: card.id, title: "Dated decision", project: "midi", dueAt: "2026-12-18T18:30:00.000Z" }]);
  });

  it("replays a routine update, a blocker that can wait and an expiring decision through the host and notifier", async () => {
    const { api, add, restart, advance } = setup();
    const wait = add("midi");
    const urgent = add("midi");
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", kind: "you", title: "Protected step" },
      { code: "MO-2", project: "midi", kind: "agent", title: "Can wait", consequenceAt: "2026-12-18T19:00:00Z" },
      { code: "MO-3", project: "midi", kind: "agent", title: "Expires", consequenceAt: "2026-12-18T18:45:00Z", waitingCost: "The store review slot is lost." }
    ] });
    const at = (minutes: number) => new Date(time.getTime() + minutes * 60_000);
    const focus = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "Ignored", minutes: 60 });
    expect(focus.period.title).toBe("Protected step");
    expect(() => api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 })).toThrow(/current focus/);
    const pings: string[] = [];
    const deps: Parameters<LoopApi["pollWorkers"]>[0] = {
      launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null },
      provider: "test",
      notify: (batch, cards) => { pings.push(digestPing(batch, cards).message); }
    };
    const raise = (kind: DecisionCard["kind"], title: string, taskId: string | null = null) =>
      api.store.updateCards((file) => raiseCard(file, { project: "midi", taskId, kind, title, questionKey: title, body: "", links: [], options: taskId ? options : [], recommended: null }, at(5))).card;
    const routine = raise("done", "Routine update");
    const laterCard = raise("needs-you", "Blocker that can wait", wait.id);
    patchTask(api, wait.id, { status: "needs-you", boardCode: "MO-2", openCardId: laterCard.id });
    advance(at(5));
    await api.pollWorkers(deps);
    expect(api.protectedFocus()?.alert).toBeNull();
    expect(pings).toEqual([]);

    advance(at(15));
    const expiring = raise("needs-you", "Expiring decision", urgent.id);
    patchTask(api, urgent.id, { status: "needs-you", boardCode: "MO-3", openCardId: expiring.id });
    expect(restart().protectedFocus()?.alert).toEqual({
      cardId: expiring.id, title: "Expiring decision", why: "Its cost of waiting lands before your planned return.",
      dueAt: at(45).toISOString(), waitingCost: "The store review slot is lost."
    });
    await api.pollWorkers({ ...deps, quietNow: () => true });
    expect(pings).toEqual(["Expiring decision · By 2026-12-18 18:45 UTC. Its cost of waiting lands before your planned return. Cost of waiting: The store review slot is lost."]);

    advance(at(55));
    await restart().pollWorkers(deps);
    advance(at(65));
    expect(restart().protectedFocus()?.period).toEqual(focus.period);
    expect(api.listCards().find(({ id }) => id === expiring.id)?.answer).toBeNull();
    const recap = api.endFocus(focus.period.since);
    expect(recap.held.map(({ id }) => id)).toEqual([routine.id, laterCard.id]);
    expect(recap.unanswered).toMatchObject([{ cardId: expiring.id }]);
    expect(recap.gaps).toContainEqual({ from: at(15).toISOString(), to: at(55).toISOString() });
    expect(restart().endFocus(focus.period.since)).toEqual(recap);
    expect(api.protectedFocus()).toBeNull();
    expect(pings).toHaveLength(1);
    await api.pollWorkers(deps);
    // The blocker that waited is offered at the break (decisionBreak.ts), not pinged.
    // The expiring one already interrupted the focus, so the break lists it without asking it again.
    expect(restart().decisionBreak()).toMatchObject({ decisions: [{ cardId: laterCard.id }], stillOpen: [{ cardId: expiring.id }] });
    // No new ask, so the routine news waits for the next digest window: nothing pings now.
    expect(pings).toHaveLength(1);
  });
});

function replacementFixture(target: "project" | "board") {
  const fixture = setup();
  const { api, dir, add } = fixture;
  const task = add("midi", true);
  api.syncOperatorSteps();
  const project = api.store.requireProject("midi");
  const board = readBoard(dir)!;
  return {
    ...fixture, task,
    file: target === "project" ? path.join(dir, "projects", "midi.json") : boardFile(dir),
    read: () => target === "project" ? api.store.requireProject("midi") : readBoard(dir),
    replace: () => target === "project" ? api.store.writeProject(project) : writeBoard(dir, board)
  };
}

function question(api: LoopApi, task: LoopTask, key = "device"): DecisionCard {
  return api.store.updateCards((file) => raiseCard(file, {
    project: "midi", taskId: task.id, kind: "needs-you", questionKey: key, title: "Use this device?", body: "Found a device", options
  }, time).card);
}

function focusStatuses(api: LoopApi) {
  const snapshot = api.workSnapshot();
  return withWorkStatus(rankReadyWork(snapshot.projects.flatMap((project) => project.items), []), snapshot).statuses;
}

describe("project commitments during protected focus", () => {
  it("names the loop's next task, its owner and recorded change, and includes a project with no steps", () => {
    const { api, add, advance } = setup();
    const task = add("midi");
    advance(later);
    expect(focusStatuses(api)).toMatchObject([
      { project: "midi", focus: { state: "verified", hasSteps: true,
        commitment: { title: task.title, owner: task.persona, checkpoint: "Next in this project's start queue", blocked: false },
        lastChange: { description: `Step record for “${task.title}” updated`, at: time.toISOString() }
      } },
      { project: "second", focus: { state: "verified", hasSteps: false, commitment: null, lastChange: null } }
    ]);
  });

  it("names a blocked commitment and the decision that brings it back to work", () => {
    const { api, add } = setup();
    const task = add("midi");
    const card = question(api, task);
    patchTask(api, task.id, { status: "needs-you", openCardId: card.id });
    expect(focusStatuses(api)[0].focus?.commitment).toEqual({
      title: task.title, owner: "operator", checkpoint: "Waiting for your decision", blocked: true
    });
  });

  it("uses a recorded return condition for a parked board step, even before project registration", () => {
    const { api } = setup();
    api.importBoard({ title: "Focus", projects: [{ slug: "board-only", title: "Board only" }], steps: [
      { code: "BO-1", project: "board-only", group: "Launch", kind: "you", title: "Send release notes" }
    ] });
    api.markBoardStep("BO-1", { park: { wake: { kind: "someday" } } });
    expect(focusStatuses(api).find((status) => status.project === "board-only")?.focus).toMatchObject({
      state: "verified", commitment: { title: "Send release notes", owner: "operator", checkpoint: "Parked until you bring it back" },
      lastChange: { description: "“Send release notes” parked", at: time.toISOString() }
    });
  });

  it("uses a verified running attempt before an old park marker", () => {
    const { api, add, dir } = setup();
    const task = add("midi");
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "MO-1", project: "midi", group: "Launch", kind: "agent", title: task.title }
    ] });
    api.markBoardStep("MO-1", { park: { wake: { kind: "someday" } } });
    const board = readBoard(dir)!;
    board.steps[0].taskId = task.id;
    writeBoard(dir, board);
    patchTask(api, task.id, { status: "running", attempts: [attempt] });
    expect(focusStatuses(api)[0].focus?.commitment?.checkpoint).toBe("When the worker reports back");
  });

  it("withholds stale work and its checkpoint when the host cannot verify a running attempt", () => {
    const { api, add } = setup();
    const task = add("midi");
    patchTask(api, task.id, { status: "running", attempts: [] });
    expect(focusStatuses(api)[0]).toMatchObject({ cause: "stale", focus: { state: "stale", commitment: null, lastChange: null } });
    expect(focusStatuses(api)[1].focus?.state).toBe("verified");
  });

  it("does not present cached project data as a current commitment", () => {
    const { api, add } = setup();
    add("midi");
    const reads = structuredClone(api.workSnapshot()[workSnapshotReads]);
    reads.projects[0].project.state = "stale";
    const snapshot = projectWorkSnapshot(reads, env);
    expect(withWorkStatus(rankReadyWork([], []), snapshot).statuses[0].focus).toMatchObject({
      state: "stale", commitment: null, lastChange: null
    });
  });
});

const attempt: TaskAttempt = {
  id: "attempt-1", persona: "ellis", workerId: "worker-1", startedAt: time.toISOString(), endedAt: null, outcome: null, summary: null, links: []
};

describe("operator request wait clock", () => {
  it.each(["control", "unrelated Focus write", "unlinked MIDI Focus write", "unrelated task write"])("credits a continuously due MIDI step across %s", (scenario) => {
    const { api, add, advance } = setup();
    const check = add("midi", true);
    const unrelated = add("midi");
    api.importBoard({
      title: "Focus", projects: [{ slug: "second", title: "Second" }, { slug: "midi", title: "MIDI Opener" }],
      steps: [
        { code: "SECOND-1", project: "second", group: "Checks", kind: "you", title: "Other check", instructions: ["Check the other project"] },
        { code: "MIDI-OTHER", project: "midi", group: "Checks", kind: "you", title: "Separate MIDI check", instructions: ["Check the other device"] }
      ]
    });
    api.syncOperatorSteps();
    const sample = (seconds: number) => {
      advance(new Date(+time + seconds * 1000));
      api.observeRequestWaits();
    };
    sample(0);
    sample(30);
    advance(new Date(+time + 45_000));
    if (scenario === "unrelated Focus write") api.markBoardStep("SECOND-1", { checked: [0] });
    if (scenario === "unlinked MIDI Focus write") api.markBoardStep("MIDI-OTHER", { park: { wake: { kind: "someday" } } });
    if (scenario === "unrelated task write") patchTask(api, unrelated.id, { status: "skipped" });
    sample(60);
    const step = api.workSnapshot().projects[0].items.find((item) => item.id === `task:midi:${check.id}`);
    expect(step).toMatchObject({ move: "do-step", wait: { elapsedMs: 60_000, eligibleMs: 60_000, assistanceTimingReady: true } });
  });

  it.each([
    ["project", "invalid JSON"], ["board", "invalid JSON"],
    ["project", "invalid structure"], ["board", "invalid structure"]
  ] as const)("replaces a %s with %s without crediting the unverified interval", (target, fault) => {
    const { api, dir, task, advance, file, read, replace } = replacementFixture(target);
    const at = (seconds: number) => new Date(+time + seconds * 1000);
    const wait = () => api.workSnapshot().projects[0].items.find((item) => item.id === `task:midi:${task.id}`)?.wait;
    api.observeRequestWaits();
    advance(at(30));
    api.observeRequestWaits();
    const first = wait();
    expect(first).toMatchObject({ eligibleMs: 30_000, assistanceTimingReady: true });
    const ledger = path.join(dir, "request-waits.json");
    const saved = readFileSync(ledger, "utf8");
    const invalidShape = target === "project" ? { tasks: null } : { steps: {} };
    const malformed = fault === "invalid JSON" ? '{"incomplete":' : JSON.stringify({ ...read(), ...invalidShape });
    advance(at(45));
    writeFileSync(file, malformed);
    if (fault === "invalid JSON") expect(read).toThrow(SyntaxError);
    else expect(read()).toMatchObject(invalidShape);
    const patch = target === "project"
      ? () => patchTask(api, task.id, { title: "Changed" })
      : () => api.markBoardStep(operatorStepCode(task.id), { checked: [0] });
    expect(patch).toThrow(fault === "invalid JSON" ? SyntaxError : TypeError);
    expect(readFileSync(file, "utf8")).toBe(malformed);
    replace();
    expect(read()).toBeTruthy();
    expect(wait()).toMatchObject({ id: first?.id, startedAt: first?.startedAt, assistanceTimingReady: false });
    advance(at(60));
    api.observeRequestWaits();
    expect(wait()).toMatchObject({ id: first?.id, elapsedMs: 60_000, eligibleMs: 30_000, assistanceTimingReady: false });
    expect(readFileSync(ledger, "utf8")).toBe(saved);
    advance(at(90));
    api.observeRequestWaits();
    expect(wait()).toMatchObject({ id: first?.id, eligibleMs: 60_000, assistanceTimingReady: true });
  });

  it.each(["project", "board"] as const)("keeps a non-parse %s read error visible during replacement", (target) => {
    const { file, replace } = replacementFixture(target);
    renameSync(file, `${file}.saved`);
    mkdirSync(file);
    expect(replace).toThrow(expect.objectContaining({ code: "EISDIR", syscall: "read" }));
  });

  it("tracks a cardless device check when its prerequisite merges and excludes a defer and return between samples", () => {
    const { api, dir, advance, restart } = setup();
    const plan = api.addPlan("midi", { title: "Walk away and check the device", outcome: "Verify MIDI input" });
    const build = api.addTask("midi", { planId: plan.id, title: "Prepare MIDI input", acceptance: ["Build passes"] });
    const check = api.addTask("midi", {
      planId: plan.id, title: "Check the device", owner: "operator", acceptance: ["Note received"],
      instructions: [{ text: "Play a note" }], dependsOn: [build.id]
    });
    api.setPlanStatus("midi", plan.id, "approved");
    patchTask(api, build.id, { status: "done", pendingMerges: ["https://example.test/pull/1"] });
    const wait = (host = api) => host.workSnapshot().projects[0].items.find((item) => item.id === `task:midi:${check.id}`)?.wait;
    const at = (seconds: number) => new Date(+time + seconds * 1000);
    const sample = (seconds: number, host = api) => { advance(at(seconds)); host.observeRequestWaits(); };
    sample(0);
    expect(api.listCards()).toEqual([]);
    expect(wait()).toMatchObject({ startedAt: null, assistanceTimingReady: false });
    advance(at(30));
    api.store.updateProject("midi", (project) => { project.tasks[0].pendingMerges = []; }, at(30));
    api.syncOperatorSteps();
    expect(wait()?.startedAt).toBeNull();
    sample(30);
    const first = wait();
    expect(first).toMatchObject({ startedAt: at(30).toISOString(), elapsedMs: 0, eligibleMs: 0 });
    sample(60);
    expect(wait()).toMatchObject({ id: first?.id, eligibleMs: 30_000, assistanceTimingReady: true });
    advance(at(65));
    api.parkPlan("midi", plan.id, { wake: { kind: "someday" } });
    advance(at(75));
    api.bringBackPlan("midi", plan.id);
    expect(wait()?.assistanceTimingReady).toBe(false);
    sample(90);
    expect(wait()).toMatchObject({ id: first?.id, elapsedMs: 60_000, eligibleMs: 30_000, assistanceTimingReady: false });
    sample(120);
    expect(wait()).toMatchObject({ id: first?.id, elapsedMs: 90_000, eligibleMs: 60_000, assistanceTimingReady: true });
    advance(at(125));
    patchTask(api, build.id, { status: "ready" });
    advance(at(135));
    patchTask(api, build.id, { status: "done" });
    sample(150);
    expect(wait()).toMatchObject({ id: first?.id, eligibleMs: 60_000, assistanceTimingReady: false });
    const saved = readFileSync(path.join(dir, "request-waits.json"), "utf8");
    const restarted = restart();
    expect(wait(restarted)).toMatchObject({ id: first?.id, startedAt: at(30).toISOString(), eligibleMs: 60_000, assistanceTimingReady: false });
    expect(readFileSync(path.join(dir, "request-waits.json"), "utf8")).toBe(saved);
    sample(180, restarted);
    expect(wait(restarted)).toMatchObject({ id: first?.id, eligibleMs: 60_000, assistanceTimingReady: false });
    sample(210, restarted);
    expect(wait(restarted)).toMatchObject({ id: first?.id, eligibleMs: 90_000, assistanceTimingReady: true });
    advance(at(215));
    restarted.markBoardStep(operatorStepCode(check.id), { park: { wake: { kind: "someday" } } });
    advance(at(225));
    restarted.markBoardStep(operatorStepCode(check.id), { park: null });
    sample(240, restarted);
    expect(wait(restarted)).toMatchObject({ id: first?.id, eligibleMs: 90_000, assistanceTimingReady: false });
  });

  it("leaves damaged wait history intact and withholds timing", () => {
    const { api, add, dir } = setup();
    const task = add("midi", true);
    api.syncOperatorSteps();
    const file = path.join(dir, "request-waits.json");
    const damaged = '{"incomplete":';
    writeFileSync(file, damaged);
    expect(() => api.observeRequestWaits()).toThrow(SyntaxError);
    expect(api.workSnapshot().projects[0].items.find((item) => item.id === `task:midi:${task.id}`)?.wait)
      .toMatchObject({ startedAt: null, elapsedMs: null, eligibleMs: null, assistanceTimingReady: false });
    expect(readFileSync(file, "utf8")).toBe(damaged);
  });

  it("leaves a due legacy operator step unknown when there is no timing provenance", () => {
    const { api, add, advance, restart } = setup();
    const task = add("midi", true);
    api.store.updateProject("midi", (project) => { delete project.tasks[0].observeWait; });
    api.syncOperatorSteps();
    api.observeRequestWaits();
    advance();
    const host = restart();
    host.observeRequestWaits();
    expect(host.workSnapshot().projects[0].items.find((item) => item.id === `task:midi:${task.id}`))
      .toMatchObject({ move: "do-step", cardId: null, wait: { startedAt: null, elapsedMs: null, eligibleMs: null, assistanceTimingReady: false } });
  });

  it("starts at the first verified eligible observation and survives refresh, reminders, replies and restart", () => {
    const { api, add, advance, restart } = setup();
    const task = add("midi");
    const card = question(api, task);
    patchTask(api, task.id, { dependsOn: ["missing"] });
    const wait = (host = api) => host.cardsWithWaitTiming().find((item) => item.id === card.id)?.wait;
    api.observeRequestWaits();
    expect(wait()).toMatchObject({ startedAt: null, assistanceTimingReady: false });
    advance(later);
    patchTask(api, task.id, { dependsOn: [] });
    expect(wait()?.startedAt).toBeNull();
    api.observeRequestWaits();
    const started = wait();
    expect(started).toMatchObject({ startedAt: later.toISOString(), elapsedMs: 0, eligibleMs: 0 });
    const at = new Date(+later + 30_000);
    advance(at);
    api.store.updateCards((file) => batchPending(file, at));
    api.observeRequestWaits();
    expect(wait()).toMatchObject({ id: started?.id, startedAt: later.toISOString(), elapsedMs: 30_000, eligibleMs: 30_000, assistanceTimingReady: true });
    expect(wait(restart())).toMatchObject({ id: started?.id, startedAt: later.toISOString(), eligibleMs: 30_000, assistanceTimingReady: false });
    api.answerCard(card.id, { optionId: "yes", note: "This is my reply." });
    advance(new Date(+at + 300_000));
    expect(wait(restart())).toMatchObject({ id: started?.id, startedAt: later.toISOString(), elapsedMs: 30_000, eligibleMs: 30_000, assistanceTimingReady: false });
  });

  it("excludes deferred, broken, unverified and offline intervals and restarts timing for a changed scope or new request", () => {
    const { api, add, advance } = setup();
    const task = add("midi");
    const card = question(api, task);
    const wait = () => api.workSnapshot().projects[0].items.find((item) => item.cardId === card.id)?.wait;
    const sample = (seconds: number) => {
      advance(new Date(+time + seconds * 1000));
      api.observeRequestWaits();
    };
    sample(0);
    sample(30);
    const identity = wait()?.id;
    api.parkPlan("midi", task.planId, { wake: { kind: "someday" } });
    sample(60);
    expect(wait()).toMatchObject({ id: identity, eligibleMs: 30_000, assistanceTimingReady: false });
    api.store.updateProject("midi", (project) => { delete project.plans[0].parked; });
    sample(90);
    expect(wait()).toMatchObject({ id: identity, elapsedMs: 90_000, eligibleMs: 30_000, assistanceTimingReady: false });
    patchTask(api, task.id, { dependsOn: ["missing"] });
    sample(120);
    expect(wait()?.eligibleMs).toBe(30_000);
    patchTask(api, task.id, { dependsOn: [] });
    sample(150);
    const offline = vi.spyOn(api.store, "readProject").mockImplementationOnce(() => { throw new Error("Unavailable"); });
    sample(180);
    offline.mockRestore();
    sample(210);
    expect(wait()).toMatchObject({ eligibleMs: 30_000, assistanceTimingReady: false });
    sample(240);
    expect(wait()).toMatchObject({ eligibleMs: 60_000, assistanceTimingReady: true });
    advance(new Date(+time + 1_800_000));
    expect(wait()).toMatchObject({ eligibleMs: 60_000, assistanceTimingReady: false });
    sample(1_800);
    expect(wait()).toMatchObject({ eligibleMs: 60_000, assistanceTimingReady: false });
    sample(1_830);
    expect(wait()).toMatchObject({ eligibleMs: 90_000, assistanceTimingReady: true });
    api.store.updateCards((file) => { file.cards[0].options[0].consequence = "Replace the change"; });
    expect(wait()).toMatchObject({ startedAt: null, assistanceTimingReady: false });
    sample(1_860);
    expect(wait()?.id).not.toBe(identity);
    const next = question(api, task, "a-new-question");
    sample(1_890);
    expect(api.workSnapshot().projects[0].items.find((item) => item.cardId === next.id)?.wait)
      .toMatchObject({ startedAt: new Date(+time + 1_890_000).toISOString(), eligibleMs: 0 });
  });

  it("never backdates legacy requests or grants timing evidence after a failed save", () => {
    const { api, add, advance } = setup();
    const task = add("midi");
    question(api, task, "legacy");
    question(api, task, "new");
    api.store.updateCards((file) => { delete file.cards[0].observeWait; });
    const waits = () => api.workSnapshot().projects[0].items.map((item) => item.wait);
    advance();
    const failure = vi.spyOn(storeWrites, "writeJsonAtomic").mockImplementationOnce(() => { throw new Error("Disk unavailable"); });
    try {
      expect(() => api.observeRequestWaits()).toThrow("Disk unavailable");
    } finally {
      failure.mockRestore();
    }
    expect(waits().map((wait) => [wait?.elapsedMs, wait?.eligibleMs, wait?.assistanceTimingReady])).toEqual([
      [null, null, false], [null, null, false]
    ]);
    api.observeRequestWaits();
    const [legacy, current] = waits();
    expect(legacy?.startedAt).toBeNull();
    expect(current).toMatchObject({ startedAt: later.toISOString(), assistanceTimingReady: false });
  });
});

describe("shared work snapshot", () => {
  it("joins by scoped ids, keeps separate questions, and retains original request time across restart", () => {
    const { api, add, restart, advance } = setup();
    const task = add("midi", true);
    api.syncOperatorSteps();
    const code = operatorStepCode(task.id);
    api.markBoardStep(code, { checked: [0] });
    const card = question(api, task);
    question(api, task, "other-device");
    api.observeRequestWaits();
    const initial = api.workSnapshot().projects[0];
    expect(initial.items.map((item) => item.id)).toEqual(["question:midi:device", "question:midi:other-device"]);
    expect(initial.items[0]).toMatchObject({ owner: "operator", project: "midi", freshness: "fresh", move: "answer", tasks: [{ id: task.id }], steps: [{ code, checked: [0] }], consequences: [{ optionId: "yes", effect: "Keep the change" }, { optionId: "no", effect: "Leave it as it was" }] });
    expect(initial.items[0].evidence.map((ref) => ref.source)).toEqual(["project:midi", "cards:midi", "board:midi"]);
    expect(initial.items[0].evidence.every((ref) => ref.revision)).toBe(true);
    advance();
    api.answerCard(card.id, { optionId: "yes" });
    const next = restart().workSnapshot();
    expect(next.nothingNeedsYou).toBe(false);
    expect(next.projects[0].items[0]).toMatchObject({ move: "none", firstActionableAt: time.toISOString(), answer: { optionId: "yes", answeredAt: later.toISOString() }, tasks: [{ complete: false }], steps: [{ checked: [0] }] });
    expect(next.projects[0].items[1].move).toBe("answer");
    expect(next.projects[0].items[0].evidence[1].revision).not.toBe(initial.items[0].evidence[1].revision);
    expect(next.projects[0].items[0].evidence[2].revision).toBe(initial.items[0].evidence[2].revision);
  });

  it("uses scheduler effects including an independent later step, with zero writes or launches", () => {
    const { api, add, dir } = setup();
    const op = add("midi", true);
    const dependent = api.addTask("midi", { planId: op.planId, title: "Verify", dependsOn: [op.id], acceptance: ["Works"] });
    const independent = api.addTask("midi", { planId: op.planId, title: "Document", acceptance: ["Written"] });
    const join = api.addTask("midi", { planId: op.planId, title: "Finish", dependsOn: [op.id, dependent.id, independent.id], acceptance: ["Done"] });
    const paths = [boardFile(dir), path.join(dir, "projects", "midi.json"), path.join(dir, "config.json")];
    const before = paths.map((file) => readFileSync(file, "utf8"));
    const launch = vi.spyOn(api, "launchTask");
    const board = vi.spyOn(api, "board");
    const snap = api.workSnapshot();
    expect(snap.projects[0]).toMatchObject({ state: "operator-due", blockedTaskCount: 3, eligibleTaskId: null });
    expect(snap.projects[0].items[0]).toMatchObject({ move: "do-step", heldTaskIds: [dependent.id, independent.id, join.id] });
    expect(snap.nothingNeedsYou).toBe(false);
    expect(paths.map((file) => readFileSync(file, "utf8"))).toEqual(before);
    expect(launch).not.toHaveBeenCalled();
    expect(board).not.toHaveBeenCalled();
    expect(nextReadyTask(api.getProject("midi"))).toBeNull();
    api.markOperatorStep("midi", op.id, true);
    expect(nextReadyTask(api.getProject("midi"))?.task.id).toBe(dependent.id);
  });

  it("distinguishes quiet, eligible idle, paused starts with recorded activity, and external waits without cards", () => {
    const { api, add } = setup();
    expect(api.workSnapshot()).toMatchObject({ projects: [{ state: "complete" }, { state: "complete" }], nothingNeedsYou: true, activity: [] });
    const task = add("midi");
    expect(api.workSnapshot()).toMatchObject({ projects: [{ state: "eligible-idle", eligibleTaskId: task.id }, { state: "complete" }], activity: [] });
    patchTask(api, task.id, { status: "running", attempts: [attempt] });
    api.updateSettings("midi", { maxConcurrent: 1 });
    expect(api.workSnapshot().projects[0]).toMatchObject({ state: "running", launchPermission: { state: "refused" } });
    api.turnOff("fixture");
    expect(api.workSnapshot()).toMatchObject({ projects: [{ state: "starts-paused", launchPermission: { state: "refused" } }, { state: "complete" }], activity: [{ taskId: task.id, attemptId: attempt.id, execution: "recorded" }] });
    api.turnOn();
    const pr = "https://github.com/pmark/arcadia/pull/1";
    patchTask(api, task.id, { status: "done", pendingMerges: [pr] });
    expect(api.workSnapshot().projects[0]).toMatchObject({ state: "external-wait", waits: [{ taskId: task.id, url: pr }], items: [{ tasks: [{ complete: false }] }] });
    patchTask(api, task.id, { pendingMerges: [] });
    expect(api.workSnapshot().projects[0].state).toBe("complete");
  });

  it("says when every plan finished, and a later step of a bookkeeping plan doesn't move that", () => {
    const { api, add } = setup();
    const shared = () => {
      const snap = api.workSnapshot();
      return withWorkStatus(rankReadyWork(snap.projects.flatMap((project) => project.items), []), snap).statuses[0];
    };
    const goal = add("midi");
    const ended = "2026-12-18T17:00:00.000Z";
    patchTask(api, goal.id, { status: "done", attempts: [{ ...attempt, endedAt: ended, outcome: "done" }] });
    api.setPlanStatus("midi", goal.planId, "done");
    expect(shared()).toMatchObject({ cause: "complete", finishedAt: ended });
    const board = api.addPlan("midi", { title: "Focus board", outcome: "Steps" });
    api.store.updateProject("midi", (project) => { project.plans.find((plan) => plan.id === board.id)!.source = { kind: "board" }; }, later);
    const step = api.addTask("midi", { planId: board.id, title: "A board step", acceptance: ["Done"] });
    patchTask(api, step.id, { status: "done", attempts: [{ ...attempt, id: "attempt-2", endedAt: later.toISOString(), outcome: "done" }] });
    expect(shared()).toMatchObject({ cause: "complete", finishedAt: ended });
    // Not finished: no time is claimed.
    add("midi");
    expect(shared().finishedAt).toBeUndefined();
  });

  it("keeps an answered but refused Start with the refusal and no execution", () => {
    const { api } = setup();
    const plan = api.addPlan("midi", { title: "Draft", outcome: "Ready" });
    const task = api.addTask("midi", { planId: plan.id, title: "Build", acceptance: ["Works"] });
    const ask = api.askToStartPlan("midi", plan.id)!;
    patchTask(api, task.id, { acceptance: [] });
    const answered = api.answerCard(ask.card.id, { optionId: "start-all" });
    expect(answered.answer?.refused?.length).toBe(1);
    const snap = api.workSnapshot();
    expect(snap.projects[0].items[0]).toMatchObject({ answer: { optionId: "start-all", refused: answered.answer?.refused }, move: "none" });
    expect(snap.activity).toEqual([]);
    expect(api.getProject("midi").plans[0].status).toBe("draft");
  });

  it("does not infer a block count or launch permission from setup cards, waits, or a claimed attempt", () => {
    const { api, add } = setup();
    const task = add("midi");
    question(api, task);
    patchTask(api, task.id, { status: "running", attempts: [{ ...attempt, workerId: null }] });
    expect(api.workSnapshot()).toMatchObject({ nothingNeedsYou: false, activity: [{ execution: "unverified" }],
      projects: [{ blockedTaskCount: null, launchPermission: { state: "unverified" } }, { state: "complete" }] });
  });
});

const orders = ["ATB", "ABT", "TAB", "TBA", "BAT", "BTA"];

describe("device refresh and source contracts", () => {
  it.each(orders)("converges after %s with one failed refresh", (order) => {
    const { api, add, dir, restart, advance } = setup();
    const task = add("midi", true);
    add("second", true);
    api.syncOperatorSteps();
    const code = operatorStepCode(task.id);
    const card = question(api, task);
    const oldProject = api.getProject("midi");
    const oldBoard = readBoard(dir)!;
    const oldCards = api.store.readCards();
    advance();
    api.answerCard(card.id, { optionId: "yes" });
    api.markBoardStep(code, { done: true, checked: [0] });
    const newProject = api.getProject("midi");
    const newBoard = readBoard(dir)!;
    const newCards = api.store.readCards();
    api.store.writeProject(oldProject);
    writeBoard(dir, oldBoard);
    api.store.updateCards((file) => { file.cards = oldCards.cards; });
    const desktop = restart();
    const phone = restart();
    const writes = {
      A: () => api.store.updateCards((file) => { file.cards = newCards.cards; }),
      T: () => api.store.writeProject(newProject),
      B: () => writeBoard(dir, newBoard)
    };
    for (const [index, event] of [...order].entries()) {
      writes[event as keyof typeof writes]();
      if (index === 0) {
        const offline = vi.spyOn(desktop.store, "readProject").mockImplementationOnce(() => { throw new Error("Lost refresh"); });
        const snap = desktop.workSnapshot();
        offline.mockRestore();
        expect(snap.nothingNeedsYou).toBe(false);
        expect(snap.projects[0].items.every((item) => item.move === "refresh")).toBe(true);
        expect(snap.projects[1].items[0].move).toBe("do-step");
      }
      const current = phone.workSnapshot().projects[0];
      if (!["T", "B"].every((e) => order.slice(0, index + 1).includes(e)) && /[TB]/.test(order.slice(0, index + 1))) {
        expect(current.items[0]).toMatchObject({ freshness: "contradictory", move: "refresh", heldTaskIds: null });
      }
    }
    const recovered = desktop.workSnapshot();
    expect(recovered).toEqual(phone.workSnapshot());
    expect(recovered.projects[0]).toMatchObject({ state: "complete", items: [{ move: "none", firstActionableAt: null, answer: { optionId: "yes", answeredAt: later.toISOString() }, steps: [{ checked: [0] }], tasks: [{ complete: true }] }, { move: "none" }] });
    expect(() => api.answerCard(card.id, { optionId: "no" })).toThrow(/already answered/);
    expect(api.store.readCards().cards).toHaveLength(1);
  });

  it("never calls it clear while a request is hidden by a run nobody can confirm, or by records that disagree", () => {
    const { api, add } = setup();
    const shared = () => {
      const snap = api.workSnapshot();
      return withWorkStatus(rankReadyWork(snap.projects.flatMap((project) => project.items), []), snap);
    };
    add("midi", true);
    expect(shared()).toMatchObject({ unread: false, ranked: [{ project: "midi" }] });
    const running = add("midi");
    patchTask(api, running.id, { status: "running", attempts: [{ ...attempt, workerId: null }] });
    expect(shared()).toMatchObject({ unread: true, ranked: [] });
    patchTask(api, running.id, { status: "done", attempts: [] });
    expect(shared()).toMatchObject({ unread: false, ranked: [{ project: "midi" }] });

    // The same run with nothing waiting in its project hides nothing.
    const alone = add("second");
    patchTask(api, alone.id, { status: "running", attempts: [{ ...attempt, workerId: null }] }, "second");
    expect(shared().unread).toBe(false);
    // It waits for the operator, but the request it names is gone.
    patchTask(api, alone.id, { status: "needs-you", openCardId: "gone", attempts: [] }, "second");
    expect(shared().unread).toBe(true);
    // Once finished, the old mismatch hides nothing either.
    patchTask(api, alone.id, { status: "done" }, "second");
    expect(shared().unread).toBe(false);
  });

  it.each(["cached", "stale", "missing", "unverified"] as const)("blocks an all-clear on %s evidence and keeps other projects usable", (state) => {
    const { api, add } = setup();
    const task = add("midi", true);
    const other = add("second", true);
    question(api, task);
    const fresh = <T>(source: string, value: T) => ({ source, state: "fresh" as const, revision: "same-string-for-unrelated-sources", value });
    const inputs: WorkSnapshotReads = {
      observedAt: later.toISOString(), portfolio: fresh("portfolio", ["midi", "second"]), gate: fresh("automatic-starts", { state: "on" }), killed: fresh("hand-starts-off", false),
      projects: [{ slug: "midi", project: fresh("project:midi", api.getProject("midi")), cards: { ...fresh("cards:midi", api.store.readCards().cards), state }, board: fresh("board:midi", []) },
        { slug: "second", project: fresh("project:second", api.getProject("second")), cards: fresh("cards:second", []), board: fresh("board:second", []) }]
    };
    const snap = projectWorkSnapshot(inputs, env);
    expect(snap).toMatchObject({ nothingNeedsYou: false, uncertain: true, projects: [{ items: [{ move: "refresh", freshness: state, heldTaskIds: null }] }, { items: [{ move: "do-step", tasks: [{ id: other.id }] }] }] });
    const wrongSource = { ...inputs.projects[0].cards, source: "board:midi", state: "fresh" as const };
    inputs.projects[0].cards = wrongSource;
    expect(projectWorkSnapshot(inputs, env).projects[0].items[0].freshness).toBe("unverified");
  });

  it("keeps unsupported REQ-02, 03, 06, 10 and 11 evidence explicit on restart", () => {
    const { api, add, restart, advance } = setup();
    const task = add("midi", true);
    api.syncOperatorSteps();
    advance();
    const snap = restart().workSnapshot();
    expect(snap.unsupported).toEqual({ externalDeadline: null, confirmedTurn: null, assistanceBudget: null, assistanceAttempt: null, milestoneProof: null, presentationClaim: null });
    expect(snap.projects[0].items[0]).toMatchObject({ firstActionableAt: null, tasks: [{ id: task.id, complete: false }], steps: [{ checked: [] }] });
    expect(snap.projects[0].visionProof).toEqual([]);
    expect(snap.activity).toEqual([]);
  });

  it("detects a change to one source even when its update timestamp is unchanged", () => {
    const { api, add } = setup();
    const task = add("midi", true);
    add("second", true);
    const old = api.getProject("midi");
    old.tasks[0].title = "Earlier instructions";
    vi.spyOn(api.store, "readProject").mockReturnValueOnce(old);
    const snap = api.workSnapshot();
    expect(snap).toMatchObject({ nothingNeedsYou: false, projects: [
      { items: [{ move: "refresh", freshness: "contradictory", tasks: [{ id: task.id }] }] },
      { items: [{ move: "do-step", freshness: "fresh" }] }
    ] });
    expect(api.workSnapshot().projects[0].items[0].move).toBe("do-step");
  });

  it("treats an unconfigured Focus Board as empty, and a lost linked step as unknown", () => {
    const { api, add } = setup(false);
    expect(api.workSnapshot().nothingNeedsYou).toBe(true);
    const task = add("midi");
    patchTask(api, task.id, { boardCode: "MIDI-1" });
    expect(api.workSnapshot()).toMatchObject({ nothingNeedsYou: false, projects: [{ items: [{ move: "refresh" }] }, { state: "complete" }] });
  });

  it.each(["done", "parked"] as const)("keeps a %s Focus step with a missing plan task uncertain", (state) => {
    const { api, dir } = setup();
    const board = readBoard(dir)!;
    board.steps.push({
      code: "MIDI-1", project: "midi", kind: "you", group: "Verify", title: "Verify output", detail: "Run the check", planTask: "task_missing",
      ...(state === "done" ? { doneAt: time.toISOString(), doneBy: "operator" as const } :
        { parked: { at: time.toISOString(), by: "operator" as const, wake: { kind: "someday" as const } } })
    });
    writeBoard(dir, board);
    expect(api.workSnapshot()).toMatchObject({ nothingNeedsYou: false, projects: [
      { items: [{ move: "refresh", freshness: "contradictory", heldTaskIds: null }] }, { state: "complete" }
    ] });
    expect(readBoard(dir)).toEqual(board);
  });

  it("quarantines every task linked to a contradictory duplicate question", () => {
    const { api, add, dir } = setup();
    const first = add("midi", true);
    const second = api.addTask("midi", { planId: first.planId, title: "Verify output", acceptance: ["Verified"] });
    const card = question(api, first);
    const board = readBoard(dir)!;
    board.steps.push({ code: "MIDI-2", project: "midi", kind: "agent", group: "Verify", title: "Verify output", detail: "Run the check", taskId: second.id });
    writeBoard(dir, board);
    expect(api.workSnapshot().projects[0].items[1]).toMatchObject({ move: "check-launch", steps: [{ code: "MIDI-2" }] });
    api.store.updateCards((file) => file.cards.push({ ...card, id: "duplicate", taskId: second.id }));
    expect(api.workSnapshot()).toMatchObject({ nothingNeedsYou: false, projects: [{ items: [
      { id: "question:midi:device", move: "refresh", answer: null, cardId: null, tasks: [{ id: first.id }, { id: second.id }], steps: [{ code: "MIDI-2" }] }
    ] }, { state: "complete" }] });

    question(api, second, "separate-question");
    expect(api.workSnapshot().projects[0].items.map((item) => [item.id, item.move])).toEqual([
      ["question:midi:device", "refresh"], ["question:midi:separate-question", "refresh"]
    ]);
  });

  it("reads durable vision proof only from the matching landed task and passing report", () => {
    const { api, dir, restart } = setup();
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: dir });
    const plan = api.addPlan("arcadia", { title: "Arcadia Vision Board · Nothing is lost", outcome: "Vision carries through" });
    const proof = api.addTask("arcadia", { planId: plan.id, title: "M0.6 · Prove the vision", acceptance: ["Verified"] });
    const other = api.addTask("arcadia", { planId: plan.id, title: "Some other work", acceptance: ["Verified"] });
    const pr = "https://github.com/pmark/arcadia/pull/1";
    api.store.updateProject("arcadia", (project) => {
      for (const task of project.tasks) {
        task.status = "done";
        task.attempts = [{ ...attempt, outcome: "done", endedAt: later.toISOString(), report: { checks: [{ criterion: "Verified", met: "yes", evidence: "Fixture passed" }] } }];
        if (task.id === proof.id) task.pendingMerges = [pr];
      }
    });
    expect(restart().workSnapshot().projects[0].visionProof).toEqual([]);
    api.store.updateProject("arcadia", (project) => { project.tasks[0].pendingMerges = []; });
    expect(restart().workSnapshot().projects[0].visionProof).toEqual([{ taskId: proof.id, at: later.toISOString() }]);
    expect(restart().workSnapshot().projects[0].visionProof.map((item) => item.taskId)).not.toContain(other.id);
  });
});

describe("request facts: what waits, minutes and a pull request's change", () => {
  const card = (api: LoopApi, key: string, at: Date, fields: Partial<Pick<DecisionCard, "options" | "taskId" | "plain">> = {}) => api.store.updateCards((file) => raiseCard(file, {
    project: "midi", taskId: null, kind: "needs-you", questionKey: key, title: `Pick ${key}`, body: "Pick one", options, ...fields
  }, at).card);
  const itemOf = (api: LoopApi, id: string) => api.workSnapshot().projects.find((p) => p.slug === "midi")!.items.find((entry) => entry.id === id || entry.cardId === id);

  it("names what waits on a step, says nothing about what waits on a request no record ties to work, and the shared order reads the same", () => {
    const { api, add } = setup();
    const op = add("midi", true);
    api.addTask("midi", { planId: op.planId, title: "Verify", dependsOn: [op.id], acceptance: ["Works"] });
    api.addTask("midi", { planId: op.planId, title: "Document", acceptance: ["Written"] });
    const lone = card(api, "colour", time);
    const step = itemOf(api, `task:midi:${op.id}`)!;
    expect(step.waitsOn).toEqual(["Document", "Verify"]);
    expect(itemOf(api, lone.id)).toMatchObject({ heldTaskIds: [], waitsOn: [] });
    const ranked = rankReadyWork(api.workSnapshot().projects.flatMap((p) => p.items), []).ranked;
    expect(ranked.find((work) => work.id === step.id)).toMatchObject({ waitsOn: ["Document", "Verify"] });
    expect(ranked.find((work) => work.id === step.id)!.explanation).toMatch(/^“Document” and “Verify” wait on it/);
    expect(ranked.find((work) => work.target.id === lone.id)!.explanation).not.toMatch(/waits/i);
    for (const work of ranked) expect(work.explanation).not.toMatch(/unknown/i);
  });

  it("leaves what waits uncounted only inside a plan whose records disagree", () => {
    const { api, add } = setup();
    const op = add("midi", true);
    const odd = api.addPlan("midi", { title: "Odd", outcome: "Odd" });
    const stray = api.addTask("midi", { planId: odd.id, title: "Stray", acceptance: ["Done"] });
    patchTask(api, stray.id, { dependsOn: ["no-such-task"] });
    expect(itemOf(api, `task:midi:${op.id}`)).toMatchObject({ heldTaskIds: [], waitsOn: [] });
    expect(itemOf(api, `task:midi:${stray.id}`)).toMatchObject({ heldTaskIds: null, waitsOn: null });
  });

  it("uses stated minutes for the step they describe and leaves untimed steps and other requests blank", () => {
    const { api } = setup();
    const plan = api.addPlan("midi", { title: "Timed", outcome: "Timed" });
    const timed = api.addTask("midi", { planId: plan.id, title: "Plug in", acceptance: ["In"], owner: "operator", instructions: [{ text: "Plug it in", minutes: 3 }, { text: "Turn it on", minutes: 2 }] });
    const untimed = api.addTask("midi", { planId: plan.id, title: "Look", acceptance: ["Seen"], owner: "operator", instructions: [{ text: "Look at it" }] });
    api.setPlanStatus("midi", plan.id, "approved");
    api.syncOperatorSteps();
    expect(itemOf(api, `task:midi:${timed.id}`)).toMatchObject({ effort: { minutes: 5, from: "instructions" }, effortMinutes: 5 });
    expect(itemOf(api, `task:midi:${untimed.id}`)).toMatchObject({ effort: null, effortMinutes: null });

    const review = card(api, "device:review", time, {
      taskId: timed.id, options: [{ id: "usb", label: "Use USB", consequence: "Use the wired device" },
        { id: "bluetooth", label: "Use Bluetooth", consequence: "Use the wireless device" }]
    });
    expect(itemOf(api, review.id)).toMatchObject({ effort: null, effortMinutes: null });
  });

  it.each(["operator", "agent relay"])("ignores request-to-answer delays from %s answers (3879)", (source) => {
    const { api, advance } = setup();
    const choices = [...options, { id: "later", label: "Review later", consequence: "Leave the request open" }];
    let at = +time;
    for (const minutes of [2, 4, 6]) {
      const asked = card(api, `device:${minutes}`, new Date(at), { options: choices });
      at += minutes * 60_000;
      advance(new Date(at));
      api.answerCard(asked.id, { optionId: "yes", ...(source === "agent relay" && { note: "Allowed once on the operator's delegation." }) });
      at += 60_000;
    }
    expect(api.store.readCards().cards.filter((c) => c.answer?.by === "operator")).toHaveLength(3);
    advance(new Date(at));
    const open = card(api, "device:open", new Date(at), { options: choices });
    expect(itemOf(api, open.id)).toMatchObject({ effort: null, effortMinutes: null });
    const ranked = rankReadyWork(api.workSnapshot().projects.flatMap((p) => p.items), []).ranked;
    expect(ranked.find((work) => work.target.id === open.id)!.explanation).toBe("");

    const simple = card(api, "device:simple", new Date(at), {
      options: [{ ...options[1], id: "a" }, { ...options[0], id: "b" }]
    });
    expect(itemOf(api, simple.id)).toMatchObject({ effort: { minutes: 0, from: "yes-no" }, effortMinutes: 0 });
    const updated = rankReadyWork(api.workSnapshot().projects.flatMap((p) => p.items), []).ranked;
    expect(updated.find((work) => work.target.id === simple.id)!.explanation).toBe("Under a minute.");
  });

  it("shows under a minute for a routine permission pair and omits it for a consequential approval", () => {
    const { api } = setup();
    const permissions = [{ id: "allow", label: "Allow once", consequence: "Run the command" },
      { id: "deny", label: "Don't allow", consequence: "Skip the command" }];
    const routine = { sentence: "Read the test output", happens: "Read the output", undo: "No changes", cost: "None",
      seenBy: "The worker", tier: "routine" as const, safe: { label: "Don't allow", optionId: "deny" } };
    const read = card(api, "permit:read", time, { options: permissions, plain: routine });
    const deploy = card(api, "permit:deploy", time, { options: permissions, plain: { ...routine, tier: "always-ask", sentence: "Deploy to production" } });
    const review = card(api, "production", time, { plain: deploy.plain });
    expect(itemOf(api, read.id)).toMatchObject({ effort: { minutes: 0, from: "yes-no" }, effortMinutes: 0 });
    expect(itemOf(api, deploy.id)).toMatchObject({ effort: null, effortMinutes: null });
    expect(itemOf(api, review.id)).toMatchObject({ effort: null, effortMinutes: null });
  });

  it("says what a pull request to review changes, from the worker that opened it", () => {
    const { api } = setup();
    const plan = api.addPlan("midi", { title: "Build", outcome: "Built" });
    const built = api.addTask("midi", { planId: plan.id, title: "Add Save", acceptance: ["Saves"] });
    api.setPlanStatus("midi", plan.id, "approved");
    const url = "https://github.com/acme/midi/pull/7";
    patchTask(api, built.id, {
      status: "done", pendingMerges: [url],
      attempts: [{ ...attempt, endedAt: later.toISOString(), outcome: "done", summary: "Adds a Save button so a draft is never lost. Tests cover it.\nMore detail." }]
    });
    api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
      { code: "M-1", project: "midi", group: "Now", kind: "you", title: "Review the Save button", detail: "Read and merge.", prs: [url] }
    ] });
    expect(itemOf(api, "step:midi:M-1")).toMatchObject({ move: "do-step", changes: "Adds a Save button so a draft is never lost." });
    expect(itemOf(api, `task:midi:${built.id}`)!.changes).toBe("Adds a Save button so a draft is never lost.");
  });
});
