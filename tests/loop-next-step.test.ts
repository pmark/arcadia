import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calculatePriority } from "../apps/web/server/priority.ts";
import { timeBox } from "../apps/web/src/design/timeBox.ts";
import { comesBack, LONG_WAIT_DAYS, nextSteps, type NextInput, type NextStep } from "../src/loop/nextStep.js";
import { operatorSince, type TriageEntry } from "../src/loop/triage.js";
import type { RankedWork } from "../src/loop/workPriority.js";
import { nextStepState } from "./e2e/fixtures/nextStep.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const now = new Date("2026-12-28T17:00:00.000Z");
const days = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

/** Steps on one board, each ranked in the order written. */
function sort(rows: { code: string; group?: string; kind?: "you" | "agent"; step?: object; work?: object; seen?: number }[], more: Partial<NextInput> = {}) {
  const steps = rows.map(({ code, group = code, kind = "you", step }) => ({ code, project: "p", group, kind, title: code, minutes: 5, instructions: [], ...step }));
  const ranked = rows.map(({ code, work }) => ({ id: `step:p:${code}`, project: "p", title: code, target: { kind: "step", id: code }, ...work }));
  const since = new Map(rows.flatMap(({ code, seen }) => (seen === undefined ? [] : [[`step:p:${code}`, days(seen)] as const])));
  return nextSteps({ ranked, steps, projects: [{ slug: "p", title: "P" }], since, now, ...more } as unknown as NextInput);
}
const ids = (order: NextStep[]) => order.map(({ target }) => target.id);

