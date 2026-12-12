import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addPreference, preferenceLines, preferencesPath, readPreferences } from "./preferences.ts";
import { memoryForTurn } from "./memory.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";

describe("operator preferences", () => {
  it("are saved once, kept across sessions, and reach the next session's context", async () => {
    const dir = mkdtempSync(join(tmpdir(), "prefs-"));
    const file = preferencesPath(dir);
    expect(readPreferences(file)).toEqual([]);
    const at = new Date("2026-12-12T16:00:00Z");
    addPreference(file, "Don't presume to know how I feel.", at);
    addPreference(file, "  don't presume to know how I feel. ", at);
    expect(readPreferences(file)).toEqual(["don't presume to know how I feel. (saved 2026-12-12)"]);
    expect(readFileSync(file, "utf8")).toContain("# Operator preferences");
    addPreference(file, "Keep replies short. (the operator said: “keep it short”)", at);
    addPreference(file, "Keep replies short. (the operator said: “shorter please”)", at);
    expect(readPreferences(file).filter((line) => line.startsWith("Keep replies short."))).toHaveLength(1);
    expect(() => addPreference(file, " ", at)).toThrow(/a few words/);
    // A file that exists but can't be read refuses the save rather than being overwritten.
    const unreadable = join(dir, "dir-not-file");
    mkdirSync(unreadable);
    expect(() => addPreference(unreadable, "Keep it short.", at)).toThrow();

    // Before: a session started with no preferences. After: the next fresh session gets the saved one first.
    const source = createFixtureSource();
    const project = await source.project("ppn");
    const before = memoryForTurn({ project, docs: null, cards: [], resumed: false, preferences: [] });
    expect(before.lines.join("\n")).not.toContain("presume");
    const after = memoryForTurn({ project, docs: null, cards: [], resumed: false, preferences: readPreferences(file) });
    expect(after.lines.slice(0, 2)).toEqual(preferenceLines(readPreferences(file)).slice(0, 2));
    // A resumed session hears about the change once.
    const resumed = memoryForTurn({ project, docs: null, cards: [], resumed: true, seenHash: before.hash, preferences: readPreferences(file) });
    expect(resumed.lines[0]).toBe("Your notes changed since your session began. They now read:");
    expect(memoryForTurn({ project, docs: null, cards: [], resumed: true, seenHash: after.hash, preferences: readPreferences(file) }).lines).toEqual([]);
  });
});
