#!/usr/bin/env node
/**
 * Rowan's guard on Codex, a PreToolUse hook (codexRuntime.ts). Rowan may use
 * only the tools the turn names: its read tools and the turn's operator verbs,
 * all on the "arcadia" MCP server the host serves. Every other call (a shell
 * command, a patch, a web search, an image, another server's tool) is refused.
 * There is no ask and no allow rule to widen it.
 *
 *   node codexGuardHook.mjs <policy.json>     hook input on stdin
 *
 * policy.json: { "allow": ["mcp__arcadia__read_file", ...], "seenFile": "..." }.
 * A policy it can't read, or a call it can't name, is refused.
 */
import { readFileSync, writeFileSync } from "node:fs";

const deny = (reason) => {
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } })}\n`);
  process.exit(0);
};

let policy;
try {
  policy = JSON.parse(readFileSync(process.argv[2], "utf8"));
} catch {
  deny("Rowan's guard couldn't read its rules, so nothing may run. Answer without tools.");
}
if (policy.seenFile) {
  try {
    writeFileSync(policy.seenFile, `${new Date().toISOString()}\n`, "utf8");
  } catch {
    // The call is still judged.
  }
}
let input;
try {
  input = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  input = {};
}
const name = typeof input?.tool_name === "string" ? input.tool_name : "";
const allow = Array.isArray(policy.allow) ? policy.allow.filter((item) => typeof item === "string") : [];
if (!name) deny("Rowan's guard couldn't tell what this call is, so it was refused.");
if (!allow.includes(name)) deny(`Rowan only reads this Project with read_file, grep and list_files and acts with its arcadia verbs; ${name} is not allowed.`);
process.exit(0);
