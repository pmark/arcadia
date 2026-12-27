import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { atRevision, expandRule, loadCascade } from "./css-inventory.mjs";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const scope = "apps/web/src";
export const revisions = {
  original: "bbb00ea6126e755967936f1aa2549252465fa116",
  prior: "9ffdbcba52b16428edd7ea1e5539b35191c4ac04",
  candidate: "19867a38f90a5e4c752a11851c4053fb8ea6608f",
};

// Same briefs and selector classes as docs/design/operator-css/baseline.md.
export const briefs = [
  ["B1", "cross-cutting", "places", "On a phone, the Library's 'Where it runs' section looks clipped at its edges. Find every rule that styles it and say which come from another feature."],
  ["B2", "cross-cutting", "seg-item places", "Make the project header's Vision link a full 44-unit target on a phone without changing the other header places."],
  ["B3", "feature-local", "room-composer ask-box ask-composer ask-about ask-x", "Change the room composer's border to the strong line while the field is empty, and keep the Ask box on steps and tasks as it is."],
  ["B4", "cross-cutting", "corner options answer-soon fix-it companion-fab merge-fab", "When a decision's choices are on the page, the strip behind the corner buttons should also appear for the Compass's options. What must change, and what else does the strip depend on?"],
  ["B5", "cross-cutting", "nav-badge count crew-count thread-mark", "Badge numbers in dark mode should use the primary ink, not inverse. Change it everywhere it applies."],
  ["B6", "cross-cutting", "catchup catchup-fab catchup-words merge-fab vision-page", "On a narrow phone, Catch me up folds to its mark when the merge button shows. Make it fold on the Vision page too, and keep printing and reduced motion right."],
].map(([id, kind, classes, prompt]) => ({ id, kind, classes: classes.split(" "), prompt }));

const bytes = (value) => Buffer.byteLength(value, "utf8");
const elapsed = (start) => Math.round(performance.now() - start);
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

export function contextFootprint(prompt, reads) {
  const readBytes = reads.reduce((total, { output }) => total + bytes(output), 0);
  const toolRequestBytes = reads.reduce((total, { request }) => total + bytes(JSON.stringify(request)), 0);
  return { files: [...new Set(reads.flatMap(({ files }) => files))].sort(), readBytes, toolRequestBytes,
    contextBytes: bytes(prompt) + readBytes + toolRequestBytes, toolCalls: reads.length };
}

export function selectorRules(rules, classes) {
  const wanted = new Set(classes);
  return rules.filter(({ selectors }) => selectors.some((selector) =>
    [...selector.replace(/\[[^\]]*\]/g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].some(([, name]) => wanted.has(name))));
}

function grep(revision, pattern, paths, bound = ["-m", "5"]) {
  const request = ["git", "grep", "--no-color", "-n", "-E", ...bound, "-e", pattern, revision, "--", ...paths];
  const result = spawnSync(request[0], request.slice(1), { cwd: repo, encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (result.error || ![0, 1].includes(result.status)) throw result.error ?? new Error(result.stderr);
  const files = result.stdout.split("\n").filter(Boolean).map((line) => line.split(":")[1]);
  return { request, output: result.stdout, files };
}

function probe(revision, brief, includeReads) {
  const start = performance.now();
  const pattern = `(^|[^[:alnum:]_-])(${brief.classes.join("|")})([^[:alnum:]_-]|$)`;
  const readSource = atRevision(revision);
  const sources = new Map();
  const read = (file) => {
    if (!sources.has(file)) sources.set(file, readSource(file));
    return sources.get(file);
  };
  const { entry, sheets } = loadCascade(read);
  const hits = selectorRules(sheets.flatMap(({ rules }) => rules), brief.classes);
  const cssFiles = [...new Set(hits.map(({ file }) => file))];
  const mapPattern = brief.classes.map((name) => name.replaceAll("-", "[ -]")).join("|");
  const map = grep(revision, mapPattern, [`${scope}/styles/README.md`]);
  const components = grep(revision, pattern, [`:(glob)${scope}/**/*.tsx`, `:(exclude,glob)${scope}/**/*.test.tsx`], ["-m", "3"]);
  const css = {
    request: ["ordered selector rules", revision, ...brief.classes],
    output: `Order: ${entry.join(" → ")}\n${hits.map((rule) => expandRule(rule)).join("\n")}\n`,
    files: cssFiles.map((file) => `apps/web/${file}`),
  };
  const reads = [map, components, css];
  return {
    id: brief.id, kind: brief.kind, revision, ...contextFootprint(brief.prompt, reads),
    mapReadBytes: bytes(map.output), cssReadBytes: bytes(css.output),
    cssFileBytes: cssFiles.reduce((total, file) => total + bytes(read(file)), 0),
    selectorRules: hits.length, sourceFilesLoaded: sources.size, elapsedMs: elapsed(start),
    modelUsage: { input: null, cachedInput: null, output: null },
    ...(includeReads && { prompt: brief.prompt, reads }),
  };
}

const emptyBorderSelector = ".room-composer .ask-box:has(textarea:placeholder-shown)";
const emptyBorderDeclaration = "border-color: var(--color-line-strong)";

export function editComposer(css) {
  const pattern = /^\.room-composer \.ask-box \{[^}]*border: 1px solid var\(--color-line-subtle\);[^}]*\}/gm;
  const matches = [...css.matchAll(pattern)];
  assert.equal(matches.length, 1, "expected exactly one room border to extend");
  return css.replace(pattern, `$&\n${emptyBorderSelector} {\n  ${emptyBorderDeclaration};\n}`);
}

