/**
 * Resume the same small batch on phone and desk (Zen launchpad plan, step
 * zen-handoffs, REQ-04), on the host's own records. A "device" is a LoopApi
 * over the same state folder; reopening is a fresh LoopApi, as after closing
 * and refreshing the app or restarting the host.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { parseBoard } from "../src/loop/board.js";
import { ticksAfterRewrite } from "../src/loop/instructions.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-12-19T12:00:00Z");

/** The three-step phone fixture: one instruction per part, with materials, a check, minutes and undo. */
export const MIDI_INSTRUCTIONS = [
  { text: "Connect the MIDI keyboard cable", materials: ["MIDI keyboard", "USB cable"], minutes: 2, check: "The keyboard powers on", undo: "Disconnect the cable" },
  { text: "Select the verified input", materials: ["MIDI Opener"], minutes: 3, check: "The input appears", undo: "Restore the previous input" },
  { text: "Listen to one test note", materials: ["Headphones"], minutes: 1, check: "The test note sounds", undo: "Stop playback" }
];

function boardFile(instructions: unknown[] = MIDI_INSTRUCTIONS) {
  return {
    title: "Focus",
    asOf: NOW.toISOString(),
    projects: [{ slug: "midi", title: "MIDI Opener", goal: "Verify an input", stand: [] }],
    steps: [
      { code: "INPUT", project: "midi", group: "Now", kind: "you", title: "Check the MIDI input", detail: "Verify the input before the sound check", instructions },
      { code: "NOTES", project: "midi", group: "Now", kind: "you", title: "Write the release notes", detail: "Two lines", instructions: ["Write them"] }
    ]
  };
}

function host() {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-handoff-"));
  temporary.push(dir);
  let clock = NOW;
  const open = () => new LoopApi(dir, {}, () => clock);
  const first = open();
  first.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  first.importBoard(boardFile());
  return { dir, open, at: (iso: string) => (clock = new Date(iso)) };
}

const step = (api: LoopApi, code = "INPUT") => api.board().steps.find((s) => s.code === code)!;
const current = (api: LoopApi) => {
  const s = step(api);
  return (s.instructions ?? []).findIndex((_, i) => !(s.checked ?? []).includes(i));
};

describe("the three-step phone fixture", () => {
  it("keeps one instruction per part with its materials, check, minutes and undo", () => {
    const { open } = host();
    const s = step(open());
    expect(s.kind).toBe("you");
    expect(s.instructions).toEqual(MIDI_INSTRUCTIONS);
    expect(s.minutes ?? null).toBeNull();
    expect(() => parseBoard(boardFile([{ text: "x", materials: "cable" }]))).toThrow(/materials must be a list/);
    expect(() => parseBoard(boardFile([{ text: "x", materials: [""] }]))).toThrow(/materials 1 is required/);
  });
});

describe("one checklist on phone and desk", () => {
  it("resumes on the desk at part two with part one saved, and either device's completion shows on both, once", () => {
    const { open, at } = host();
    const phone = open();
    phone.markBoardStep("INPUT", { tick: { index: 0, checked: true } });

    // Reopened on the desk: the same row, at part two, part one saved.
    const desk = open();
    expect(step(desk).checked).toEqual([0]);
    expect(current(desk)).toBe(1);

    desk.markBoardStep("INPUT", { tick: { index: 1, checked: true } });
    expect(step(phone).checked).toEqual([0, 1]);
    expect(current(phone)).toBe(2);

    desk.markBoardStep("INPUT", { tick: { index: 2, checked: true } });
    at("2026-12-19T12:05:00Z");
    const done = phone.markBoardStep("INPUT", { done: true });
    expect(done.doneAt).toBe("2026-12-19T12:05:00.000Z");

    // The desk presses Done too: still one step and one completion; the first confirmed completion stands.
    at("2026-12-19T12:06:00Z");
    const again = desk.markBoardStep("INPUT", { done: true });
    expect(again.operatorCompletedAt).toBe("2026-12-19T12:05:00.000Z");
    expect(again.checked).toEqual([0, 1, 2]);
    expect(step(open()).operatorCompletedAt).toBe("2026-12-19T12:05:00.000Z");
    expect(step(phone).doneAt).toBeTruthy();
    expect(desk.board().steps.filter((s) => s.code === "INPUT")).toHaveLength(1);
  });

  it("a device that hasn't seen the other's ticks can't undo them (two-client stale write)", () => {
    const { open } = host();
    const phone = open();
    const desk = open();
    phone.markBoardStep("INPUT", { tick: { index: 0, checked: true } });
    desk.markBoardStep("INPUT", { tick: { index: 1, checked: true } });
    desk.markBoardStep("INPUT", { tick: { index: 2, checked: true } });
    // The phone still shows part 2 as current and presses its Done: the tick lands on the host's latest row.
    const late = phone.markBoardStep("INPUT", { tick: { index: 1, checked: true } });
    expect(late.checked).toEqual([0, 1, 2]);
    // Unticking one part leaves the others' ticks alone.
    expect(phone.markBoardStep("INPUT", { tick: { index: 0, checked: false } }).checked).toEqual([1, 2]);
    expect(() => phone.markBoardStep("INPUT", { tick: { index: 3, checked: true } })).toThrow(/no part 4/);
    expect(() => phone.markBoardStep("INPUT", { tick: { index: 0, checked: true }, checked: [0] })).toThrow(/not both/);
  });

  it("stamps every tick change, strictly later each time, so an open sheet can tell a newer read from an older one", () => {
    const { open } = host();
    const phone = open();
    const first = phone.markBoardStep("INPUT", { tick: { index: 0, checked: true } }).checkedAt!;
    const second = open().markBoardStep("INPUT", { tick: { index: 1, checked: true } }).checkedAt!;
    const third = phone.markBoardStep("INPUT", { tick: { index: 0, checked: false } }).checkedAt!;
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
    expect(Date.parse(third)).toBeGreaterThan(Date.parse(second));
    expect(step(open()).checkedAt).toBe(third);
    // Marking done or parking doesn't touch the tick stamp.
    phone.markBoardStep("INPUT", { done: true });
    expect(step(open()).checkedAt).toBe(third);
  });

  it("closing, refreshing and reopening both devices keeps partly checked instructions", () => {
    const { open, dir } = host();
    open().markBoardStep("INPUT", { tick: { index: 0, checked: true } });
    const saved = readFileSync(path.join(dir, "board.json"), "utf8");
    // Both devices closed; reads alone change nothing on disk.
    const phone = open();
    const desk = open();
    expect(step(phone).checked).toEqual([0]);
    expect(step(desk).checked).toEqual([0]);
    expect(readFileSync(path.join(dir, "board.json"), "utf8")).toBe(saved);
    expect(step(desk).doneAt ?? null).toBeNull();
  });
});

