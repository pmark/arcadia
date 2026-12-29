import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard, writeBoard } from "../src/loop/board.js";
import { fitDay, stepMinutes, stepNeedsDesk, type FitStep } from "../src/loop/dayFit.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-day-fit-"));
  dirs.push(dir);
  let now = new Date(2026, 11, 28, 15);
  const restart = () => new LoopApi(dir, {}, () => now);
  const api = restart();
  api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "studio", title: "Studio" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "ST-1", project: "studio", kind: "you", title: "Approve the store listing", instructions: [
      { text: "Open the listing", link: "https://example.com/listing", minutes: 3 },
      { text: "Press approve", minutes: 1 },
    ] },
    { code: "ST-2", project: "studio", kind: "you", title: "Rotate the signing key", instructions: [
      { text: "Run the rotation", command: "arcadia keys rotate", minutes: 3 },
    ] },
    { code: "NT-1", project: "trek", kind: "you", title: "Write the release note", minutes: 40 },
    { code: "NT-2", project: "trek", kind: "you", title: "Call the studio" },
    { code: "NT-3", project: "trek", kind: "agent", title: "Build the next lesson" },
  ] });
  return { api, restart, setNow: (date: Date) => { now = date; } };
}

const step = (code: string, minutes: number | null, needsDesk = false, title = code, parts = 1): FitStep => ({ code, project: "p", title, minutes, needsDesk, parts });

describe("fitting one step to the time and device there is (F09)", () => {
  it("counts the minutes still to do and whether a part needs the Mac", () => {
    const lines = [{ text: "a", minutes: 3 }, { text: "b", command: "make", minutes: 2 }];
    expect(stepMinutes({ instructions: lines })).toBe(5);
    expect(stepMinutes({ instructions: lines, checked: [1] })).toBe(3);
    expect(stepNeedsDesk({ instructions: lines })).toBe(true);
    expect(stepNeedsDesk({ instructions: lines, checked: [1] })).toBe(false);
    expect(stepMinutes({ instructions: [{ text: "a" }], minutes: 20 })).toBe(20);
    expect(stepMinutes({ instructions: [{ text: "a" }] })).toBeNull();
  });

  it("offers a step only when its known minutes fit, and an unknown one only as unknown", () => {
    const steps = [step("A", 30), step("B", 4, true), step("C", null), step("D", 5)];
    expect(fitDay(steps, 5, "phone", null)).toEqual({ step: { ...steps[3], known: true }, usualStep: null, others: { tooLong: 1, needsDesk: 1, unknownMinutes: 1 } });
    expect(fitDay(steps, 5, "desk", null).step?.code).toBe("B");
    expect(fitDay(steps, 2, "phone", null).step).toEqual({ ...steps[2], known: false });
    expect(fitDay([step("A", 30)], 5, "desk", null).step).toBeNull();
    expect(fitDay([step("A", 5), step("B", 5, false, "Goal")], 60, "desk", "Goal").step?.code).toBe("B");
  });
});

