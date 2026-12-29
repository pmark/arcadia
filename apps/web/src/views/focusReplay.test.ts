import { describe, expect, it } from "vitest";
import { advanceReplay, missedUrgent, replayEvents } from "./focusReplay.ts";

const events = replayEvents(["Private Practice Now", "MIDI Opener", "NumberTrek"]);

describe("focus replay decision routing", () => {
  it("shows one alert in 90 minutes and keeps receipt without assuming acknowledgment", () => {
    let state = { minute: 0, alerts: [] as number[] };
    for (const minute of [15, 30, 45, 60, 75, 90]) {
      state = advanceReplay(state, minute, events);
      expect(state.alerts).toEqual(minute < 45 ? [] : [2]);
    }
    expect(state).toEqual({ minute: 90, alerts: [2] });
    expect(missedUrgent(state, events)).toBe(0);
  });

  it("counts an unshown expired decision as missed and defers decisions due at or after return", () => {
    const later = [90, 91].map((due) => ({ kind: "decision" as const, project: "Arcadia", text: "Can wait", at: 20, due }));
    const state = advanceReplay({ minute: 0, alerts: [] }, 90, [...events, ...later]);
    expect(state.alerts).toEqual([]);
    expect(missedUrgent(state, [...events, ...later])).toBe(1);
    expect(advanceReplay({ minute: 0, alerts: [] }, 30, later).alerts).toEqual([]);
  });
});
