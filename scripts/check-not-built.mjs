#!/usr/bin/env node
/**
 * Refuses a release while something the operator asked for isn't built.
 *
 *   node scripts/check-not-built.mjs --release ios-1.0 [--repo <dir>] [--warn] [--json]
 *
 * Plain Node, no dependencies, so a Project copies this one file and runs it as
 * the first line of whatever submits or deploys it. It reads docs/not-built.json:
 *
 *   { "schema": "arcadia-not-built-v1",
 *     "items": [ { "id": "NB-001", "asked": "…", "askedSource": "…", "built": "…", "missing": "…",
 *                  "share": "12 of 48", "status": "open" | "built" | "dropped",
 *                  "builtBy": { "pr": "https://…", "proof": "…" },        (status built)
 *                  "decision": "docs/decisions/NNNN-….md",                (status dropped)
 *                  "waivers": [ { "release": "ios-1.0", "decision": "docs/decisions/NNNN-….md" } ] } ],
 *     "reviewed": [ { "file": "docs/trail.md", "quote": "…", "why": "…" } ] }
 *
 * Exit 0: nothing open. Exit 1: stop. Exit 2: called wrongly. It fails closed:
 * a missing or unreadable list stops the release, because nobody has said that
 * everything asked for is built. `--warn` prints the same and exits 0, for test
 * builds that never reach the public.
 *
 * A waiver or a dropped item counts only with an approved Decision whose recorded
 * `answer` is exactly one of these, so a Decision that says "hold" never lets a
 * release go (approved only means answered):
 *
 *   Release ios-1.0 without NB-001, NB-002
 *   Drop NB-001
 *
 * The operator merges those records: Arcadia never merges a change to
 * docs/decisions or to this list by itself.
 *
 * The scan is the backstop for a gap nobody listed: a sentence in docs/*.md (not
 * its subfolders) that says "phase 1" or "needs a later decision" stops the
 * release too, until it is quoted under "reviewed" with its file and why it isn't
 * a gap, or which item covers it.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LIST = "docs/not-built.json";
/** The same words as src/loop/notBuilt.ts PARTIAL_WORDS; tests/loop-not-built.test.ts keeps them equal. */
export const PARTIAL_WORDS = /\bphase[ -](?:1|one)\b|\bfirst phase\b|\b(?:needs?|awaits?|pending) a later decision\b|\bnot built yet\b|\bdesigned,? (?:but )?not built\b/i;
/** Arcadia's own procedures talk about phases of planning, not of the product. */
const PROCEDURES = new Set(["planning-process.md", "managed-documents.md", "working-copy-safety.md"]);

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isList = (value) => value === undefined || Array.isArray(value);

