#!/usr/bin/env node
/**
 * Claude Code hook that hands a running worker the operator's notes (see
 * src/loop/notes.ts). Run as `node loop-notes-hook.mjs <notes folder> [<tool log>]`
 * for PostToolUse and Stop ("-" for no notes folder). With no waiting note it
 * prints nothing. With a tool log, each PostToolUse appends one JSON line
 * (time, tool, permission mode, what it ran), so every step a worker took,
 * auto-approved ones too, can be read back. No dependencies: it runs beside a
 * worker in any repository.
 */
import { appendFileSync, readdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { handoffGate } from "./loop-handoff-receipt.mjs";

const NOTE = /^\d{15}-[0-9a-f]{8}\.md$/;
/** Arcadia's own notes (src/loop/contextWatch.ts): the same folder, their own names, their own label. */
const ARCADIA_NOTE = /^\d{15}-arcadia-[a-z-]+\.md$/;

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/** Claims every waiting note (rename first, so two hooks never deliver one twice) and returns their text. */
export function takeNotes(dir, pattern = NOTE) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => pattern.test(name)).sort();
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

/** Arcadia's own waiting notes, claimed the same way. */
export function takeArcadiaNotes(dir) {
  return takeNotes(dir, ARCADIA_NOTE);
}

/** `notes` are the operator's; `arcadia` are Arcadia's own, labelled as such and never as the operator's. */
export function hookOutput(event, notes, arcadia = []) {
  if (notes.length === 0 && arcadia.length === 0) return null;
  const text = [
    ...(notes.length ? [
      notes.length === 1 ? "The operator sent you a note while you work:" : "The operator sent you notes while you work:",
      "",
      ...notes.map((note) => notes.length === 1 ? note : `- ${note.replace(/\n/g, "\n  ")}`),
      ""
    ] : []),
    ...(arcadia.length ? [
      "Arcadia sent you this automatically while you work. It is not from the operator:",
      "",
      ...arcadia,
      ""
    ] : []),
    "Take it into account now. Follow Arcadia's save-and-stop instruction if it applies. Otherwise finish as your brief says."
  ].join("\n");
  if (event === "Stop" || event === "SubagentStop") return { decision: "block", reason: text };
  return { hookSpecificOutput: { hookEventName: event || "PostToolUse", additionalContext: text } };
}

/** How much of one step the tool log keeps. */
const LOG_MAX = 2000;

/**
 * Secrets a command may carry inline, blanked before the log keeps it:
 * NAME=value where the name says key, token, secret or password; --token and
 * --password style flags; Authorization/Bearer values; user:password@ in URLs;
 * and well-known token shapes (GitHub, Anthropic, OpenAI, Slack, AWS).
 */
export function redact(text) {
  return text
    // NAME=value where one of the name's _-separated words says it holds a secret (GIT_AUTHOR_NAME doesn't).
    .replace(/\b((?:[A-Za-z0-9]+_)*(?:KEY|APIKEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|AUTH)(?:_[A-Za-z0-9]+)*)=("[^"]*"|'[^']*'|\S+)/gi, "$1=[redacted]")
    // "api_key": "..." or "token": 123 in JSON (tool inputs logged whole), plain or escaped inside a JSON string
    // (a tool argument that itself holds JSON).
    .replace(/(\\?"[A-Za-z0-9_-]{0,40}(?:key|token|secret|password|passwd|credentials?|authorization)[A-Za-z0-9_-]{0,40}\\?"\s*:\s*)(\\"(?:[^"\\]|\\[^"])*\\"|"(?:[^"\\]|\\.)*"|[^\s,}\]"\\]+)/gi,
      (_whole, name, value) => `${name}${value.startsWith("\\") ? '\\"[redacted]\\"' : '"[redacted]"'}`)
    // --token x, --password=x, --api-key x: a flag at a word start, its name bounded so the match stays linear.
    .replace(/(^|\s)(--?[a-z][a-z0-9]{0,30}(?:-[a-z0-9]{1,30}){0,4}(?:=|\s+))("[^"]*"|'[^']*'|\S+)/gi, (whole, lead, flag) =>
      /(?:token|password|passwd|secret|api-?key)(?:=|\s|$)/i.test(flag) ? `${lead}${flag}[redacted]` : whole)
    .replace(/(authorization:\s*(?:(?:bearer|basic|token)\s+)?|bearer\s+)([^\s'"]+)/gi, "$1[redacted]")
    // user:password@host, the password allowed to hold '@' (the last '@' before the host ends it).
    .replace(/(\/\/[^\s:@/]+:)[^\s/]*@/g, "$1[redacted]@")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[redacted]");
}

/** One tool-log line: what ran, never a file's new contents, with inline secrets blanked. */
export function toolLogLine(input, at = new Date()) {
  const tool = String(input.tool_name ?? "");
  const args = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  let what;
  if (tool === "Bash") what = String(args.command ?? "");
  else if (typeof args.file_path === "string") what = args.file_path;
  else if (typeof args.notebook_path === "string") what = args.notebook_path;
  else if (typeof args.url === "string") what = args.url;
  else if (typeof args.query === "string") what = args.query;
  else if (typeof args.pattern === "string") what = args.pattern;
  else what = JSON.stringify(args);
  what = redact(what);
  const line = { at: at.toISOString(), tool, mode: typeof input.permission_mode === "string" ? input.permission_mode : null, what: what.length > LOG_MAX ? `${what.slice(0, LOG_MAX)}…` : what };
  return `${JSON.stringify(line)}\n`;
}

const isMain = process.argv[1] && path.basename(process.argv[1]).startsWith("loop-notes-hook") && process.argv.length >= 3;
if (isMain) {
  const input = readStdin();
  if (process.argv[2] === "--handoff") {
    try {
      const receipt = JSON.parse(readFileSync(process.argv[3], "utf8"));
      if (!receipt?.file || !receipt.command || !Number.isFinite(receipt.by)) throw new Error("Invalid receipt rules.");
      const output = handoffGate(receipt, input);
      if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
      process.exit(0);
    } catch {
      process.stderr.write("Arcadia could not read the handoff rules.\n");
      process.exit(2);
    }
  }
  const log = process.argv[3];
  if (log && String(input.hook_event_name ?? "") === "PostToolUse") {
    try {
      appendFileSync(log, toolLogLine(input), "utf8");
    } catch {
      // The log is a record, never a reason to stop the worker.
    }
  }
  const event = String(input.hook_event_name ?? "");
  // Arcadia's notes only ask a working session to save its place: they never keep a finishing one going.
  const arcadia = event === "PostToolUse" ? takeArcadiaNotes(process.argv[2]) : [];
  const output = hookOutput(event, takeNotes(process.argv[2]), arcadia);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}
