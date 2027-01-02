#!/usr/bin/env node
/**
 * Arcadia's worker guard as a PreToolUse hook, for harnesses whose own
 * permission rules can't carry the worker policy (Codex; see
 * src/loop/harness/codex.ts and docs/design/harness-adapters.md). Run as
 * `node loop-guard-hook.mjs <guard.json>`; the hook input arrives on stdin.
 *
 * guard.json holds the same rule lists Claude Code gets natively
 * (DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_DENY, DEFAULT_WORKER_ASK in Claude
 * Code's rule syntax, plus the task's own allowTools) and the run's asks
 * folder. For each tool call:
 *
 *   deny rule matches      refused
 *   ask rule matches       a question to the operator (the same asks folder
 *   or not on the allow    and cards as loop-permit-server.mjs); refused when
 *   list                   nobody can be asked or the answer is no
 *   allowed                no output: the harness runs it
 *
 * Refusal is the one answer printed (permissionDecision "deny"), which Claude
 * Code and Codex both honor. A guard rail on the usual spellings, not a
 * sandbox: `sh -c` or an absolute path to the program isn't matched.
 *
 * No dependencies beyond its sibling script: it runs beside a worker in any
 * repository.
 */
import { readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askOperator } from "./loop-permit-server.mjs";
import { handoffGate } from "./loop-handoff-receipt.mjs";

/** Tools that only read or edit files in the worker's own folder: Claude Code's names and Codex's. */
const FILE_TOOLS = { Read: "Read", Edit: "Edit", Write: "Write", Glob: "Glob", Grep: "Grep", apply_patch: "Edit", MultiEdit: "Edit", NotebookEdit: "Edit" };
/** Codex bookkeeping tools that touch nothing outside the session. */
const HARMLESS_TOOLS = new Set(["update_plan", "view_image", "TodoWrite"]);

/** A rule like `Bash(git:*)` as { tool, pattern }, or { tool } for a bare tool name. */
export function parseRule(rule) {
  // Digits and hyphens too: a plugin's tools are named mcp__plugin_<id>_TO_<server>__<tool>.
  const match = /^([A-Za-z_][A-Za-z0-9_-]*)(?:\((.*)\))?$/.exec(String(rule).trim());
  if (!match) return null;
  return match[2] === undefined ? { tool: match[1] } : { tool: match[1], pattern: match[2] };
}

function wildcard(pattern) {
  return new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "s");
}

/** Claude Code's Bash rule semantics: `prefix:*` matches the prefix as a word; `*` matches anything; else exact. */
/** A command with runs of unquoted spaces and tabs made single spaces, so `git  push` matches `git push` rules. Quoted text is kept. */
export function normalizeSpaces(line) {
  let out = "";
  let quote = null;
  let space = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      out += char;
      if (char === "\\" && quote === '"' && i + 1 < line.length) out += line[++i];
      else if (char === quote) quote = null;
      continue;
    }
    if (char === " " || char === "\t") {
      space = true;
      continue;
    }
    if (space && out) out += " ";
    space = false;
    if (char === "'" || char === '"') quote = char;
    if (char === "\\" && i + 1 < line.length) {
      out += char + line[++i];
      continue;
    }
    out += char;
  }
  return out;
}

