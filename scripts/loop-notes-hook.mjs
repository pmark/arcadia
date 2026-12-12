#!/usr/bin/env node
/**
 * Claude Code hook that hands a running worker the operator's notes (see
 * src/loop/notes.ts). Run as `node loop-notes-hook.mjs <notes folder>` for
 * PostToolUse and Stop. With no waiting note it prints nothing and changes
 * nothing. No dependencies: it runs beside a worker in any repository.
 */
import { readdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";

const NOTE = /^\d{15}-[0-9a-f]{8}\.md$/;

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/** Claims every waiting note (rename first, so two hooks never deliver one twice) and returns their text. */
export function takeNotes(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => NOTE.test(name)).sort();
  } catch {
    return [];
  }
  const notes = [];
  for (const name of names) {
    const from = path.join(dir, name);
    const to = `${from}.delivered`;
    try {
      renameSync(from, to);
      notes.push(readFileSync(to, "utf8").trim());
    } catch {
      // Another hook took it.
    }
  }
  return notes.filter(Boolean);
}

export function hookOutput(event, notes) {
  if (notes.length === 0) return null;
  const text = [
    notes.length === 1 ? "The operator sent you a note while you work:" : "The operator sent you notes while you work:",
    "",
    ...notes.map((note) => notes.length === 1 ? note : `- ${note.replace(/\n/g, "\n  ")}`),
    "",
    "Take it into account now. It doesn't change how you finish: end with exactly one JSON outcome line, as your brief says."
  ].join("\n");
  if (event === "Stop" || event === "SubagentStop") return { decision: "block", reason: text };
  return { hookSpecificOutput: { hookEventName: event || "PostToolUse", additionalContext: text } };
}

const isMain = process.argv[1] && path.basename(process.argv[1]).startsWith("loop-notes-hook") && process.argv.length >= 3;
if (isMain) {
  const input = readStdin();
  const output = hookOutput(String(input.hook_event_name ?? ""), takeNotes(process.argv[2]));
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}
