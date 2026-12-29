#!/usr/bin/env node
/**
 * Raw values in the operator app's stylesheets (DESIGN.md §1, rule 1).
 *
 * app.css's header allows only 0, 1px hairlines, percentages, unitless ratios and
 * layout fractions. Some rules break that today. They are inventoried, rule by rule,
 * in docs/design/operator-css/literal-exceptions.json, so a new literal fails while
 * the existing ones wait for their own change (no broad token remediation here).
 *
 * A literal is a hex colour, a colour function (rgb, hsl, oklch, lab, lch, hwb), or a
 * length or time in px (other than 0 and ±1px), pt, rem, em, s or ms. Strings and url()
 * are skipped. Relative and geometric units (%, fr, vw, vh, dvh, ch, lh, deg) and
 * unitless numbers are allowed. tokens.css (generated, the values' own home) and
 * fonts.css (font-face descriptors) are out of scope.
 *
 * Each exception is scoped: file › conditions › selector list › property, with the
 * literals that declaration holds. The same literal in another rule, another file or
 * under another condition is a new violation.
 *
 *   node apps/web/scripts/css-literals.mjs           check: fail on a new literal or a stale exception
 *   node apps/web/scripts/css-literals.mjs --prune   drop exceptions that no longer occur (never adds one)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCascade, parseCss } from "./css-inventory.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
export const exceptionsFile = join(repo, "docs/design/operator-css/literal-exceptions.json");

const OUT_OF_SCOPE = new Set(["src/styles/tokens.css", "src/styles/fonts.css"]);
const LITERAL = [
  /#[0-9a-fA-F]{3,8}\b/g,
  /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([^)]*\)/g,
  /(?<![\w.#-])-?(?:\d+\.\d+|\.\d+|\d+)(?:px|pt|rem|em|ms|s)\b/g,
];
const allowed = (lit) => /^-?0+(?:\.0+)?[a-z]+$/.test(lit) || lit === "1px" || lit === "-1px";

/** The literals in one declaration's value, in order. */
export function literalsInValue(value) {
  const plain = value.replace(/"[^"]*"|'[^']*'/g, '""').replace(/url\([^)]*\)/g, "url()");
  const hits = [];
  for (const re of LITERAL) for (const m of plain.matchAll(re)) if (!allowed(m[0])) hits.push({ at: m.index, lit: m[0].replace(/\s+/g, " ") });
  return hits.sort((a, b) => a.at - b.at).map((h) => h.lit);
}

/** Every literal in scope, keyed by file and then by "conditions › selectors › property". */
export function findLiterals(cascade = loadLiteralCascade()) {
  const out = {};
  for (const sheet of cascade.sheets) {
    if (OUT_OF_SCOPE.has(sheet.file)) continue;
    for (const r of sheet.rules) {
      const cond = [r.keyframes, ...r.conditions].filter(Boolean).join(" && ") || "-";
      for (const d of r.declarations) {
        const colon = d.indexOf(":");
        if (colon < 0) continue;
        const lits = literalsInValue(d.slice(colon + 1));
        if (!lits.length) continue;
        const key = `${cond} › ${r.selectors.join(", ")} › ${d.slice(0, colon).trim()}`;
        out[sheet.file] ??= {};
        (out[sheet.file][key] ??= []).push(...lits);
      }
    }
  }
  for (const f of Object.values(out)) for (const k of Object.keys(f)) f[k].sort();
  return out;
}

export function loadLiteralCascade() {
  const cascade = loadCascade();
  const file = "src/styles/card-pattern.css";
  cascade.sheets.push(parseCss(readFileSync(join(here, "..", file), "utf8"), file));
  return cascade;
}

/** Literals found but not inventoried (new), and inventoried but not found (stale). */
export function compareLiterals(found, exceptions) {
  const fresh = [];
  const stale = [];
  const diff = (a, b) => {
    const left = [...b];
    return a.filter((x) => {
      const k = left.indexOf(x);
      if (k < 0) return true;
      left.splice(k, 1);
      return false;
    });
  };
  for (const [file, rules] of Object.entries(found)) {
    if (file.startsWith("$")) continue;
    for (const [key, lits] of Object.entries(rules)) {
      for (const lit of diff(lits, exceptions[file]?.[key] ?? [])) fresh.push({ file, key, literal: lit });
    }
  }
  for (const [file, rules] of Object.entries(exceptions)) {
    if (file.startsWith("$")) continue;
    for (const [key, lits] of Object.entries(rules)) {
      for (const lit of diff(lits, found[file]?.[key] ?? [])) stale.push({ file, key, literal: lit });
    }
  }
  return { fresh, stale };
}

export const readExceptions = () => JSON.parse(readFileSync(exceptionsFile, "utf8"));

/** The exceptions with every stale entry removed and nothing added. */
export function pruned(found, exceptions) {
  const out = { $comment: exceptions.$comment };
  for (const [file, rules] of Object.entries(exceptions)) {
    if (file.startsWith("$")) continue;
    for (const [key, lits] of Object.entries(rules)) {
      const have = [...(found[file]?.[key] ?? [])];
      const keep = lits.filter((x) => {
        const k = have.indexOf(x);
        if (k < 0) return false;
        have.splice(k, 1);
        return true;
      });
      if (keep.length) (out[file] ??= {})[key] = keep;
    }
  }
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const found = findLiterals();
  const exceptions = readExceptions();
  if (process.argv.includes("--prune")) {
    writeFileSync(exceptionsFile, JSON.stringify(pruned(found, exceptions), null, 2) + "\n");
    console.log(`pruned ${relative(repo, exceptionsFile)}`);
  } else {
    const { fresh, stale } = compareLiterals(found, exceptions);
    for (const f of fresh) console.error(`new literal ${f.literal} in ${f.file}: ${f.key} (use a token, DESIGN.md §1 rule 1)`);
    for (const s of stale) console.error(`stale exception ${s.literal} in ${s.file}: ${s.key} (run --prune)`);
    if (fresh.length || stale.length) process.exit(1);
    const n = Object.entries(exceptions).filter(([f]) => !f.startsWith("$")).reduce((a, [, r]) => a + Object.values(r).flat().length, 0);
    console.log(`css literals: no new ones; ${n} inventoried exceptions still stand`);
  }
}