describe("the next best step", () => {
  it("puts harm, then deadlines, then blocked work, then long waits, then what opens more, whatever the minutes", () => {
    const { order } = sort([
      { code: "READY" },
      { code: "OPENS", group: "G" }, { code: "LATER", group: "G" },
      { code: "OLD", seen: LONG_WAIT_DAYS },
      { code: "BLOCKS", work: { waitsOn: ["A build"] } },
      { code: "DUE", work: { consequenceAt: new Date(now.getTime() + 3_600_000).toISOString() } },
      { code: "HARM", work: { customerHarm: "Customers can't pay." } }
    ]);
    expect(ids(order)).toEqual(["HARM", "DUE", "BLOCKS", "OLD", "OPENS", "READY"]);
    expect(order.map(({ why }) => why)).toEqual(["Customers can't pay.", "It runs out within hours.", "One piece of work waits for it.", "It has waited 5 days.", "One later step starts after it.", "It's ready, and nothing else is waiting on it."]);
  });

  it("keeps the operator's own first choice first", () => {
    const rows = [{ code: "HARM", work: { outage: "It's down." } }, { code: "MINE" }];
    expect(ids(sort(rows, { choice: "step:p:MINE" }).order)).toEqual(["MINE", "HARM"]);
  });

  it("holds a later step back until the earlier one of its group is done, or put off with no day to come back", () => {
    const behind = (step: object, more?: Partial<NextInput>) => sort([{ code: "ONE", group: "G", step }, { code: "TWO", group: "G" }], more).behind.map(({ code, after }) => [code, after]);
    expect(behind({})).toEqual([["TWO", "ONE"]]);
    expect(behind({ parked: { at: days(1), wake: { kind: "date", on: days(-3) } } })).toEqual([["TWO", "ONE"]]);
    const putOff = { parked: { at: days(1), wake: { kind: "someday" } } };
    expect(behind(putOff)).toEqual([]);
    // It may have been the OK an agent's step was waiting for.
    const agent = { code: "SEND", group: "G", kind: "agent" as const, work: { customerHarm: "Customers can't pay." } };
    const held = (more?: Partial<NextInput>) => sort([{ code: "ONE", group: "G", step: putOff }, agent], more);
    expect([held().behind.map(({ code }) => code), held().hand]).toEqual([["SEND"], []]);
    expect(held({ choice: "step:p:SEND" }).hand.map(({ code }) => code)).toEqual(["SEND"]);
    expect(behind({ doneAt: days(1) })).toEqual([]);
    // An agent's task that finished with nothing to merge leaves no mark on its step.
    expect(behind({ kind: "agent" }, { done: new Set(["ONE"]) })).toEqual([]);
  });

  it("never keeps a first choice, harm or a deadline waiting behind its group, and puts the soonest deadline first", () => {
    const first = { code: "ONE", group: "G" };
    expect(ids(sort([first, { code: "TWO", group: "G", work: { customerHarm: "Customers can't pay." } }]).order)).toEqual(["TWO", "ONE"]);
    expect(ids(sort([first, { code: "TWO", group: "G" }], { choice: "step:p:TWO" }).order)).toEqual(["TWO", "ONE"]);
    const due = (hours: number) => ({ consequenceAt: new Date(now.getTime() + hours * 3_600_000).toISOString() });
    expect(ids(sort([{ code: "LATE", group: "G", work: due(11) }, { code: "NEXT", group: "G" }, { code: "SOON", work: due(0.2) }]).order)).toEqual(["SOON", "LATE"]);
  });

  it("counts a wait from when the step became the operator's or came back, whichever is later", () => {
    const waits = (row: object) => sort([{ code: "A", group: "G", seen: 9, ...row }]);
    expect(waits({}).order[0].why).toBe("It has waited 9 days.");
    expect(waits({ work: { actionableAt: days(0) } }).order[0].reason).toBe("ready");
    const back = waits({ step: { cameBack: { at: days(1), why: "Its day came." } } });
    expect([back.order[0].reason, back.still]).toEqual(["ready", []]);
    const entry = (verdict: TriageEntry["verdict"], ...earlier: TriageEntry["earlier"]) => operatorSince({ verdict, earlier, firstSeenAt: days(9), endedAt: null });
    expect(entry("tell-brief")).toBe(days(9));
    expect(entry("tell-brief", { verdict: "watch", until: days(2) }, { verdict: "tell-now", until: days(1) })).toBe(days(2));
    expect(entry("tell-brief", { verdict: "unread", until: days(1) })).toBe(days(9));
    expect(entry("watch")).toBeNull();
    expect(operatorSince({ verdict: "tell-brief", earlier: [], firstSeenAt: days(9), reopenedAt: days(1), endedAt: null })).toBe(days(1));
  });

  it("asks about a step with every part ticked, even behind an open one", () => {
    const ticked = { instructions: [{ text: "Save it" }], checked: [0] };
    const { finished, behind } = sort([{ code: "ONE", group: "G" }, { code: "TWO", group: "G", step: ticked }]);
    expect([finished.map(({ code }) => code), behind]).toEqual([["TWO"], []]);
  });

  it("sends a bare step to be prepared first, unless it is urgent", () => {
    const bare = { minutes: undefined };
    expect(sort([{ code: "BARE", step: bare }]).prepare.map(({ code }) => code)).toEqual(["BARE"]);
    const parts = [{ text: "Plug it in" }, { text: "Play a note" }, { text: "Listen" }];
    expect(ids(sort([{ code: "WRITTEN", step: { ...bare, instructions: parts } }]).order)).toEqual(["WRITTEN"]);
    expect(ids(sort([{ code: "BEGUN", step: { ...bare, instructions: parts.slice(0, 2), checked: [0] } }]).order)).toEqual(["BEGUN"]);
    const urgent = sort([{ code: "BARE", step: bare, work: { outage: "It's down." } }]);
    expect([urgent.prepare, ids(urgent.order)]).toEqual([[], ["BARE"]]);
  });

  it("brings back what is put off sooner the more it matters, and later each time nothing waits for it", () => {
    const due = (n: number) => now.getTime() + n * 86_400_000;
    const back = (more: Partial<Parameters<typeof comesBack>[0]>) => comesBack({ reason: "ready", now, ...more }).days;
    expect([back({ reason: "harm" }), back({ reason: "due" }), back({ due: due(1.5) })]).toEqual([1, 1, 1]);
    expect([back({ reason: "unblocks" }), back({ reason: "waited", opens: 1 }), back({ reason: "chosen" })]).toEqual([2, 2, 2]);
    expect([back({ moving: true }), back({ moving: true, times: 1 })]).toEqual([3, 14]);
    expect([0, 1, 2, 3, 9].map((times) => back({ times }))).toEqual([7, 14, 28, 28, 28]);
    // Never on or after the day it starts to cost.
    expect([back({ due: due(2) }), back({ due: due(5), times: 2 }), back({ due: due(60) })]).toEqual([1, 4, 7]);
    expect(comesBack({ reason: "ready", due: due(5), now }).why).toBe("That's ahead of its date.");
  });

  it("names that day on each step of the operator's, and none on a question", () => {
    const { order, prepare } = sort([{ code: "A", step: { parkedTimes: 1 } }, { code: "BARE", step: { minutes: undefined } }], { moving: new Set(["p"]) });
    expect([order[0].back?.days, prepare[0].back?.days]).toEqual([14, 3]);
    const card = { id: "card:1", project: "p", title: "Which name?", target: { kind: "card", id: "1" } } as unknown as RankedWork;
    expect(nextSteps({ ranked: [card], steps: [], projects: [], since: new Map(), now }).order[0]).not.toHaveProperty("back");
  });

  it("asks \"still yours?\" only of old hand-written groups nobody touched, and never again about the same steps", () => {
    const keys = (rows: Parameters<typeof sort>[0], more?: Partial<NextInput>) => sort(rows, more).still.map(({ key }) => key);
    expect(keys([{ code: "A", group: "G", seen: 6 }])).toEqual(["p:launch:G"]);
    expect(keys([{ code: "A", group: "G", seen: 4 }])).toEqual([]);
    expect(keys([{ code: "A", group: "G", seen: 6 }, { code: "B", group: "G" }])).toEqual([]);
    expect(keys([{ code: "A", group: "G", seen: 6, step: { instructions: [{ text: "x" }, { text: "y" }], checked: [0] } }])).toEqual([]);
    expect(keys([{ code: "A", group: "G", seen: 6, step: { planTask: "task_1" } }])).toEqual([]);
    expect(keys([{ code: "A", group: "G", seen: 6 }], { answers: [{ key: "p:launch:G", codes: ["A"], answer: "keep", at: days(1) }] })).toEqual([]);
  });
});

