import { afterEach, describe, expect, it, vi } from "vitest";
import { answerSoon, undoAnswer } from "./answerSoon.ts";
import { createFixtureAppUpdate, safeToReload } from "./appUpdate.ts";
import { holdReload } from "./reloadHolds.ts";

const page = (...values: string[]) => ({ querySelectorAll: () => values.map((value) => ({ value })) }) as unknown as Document;

describe("reloading onto the new build", () => {
  afterEach(() => vi.useRealTimers());

  it("waits for typed words and answers still in their Undo window", () => {
    expect(safeToReload(page("", "  "))).toBe(true);
    expect(safeToReload(page("half a thought"))).toBe(false);
    vi.useFakeTimers();
    answerSoon({ cardId: "c1", optionId: "o1", label: "Yes", consequence: "" }, async () => {});
    expect(safeToReload(page())).toBe(false);
    undoAnswer("c1");
    expect(safeToReload(page())).toBe(true);
  });

  it("waits while a draft off screen or a chat turn is held", () => {
    holdReload("talk", true);
    holdReload("new-project", true);
    expect(safeToReload(page())).toBe(false);
    holdReload("talk", false);
    expect(safeToReload(page())).toBe(false);
    holdReload("new-project", false);
    expect(safeToReload(page())).toBe(true);
  });

  it("the preview host goes behind, preparing, waiting, down, then current on a new commit", async () => {
    vi.useFakeTimers();
    const host = createFixtureAppUpdate(1000);
    expect((await host.view()).state).toBe("behind");
    expect((await host.update()).state).toBe("preparing");
    vi.advanceTimersByTime(1000);
    expect(await host.view()).toMatchObject({ state: "waiting", waitingOn: ["a review"] });
    vi.advanceTimersByTime(1000);
    await expect(host.view()).rejects.toThrow();
    vi.advanceTimersByTime(1000);
    expect(await host.view()).toMatchObject({ state: "current", running: "f6e5d4c", behind: 0 });
  });
});
