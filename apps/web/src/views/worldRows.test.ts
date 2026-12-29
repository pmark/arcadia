import { describe, expect, it } from "vitest";
import { plainTitle } from "./one.ts";
import type { Rover } from "./world.ts";
import { FACTS, factOf, looksLike } from "./worldRows.ts";

const now = new Date("2026-12-27T18:00:00Z");
const empty: Rover = { place: 1, slug: "a", name: "A", brand: null, state: "still", you: false, later: false, front: null, more: 0, asks: [], bots: 0, crew: [], built: 0, base: { stage: "camp", parts: [], measured: true }, plans: { running: 0, next: 0, drafts: 0 }, upNext: null, tied: [], pad: { ready: [], landed: [] }, reached: null, released: null, goal: null, done: 0, total: 0, from: 0, justArrived: false, said: "", lastDoneAt: null };
const all = (rover: Rover) => FACTS.map(({ key }) => factOf(rover, key, now, "UTC"));

describe("the list's facts", () => {
  it("says every fact the scene is drawn from", () => {
    const rocket = { key: "a#1", title: "One" };
    expect(all({ ...empty, base: { stage: "city", parts: [60, 20, 10], measured: true }, goal: "Open", done: 2, total: 3, bots: 2, plans: { running: 1, next: 2, drafts: 3 }, upNext: "Then", pad: { ready: [rocket], landed: [rocket, rocket] }, built: 9, reached: { count: 4, title: "Began", at: "" }, released: { count: 1, version: "1.3", at: "" }, lastDoneAt: "2026-12-27T07:02:00Z" })).toEqual([
      ["Open", "2 of 3 steps"],
      ["A city", "3 parts, 90 files of code"], ["2 working"], ["1 running", "2 up next", "3 not started", "Next: Then"], ["1 ready to merge", "2 merged since you last looked"], ["9"], ["4", "Latest: Began"], ["1", "Latest: 1.3"], ["7:02 AM"]
    ]);
  });

  it("says nothing where nothing is on record, and that there is no code yet", () => {
    expect(all(empty).flat()).toEqual(["A first camp", "No code yet"]);
    expect(all({ ...empty, base: { stage: "outpost", parts: [4, 4], measured: false } }).flat()).toEqual(["An outpost, by its finished steps: its code isn't measured yet"]);
  });

  it("describes what the scene shows for it", () => {
    expect(looksLike({ ...empty, state: "crevasse", you: true, tied: ["b"] })).toBe("Rover in a crevasse, a gold beam, a gold road");
    expect(looksLike({ ...empty, state: "broken", you: true, later: true })).toBe("Rover tilted, a wheel off, a small gold lantern");
  });
});

it("leaves board codes out of a title, and keeps other words with a dash", () => {
  expect(plainTitle("Failed: DEPLOY-0FCC9645C8: Deploy 16 merged changes")).toBe("Deploy 16 merged changes");
  expect(plainTitle("Blocked: PROJ-123: Add the settings")).toBe("PROJ-123: Add the settings");
  expect(plainTitle("Re-do: the header")).toBe("Re-do: the header");
});