it("keeps what the operator added themselves: in no order, never bare, once per press, and through an import", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-own-"));
  dirs.push(dir);
  const { api } = nextStepState(dir);
  const first = api.addOwnStep({ id: "aaaaaaaa1111", project: "bakery", title: "  Call the seed shop " });
  expect(api.addOwnStep({ id: "aaaaaaaa1111", project: "bakery", title: "Call the seed shop" }).code).toBe(first.code);
  api.addOwnStep({ id: "aaaaaaaa2222", project: "bakery", title: "Wash the van", minutes: 30 });
  const own = () => api.board().steps.filter((step) => step.own).map(({ title, minutes }) => [title, minutes]);
  expect(own()).toEqual([["Call the seed shop", undefined], ["Wash the van", 30]]);
  const { order, behind, prepare } = sort([{ code: "A", group: "Your own list", step: { own: true, minutes: undefined } }, { code: "B", group: "Your own list", step: { own: true } }]);
  expect([ids(order).sort(), behind, prepare]).toEqual([["A", "B"], [], []]);
  api.importBoard({ title: "Focus", projects: [{ slug: "bakery", title: "Corner Bakery" }], steps: [{ code: "CB-9", project: "bakery", kind: "you", group: "New", title: "New step", instructions: [{ text: "Do it" }] }] });
  expect(own()).toHaveLength(2);
  expect(() => api.addOwnStep({ id: "aaaaaaaa3333", project: "nope", title: "X" })).toThrow("isn't on the Focus Board");
  expect(() => api.addOwnStep({ id: "aaaaaaaa3333", project: "bakery", title: " " })).toThrow("Write what you want to do");
});

it("sorts real records into what can leave, what waits its turn, and the order", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-next-"));
  dirs.push(dir);
  const { api } = nextStepState(dir);
  const { ranked } = calculatePriority(api, true)!;
  const before = JSON.stringify(api.board());
  const next = api.nextSteps(ranked);
  expect(ids(next.order)).toEqual(["GP-1", "PT-1", "PT-2"]);
  expect(next.hand.map(({ code, deploys }) => [code, deploys])).toEqual(expect.arrayContaining([["GP-4", 0], ["PT-3", 1]]));
  expect(next.prepare.map(({ code }) => code)).toEqual(["CB-1"]);
  expect(next.finished.map(({ code }) => code)).toEqual(["CB-2"]);
  expect(JSON.stringify(api.board())).toBe(before);
  const { key } = next.still[0];
  api.answerAsideAsk(key, "keep");
  expect(api.nextSteps(ranked).still.map((group) => group.key)).not.toContain(key);
  expect(() => api.answerAsideAsk(key, "keep")).toThrow("already answered");
});

it("fits a sitting best first, never counts an untimed step, and leaves the Mac's steps off a phone", () => {
  const step = (id: string, minutes: number | null, desk = false) => ({ id, minutes, desk }) as NextStep;
  const order = [step("a", 10), step("b", null), step("c", 10), step("d", 5, true), step("e", 0)];
  const at = (phone: boolean) => { const { steps, ...rest } = timeBox(order, 16, phone); return { ids: steps.map(({ id }) => id), ...rest }; };
  expect(at(false)).toEqual({ ids: ["a", "d", "e"], minutes: 16, untimed: 1 });
  expect(at(true)).toEqual({ ids: ["a", "e"], minutes: 11, untimed: 1 });
});

it("works out the next step from one read of each project, however many steps were launched", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-next-"));
  dirs.push(dir);
  const { api } = nextStepState(dir);
  const { ranked } = calculatePriority(api, true)!;
  const reads = () => {
    const spy = vi.spyOn(api.store, "readProject");
    const { order } = api.nextSteps(ranked);
    const count = spy.mock.calls.length;
    spy.mockRestore();
    return { count, order };
  };
  const before = reads();
  const file = path.join(api.store.stateDir, "board.json");
  const board = JSON.parse(readFileSync(file, "utf8"));
  for (const step of board.steps) step.taskId ??= "task_launched_before";
  writeFileSync(file, JSON.stringify(board));
  expect(reads().count).toBe(before.count);
  expect(before.order.length).toBeGreaterThan(0);
});