describe("a change of energy at the same time and device (F09)", () => {
  it("offers the lightest step that fits, and says which one usual energy would offer", () => {
    const steps = [step("A", 40), step("B", 5, false, "B", 2), step("C", 5), step("D", null)];
    expect(fitDay(steps, 60, "desk", "A")).toMatchObject({ step: { code: "A" }, usualStep: null });
    expect(fitDay(steps, 60, "desk", "A", "low")).toMatchObject({ step: { code: "C", known: true }, usualStep: { code: "A" } });
  });

  it("keeps the recommendation when it's already the lightest, and never claims an unknown one is light", () => {
    expect(fitDay([step("A", 5), step("B", 40)], 60, "desk", null, "low")).toMatchObject({ step: { code: "A" }, usualStep: null });
    expect(fitDay([step("A", null), step("B", 40)], 10, "desk", null, "low")).toMatchObject({ step: { code: "A", known: false }, usualStep: null });
  });

  it("replans a shortened day from the steps it moved, and one undo still restores everything", () => {
    const { api, restart } = setup();
    const { day } = api.dailyGoal();
    api.changeDailyGoal({ day, action: "set", title: "Write the release note" });
    const parks = () => restart().board().steps.map(({ code, parked, parkedTimes }) => ({ code, parked, parkedTimes }));
    const before = structuredClone(parks());
    const usual = api.changeDayFit({ day, shorten: { minutes: 60, device: "desk", goal: "keep" } });
    expect(usual.step?.code).toBe("NT-1");
    expect(usual.shortened?.moved.map(({ code }) => code)).toEqual(["ST-1", "ST-2", "NT-2"]);

    // Same hour, same desk, less energy: a lighter step that the shortening had moved is offered again.
    const offered = restart().dayFit({ minutes: 60, device: "desk", energy: "low" });
    expect(offered).toMatchObject({ step: { code: "ST-2", minutes: 3 }, usualStep: { code: "NT-1" }, smallerGoal: "Rotate the signing key" });
    const low = restart().changeDayFit({ day, shorten: { minutes: 60, device: "desk", energy: "low", goal: "smaller" } });
    expect(low.shortened).toMatchObject({ energy: "low", step: "ST-2" });
    const tomorrow = new Date(2026, 11, 29).toISOString();
    expect(low.shortened?.moved.map(({ code, returnsAt }) => [code, returnsAt])).toEqual([["ST-1", tomorrow], ["NT-1", tomorrow], ["NT-2", tomorrow]]);
    expect(restart().board().steps.filter((s) => s.parked).map((s) => [s.code, s.parkedTimes])).toEqual([["ST-1", 1], ["NT-1", 1], ["NT-2", 1]]);

    // Energy back to usual: the first goal's step leads again, though a smaller goal was swapped in.
    expect(restart().dayFit({ minutes: 60, device: "desk" })).toMatchObject({ step: { code: "NT-1" }, smallerGoal: "Write the release note" });

    const undone = restart().changeDayFit({ day, undo: true });
    expect(undone.undone).toEqual({ restored: ["ST-1", "NT-1", "NT-2"], left: [], goalRestored: true });
    expect(undone.goal).toMatchObject({ title: "Write the release note" });
    expect(parks()).toEqual(before);
  });

  it("keeps a move whose project can't be read when shortening again, so one undo still finds it", () => {
    const { api, restart } = setup();
    const { day } = api.dailyGoal();
    api.changeDayFit({ day, shorten: { minutes: 5, device: "phone", goal: "keep" } });
    const file = path.join(api.store.stateDir, "projects", "trek.json");
    const saved = readFileSync(file, "utf8");
    writeFileSync(file, "{");
    restart().changeDayFit({ day, shorten: { minutes: 5, device: "phone", energy: "low", goal: "keep" } });
    writeFileSync(file, saved);
    expect(restart().changeDayFit({ day, undo: true }).undone?.restored.sort()).toEqual(["NT-1", "NT-2", "ST-2"]);
  });

  it("leaves a step the operator brought back by hand out of the next shortening's record until it moves again", () => {
    const { api, restart } = setup();
    const { day } = api.dailyGoal();
    api.changeDayFit({ day, shorten: { minutes: 5, device: "phone", goal: "keep" } });
    restart().markBoardStep("NT-2", { park: null });
    const again = restart().changeDayFit({ day, shorten: { minutes: 5, device: "phone", energy: "low", goal: "keep" } });
    expect(again.shortened?.moved.map(({ code }) => code)).toEqual(["ST-2", "NT-1", "NT-2"]);
    expect(restart().changeDayFit({ day, undo: true }).undone).toMatchObject({ restored: ["ST-2", "NT-1", "NT-2"], left: [] });
  });
});

