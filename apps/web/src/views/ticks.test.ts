import { describe, expect, it } from "vitest";
import { ticksAfterSave, ticksFromBoard, ticksFromSave, toggled } from "./ticks.ts";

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

  it("takes another device's tick and untick once the host's stamp is at least as new as this sheet's save", () => {
    let state = ticksFromSave([0], "2026-12-19T12:00:01.000Z");
    // An older read (started before the save) is still ignored.
    state = ticksFromBoard(state, [], "2026-12-19T12:00:00.000Z");
    expect(state.ticks).toEqual([0]);
    // The desk ticks part 2: newer, so it shows here.
    state = ticksFromBoard(state, [0, 1], "2026-12-19T12:00:05.000Z");
    expect(state).toMatchObject({ ticks: [0, 1], savedHere: false });
    // The desk unticks part 1 on purpose: that shows too.
    state = ticksFromBoard(state, [1], "2026-12-19T12:00:09.000Z");
    expect(state.ticks).toEqual([1]);
    // A save answer stamped earlier than what already showed doesn't roll it back.
    expect(ticksAfterSave(state, [0, 1], "2026-12-19T12:00:07.000Z").ticks).toEqual([1]);
    expect(ticksAfterSave(state, [1, 2], "2026-12-19T12:00:10.000Z")).toMatchObject({ ticks: [1, 2], savedHere: true });
  });

  it("keeps ticks it showed from a newer read against a later-arriving older read, stamped or not", () => {
    let state = ticksFromSave([0], "2026-12-19T12:00:01.000Z");
    state = ticksFromBoard(state, [0], "2026-12-19T12:00:01.000Z");
    expect(state.savedHere).toBe(false);
    expect(ticksFromBoard(state, [], null).ticks).toEqual([0]);
    expect(ticksFromBoard(state, [], "2026-12-19T12:00:00.000Z").ticks).toEqual([0]);
  });

  it("with no stamp from an older host, keeps its own save in charge", () => {
    expect(ticksFromBoard(ticksFromSave([0, 1]), [0]).ticks).toEqual([0, 1]);
  });

  it("unticks", () => {
    expect(toggled([0, 1], 0)).toEqual([1]);
  });
});