/** `git -C dir -c k=v push ...` read as `git push ...`, so global options can't step around a git rule. */
export function withoutGitGlobals(command) {
  return command.replace(/^git((?:\s+(?:-C|-c)\s+(?:'[^']*'|"[^"]*"|\S+)|\s+--(?:git-dir|work-tree|namespace)(?:=|\s+)(?:'[^']*'|"[^"]*"|\S+)|\s+--(?:no-pager|bare|no-replace-objects|literal-pathspecs))+)(?=\s|$)/, "git");
}

export function bashPatternMatches(pattern, command) {
  const plain = withoutGitGlobals(command);
  if (plain !== command && matchesPattern(pattern, plain)) return true;
  return matchesPattern(pattern, command);
}

function matchesPattern(pattern, command) {
  if (pattern.endsWith(":*")) {
    const prefix = pattern.slice(0, -2);
    if (prefix.includes("*")) return wildcard(`${prefix}*`).test(command);
    return command === prefix || command.startsWith(`${prefix} `);
  }
  if (pattern.includes("*")) return wildcard(pattern).test(command);
  return command === pattern;
}

/**
 * The simple commands a shell line runs, split on && || ; | and newlines, with
 * leading VAR=value assignments dropped. Quotes are respected; $(...) and
 * backticks are not looked inside (the whole line is also checked against
 * deny and ask rules, which match anywhere).
 */
export function splitCommand(line) {
  const parts = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      current += char;
      if (char === "\\" && quote === '"' && i + 1 < line.length) current += line[++i];
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === "\\" && i + 1 < line.length) {
      current += char + line[++i];
      continue;
    }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      parts.push(current);
      current = "";
      i += 1;
      continue;
    }
    // A redirection like 2>&1 or &>file isn't a command separator.
    const redirect = char === "&" && (line[i - 1] === ">" || line[i - 1] === "<" || line[i + 1] === ">");
    if (char === ";" || char === "|" || char === "\n" || (char === "&" && !redirect)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts
    .map((part) => normalizeSpaces(part).trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)+/, "").trim())
    .filter(Boolean);
}

/**
 * Every command a line could run, found loosely: split on every separator,
 * substitution and grouping mark ($( ` <( >( ( ) { }), quotes ignored. Used
 * only to look for deny and ask matches, so a command hidden inside
 * `$(...)`, backticks or quotes can't slip past them.
 */
