import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { parseStepInstructions } from "../src/loop/instructions.js";
import { readWorkBoard } from "../src/loop/workInputs.js";
import { takeReturnPings } from "../src/loop/returns.js";
import { withWorkStatus } from "../src/loop/workStatus.js";
import { readWorkSnapshot } from "../src/loop/workSnapshot.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ASK = { text: "Send Sam both questions.", message: { to: "Sam", body: "Hi Sam,\n\nTwo questions." } };
const BOARD = {
  title: "Focus",
  asOf: "2026-12-14T21:30:00Z",
  projects: [{ slug: "acme", title: "Acme", goal: "Ship it.", stand: [] }],
  steps: [
    { code: "A-1", project: "acme", group: "Now", kind: "you", title: "Ask Sam", detail: "Two answers.", instructions: [ASK, "Pass the answers on."] },
    { code: "A-2", project: "acme", group: "Now", kind: "you", title: "Pick icons", detail: "Choose.", instructions: ["Choose one."] }
  ]
};

function setup() {
  const state = mkdtempSync(path.join(tmpdir(), "arcadia-prepared-"));
  temporary.push(state);
  let now = new Date("2026-12-15T12:00:00Z");
  const api = new LoopApi(state, {}, () => now);
  api.registerProject({ slug: "acme", title: "Acme", repoPath: state });
  api.importBoard(BOARD);
  const step = (code = "A-1") => api.board().steps.find((s) => s.code === code)!;
  const move = (code = "A-1") => readWorkSnapshot(api.store, {}, now).projects.flatMap((p) => p.items).find((i) => i.id === `step:acme:${code}`)?.move;
  return { api, state, step, move, clock: () => now, advance: (hours: number) => (now = new Date(now.getTime() + hours * 3_600_000)) };
}

const TOMORROW = { kind: "date" as const, on: "2026-12-16T08:00:00.000Z" };

describe("a prepared message", () => {
  it("is kept with its line breaks and refused without a recipient or words", () => {
    expect(parseStepInstructions([ASK], "Step")[0].message).toEqual({ to: "Sam", body: "Hi Sam,\n\nTwo questions." });
    expect(() => parseStepInstructions([{ text: "x", message: { body: "hi" } }], "Step")).toThrow(/recipient is required/);
    expect(() => parseStepInstructions([{ text: "x", message: { to: "Sam", body: " " } }], "Step")).toThrow(/text is required/);
    expect(() => parseStepInstructions([{ text: "x", message: "hi" }], "Step")).toThrow(/\{ to, body \}/);
  });

  it("stays on an unchanged line through a rewrite and an import, clears no tick, and goes with a changed line", () => {
    const { api, step, state } = setup();
    api.markBoardStep("A-1", { tick: { index: 0, checked: true } });
    api.reviseBoardStep("A-1", { instructions: [{ text: ASK.text }, { text: "Post the answers." }], why: "Clearer.", by: "rowan" });
    expect(step().instructions![0].message).toEqual(ASK.message);
    expect(step().checked).toEqual([0]);
    api.importBoard({ ...BOARD, steps: [{ ...BOARD.steps[0], instructions: [ASK.text, "Pass the answers on."] }, BOARD.steps[1]] });
    expect(step().instructions![0].message).toEqual(ASK.message);
    api.reviseBoardStep("A-1", { instructions: [{ text: "Call Sam." }], why: "Sam prefers a call.", by: "rowan" });
    expect(step().instructions).toEqual([{ text: "Call Sam." }]);
    expect(readWorkBoard(state).unknown).toBeFalsy();
  });

  it("puts the earlier wording back, message and all, and again returns to where it was", () => {
    const { api, step } = setup();
    expect(() => api.markBoardStep("A-1", { restoreWording: true })).toThrow(/no earlier wording/);
    api.reviseBoardStep("A-1", { title: "Call Sam", instructions: [{ text: "Call Sam." }], why: "Sam prefers a call.", by: "rowan" });
    expect(() => api.markBoardStep("A-1", { restoreWording: true, done: true })).toThrow(/on its own/);
    api.markBoardStep("A-1", { restoreWording: true });
    expect(step()).toMatchObject({ title: "Ask Sam", instructions: [ASK, { text: "Pass the answers on." }] });
    expect(step().revisions!.map((r) => r.by)).toEqual(["rowan", "operator"]);
    api.markBoardStep("A-1", { restoreWording: true });
    expect(step()).toMatchObject({ title: "Call Sam", instructions: [{ text: "Call Sam." }] });
  });
});

