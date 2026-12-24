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
 *     "reviewed": [ { "quote": "…", "why": "…" } ] }
 *
 * Exit 0: nothing open. Exit 1: stop. Exit 2: called wrongly. It fails closed:
 * a missing or unreadable list stops the release, because nobody has said that
 * everything asked for is built. `--warn` prints the same and exits 0, for test
 * builds that never reach the public.
 *
 * A waiver or a dropped item counts only with an approved Decision that names the
 * item, and for a waiver the release. Who may approve one is the merge rule's
 * business: docs/decisions and this list always wait for the operator's merge.
 *
 * The scan is the backstop for a gap nobody listed: a line in docs/*.md that
 * says "phase 1" or "needs a later decision" stops the release too, until it is
 * quoted under "reviewed" with why it isn't a gap (or the item that covers it).
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LIST = "docs/not-built.json";
/** The same words as src/loop/notBuilt.ts PARTIAL_WORDS; tests/loop-not-built.test.ts keeps them equal. */
export const PARTIAL_WORDS = /\bphase (?:1|one)\b|\bfirst phase\b|\b(?:needs?|awaits?|pending) a later decision\b|\bnot built yet\b|\bdesigned,? (?:but )?not built\b/i;
/** Arcadia's own procedures talk about phases of planning, not of the product. */
const PROCEDURES = new Set(["planning-process.md", "managed-documents.md", "working-copy-safety.md"]);

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isList = (value) => value === undefined || Array.isArray(value);
const names = (text, word) => new RegExp(`(?<![\\w.-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`).test(text);

/** Why a Decision doesn't settle this, or null when it does. */
function decisionProblem(repo, file, words) {
  if (!isText(file) || !/^docs\/decisions\/[^/]+\.md$/.test(file)) return "it names no Decision under docs/decisions";
  let text;
  try {
    text = readFileSync(path.join(repo, file), "utf8");
  } catch {
    return `${file} isn't there`;
  }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  if (!/^status:\s*["']?approved["']?\s*$/m.test(front)) return `${file} isn't approved`;
  const absent = words.find((word) => !names(text, word));
  return absent ? `${file} doesn't name ${absent}` : null;
}

/** Lines in the Project's own docs that say something is only partly built. */
function scan(repo) {
  const dir = path.join(repo, "docs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".md") && !PROCEDURES.has(name)).sort().flatMap((name) =>
    readFileSync(path.join(dir, name), "utf8").split("\n").flatMap((line, i) => (PARTIAL_WORDS.test(line) ? [{ where: `docs/${name}:${i + 1}`, line: line.trim() }] : [])));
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
      const problem = decisionProblem(repo, item.decision, [item.id]);
      if (!problem) continue;
      lines.push(`It is marked dropped, but ${problem}.`);
    } else {
      const waiver = (item.waivers ?? []).find((entry) => entry?.release === release);
      const problem = waiver ? decisionProblem(repo, waiver.decision, [item.id, release]) : null;
      if (waiver && !problem) {
        waived.push(`${item.id}: ${item.missing}`);
        continue;
      }
      if (problem) lines.push(`Its waiver for ${release} doesn't count: ${problem}.`);
    }
    stops.push({ title: `${item.id}: something you asked for isn't built.`, lines });
  }
  const quotes = (list?.reviewed ?? []).filter((entry) => isText(entry?.quote) && isText(entry?.why)).map((entry) => entry.quote.trim());
  for (const hit of scan(repo)) {
    if (quotes.includes(hit.line)) continue;
    stops.push({ title: `${hit.where} says something is only partly built, and nobody has settled it.`, lines: [`"${hit.line.length > 240 ? `${hit.line.slice(0, 239)}…` : hit.line}"`, `Add it to "items" if you asked for it, and quote the whole line under "reviewed" with why.`] });
  }
  return { ok: stops.length === 0, release, stops, waived };
}

export function words(result) {
  const count = result.stops.length;
  return [
    result.ok ? `Nothing you asked for is unbuilt in ${result.release}.` : `Stop before you release ${result.release}: ${count} thing${count === 1 ? "" : "s"} to settle first.`,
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