export function looseSegments(line) {
  return line
    .split(/\$\(|`|<\(|>\(|[(){};|&\n]/)
    .map((part) => normalizeSpaces(part.replace(/['"\\]/g, "")).trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "").trim())
    .filter(Boolean);
}

/** True when a line runs code the simple splitter can't see: substitutions, process substitution, ANSI-C quotes, eval, subshells. */
export function hidesCommands(line) {
  if (/\$\(|`|<\(|>\(|\$'/.test(line)) return true;
  // A git alias defined on the command line can run anything under an innocent name.
  if (/(^|[\s;&|])git\s(?:.*\s)?-c\s*['"]?alias\./.test(line)) return true;
  // eval, exec, source, . and a subshell count only where a command starts, so `find . -name x` or a message saying "source" still pass.
  return splitCommand(line).some((segment) => /^(eval|exec|source|\.)(\s|$)/.test(segment) || segment.startsWith("("));
}

function commandOf(input) {
  const value = input?.command ?? input?.cmd;
  if (Array.isArray(value)) return normalizeSpaces(joinContinuations(value.map(String).join(" ")));
  return typeof value === "string" ? normalizeSpaces(joinContinuations(value)) : "";
}

function quoteArgument(value) {
  const word = String(value);
  return /^[\w./:@%+=,-]+$/.test(word) ? word : "'" + word.replace(/'/g, "'\\''") + "'";
}

/** The shell drops a backslash-newline before running a line, so the guard reads the line the shell runs. */
export function joinContinuations(line) {
  return line.replace(/\\\r?\n/g, "");
}

/**
 * Where writing to a file really lands, read the way the system reads a path: one name at a time, each link
 * followed as it is met, so `..` means the folder above where the link led. Names that aren't there yet are kept.
 */
function leadsTo(file) {
  const { root } = path.parse(file);
  const names = (text) => text.split(path.sep).filter((name) => name && name !== ".");
  const todo = names(file.slice(root.length));
  let at = root;
  let links = 0;
  while (todo.length > 0) {
    const name = todo.shift();
    if (name === "..") {
      at = path.dirname(at);
      continue;
    }
    const next = path.join(at, name);
    let target = null;
    try {
      target = readlinkSync(next);
    } catch {
      // Not a link, or not there yet.
    }
    if (target === null) {
      at = next;
      continue;
    }
    links += 1;
    if (links > 40) return next; // the system gives up here too
    if (path.isAbsolute(target)) at = root;
    todo.unshift(...names(target));
  }
  return at;
}

/** A patch's lines without the white space around them, which Codex drops too (a wider set than trim() knows). */
const patchText = (input) => [input?.input, input?.patch, input?.command].flat().filter((item) => typeof item === "string").join("\n");
const patchLines = (input) => patchText(input).split("\n").map((line) => line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, ""));
const PATCH_FILE = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/su;
/** Each name as written, which is what Codex opens, and without white space around it. */
const patchFiles = (input) => patchLines(input).flatMap((line) => {
  const name = PATCH_FILE.exec(line)?.[1];
  return name ? [name, name.trim()] : [];
});

/**
 * True when this guard can't be sure which files a patch names: none was read, a line is nearly a file line (only
 * marks no one sees, or odd spacing, set it apart), or a
 * shell line around it could run it from another folder.
 */
function unsurePatch(input) {
  const [before, ...more] = patchText(input).split("*** Begin Patch");
  const nearly = (line) => /^[^\p{L}\p{N}\p{P}\p{S}]*\*\*\* *(?:(?:Add|Update|Delete) +File|Move +to) *:/iu.test(line) && !PATCH_FILE.test(line);
  // Only the heredoc's closing word may follow the first end line: anything more is a command of its own.
  const [, ...after] = patchText(input).split(/^\s*\*\*\* End Patch\s*$/mu);
  if (after.length !== 1 || !/^\s*\w*\s*$/.test(after[0])) return true;
  return patchFiles(input).length === 0 || patchLines(input).some(nearly) || !/^\s*(?:(?:apply_patch|applypatch)\s*(?:<<-?\s*['"]?\w+['"]?\s*)?)?$/.test(before) || more.length > 1;
}

/** The files an edit names, as given and where links lead: Claude Code's file_path, or the file lines of a Codex patch. */
function editedPaths(input, cwd) {
  const named = [input?.file_path, input?.notebook_path, input?.path, ...patchFiles(input)];
  return named
    .filter((item) => typeof item === "string" && item)
    .flatMap((item) => [path.resolve(cwd, item), leadsTo(path.isAbsolute(item) ? item : `${path.resolve(cwd)}${path.sep}${item}`), leadsTo(path.resolve(cwd, item))]);
}

/** An absolute path rule, `//dir/file`, where ** stands for any folders and * for part of one name. Other path rules never match here. */
function pathPatternMatches(pattern, file) {
  if (!pattern.startsWith("//")) return false;
  const source = pattern.slice(1).split(/(\*\*\/|\*\*|\*)/).map((part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("");
  // Case is ignored, as a Mac's disk does.
  return new RegExp(`^${source}$`, "i").test(file);
}

/** Whether any deny or ask rule reaches any part of the call: one file or command is enough. */
function matchesAny(rules, tool, input, cwd) {
  const command = tool === "Bash" ? commandOf(input).trim() : "";
  const segments = tool === "Bash" ? [...splitCommand(command), ...looseSegments(command)] : [];
  const paths = tool === "Edit" || tool === "Write" ? editedPaths(input, cwd) : [];
  return rules.some((rule) => {
    const parsed = parseRule(rule);
    // An Edit rule covers every tool that writes a file, as in Claude Code.
    if (!parsed || (parsed.tool !== tool && !(parsed.tool === "Edit" && tool === "Write"))) return false;
    if (parsed.pattern === undefined) return true;
    if (tool !== "Bash") return paths.some((file) => pathPatternMatches(parsed.pattern, file));
    return bashPatternMatches(parsed.pattern, command) || segments.some((segment) => bashPatternMatches(parsed.pattern, segment));
  });
}

/** Whether allow rules cover the whole call: every file and every command of it. */
function allAllowed(rules, tool, input, cwd) {
  if (tool !== "Bash") {
    const mine = rules.map(parseRule).filter((rule) => rule && (rule.tool === tool || (rule.tool === "Edit" && rule.pattern !== undefined && tool === "Write")));
    if (mine.some((rule) => rule.pattern === undefined)) return true;
    const paths = tool === "Edit" || tool === "Write" ? editedPaths(input, cwd) : [];
    return paths.length > 0 && paths.every((file) => mine.some((rule) => pathPatternMatches(rule.pattern, file)));
  }
  const segments = splitCommand(commandOf(input));
  if (segments.length === 0) return false;
  return segments.every((segment) => rules.some((rule) => {
    const parsed = parseRule(rule);
    if (!parsed || parsed.tool !== "Bash") return false;
    return parsed.pattern === undefined || bashPatternMatches(parsed.pattern, segment);
  }));
}

/**
 * What the policy says about one tool call: "deny", "ask" or "allow". Deny
 * beats ask beats allow, the order Claude Code checks its own rules in.
 */
export function judge(policy, toolName, input, cwd = process.cwd()) {
  const tool = FILE_TOOLS[toolName] ?? toolName;
  if (matchesAny(policy.deny ?? [], tool, input, cwd)) return "deny";
  if (matchesAny(policy.ask ?? [], tool, input, cwd)) return "ask";
  if (toolName === "apply_patch" && unsurePatch(input)) return "ask";
  // Code the allow list can't see (a substitution, eval, a subshell) is never allowed on its own.
  if (tool === "Bash" && hidesCommands(commandOf(input))) return "ask";
  if (HARMLESS_TOOLS.has(tool)) return "allow";
  if (allAllowed(policy.allow ?? [], tool, input, cwd)) return "allow";
  return "ask";
}

export function denyOutput(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

function readAlways(file) {
  if (!file) return [];
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Decides one hook call. Returns the JSON to print, or null to let the call run. */
export async function guard(policy, hookInput) {
  if (policy.seenFile) {
    try {
      // The launcher checks for this mark: tool calls with none mean the guard isn't running.
      writeFileSync(policy.seenFile, `${new Date().toISOString()}\n`, "utf8");
    } catch {
      // Can't mark: the call is still judged.
    }
  }
  const receipt = handoffGate(policy.receipt, hookInput);
  if (receipt) return receipt;
  const toolName = String(hookInput?.tool_name ?? "");
  const input = hookInput && typeof hookInput.tool_input === "object" && hookInput.tool_input !== null ? hookInput.tool_input : {};
  // A call the guard can't identify is refused, never put to the operator as a blank question.
  if (!toolName) return denyOutput("Arcadia's worker guard couldn't tell what this call is, so it was refused.");
  const verdict = judge(policy, toolName, input, typeof hookInput.cwd === "string" && hookInput.cwd ? hookInput.cwd : undefined);
  if (verdict === "allow") return null;
  if (verdict === "deny") return denyOutput("Arcadia's worker rules never allow this (no merges, force pushes, history rewrites, Git config changes or turning on plugins). Finish without it.");
  if (!policy.asksDir) return denyOutput("This isn't on the worker's allow list and Arcadia can't ask the operator right now. Finish without it, or end with a needs-you outcome that explains what you need.");
  const tool = FILE_TOOLS[toolName] ?? toolName;
  const alwaysScopes = readAlways(policy.alwaysFile);
  // Preserve argument boundaries, including empty arguments, for the loop's classifier.
  let asked = input;
  if (tool === "Bash") {
    const command = input.command ?? input.cmd;
    const workdir = input.workdir ?? input.cwd ?? hookInput.cwd;
    asked = { ...input, workdir, command: Array.isArray(command) ? command.map(quoteArgument).join(" ") : command };
  }
  const answer = await askOperator({
    asksDir: policy.asksDir,
    tool,
    input: asked,
    waitMinutes: policy.waitMinutes > 0 ? policy.waitMinutes : 30,
    deadline: Date.parse(policy.deadline ?? ""),
    pollMs: policy.pollMs > 0 ? policy.pollMs : 2000,
    alwaysScopes
  });
  if (answer.behavior === "allow") {
    if (answer.always && policy.alwaysFile) {
      try {
        writeFileSync(policy.alwaysFile, `${JSON.stringify(alwaysScopes)}\n`, "utf8");
      } catch {
        // Not remembered: the next one asks again.
      }
    }
    return null;
  }
  return denyOutput(answer.message);
}

function runAsProgram() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runAsProgram()) {
  let policy;
  let input;
  try {
    policy = JSON.parse(readFileSync(process.argv[2], "utf8"));
  } catch {
    // No policy: refuse everything rather than let it through.
    process.stdout.write(`${JSON.stringify(denyOutput("Arcadia's worker guard couldn't read its rules, so nothing outside the worker's files may run. End with a needs-you outcome."))}\n`);
    process.exit(0);
  }
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    input = {};
  }
  guard(policy, input).then(
    (output) => {
      if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
      process.exit(0);
    },
    (error) => {
      process.stdout.write(`${JSON.stringify(denyOutput(`Arcadia's worker guard failed: ${error instanceof Error ? error.message : String(error)}`))}\n`);
      process.exit(0);
    }
  );
}