/** Why a Decision doesn't settle this, or null when it does. */
function decisionProblem(repo, file, id, known, release) {
  if (!isText(file) || !/^docs\/decisions\/[^/]+\.md$/.test(file)) return "it names no Decision under docs/decisions";
  let text;
  try {
    text = readFileSync(path.join(repo, file), "utf8");
  } catch {
    return `${file} isn't there`;
  }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  if (!/^status:\s*["']?approved["']?\s*$/m.test(front)) return `${file} isn't approved`;
  // YAML carries an answer over indented and blank lines, so all of it is read: the rest can take the first line back.
  const answer = (/^answer:[ \t]*(.*(?:\r?\n(?:[ \t].*)?)*)/m.exec(front)?.[1] ?? "").replace(/^[>|][+-]?(?=\s)/, "").replace(/\s+/g, " ").trim()
    .replace(/^(["'])(.*)\1$/, "$2").replace(/ \(recommended\)$/i, "").replace(/\.$/, "");
  const start = release ? `Release ${release} without ` : "Drop ";
  const ids = answer.startsWith(start) ? answer.slice(start.length).split(/\s*,\s*(?:and\s+)?|\s+and\s+/) : [];
  // Nothing but ids from the list: "NB-1, but hold until I say so" isn't a yes.
  if (ids.includes(id) && ids.every((word) => known.has(word))) return null;
  return `the answer in ${file} isn't exactly "${start}${id}"`;
}

/**
 * A text's sentences with their first line, however it is wrapped or emphasised: Markdown breaks lines
 * mid-sentence. src/loop/notBuilt.ts carries the same function (a test keeps the two equal).
 */
export function sentences(text) {
  const found = [];
  let block = "";
  let from = 0;
  const flush = () => {
    let line = from;
    for (const part of block.split(/(?<=[.!?…][*_`]*)(?=\s)/)) {
      const lead = /^\s*/.exec(part)[0];
      const start = line + (lead.match(/\n/g) ?? []).length;
      line += (part.match(/\n/g) ?? []).length;
      const words = part.replace(/^[\s#>*+-]+/, "").replace(/\n[ \t]*>+/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/&nbsp;|<br\s*\/?>/gi, " ").replace(/[*`]|\b_+|_+\b/g, "").replace(/[\s\u00a0]+/g, " ").trim();
      if (words) found.push({ line: start, text: words });
    }
    block = "";
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    // A blank line, heading, list item or table row starts something new; anything else carries on.
    const heading = /^\s*#/.test(raw);
    if (!raw.trim() || heading || /^\s*(?:[-*+]|\d+[.)])\s|^\s*\|/.test(raw)) flush();
    if (!raw.trim()) return;
    if (block) block += `\n${raw}`;
    else {
      block = raw;
      from = i + 1;
    }
    if (heading) flush();
  });
  flush();
  return found;
}

/** Lines in the Project's own docs that say something is only partly built. */
function scan(repo) {
  const dir = path.join(repo, "docs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.toLowerCase().endsWith(".md") && !PROCEDURES.has(name)).sort().flatMap((name) =>
    sentences(readFileSync(path.join(dir, name), "utf8")).filter((item) => PARTIAL_WORDS.test(item.text)).map((item) => ({ file: `docs/${name}`, where: `docs/${name}:${item.line}`, line: item.text })));
}

/** The verdict for one release: what stops it, and what was knowingly left out. */
export function check(repo, release) {
  const stops = [];
  const waived = [];
  let list;
  try {
    list = JSON.parse(readFileSync(path.join(repo, LIST), "utf8"));
  } catch (error) {
    stops.push({ title: error.code === "ENOENT" ? `${LIST} is missing.` : `${LIST} can't be read: ${error.message}`, lines: ["Nobody has recorded whether everything you asked for is built. List what isn't, or an empty \"items\" if all of it is."] });
  }
  if (list !== undefined && (list === null || list.schema !== "arcadia-not-built-v1" || !Array.isArray(list.items) || !isList(list.reviewed))) {
    stops.push({ title: `${LIST} isn't an arcadia-not-built-v1 list.`, lines: [] });
    list = undefined;
  }
  const seen = new Set();
  const known = new Set((list?.items ?? []).map((item) => item?.id));
  for (const item of list?.items ?? []) {
    const lacking = ["id", "asked", "askedSource", "built", "missing"].filter((key) => !isText(item?.[key]));
    if (lacking.length > 0 || !isList(item.waivers) || seen.has(item.id)) {
      stops.push({ title: `An item in ${LIST} is incomplete${isText(item?.id) ? ` (${item.id})` : ""}.`, lines: [lacking.length > 0 ? `It lacks: ${lacking.join(", ")}.` : seen.has(item.id) ? "Two items have this id." : "Its waivers aren't a list."] });
      continue;
    }
    seen.add(item.id);
    const lines = [`You asked for: "${item.asked}" (${item.askedSource})`, `In this build: ${item.built}${isText(item.share) ? ` (${item.share})` : ""}`, `Not in this build: ${item.missing}`];
    if (item.status === "built") {
      if (isText(item.builtBy?.pr) && isText(item.builtBy?.proof)) continue;
      lines.push("It is marked built, but builtBy names no pull request and proof.");
    } else if (item.status === "dropped") {
      const problem = decisionProblem(repo, item.decision, item.id, known);
      if (!problem) continue;
      lines.push(`It is marked dropped, but ${problem}.`);
    } else {
      const waiver = (item.waivers ?? []).find((entry) => entry?.release === release);
      const problem = waiver ? decisionProblem(repo, waiver.decision, item.id, known, release) : null;
      if (waiver && !problem) {
        waived.push(`${item.id}: ${item.missing}`);
        continue;
      }
      if (problem) lines.push(`Its waiver for ${release} doesn't count: ${problem}.`);
    }
    stops.push({ title: `${item.id}: something you asked for isn't built.`, lines });
  }
  const settled = (hit) => (list?.reviewed ?? []).some((entry) => isText(entry?.why) && entry.file === hit.file && isText(entry.quote) && entry.quote.trim() === hit.line);
  for (const hit of scan(repo)) {
    if (settled(hit)) continue;
    stops.push({ title: `${hit.where} says something is only partly built, and nobody has settled it.`, lines: [`"${hit.line}"`, `Add it to "items" if you asked for it, and quote this under "reviewed" with "file": "${hit.file}" and why.`] });
  }
  return { ok: stops.length === 0, release, stops, waived };
}

export function words(result) {
  const count = result.stops.length;
  return [
    result.ok ? `${LIST} has nothing open for ${result.release}, and docs/*.md says nothing unsettled.` : `Stop before you release ${result.release}: ${count} thing${count === 1 ? "" : "s"} to settle first.`,
    ...result.stops.flatMap((stop) => ["", stop.title, ...stop.lines.map((line) => `  ${line}`)]),
    ...(result.waived.length > 0 ? ["", "Released without, by your Decision:", ...result.waived.map((line) => `  ${line}`)] : [])
  ];
}

function main(args) {
  const options = { repo: process.cwd(), release: "", warn: false, json: false };
  while (args.length > 0) {
    const flag = args.shift();
    if (flag === "--warn" || flag === "--json") options[flag.slice(2)] = true;
    else if ((flag === "--repo" || flag === "--release") && args.length > 0) options[flag.slice(2)] = args.shift();
    else return usage(`Unknown or incomplete option: ${flag}`);
  }
  if (!/^[A-Za-z0-9][\w.-]*$/.test(options.release)) return usage("--release needs a name, such as ios-1.0.");
  const result = check(path.resolve(options.repo), options.release);
  (result.ok || options.json ? console.log : console.error)(options.json ? JSON.stringify(result, null, 2) : words(result).join("\n"));
  return result.ok || options.warn ? 0 : 1;
}

function usage(problem) {
  console.error(`${problem}\nUsage: node check-not-built.mjs --release <name> [--repo <dir>] [--warn] [--json]`);
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
