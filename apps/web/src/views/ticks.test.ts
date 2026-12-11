import { describe, expect, it } from "vitest";
import { ticksFromBoard, ticksFromSave, toggled } from "./ticks.ts";

describe("instruction ticks", () => {
  it("follows the board until the sheet saves", () => {
    const opened = ticksFromBoard(null, [0]);
    expect(ticksFromBoard(opened, [0, 1]).ticks).toEqual([0, 1]);
  });

  it("keeps the latest save when a refresh that started earlier lands after it", () => {
    // Tick 0, whose refresh is slow; tick 1 saves [0, 1]; then the slow refresh brings [0].
    let state = ticksFromSave([0]);
    state = ticksFromSave(toggled(state.ticks, 1));
    state = ticksFromBoard(state, [0]);
    expect(state.ticks).toEqual([0, 1]);
    // The next tick builds on the saved list, so instruction 1 keeps its tick.
    expect(toggled(state.ticks, 2)).toEqual([0, 1, 2]);
  });

  it("unticks", () => {
    expect(toggled([0, 1], 0)).toEqual([1]);
  });
});