export function verifyComposer(before, after) {
  const index = before.findIndex(({ selectors }) => selectors.includes(".room-composer .ask-box"));
  assert.ok(index >= 0, "expected the original room border");
  assert.equal(after.length, before.length + 1);
  const addition = after[index + 1];
  assert.deepEqual(addition.selectors, [emptyBorderSelector]);
  assert.deepEqual(addition.declarations, [emptyBorderDeclaration]);
  assert.deepEqual(addition.conditions, before[index].conditions);
  assert.ok(before.some(({ conditions, selectors }) => conditions.includes("@media (max-width: 700px)")
    && selectors.some((selector) => selector.includes(".room-composer textarea:focus"))), "expected the phone focus rule");
  const remainder = [...after.slice(0, index + 1), ...after.slice(index + 2)];
  const normalize = (rules) => rules.map((rule) => expandRule(rule, { withSource: false }));
  assert.deepEqual(normalize(remainder), normalize(before), "all existing selectors, declarations, conditions and order must survive");
}

function pilot(revision) {
  const start = performance.now();
  const read = atRevision(revision);
  const sources = new Map();
  const snapshot = (file) => {
    if (!sources.has(file)) sources.set(file, read(file));
    return sources.get(file);
  };
  const rules = (source) => loadCascade(source).sheets.flatMap((sheet) => sheet.rules);
  const before = rules(snapshot);
  const target = before.find(({ selectors }) => selectors.includes(".room-composer .ask-box"));
  assert.ok(target, "room composer is missing");
  const scratch = mkdtempSync(join(tmpdir(), "operator-css-pilot-"));
  try {
    const edit = join(scratch, "composer.css");
    writeFileSync(edit, editComposer(snapshot(target.file)));
    verifyComposer(before, rules((file) => file === target.file ? readFileSync(edit, "utf8") : snapshot(file)));
    return { revision, verify: "pass (expanded cascade)", editedFile: target.file, beforeRules: before.length,
      elapsedMs: elapsed(start), snapshotFiles: sources.size,
      snapshotReadBytes: [...sources.values()].reduce((total, contents) => total + bytes(contents), 0),
      modelUsage: { input: null, cachedInput: null, output: null } };
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mode = args.shift();
  if (!["probe", "pilot"].includes(mode)) {
    throw new Error("Usage: node apps/web/scripts/css-context-benchmark.mjs probe|pilot [--reads] [revision ...]");
  }
  const includeReads = args.includes("--reads");
  const refs = args.filter((arg) => arg !== "--reads");
  const defaults = mode === "pilot" ? [revisions.original, revisions.candidate] : Object.values(revisions);
  const selected = (refs.length ? refs : defaults).map((ref) => git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]));
  for (const revision of selected) {
    if (mode === "pilot") console.log(JSON.stringify(pilot(revision)));
    else for (const brief of briefs) console.log(JSON.stringify(probe(revision, brief, includeReads)));
  }
}
