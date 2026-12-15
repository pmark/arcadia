import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard, writeBoard } from "../src/loop/board.js";
import { shelfOrder, wakeParked, wakeRefusal, wakeWords, type ParkableStep } from "../src/loop/backBurner.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-back-burner-"));
  temporary.push(dir);
  return dir;
}

const BOARD = {
  title: "Focus Board",
  asOf: "2026-12-14T21:30:00Z",
  projects: [
    { slug: "acme", title: "Acme", goal: "Ship it.", stand: [] },
    { slug: "tide", title: "Tide", goal: "", stand: [] }
  ],
  steps: [
    { code: "A-1", project: "acme", group: "Now", kind: "agent", title: "Checkout", detail: "Build it." },
    { code: "A-2", project: "acme", group: "Later", kind: "agent", title: "Native app", detail: "Wrap it." },
    { code: "A-3", project: "acme", group: "Later", kind: "you", title: "Pick icons", detail: "Choose." },
    { code: "T-1", project: "tide", group: "Now", kind: "you", title: "Alerts", detail: "Push." },
    { code: "T-2", project: "tide", group: "Now", kind: "you", title: "Widget", detail: "Small." },
    { code: "T-3", project: "tide", group: "Now", kind: "you", title: "Tides", detail: "Read." },
    { code: "T-4", project: "tide", group: "Now", kind: "you", title: "Moon", detail: "Phase." }
  ]
};

function setup() {
  const state = tempDir();
  let now = new Date("2026-12-15T12:00:00Z");
  const api = new LoopApi(state, {}, () => now);
  api.importBoard(BOARD);
  return { api, state, advance: (hours: number) => (now = new Date(now.getTime() + hours * 3_600_000)) };
}

describe("parking a step", () => {
  it("needs a way back, and keeps it out of nothing but the shelf", () => {
    const { api } = setup();
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "later" } as never } })).toThrow(/Choose how it comes back/);
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-2" } } })).toThrow(/can't wait on itself/);
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "Z-9" } } })).toThrow(/no step Z-9/);
    const step = api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-1" }, why: "  After the web   takes money. " } });
    expect(step.parked).toMatchObject({ by: "operator", wake: { kind: "after", step: "A-1" }, why: "After the web takes money." });
    expect(step.parkedTimes).toBe(1);
    expect(api.board().steps.find((s) => s.code === "A-2")?.parked?.wake.kind).toBe("after");
  });

  it("survives a board import", () => {
    const { api } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    api.importBoard({ ...BOARD, steps: BOARD.steps.map((s) => ({ ...s, detail: `${s.detail} Reworded.` })) });
    expect(api.board().steps.find((s) => s.code === "A-2")?.parked?.wake.kind).toBe("someday");
  });

  it("refuses to launch a parked step", async () => {
    const { api } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    await expect(api.launchBoardStep("A-2", { launcher: {} as never, provider: "claude", spendCheck: () => ({ ok: true as const }) })).rejects.toThrow(/back burner/);
  });

  it("brings back by hand, and lets go into Done (undone by marking it not done)", () => {
    const { api } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    expect(api.markBoardStep("A-2", { park: null }).parked).toBeUndefined();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    const gone = api.markBoardStep("A-2", { letGo: { why: "Not this year." } });
    expect(gone).toMatchObject({ doneBy: "let-go", letGo: { why: "Not this year." } });
    expect(gone.parked).toBeUndefined();
    expect(gone.parkedTimes).toBe(2);
    const back = api.markBoardStep("A-2", { done: false });
    expect(back.doneAt).toBeNull();
    expect(back.letGo).toBeUndefined();
  });
});