describe("I can't do this now", () => {
  it("defers with an explicit way back, keeping the blocker, the remaining parts and the saved result; never skipped, let go or done", () => {
    const { open } = host();
    const phone = open();
    phone.markBoardStep("INPUT", { tick: { index: 0, checked: true } });
    const parked = phone.markBoardStep("INPUT", { park: { wake: { kind: "after", step: "NOTES" }, why: "Can't do part 2 now: the input list is empty" } });
    expect(parked.parked).toMatchObject({ by: "operator", wake: { kind: "after", step: "NOTES" }, why: "Can't do part 2 now: the input list is empty" });
    expect(parked.checked).toEqual([0]);
    expect(parked.instructions).toHaveLength(3);
    expect(parked.doneAt ?? null).toBeNull();
    expect(parked.letGo ?? null).toBeNull();
    expect(parked.doneBy ?? null).toBeNull();

    // The desk sees the same deferral; the return condition brings it back with everything kept.
    const desk = open();
    expect(step(desk).parked?.why).toMatch(/part 2/);
    desk.markBoardStep("NOTES", { done: true });
    const back = step(open());
    expect(back.parked ?? null).toBeNull();
    expect(back.cameBack?.why).toBeTruthy();
    expect(back.checked).toEqual([0]);
    expect(back.doneAt ?? null).toBeNull();
  });

  it("a changed instruction requires rechecking it and the parts after it; unchanged earlier parts stay saved", () => {
    const { open } = host();
    const phone = open();
    phone.markBoardStep("INPUT", { checked: [0, 1, 2] });
    const changed = [MIDI_INSTRUCTIONS[0], { ...MIDI_INSTRUCTIONS[1], text: "Select the input named MIDI Opener" }, MIDI_INSTRUCTIONS[2]];
    const revised = phone.reviseBoardStep("INPUT", { why: "The input has a new name.", instructions: changed, by: "rowan" });
    expect(revised.checked).toEqual([0]);

    // A board re-import that rewords part 3 keeps parts 1 and 2 and asks for part 3 again.
    phone.markBoardStep("INPUT", { checked: [0, 1, 2] });
    phone.importBoard(boardFile([changed[0], changed[1], { ...changed[2], check: "The test note sounds in both ears" }]));
    expect(step(open()).checked).toEqual([0, 1]);
    // The same words again keep every tick.
    phone.markBoardStep("INPUT", { checked: [0, 1, 2] });
    phone.importBoard(boardFile([changed[0], changed[1], { ...changed[2], check: "The test note sounds in both ears" }]));
    expect(step(open()).checked).toEqual([0, 1, 2]);
  });

  it("ticksAfterRewrite keeps only ticks before the first changed line", () => {
    const a = MIDI_INSTRUCTIONS;
    expect(ticksAfterRewrite(a, a, [2, 0, 1, 1])).toEqual([0, 1, 2]);
    expect(ticksAfterRewrite(a, [a[0], a[1]], [0, 1, 2])).toEqual([0, 1]);
    expect(ticksAfterRewrite(a, [...a, { text: "One more" }], [0, 1, 2])).toEqual([0, 1, 2]);
    expect(ticksAfterRewrite(a, [{ ...a[0], materials: ["MIDI keyboard"] }, a[1], a[2]], [0, 1, 2])).toEqual([]);
  });
});