describe("a message that changes", () => {
  it("opens its own part again when the words are new, so a follow-up is never hidden", () => {
    const { api, step } = setup();
    api.markBoardStep("A-1", { checked: [0, 1] });
    const followUp = { to: "Sam", body: "Hi Sam, any news?" };
    api.reviseBoardStep("A-1", { instructions: [{ text: ASK.text, message: followUp }, { text: "Pass the answers on." }], why: "A follow-up.", by: "rowan" });
    expect(step().instructions![0].message).toEqual(followUp);
    expect(step().checked).toEqual([1]);
    // An import with a new message opens it the same way.
    api.markBoardStep("A-1", { checked: [0] });
    api.importBoard({ ...BOARD, steps: [{ ...BOARD.steps[0], instructions: [ASK, "Pass the answers on."] }, BOARD.steps[1]] });
    expect(step().checked).toEqual([]);
  });

  it("keeps each message on its own line when two lines read the same, and can be taken away", () => {
    const { api, step } = setup();
    const two = [{ text: "Write to them.", message: { to: "Sam", body: "Hi Sam" } }, { text: "Write to them.", message: { to: "Kim", body: "Hi Kim" } }, { text: "Write to them." }];
    api.reviseBoardStep("A-1", { instructions: two, why: "Two people.", by: "rowan" });
    api.reviseBoardStep("A-1", { instructions: two.map(({ text }) => ({ text })), why: "Same lines.", by: "rowan" });
    expect(step().instructions).toEqual(two);
    api.reviseBoardStep("A-1", { instructions: [{ text: two[0].text, message: undefined }, { text: two[1].text }], why: "Not Sam.", by: "rowan" });
    expect(step().instructions).toEqual([{ text: two[0].text }, two[1]]);
  });

  it("a wait follows its message to another part, and ends quietly when the message is gone", () => {
    const { api, step, clock, state } = setup();
    api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: TOMORROW, sentPart: 0 } });
    api.reviseBoardStep("A-1", { instructions: [{ text: "Find Sam's address." }, { text: ASK.text }, { text: "Pass the answers on." }], why: "One more part.", by: "rowan" });
    expect(step().parked?.waitingOn).toEqual({ who: "Sam", part: 1 });
    expect(step().checked).toEqual([1]);
    api.importBoard(BOARD);
    expect(step().parked?.waitingOn).toEqual({ who: "Sam", part: 0 });
    api.reviseBoardStep("A-1", { instructions: [{ text: "Call Sam." }], why: "A call.", by: "rowan" });
    expect(step().parked ?? null).toBeNull();
    expect(step().cameBack).toMatchObject({ why: "It was rewritten while waiting for Sam." });
    expect(step().cameBack?.waitingOn).toBeUndefined();
    expect(takeReturnPings(api.store, clock(), null)).toEqual([]);
    expect(readWorkBoard(state).unknown).toBeFalsy();
  });
});

describe("a part unticked because its message never went", () => {
  it("stays unticked through an import and a rewrite, back or still parked, and waits for nobody", () => {
    for (const back of [true, false]) {
      const { api, step, advance } = setup();
      api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: TOMORROW, sentPart: 0 } });
      if (back) advance(24);
      api.board();
      api.markBoardStep("A-1", { tick: { index: 0, checked: false } });
      api.importBoard(BOARD);
      api.reviseBoardStep("A-1", { instructions: [{ text: ASK.text }, { text: "Post the answers." }], why: "Clearer.", by: "rowan" });
      expect(step().checked).toEqual([]);
      expect(step().instructions![0].message).toEqual(ASK.message);
      expect((back ? step().cameBack : step().parked)?.waitingOn).toBeUndefined();
      expect(!!step().parked).toBe(!back);
    }
  });
});

