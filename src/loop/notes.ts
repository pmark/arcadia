/**
 * Notes to a running worker. The operator (or Rowan, on the operator's word)
 * can say something to a worker while it works, the way a Claude Project
 * thread takes a message mid-task. A worker runs Claude Code in print mode
 * with no input channel, so the note travels through two Claude Code hooks
 * configured in the worker's run folder (settings.json, passed with
 * --settings):
 *
 *   PostToolUse  after each tool call, any waiting note is added to the
 *                worker's context (additionalContext)
 *   Stop         a note that arrives as the worker is about to finish keeps
 *                it going, with the note as the reason
 *
 * Files, in <run folder>/notes/: <time>-<id>.md is a waiting note; the hook
 * renames it to .delivered when the worker has it. A note still waiting
 * when the worker has ended is renamed to .missed (missedNotes). See
 * scripts/loop-notes-hook.mjs.
 */
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NOTE_MAX = 4000;
/** ARCADIA_WORKER_NOTES=0 turns notes off: running workers can't be written to, as before. */
export const WORKER_NOTES_ENV = "ARCADIA_WORKER_NOTES";
/** Claude's shell returns to the launch directory after each tool call. */
export const CLAUDE_FIXED_SHELL_DIRECTORY = "CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR";

export function workerNotesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WORKER_NOTES_ENV] !== "0";
}

export function notesDirOf(runDir: string): string {
  return path.join(runDir, "notes");
}

/** The hook script, from the source tree (tsx) or the built dist/ tree; null when neither is there. */
export function notesHookPath(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, "..", "..", "scripts", "loop-notes-hook.mjs"), path.join(here, "..", "scripts", "loop-notes-hook.mjs")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Writes <run folder>/settings.json with the hooks and returns the Claude
 * Code flags that load it. Empty when the hook can't be found, so the worker
 * still starts. With notes off, only the tool log is kept.
 */
export function notesFlags(runDir: string, env: NodeJS.ProcessEnv = process.env, nodePath: string = process.execPath): string[] {
  return workerSettingsFlags(runDir, [], env, nodePath);
}

/**
 * The worker's settings.json: the tool log, the notes hooks (when notes are on) and
 * `permissions.ask` rules, which Claude Code checks before allow rules, so a
 * matching command always comes to the operator as a card (permit.ts), or
 * is refused when nobody can be asked. Empty when there is nothing to write.
 */
export function workerSettingsFlags(runDir: string, ask: readonly string[], env: NodeJS.ProcessEnv = process.env, nodePath: string = process.execPath, receipt?: import("./harness/types.js").HarnessLaunchContext["receipt"]): string[] {
  const hook = notesHookPath();
  if (receipt && !hook) throw new Error("The handoff receipt hook is missing.");
  const notes = hook !== null && workerNotesEnabled(env);
  if (hook === null && ask.length === 0) return [];
  const settings: { env?: Record<string, string>; permissions?: { ask: string[] }; hooks?: Record<string, unknown> } = {};
  if (ask.length > 0) {
    settings.env = { [CLAUDE_FIXED_SHELL_DIRECTORY]: "1" };
    settings.permissions = { ask: [...ask] };
  }
  if (hook !== null) {
    const dir = notes ? notesDirOf(runDir) : "-";
    if (notes) mkdirSync(dir, { recursive: true });
    // Every step the worker takes is written to the run's tool log (auto-approved ones included), notes or not.
    const command = [nodePath, hook, dir, toolLogOf(runDir)].map(shellQuote).join(" ");
    settings.hooks = {
      PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command, timeout: 10 }] }],
      ...(notes ? { Stop: [{ hooks: [{ type: "command", command, timeout: 10 }] }] } : {})
    };
    if (receipt) {
      const rules = path.join(runDir, "handoff-receipt.json");
      writeFileSync(rules, JSON.stringify(receipt), { mode: 0o600 });
      const command = [nodePath, hook, "--handoff", rules].map(shellQuote).join(" ");
      settings.hooks.PreToolUse = [{ matcher: "*", hooks: [{ type: "command", command, timeout: 10 }] }];
    }
  }
  const file = path.join(runDir, "settings.json");
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  return ["--settings", file];
}

/** The run's tool log: one JSON line per step the worker took (scripts/loop-notes-hook.mjs). */
export function toolLogOf(runDir: string): string {
  return path.join(runDir, "tool-log.jsonl");
}

