#!/usr/bin/env node
/**
 * Makes a session-reader fixture from a recorded coding-agent session file:
 * keeps only the lines the readers use (messages, tool calls and their
 * results), cuts long texts, drops ids, usage, encrypted reasoning and
 * account details, and swaps the home folder and user name for neutral
 * ones. The output is a test fixture, never a copy of the session.
 *
 *   node scripts/clean-session-fixture.mjs <claude|codex> <session.jsonl> <out.jsonl> [--head N] [--tail N] [--from N]
 *
 * --from N skips the first N kept records (after the brief), --head N keeps
 * the next N, --tail N keeps the last N. Check the output by eye before
 * committing it: the cleaning is a filter, not a guarantee.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";

const [harness, input, output, ...rest] = process.argv.slice(2);
if (!["claude", "codex"].includes(harness) || !input || !output) {
  console.error("usage: clean-session-fixture.mjs <claude|codex> <in.jsonl> <out.jsonl> [--head N] [--tail N] [--from N]");
  process.exit(2);
}
const flag = (name, fallback) => {
  const at = rest.indexOf(name);
  return at === -1 ? fallback : Number(rest[at + 1]);
};
const HEAD = flag("--head", 14);
const TAIL = flag("--tail", 4);
const FROM = flag("--from", 0);
const TEXT = 1200;

const user = userInfo().username;
const scrub = (text) =>
  text
    .split(homedir()).join("/Users/you")
    .replace(new RegExp(`\\b${user}\\b`, "g"), "you")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "you@example.com");
/** Long texts keep their start and end (a closing tag, an exit code); a command's JSON result is cut inside its output. */
const cut = (text) => {
  if (typeof text !== "string" || text.length <= TEXT) return text;
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && typeof value.output === "string") return JSON.stringify({ ...value, output: cut(value.output) });
  } catch {
    // Not JSON.
  }
  return `${text.slice(0, TEXT - 300)}\n…\n${text.slice(-300)}`;
};
const cutParts = (content) => (Array.isArray(content) ? content.map((part) => (part && typeof part === "object" && typeof part.text === "string" ? { type: part.type, text: cut(part.text) } : part)) : cut(content));

function claudeRecord(entry) {
  if (entry.isSidechain || entry.isMeta || !["user", "assistant"].includes(entry.type)) return null;
  const content = entry.message?.content;
  const parts = Array.isArray(content)
    ? content.flatMap((part) => {
        // The worker's own words are kept whole: its outcome line is one of them.
        if (part?.type === "text") return [{ type: "text", text: entry.type === "assistant" ? part.text : cut(part.text) }];
        if (part?.type === "tool_use") return [{ type: "tool_use", id: part.id, name: part.name, input: part.input }];
        if (part?.type === "tool_result") return [{ type: "tool_result", tool_use_id: part.tool_use_id, content: cutParts(part.content), ...(part.is_error ? { is_error: true } : {}) }];
        return [];
      })
    : cut(content);
  if (Array.isArray(parts) && parts.length === 0) return null;
  return { type: entry.type, timestamp: entry.timestamp, message: { role: entry.message?.role, content: parts } };
}

function codexRecord(entry) {
  const p = entry.payload;
  if (entry.type !== "response_item" || !p) return null;
  const base = { timestamp: entry.timestamp, type: "response_item" };
  // The worker's own words are kept whole: its outcome line is one of them.
  if (p.type === "message" && (p.role === "user" || p.role === "assistant")) return { ...base, payload: { type: "message", role: p.role, content: p.role === "assistant" ? p.content.map((part) => ({ type: part.type, text: part.text })) : cutParts(p.content) } };
  if (p.type === "function_call") return { ...base, payload: { type: "function_call", name: p.name, arguments: p.arguments, call_id: p.call_id } };
  if (p.type === "custom_tool_call") return { ...base, payload: { type: "custom_tool_call", name: p.name, input: p.input, call_id: p.call_id } };
  if (p.type === "function_call_output" || p.type === "custom_tool_call_output") return { ...base, payload: { type: p.type, call_id: p.call_id, output: cutParts(p.output) } };
  return null;
}

const records = [];
for (const line of readFileSync(input, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    continue;
  }
  const record = harness === "claude" ? claudeRecord(entry) : codexRecord(entry);
  if (record) records.push(record);
}

// The first person turns (context and brief), then a window, then the end, where the outcome is.
const firstCall = records.findIndex((r) => (harness === "claude" ? r.type === "assistant" : r.payload.role !== "user"));
const lead = records.slice(0, Math.max(0, firstCall));
const body = records.slice(Math.max(0, firstCall));
const keep = [...lead, ...body.slice(FROM, FROM + HEAD), ...body.slice(-TAIL)];
const unique = [...new Set(keep)];
writeFileSync(output, `${unique.map((r) => scrub(JSON.stringify(r))).join("\n")}\n`, "utf8");
console.log(`${unique.length} records from ${records.length} kept in ${output}`);