describe("waiting for a reply", () => {
  it("leaves the next-step list until its day, never counts as putting it off, and comes back once with its reason", () => {
    const { api, step, move, advance, state, clock } = setup();
    expect(move()).toBe("do-step");
    api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: TOMORROW, sentPart: 0 } });
    expect(step().parked).toMatchObject({ waitingOn: { who: "Sam", part: 0 }, wake: TOMORROW });
    expect(step().parkedTimes ?? 0).toBe(0);
    expect(step().checked).toEqual([0]);
    expect(move()).toBe("wait");
    expect(move("A-2")).toBe("do-step");
    expect(readWorkBoard(state).unknown).toBeFalsy();
    advance(24);
    api.board();
    expect(step().parked ?? null).toBeNull();
    expect(step().cameBack).toMatchObject({ why: "Time to see if Sam replied.", waitingOn: { who: "Sam", part: 0 } });
    expect(move()).toBe("do-step");
    expect(takeReturnPings(api.store, clock(), null).map((p) => p.message)).toEqual([expect.stringContaining("Time to see if Sam replied.")]);
    expect(takeReturnPings(api.store, clock(), null)).toEqual([]);
    // Waiting longer is still not a postponement; putting it off is.
    api.markBoardStep("A-1", { park: { wake: { kind: "date", on: "2026-12-20T08:00:00Z" }, sentPart: 0 } });
    expect(step().parkedTimes ?? 0).toBe(0);
    api.markBoardStep("A-1", { park: null });
    api.markBoardStep("A-1", { park: { wake: { kind: "someday" } } });
    expect(step().parkedTimes).toBe(1);
  });

  it("putting a step off twice sends one notice per return and no more, and a closed step is never offered again", () => {
    const { api, step, move, advance, clock } = setup();
    const notices: string[] = [];
    const look = () => {
      api.board();
      notices.push(...takeReturnPings(api.store, clock(), null).map((p) => p.message));
    };
    for (let i = 0; i < 2; i++) {
      api.markBoardStep("A-1", { park: { wake: { kind: "date", on: new Date(clock().getTime() + 3_600_000).toISOString() } } });
      advance(2);
      look();
      look();
    }
    expect(step().parkedTimes).toBe(2);
    expect(notices).toHaveLength(2);
    expect(move()).toBe("do-step");
    api.markBoardStep("A-1", { letGo: { why: "Not doing it." } });
    api.markBoardStep("A-2", { done: true });
    api.importBoard(BOARD);
    advance(24);
    look();
    expect([move("A-1"), move("A-2")]).not.toContain("do-step");
    expect(step().letGo).toMatchObject({ why: "Not doing it." });
    expect(notices).toHaveLength(2);
  });

  it("is refused where there is no message, no day or a whole group, and changes nothing", () => {
    const { api, step } = setup();
    const before = JSON.stringify(step());
    expect(() => api.markBoardStep("A-1", { tick: { index: 1, checked: true }, park: { wake: TOMORROW, sentPart: 1 } })).toThrow(/no message on that part/);
    expect(() => api.markBoardStep("A-1", { park: { wake: TOMORROW, sentPart: 0 } })).toThrow(/Tick that part/);
    expect(() => api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: { kind: "someday" }, sentPart: 0 } })).toThrow(/Choose the day/);
    expect(() => api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: TOMORROW, sentPart: 0, group: true } })).toThrow(/not its group/);
    expect(JSON.stringify(step())).toBe(before);
  });

  it("is due the moment its day comes, without another read of the board first, and a damaged board is left alone", () => {
    const { api, state, move, advance } = setup();
    api.markBoardStep("A-1", { tick: { index: 0, checked: true }, park: { wake: TOMORROW, sentPart: 0 } });
    advance(24);
    api.refreshDue();
    expect(move()).toBe("do-step");
    const unread = () => withWorkStatus({ ranked: [], revision: "r", rotationAvailable: true }, api.workSnapshot()).unread;
    // A project the board lists but nobody set up here is a normal state, not a failed read.
    api.importBoard({ ...BOARD, projects: [...BOARD.projects, { slug: "other", title: "Other", goal: "Later.", stand: [] }], steps: [...BOARD.steps, { ...BOARD.steps[1], code: "O-1", project: "other" }] });
    expect(unread()).toBe(false);
    const file = path.join(state, "board.json");
    writeFileSync(file, "{ damaged");
    api.refreshDue();
    expect(readFileSync(file, "utf8")).toBe("{ damaged");
    expect(unread()).toBe(true);
  });
});