/** Leaves a note for a running worker. Returns the note's file name. */
export function writeNote(notesDir: string, text: string, now: Date = new Date()): string {
  const body = text.trim();
  if (!body) throw new Error("Say something for the worker to pick up.");
  if (body.length > NOTE_MAX) throw new Error(`Keep the note under ${NOTE_MAX} characters.`);
  if (!existsSync(notesDir)) throw new Error("This worker can't take notes while it runs.");
  const name = `${now.getTime().toString().padStart(15, "0")}-${randomUUID().slice(0, 8)}.md`;
  const temp = path.join(notesDir, `.${name}.tmp`);
  writeFileSync(temp, `${body}\n`, "utf8");
  // Appears whole or not at all: the hook never reads half a note.
  linkSync(temp, path.join(notesDir, name));
  rmSync(temp, { force: true });
  return name;
}

/** Notes still waiting for the worker, oldest first. */
export function waitingNotes(notesDir: string): string[] {
  if (!existsSync(notesDir)) return [];
  return readdirSync(notesDir).filter((name) => /^\d{15}-[0-9a-f]{8}\.md$/.test(name)).sort();
}

/**
 * After the worker has ended: notes it never read (one written after its
 * final Stop hook ran), marked .missed so they are reported once. The hook
 * renames the same files, so a note it took a moment ago is skipped.
 */
export function missedNotes(notesDir: string): string[] {
  const texts: string[] = [];
  for (const name of waitingNotes(notesDir)) {
    const from = path.join(notesDir, name);
    const to = path.join(notesDir, name.replace(/\.md$/, ".missed"));
    try {
      renameSync(from, to);
      texts.push(readFileSync(to, "utf8").trim());
    } catch {
      // Taken by the hook a moment ago, or unreadable: nothing to report.
    }
  }
  return texts;
}

/** A note as the operator sees it: still queued, taken by the worker, or never read before it ended. */
export interface NoteView {
  /** The file's stem: <time>-<id>. */
  id: string;
  text: string;
  /** When it was sent. */
  at: string;
  state: "queued" | "delivered" | "missed";
}

const NOTE_ID = /^\d{15}-[0-9a-f]{8}$/;
const NOTE_FILE = /^(\d{15}-[0-9a-f]{8})\.(md|md\.delivered|missed)$/;

/** Every note in a worker's notes folder, oldest first. A withdrawn note is left out. */
export function listNotes(notesDir: string): NoteView[] {
  if (!existsSync(notesDir)) return [];
  const notes: NoteView[] = [];
  for (const name of readdirSync(notesDir).sort()) {
    const match = NOTE_FILE.exec(name);
    if (!match) continue;
    let text: string;
    try {
      text = readFileSync(path.join(notesDir, name), "utf8").trim();
    } catch {
      continue; // taken or withdrawn a moment ago
    }
    const state = match[2] === "md" ? "queued" : match[2] === "missed" ? "missed" : "delivered";
    notes.push({ id: match[1], text, at: new Date(Number(match[1].slice(0, 15))).toISOString(), state });
  }
  return notes;
}

/**
 * Takes a queued note back out of the worker's reach so it can be changed or
 * dropped. The rename is the claim, the same one the hook makes, so the worker
 * and the operator can never both have it. Returns the claimed file's path.
 */
function claimQueued(notesDir: string, noteId: string, as: string): string {
  if (!NOTE_ID.test(noteId)) throw new Error("No such note.");
  const to = path.join(notesDir, `.${noteId}.${as}`);
  try {
    renameSync(path.join(notesDir, `${noteId}.md`), to);
  } catch {
    throw new Error("The worker already has this note, so it can't be changed now.");
  }
  return to;
}

/** Changes a note the worker hasn't read yet; it keeps its place in line. */
export function editNote(notesDir: string, noteId: string, text: string): void {
  const body = text.trim();
  if (!body) throw new Error("Say something for the worker to pick up, or delete the note.");
  if (body.length > NOTE_MAX) throw new Error(`Keep the note under ${NOTE_MAX} characters.`);
  if (!NOTE_ID.test(noteId)) throw new Error("No such note.");
  // The new words are on disk first, so the note is out of the worker's reach only between two renames.
  const fresh = path.join(notesDir, `.${noteId}.new`);
  writeFileSync(fresh, `${body}\n`, "utf8");
  let held: string;
  try {
    held = claimQueued(notesDir, noteId, "editing");
  } catch (error) {
    rmSync(fresh, { force: true });
    throw error;
  }
  try {
    renameSync(fresh, path.join(notesDir, `${noteId}.md`));
  } catch (error) {
    // Put the old words back rather than lose the note.
    renameSync(held, path.join(notesDir, `${noteId}.md`));
    rmSync(fresh, { force: true });
    throw error;
  }
  rmSync(held, { force: true });
}

/** Drops a note the worker hasn't read yet. Kept on disk as .withdrawn, out of every list. */
export function withdrawNote(notesDir: string, noteId: string): void {
  const held = claimQueued(notesDir, noteId, "withdrawing");
  renameSync(held, path.join(notesDir, `${noteId}.withdrawn`));
}