describe("what a park refuses", () => {
  it("a whole group parks together, or not at all", () => {
    const { api } = setup();
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-3" }, group: true } })).toThrow(/in the group being parked/);
    expect(api.board().steps.filter((s) => s.parked)).toHaveLength(0);
    api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-1" }, group: true } });
    expect(api.board().steps.filter((s) => s.parked).map((s) => s.code)).toEqual(["A-2", "A-3"]);
  });

  it("waiting on a parked step, or on a quiet project", () => {
    const { api } = setup();
    api.markBoardStep("A-3", { park: { wake: { kind: "someday" } } });
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-3" } } })).toThrow(/on the back burner itself/);
    // Acme has one other open step: it's already quiet, so "when there's room" would bring A-2 back at once.
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "room" } } })).toThrow(/already quiet/);
  });

  it("a date already past, or a step in another project", () => {
    const { api } = setup();
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "date", on: "2026-12-14T08:00:00Z" } } })).toThrow(/date has passed/);
    expect(() => api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "T-1" } } })).toThrow(/no step T-1 in this project/);
  });

  it("two moves in one change", () => {
    const { api } = setup();
    expect(() => api.markBoardStep("A-2", { done: true, park: { wake: { kind: "someday" } } })).toThrow(/one at a time/);
    expect(api.board().steps.find((s) => s.code === "A-2")?.doneAt).toBeFalsy();
  });

  it("a let-go step marked done is done, not let go", () => {
    const { api } = setup();
    api.markBoardStep("A-2", { letGo: {} });
    api.markBoardStep("A-2", { done: false });
    const done = api.markBoardStep("A-2", { done: true });
    expect(done).toMatchObject({ doneBy: "operator" });
    expect(done.letGo).toBeUndefined();
  });

  it("taking back a let-go step whose pull requests merged keeps it open", () => {
    const { api, state } = setup();
    const board = readBoard(state)!;
    Object.assign(board.steps.find((s) => s.code === "A-2")!, { live: { prs: [{ url: "https://github.com/o/r/pull/1", repo: "o/r", number: 1, title: null, state: "merged", checks: "none", mergedAt: "2026-12-15T10:00:00Z" }], readAt: "2026-12-15T11:00:00Z" } });
    writeBoard(state, board);
    api.markBoardStep("A-2", { letGo: {} });
    expect(api.markBoardStep("A-2", { done: false }).keepOpen).toBe(true);
    // One whose work never landed can still be marked done by a later merge.
    api.markBoardStep("A-3", { letGo: {} });
    expect(api.markBoardStep("A-3", { done: false }).keepOpen).toBeUndefined();
  });

  it("letting go of a step that's already done", () => {
    const { api } = setup();
    api.markBoardStep("A-1", { done: true });
    expect(() => api.markBoardStep("A-1", { letGo: {} })).toThrow(/already done/);
    expect(api.board().steps.find((s) => s.code === "A-1")?.doneBy).toBe("operator");
  });

  it("a parked step that gets done leaves the shelf for Done", () => {
    const { api, state } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    // As a refresh does when its pull requests merge.
    const board = readBoard(state)!;
    Object.assign(board.steps.find((s) => s.code === "A-2")!, { doneAt: "2026-12-15T13:00:00Z", doneBy: "merged" });
    writeBoard(state, board);
    const step = api.board().steps.find((s) => s.code === "A-2")!;
    expect(step.parked).toBeUndefined();
    expect(step.cameBack).toBeUndefined();
  });
});

