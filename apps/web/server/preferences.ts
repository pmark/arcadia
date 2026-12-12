/**
 * The operator's standing preferences about how the coordinator works with
 * them ("don't presume how I feel", "say what you can't do up front"), saved
 * on their word with the remember_preference verb and given to every
 * coordinator session, in every Project, from then on. One small Markdown
 * file in the host's web state folder, one preference per line; nothing
 * leaves the machine.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const PREFERENCES_FILE = "operator-preferences.md";
/** Kept short: the whole list goes into every fresh coordinator session. */
export const MAX_PREFERENCES = 40;
export const PREFERENCE_MAX = 300;

export function preferencesPath(stateDir: string): string {
  return join(stateDir, PREFERENCES_FILE);
}

function parse(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);
}

/** The saved preferences, oldest first; empty when there are none or the file can't be read. */
export function readPreferences(file: string): string[] {
  if (!existsSync(file)) return [];
  try {
    return parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

/** Saves one preference (deduplicated), keeping the newest MAX_PREFERENCES. Returns the list as saved. */
export function addPreference(file: string, text: string, at: Date): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("Say the preference in a few words.");
  if (clean.length > PREFERENCE_MAX) throw new Error(`Keep a preference under ${PREFERENCE_MAX} characters.`);
  const day = at.toISOString().slice(0, 10);
  // A file that exists but can't be read refuses the save, so it can't be overwritten with one line.
  const existing = existsSync(file) ? parse(readFileSync(file, "utf8")) : [];
  // The same preference said again replaces the old line, whatever words or day came with it.
  const bare = (line: string) => line.replace(/ \(saved \d{4}-\d{2}-\d{2}\)$/, "").replace(/ \(the operator said: “[^”]*”\)$/, "").toLowerCase();
  const kept = existing.filter((line) => bare(line) !== bare(clean));
  const next = [...kept, `${clean} (saved ${day})`].slice(-MAX_PREFERENCES);
  mkdirSync(dirname(file), { recursive: true });
  const body = ["# Operator preferences", "", "Saved by the coordinator on the operator's word. Every coordinator session reads these.", "", ...next.map((line) => `- ${line}`), ""].join("\n");
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temp, body, "utf8");
  renameSync(temp, file);
  return next;
}

/** The lines a coordinator session gets about the operator's preferences. */
export function preferenceLines(preferences: string[]): string[] {
  if (preferences.length === 0) return [];
  return ["The operator asked you to keep to these, in every Project:", ...preferences.map((line) => `- ${line}`), ""];
}