describe("shortening a real day on the host's records", () => {
  it("offers the fitting step for five minutes on a phone and an hour at the desk", () => {
    const { api } = setup();
    const phone = api.dayFit({ minutes: 5, device: "phone" });
    expect(phone.step).toMatchObject({ code: "ST-1", minutes: 4, known: true, needsDesk: false });
    expect(phone.others).toEqual({ tooLong: 1, needsDesk: 1, unknownMinutes: 1 });
    expect(api.dayFit({ minutes: 60, device: "desk" }).step).toMatchObject({ code: "ST-1", known: true });
    expect(api.dayFit({ minutes: 2, device: "phone" }).step).toMatchObject({ code: "NT-2", minutes: null, known: false });
  });

  it("moves every other step of the operator's to the back burner until tomorrow, offers a smaller goal, and undo restores the day", () => {
    const { api, restart } = setup();
    const { day } = api.dailyGoal();
    api.changeDailyGoal({ day, action: "set", title: "Ship the release", stopTime: "17:00" });
    const before = structuredClone(restart().board().steps.map(({ code, parked, parkedTimes }) => ({ code, parked, parkedTimes })));

    const offered = api.dayFit({ minutes: 5, device: "phone" });
    expect(offered.smallerGoal).toBe("Approve the store listing");
    const view = api.changeDayFit({ day, shorten: { minutes: 5, device: "phone", goal: "smaller" } });
    const tomorrow = new Date(2026, 11, 29).toISOString();
    expect(view.goal).toEqual({ day, state: "set", title: "Approve the store listing", stopTime: "17:00" });
    expect(view.shortened?.moved.map(({ code, returnsAt }) => [code, returnsAt])).toEqual([["ST-2", tomorrow], ["NT-1", tomorrow], ["NT-2", tomorrow]]);
    const board = restart().board();
    for (const code of ["ST-2", "NT-1", "NT-2"]) {
      expect(board.steps.find((s) => s.code === code)?.parked).toMatchObject({ by: "operator", wake: { kind: "date", on: tomorrow }, why: "Moved off today when the day was shortened to 5 minutes." });
    }
    expect(board.steps.find((s) => s.code === "ST-1")?.parked).toBeUndefined();
    expect(board.steps.find((s) => s.code === "NT-3")?.parked).toBeUndefined();

    const undone = restart().changeDayFit({ day, undo: true });
    expect(undone.undone).toEqual({ restored: ["ST-2", "NT-1", "NT-2"], left: [], goalRestored: true });
    expect(undone.shortened).toBeNull();
    expect(restart().dailyGoal()).toEqual({ day, state: "set", title: "Ship the release", stopTime: "17:00" });
    expect(restart().board().steps.map(({ code, parked, parkedTimes }) => ({ code, parked, parkedTimes }))).toEqual(before);
  });

  it("keeps the goal when asked, leaves a busy step with its reason, and never undoes a later change", () => {
    const { api, restart } = setup();
    const { day } = api.dailyGoal();
    api.changeDailyGoal({ day, action: "set", title: "Ship the release" });
    const plan = api.addPlan("trek", { title: "Lesson", outcome: "Lesson ready" });
    const task = api.addTask("trek", { title: "Check the lesson", acceptance: ["Checked"], planId: plan.id });
    api.store.updateProject("trek", (project) => { project.tasks.find((t) => t.id === task.id)!.status = "running"; });
    const file = readBoard(api.store.stateDir)!;
    file.steps.find((s) => s.code === "NT-1")!.taskId = task.id;
    writeBoard(api.store.stateDir, file);

    const view = api.changeDayFit({ day, shorten: { minutes: 60, device: "desk", goal: "keep" } });
    expect(view.goal).toMatchObject({ title: "Ship the release" });
    expect(view.shortened?.goalBefore).toBeUndefined();
    expect(view.shortened?.stayed).toEqual([{ code: "NT-1", project: "trek", title: "Write the release note", why: "A worker is on it now." }]);
    expect(view.shortened?.moved.map(({ code }) => code)).toEqual(["ST-2", "NT-2"]);

    restart().markBoardStep("NT-2", { park: null });
    const undone = restart().changeDayFit({ day, undo: true });
    expect(undone.undone?.restored).toEqual(["ST-2"]);
    expect(undone.undone?.left).toEqual([{ code: "NT-2", why: "It changed after it was moved, so it stays as it is now." }]);
    expect(() => restart().changeDayFit({ day, undo: true })).toThrow(/nothing to undo/);
  });

  it("brings the moved steps back by themselves at the start of tomorrow, saying why", () => {
    const { api, restart, setNow } = setup();
    const { day } = api.dailyGoal();
    api.changeDayFit({ day, shorten: { minutes: 5, device: "phone", goal: "smaller" } });
    expect(api.dailyGoal()).toMatchObject({ state: "set", title: "Approve the store listing" });
    setNow(new Date(2026, 11, 29, 8));
    const board = restart().board();
    for (const code of ["ST-2", "NT-1", "NT-2"]) {
      const back = board.steps.find((s) => s.code === code)!;
      expect(back.parked).toBeUndefined();
      expect(back.cameBack?.why).toBeTruthy();
    }
    expect(restart().dayFit().shortened).toBeNull();
  });
});