describe("coming back by itself", () => {
  it("on its date, read on the next look at the board", () => {
    const { api, advance } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "date", on: "2026-12-16T08:00:00Z" } } });
    expect(api.board().steps.find((s) => s.code === "A-2")?.parked).toBeTruthy();
    advance(21);
    const step = api.board().steps.find((s) => s.code === "A-2")!;
    expect(step.parked).toBeUndefined();
    expect(step.cameBack).toMatchObject({ why: "Its date came." });
  });

  it("after the step it waits for is done, removed or let go", () => {
    const { api } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-1" } } });
    api.markBoardStep("T-2", { park: { wake: { kind: "after", step: "T-1" } } });
    api.markBoardStep("A-1", { done: true });
    const view = api.board();
    expect(view.steps.find((s) => s.code === "A-2")?.cameBack?.why).toBe("A-1 is done.");
    expect(view.steps.find((s) => s.code === "T-2")?.parked).toBeTruthy();
    api.markBoardStep("T-1", { letGo: {} });
    expect(api.board().steps.find((s) => s.code === "T-2")?.cameBack?.why).toBe("T-1 was let go.");
  });

  it("when its project goes quiet", () => {
    const { api } = setup();
    api.markBoardStep("T-1", { park: { wake: { kind: "room" } } });
    // T-2, T-3 and T-4 are open: three is more than quiet.
    expect(api.board().steps.find((s) => s.code === "T-1")?.parked).toBeTruthy();
    api.markBoardStep("T-4", { done: true });
    expect(api.board().steps.find((s) => s.code === "T-1")?.cameBack?.why).toBe("Its project went quiet.");
  });

  it("never for someday", () => {
    const { api, advance } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "someday" } } });
    advance(24 * 90);
    expect(api.board().steps.find((s) => s.code === "A-2")?.parked).toBeTruthy();
  });

  it("an after whose step was removed from the board", () => {
    const { api, state } = setup();
    api.markBoardStep("A-2", { park: { wake: { kind: "after", step: "A-1" } } });
    const board = readBoard(state)!;
    board.steps = board.steps.filter((s) => s.code !== "A-1");
    writeBoard(state, board);
    expect(api.board().steps.find((s) => s.code === "A-2")?.cameBack?.why).toBe("A-1 was removed.");
  });
});

describe("the rules themselves", () => {
  const step = (code: string, extra: Partial<ParkableStep> = {}): ParkableStep => ({ code, project: "p", title: code, ...extra });

  it("decide from one picture, whatever the order", () => {
    // B waits on A; A is due by date. A coming back doesn't make it done, so B stays.
    const steps = [step("B", { parked: { at: "x", by: "operator", wake: { kind: "after", step: "A" } } }), step("A", { parked: { at: "x", by: "operator", wake: { kind: "date", on: "2026-01-01T00:00:00Z" } } })];
    expect(wakeParked(steps, new Date("2026-02-01T00:00:00Z"), (s) => !!s.doneAt, () => false)).toEqual(["A"]);
  });

  it("check a wake's shape", () => {
    expect(wakeRefusal({ kind: "date", on: "not a date" })).toMatch(/isn't a date/);
    expect(wakeRefusal({ kind: "after", step: "../etc" })).toMatch(/Name the step/);
    expect(wakeRefusal({ kind: "room" })).toBeNull();
    expect(wakeRefusal(null)).toMatch(/Choose/);
  });

  it("word each way back for its row", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    expect(wakeWords({ at: "2026-11-01T12:00:00Z", by: "operator", wake: { kind: "someday" } }, now)).toBe("44d");
    expect(wakeWords({ at: "x", by: "operator", wake: { kind: "after", step: "NT-8" } }, now)).toBe("after NT-8");
    expect(wakeWords({ at: "x", by: "operator", wake: { kind: "room" } }, now)).toBe("when quiet");
    expect(wakeWords({ at: "x", by: "operator", wake: { kind: "date", on: "2026-12-17T08:00:00Z" } }, now, "UTC")).toBe("Thu");
    expect(wakeWords({ at: "x", by: "operator", wake: { kind: "date", on: "2027-01-05T08:00:00Z" } }, now, "UTC")).toBe("Tue 5");
    expect(wakeWords({ at: "x", by: "operator", wake: { kind: "date", on: "2027-02-05T08:00:00Z" } }, now, "UTC")).toBe("Feb 5");
  });

  it("order the shelf: dates soonest first, then afters, room, someday", () => {
    const p = (wake: never, at = "2026-12-01T00:00:00Z") => ({ at, by: "operator" as const, wake });
    const list = [p({ kind: "someday" } as never), p({ kind: "date", on: "2026-12-20T00:00:00Z" } as never), p({ kind: "room" } as never), p({ kind: "date", on: "2026-12-18T00:00:00Z" } as never), p({ kind: "after", step: "X" } as never)];
    expect(list.sort(shelfOrder).map((x) => (x.wake as { kind: string }).kind)).toEqual(["date", "date", "after", "room", "someday"]);
  });
});
