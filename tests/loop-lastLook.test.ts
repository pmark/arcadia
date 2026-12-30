import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { checkLook, keepLook, MAX_LOOKS, type LastLook, type LastLooks } from "../src/loop/lastLook.js";

const focus = { kind: "step" as const, id: "MO-1", project: "midi" };
const look = (at: string, nextAction: string | null = "Instruction 1: Compare the notes"): LastLook =>
  ({ focus, at, seen: ["draft:itm_1"], nextAction });

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("what the operator last saw (F07), kept on the host", () => {
  it("only moves forward: an older or equal look is refused and the kept one returned", () => {
    const looks: LastLooks = {};
    const now = new Date("2026-12-28T16:00:00Z");
    expect(keepLook(looks, look("2026-12-28T15:00:00Z"), now).at).toBe("2026-12-28T15:00:00.000Z");
    // The phone's page-hide write lands late, stamped before the laptop's look.
    const stale = keepLook(looks, look("2026-12-28T14:30:00Z", "an older next action"), now);
    expect(stale).toEqual(look("2026-12-28T15:00:00.000Z"));
    expect(keepLook(looks, look("2026-12-28T15:00:00Z", "same moment"), now).nextAction).toBe("Instruction 1: Compare the notes");
    expect(keepLook(looks, look("2026-12-28T15:30:00Z", null), now)).toEqual(look("2026-12-28T15:30:00.000Z", null));
    expect(Object.values(looks)).toHaveLength(1);
  });

  it("keeps a look stamped after the host's clock at the host's time", () => {
    const looks: LastLooks = {};
    const now = new Date("2026-12-28T16:00:00Z");
    expect(keepLook(looks, look("2026-12-28T18:00:00Z"), now).at).toBe(now.toISOString());
    // So a device whose clock runs ahead can't hold the look above later ones.
    expect(keepLook(looks, look("2026-12-28T16:05:00Z"), new Date("2026-12-28T16:05:00Z")).at).toBe("2026-12-28T16:05:00.000Z");
  });

  it("keeps one look per step or focus, dropping the oldest past the cap", () => {
    const looks: LastLooks = {};
    const now = new Date("2026-12-28T16:00:00Z");
    for (let i = 0; i <= MAX_LOOKS; i += 1) keepLook(looks, { ...look(new Date(Date.parse("2026-12-28T10:00:00Z") + i * 60_000).toISOString()), focus: { ...focus, id: `MO-${i}` } }, now);
    expect(Object.keys(looks)).toHaveLength(MAX_LOOKS);
    expect(Object.values(looks).some((entry) => entry.focus.id === "MO-0")).toBe(false);
  });

  it("refuses a malformed look", () => {
    expect(() => checkLook(null)).toThrow(/which step/);
    expect(() => checkLook({ ...look("2026-12-28T15:00:00Z"), focus: { ...focus, kind: "card" } })).toThrow(/which step/);
    expect(() => checkLook({ ...look("2026-12-28T15:00:00Z"), at: "yesterday" })).toThrow(/when/);
    expect(() => checkLook({ ...look("2026-12-28T15:00:00Z"), seen: [1] })).toThrow(/seen/);
    expect(() => checkLook({ ...look("2026-12-28T15:00:00Z"), nextAction: 3 })).toThrow(/next action/);
    expect(checkLook({ ...look("2026-12-28T15:00:00Z"), extra: "dropped" })).toEqual(look("2026-12-28T15:00:00.000Z"));
  });

  it("is kept in the host's Cards file across restarts", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-last-look-"));
    dirs.push(dir);
    let now = new Date("2026-12-28T15:00:00Z");
    const api = () => new LoopApi(dir, {}, () => now);
    expect(api().lastLook(focus)).toBeNull();
    api().keepLook(look("2026-12-28T15:00:00Z"));
    now = new Date("2026-12-28T16:00:00Z");
    expect(api().keepLook(look("2026-12-28T14:00:00Z")).at).toBe("2026-12-28T15:00:00.000Z");
    expect(api().lastLook(focus)).toEqual(look("2026-12-28T15:00:00.000Z"));
    expect(api().lastLook({ ...focus, id: "MO-2" })).toBeNull();
  });
});
