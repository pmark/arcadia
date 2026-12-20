#!/usr/bin/env node
/**
 * CSS inventory for the operator app (docs/design/operator-css/README.md).
 *
 * Reads the stylesheets in the order the browser applies them (main.tsx imports
 * app.css, which @imports fonts.css, tokens.css and its parts under app/, then
 * main.tsx imports vision.css; see css-sources.mjs) and expands every style rule
 * into one line:
 *
 *   <file>:<line> | <@media/@supports stack> | <selector list> | <declarations>
 *
 * That expanded sequence is the cascade the app ships (the order of rules with
 * the same specificity decides ties), so its sha256 pins a baseline: a pure move
 * of rules between files keeps every line but the file:line, and the
 * "cascade" fingerprint (file:line dropped) must stay the same.
 *
 *   node apps/web/scripts/css-inventory.mjs            summary (markdown) to stdout
 *   node apps/web/scripts/css-inventory.mjs --json     the full inventory as JSON
 *   node apps/web/scripts/css-inventory.mjs --expanded the expanded sequence, one rule a line
 *   node apps/web/scripts/css-inventory.mjs --footprint <class...> [--list]  the rules a change to these classes must read
 *   node apps/web/scripts/css-inventory.mjs --write    rewrite docs/design/operator-css/inventory.generated.md
 *   node apps/web/scripts/css-inventory.mjs --check    fail if that file no longer matches the stylesheets
 *   node apps/web/scripts/css-inventory.mjs --compare <rev>  fail unless the cascade (file:line dropped) equals <rev>'s
 *
 * No dependencies: the app's CSS is plain (no nesting, no @layer), and the
 * parser refuses what it does not understand rather than guess.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cascadeOrder, entryPoints, workingTree } from "./css-sources.mjs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..");
const repo = join(web, "../..");
const generated = join(repo, "docs/design/operator-css/inventory.generated.md");

/** Strip comments and keep the line of every character, so rules keep their source line. */
export function parseCss(text, file) {
  const rules = [];
  const atRules = [];
  const imports = [];
  const sections = [];
  let i = 0;
  let line = 1;
  const n = text.length;
  const stack = []; // { kind: "media"|"supports"|"keyframes"|"font-face"|"rule", prelude }
  let buf = "";
  let bufLine = 1;

  const flushText = () => {
    const s = buf.trim();
    buf = "";
    return s;
  };

  while (i < n) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error(`${file}:${line}: unterminated comment`);
      const body = text.slice(i + 2, end);
      const m = /^\s*-{5,}\s*(.+?)\s*-{5,}\s*$/.exec(body);
      if (m && stack.length === 0) sections.push({ title: m[1], line });
      for (const ch of body) if (ch === "\n") line++;
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const q = c;
      let j = i + 1;
      while (j < n && text[j] !== q) {
        if (text[j] === "\\") j++;
        j++;
      }
      if (!buf.trim()) bufLine = line;
      buf += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "\n") line++;
    if (c === "{") {
      const prelude = flushText().replace(/\s+/g, " ");
      const startLine = bufLine;
      if (prelude.startsWith("@")) {
        const name = /^@([\w-]+)/.exec(prelude)[1];
        if (!["media", "supports", "keyframes", "font-face"].includes(name)) {
          throw new Error(`${file}:${startLine}: unsupported at-rule @${name}`);
        }
        stack.push({ kind: name, prelude, line: startLine });
        atRules.push({ file, line: startLine, name, prelude: prelude.slice(name.length + 1).trim(), depth: stack.length - 1 });
      } else {
        if (stack.some((s) => s.kind === "rule")) throw new Error(`${file}:${startLine}: nested style rule (CSS nesting) is not supported`);
        stack.push({ kind: "rule", prelude, line: startLine });
      }
      i++;
      continue;
    }
    if (c === "}") {
      const top = stack.pop();
      if (!top) throw new Error(`${file}:${line}: unbalanced }`);
      if (top.kind === "rule") {
        const declText = flushText();
        const conditions = stack.filter((s) => s.kind === "media" || s.kind === "supports").map((s) => s.prelude);
        const inKeyframes = stack.find((s) => s.kind === "keyframes");
        rules.push({
          file,
          line: top.line,
          conditions,
          keyframes: inKeyframes ? inKeyframes.prelude : undefined,
          selectors: splitTop(top.prelude, ",").map((s) => s.trim()).filter(Boolean),
          declarations: splitTop(declText, ";").map((d) => d.trim().replace(/\s+/g, " ")).filter(Boolean),
        });
      } else if (top.kind === "font-face") {
        const declText = flushText();
        rules.push({
          file,
          line: top.line,
          conditions: [],
          keyframes: undefined,
          selectors: ["@font-face"],
          declarations: splitTop(declText, ";").map((d) => d.trim().replace(/\s+/g, " ")).filter(Boolean),
        });
      } else {
        flushText();
      }
      i++;
      continue;
    }
    if (c === ";" && (stack.length === 0 || stack[stack.length - 1].kind !== "rule" && stack[stack.length - 1].kind !== "font-face")) {
      const stmt = flushText().replace(/\s+/g, " ");
      const m = /^@import\s+["']([^"']+)["']/.exec(stmt);
      if (m) imports.push({ file, line: bufLine, href: m[1] });
      else if (stmt) throw new Error(`${file}:${bufLine}: unexpected statement ${stmt}`);
      i++;
      continue;
    }
    if (!buf.trim() && !/\s/.test(c)) bufLine = line;
    buf += c;
    i++;
  }
  if (stack.length) throw new Error(`${file}: unclosed block from line ${stack[stack.length - 1].line}`);
  return { file, rules, atRules, imports, sections };
}

/** Split on a separator outside (), [] and strings. */
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let cur = "";
  let q = null;
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (q) {
      cur += ch;
      if (ch === "\\") cur += s[++k] ?? "";
      else if (ch === q) q = null;
      continue;
    }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * The stylesheets in cascade order: each file's @imports come before its own rules.
 * `read` maps a path relative to apps/web to its text (the working tree by default,
 * or a Git revision for --compare). Missing imports, cycles and repeats throw.
 */
export function loadCascade(read = workingTree) {
  const entry = entryPoints(read);
  const sheets = cascadeOrder(entry, read).map(({ file, text }) => parseCss(text, file));
  return { entry, sheets };
}

/** A reader for the stylesheets at a Git revision. */
export function atRevision(rev) {
  return (rel) => {
    try {
      return execFileSync("git", ["show", `${rev}:apps/web/${rel}`], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
    } catch {
      return null;
    }
  };
}

/**
 * Compare two cascades rule by rule with file:line dropped (the normalized expanded
 * sequence). Equal means every selector, declaration, condition and their order are
 * unchanged, whichever files the rules live in. Returns the differing lines, at most
 * `limit` of them, as "- before" / "+ after" pairs by position.
 */
export function compareCascades(before, after, limit = 40) {
  const a = before.sheets.flatMap((s) => s.rules).map((r) => expandRule(r, { withSource: false }));
  const b = after.sheets.flatMap((s) => s.rules).map((r) => expandRule(r, { withSource: false }));
  const diffs = [];
  for (let k = 0; k < Math.max(a.length, b.length) && diffs.length < limit; k++) {
    if (a[k] !== b[k]) diffs.push({ index: k, before: a[k] ?? null, after: b[k] ?? null });
  }
  return { equal: diffs.length === 0, rules: { before: a.length, after: b.length }, diffs };
}

export function expandRule(r, { withSource = true } = {}) {
  const cond = [r.keyframes, ...r.conditions].filter(Boolean).join(" && ") || "-";
  const head = withSource ? `${r.file}:${r.line} | ` : "";
  return `${head}${cond} | ${r.selectors.join(", ")} | ${r.declarations.join("; ")}`;
}

const classOf = /\.(-?[_a-zA-Z][\w-]*)/g;

/** Every class a selector names, outside :not() too (a :not(.x) still depends on .x). */
function classesIn(selector) {
  return [...new Set([...selector.replace(/\[[^\]]*\]/g, "").matchAll(classOf)].map((m) => m[1]))];
}

/** The subject's own classes: the compound after the last combinator. */
function subjectClasses(selector) {
  const parts = splitTop(selector.replace(/\s*([>+~])\s*/g, " "), " ").filter(Boolean);
  return classesIn(parts[parts.length - 1] ?? "");
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

/** Which components (.tsx, tests aside) mention each class as a whole word inside a string or template. */
function consumers(classes) {
  const files = walk(join(web, "src")).filter((f) => !f.includes("/styles/"));
  const texts = files.map((f) => [relative(web, f), readFileSync(f, "utf8")]);
  const map = new Map();
  for (const cls of classes) {
    const re = new RegExp(`(?<![\\w-])${cls.replace(/[-]/g, "\\-")}(?![\\w-])`);
    map.set(cls, texts.filter(([, t]) => re.test(t)).map(([f]) => f));
  }
  return map;
}

export function inventory() {
  const { entry, sheets } = loadCascade();
  const rules = sheets.flatMap((s) => s.rules);
  const atRules = sheets.flatMap((s) => s.atRules);
  const expanded = rules.map((r) => expandRule(r));
  const cascade = rules.map((r) => expandRule(r, { withSource: false }));
  const sha = (lines) => createHash("sha256").update(lines.join("\n")).digest("hex");

  // Sections: the "---------- Title ----------" banners in app.css; a rule belongs to the last banner above it.
  const sectionOf = (r) => {
    const sheet = sheets.find((s) => s.file === r.file);
    let cur = sheet.sections.length ? "(before first banner)" : r.file.replace("src/styles/", "");
    for (const s of sheet.sections) if (s.line <= r.line) cur = s.title;
    return `${r.file.replace("src/styles/", "")} › ${cur}`;
  };

  // Conditions: every distinct @media/@supports prelude, with where it occurs.
  const conditions = new Map();
  for (const a of atRules) {
    if (a.name !== "media" && a.name !== "supports") continue;
    const key = `@${a.name} ${a.prelude}`;
    if (!conditions.has(key)) conditions.set(key, []);
    conditions.get(key).push(`${a.file}:${a.line}`);
  }

  // Custom properties: defined where, read where.
  const defined = new Map();
  const read = new Map();
  for (const r of rules) {
    for (const d of r.declarations) {
      const m = /^(--[\w-]+)\s*:/.exec(d);
      if (m) {
        if (!defined.has(m[1])) defined.set(m[1], []);
        defined.get(m[1]).push(`${r.file}:${r.line}`);
      }
      for (const v of d.matchAll(/var\(\s*(--[\w-]+)/g)) {
        if (!read.has(v[1])) read.set(v[1], new Set());
        read.get(v[1]).add(sectionOf(r));
      }
    }
  }

  // Classes: which sections style each class as a subject, and which sections mention it anywhere.
  const subjectSections = new Map();
  const mentionSections = new Map();
  for (const r of rules) {
    if (r.keyframes) continue;
    const sec = sectionOf(r);
    for (const sel of r.selectors) {
      for (const c of subjectClasses(sel)) {
        if (!subjectSections.has(c)) subjectSections.set(c, new Set());
        subjectSections.get(c).add(sec);
      }
      for (const c of classesIn(sel)) {
        if (!mentionSections.has(c)) mentionSections.set(c, new Set());
        mentionSections.get(c).add(sec);
      }
    }
  }
  const allClasses = [...mentionSections.keys()].sort();
  const used = consumers(allClasses);

  const sectionStats = new Map();
  for (const r of rules) {
    const sec = sectionOf(r);
    const s = sectionStats.get(sec) ?? { rules: 0, firstLine: r.line, conditional: 0, classes: new Set() };
    s.rules++;
    if (r.conditions.length) s.conditional++;
    if (!r.keyframes) for (const sel of r.selectors) for (const c of subjectClasses(sel)) s.classes.add(c);
    sectionStats.set(sec, s);
  }
  // A section's related components: the files that name the most of the classes it styles.
  const componentsOf = (classes) => {
    const tally = new Map();
    for (const c of classes) for (const f of used.get(c) ?? []) tally.set(f, (tally.get(f) ?? 0) + 1);
    return [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([f]) => f.replace(/^src\//, ""));
  };

  // State conditions in selectors: pseudo-classes and attributes ([data-*], [aria-*], [hidden], :hover, :has()).
  const states = new Map();
  const note = (key, r) => {
    const e = states.get(key) ?? { count: 0, first: `${r.file}:${r.line}`, sections: new Set() };
    e.count++;
    e.sections.add(sectionOf(r));
    states.set(key, e);
  };
  for (const r of rules) {
    if (r.keyframes || r.selectors[0] === "@font-face") continue;
    for (const sel of r.selectors) {
      for (const m of sel.matchAll(/\[\s*([\w-]+)/g)) note(`[${m[1]}]`, r);
      for (const m of sel.replace(/\[[^\]]*\]/g, "").matchAll(/(?<!:):([\w-]+)/g)) note(`:${m[1]}`, r);
      for (const m of sel.matchAll(/::([\w-]+)/g)) note(`::${m[1]}`, r);
    }
  }

  const keyframes = atRules.filter((a) => a.name === "keyframes").map((a) => ({ name: a.prelude, at: `${a.file}:${a.line}` }));
  const keyframeUsers = keyframes.map((k) => ({
    ...k,
    usedAt: rules.filter((r) => !r.keyframes && r.declarations.some((d) => /^animation(-name)?\s*:/.test(d) && new RegExp(`(^|[\\s,:])${k.name}([\\s,;]|$)`).test(d))).map((r) => `${r.file}:${r.line}`),
  }));

  return {
    entry,
    order: sheets.map((s) => s.file),
    imports: sheets.flatMap((s) => s.imports),
    counts: {
      rules: rules.length,
      selectors: rules.reduce((a, r) => a + r.selectors.length, 0),
      declarations: rules.reduce((a, r) => a + r.declarations.length, 0),
      atRules: atRules.length,
      classes: allClasses.length,
    },
    fingerprints: { expanded: sha(expanded), cascade: sha(cascade) },
    sheetSections: Object.fromEntries(sheets.map((s) => [s.file, s.sections])),
    perFile: Object.fromEntries(sheets.map((s) => [s.file, { rules: s.rules.length, sections: s.sections.length }])),
    sections: [...sectionStats].map(([name, s]) => ({ name, firstLine: s.firstLine, rules: s.rules, conditional: s.conditional, components: componentsOf(s.classes) })),
    conditions: [...conditions].map(([condition, at]) => ({ condition, count: at.length, at })),
    keyframes: keyframeUsers,
    states: [...states].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).map(([state, e]) => ({ state, count: e.count, first: e.first, sections: e.sections.size })),
    customProperties: {
      defined: Object.fromEntries([...defined].sort()),
      readBySections: Object.fromEntries([...read].sort().map(([k, v]) => [k, [...v].sort()])),
      readButNotDefined: [...read.keys()].filter((k) => !defined.has(k)).sort(),
    },
    classes: Object.fromEntries(
      allClasses.map((c) => [c, { styledIn: [...(subjectSections.get(c) ?? [])].sort(), mentionedIn: [...mentionSections.get(c)].sort(), consumers: used.get(c) }]),
    ),
    crossSection: allClasses
      .filter((c) => (subjectSections.get(c)?.size ?? 0) > 1)
      .map((c) => ({ class: c, sections: [...subjectSections.get(c)].sort() }))
      .sort((a, b) => b.sections.length - a.sections.length || a.class.localeCompare(b.class)),
    unconsumed: allClasses.filter((c) => used.get(c).length === 0),
    expanded,
  };
}

export function summary(inv) {
  const out = [];
  out.push(`Cascade order: ${inv.order.map((f) => `\`${f}\``).join(" → ")} (entry: ${inv.entry.map((f) => `\`${f}\``).join(", ")}).`);
  out.push("");
  out.push(`Totals: ${inv.counts.rules} style rules, ${inv.counts.selectors} selectors, ${inv.counts.declarations} declarations, ${inv.counts.atRules} at-rules, ${inv.counts.classes} classes.`);
  out.push("");
  out.push(`Fingerprints (sha256 of the expanded sequence): with source lines \`${inv.fingerprints.expanded}\`; cascade only (file:line dropped) \`${inv.fingerprints.cascade}\`.`);
  out.push("");
  out.push("### Conditions");
  out.push("");
  out.push("| Condition | Blocks | Where |");
  out.push("|---|---:|---|");
  for (const c of [...inv.conditions].sort((a, b) => a.condition.localeCompare(b.condition))) {
    out.push(`| \`${c.condition}\` | ${c.count} | ${c.at.map((a) => a.replace("src/styles/", "")).join(", ")} |`);
  }
  out.push("");
  out.push("### State conditions in selectors");
  out.push("");
  out.push("Every pseudo-class, pseudo-element and attribute a selector tests, with how many selectors test it, where it first appears and how many sections use it.");
  out.push("");
  out.push("| State | Selectors | First | Sections |");
  out.push("|---|---:|---|---:|");
  for (const st of inv.states) out.push(`| \`${st.state}\` | ${st.count} | ${st.first.replace("src/styles/", "")} | ${st.sections} |`);
  out.push("");
  out.push("### Sections");
  out.push("");
  out.push("Related components: the source files that name the most of the classes a section styles (a shared control's section lists its heaviest users).");
  out.push("");
  out.push("| Section (file › banner) | First line | Rules | Under a condition | Related components |");
  out.push("|---|---:|---:|---:|---|");
  for (const s of inv.sections) out.push(`| ${s.name} | ${s.firstLine} | ${s.rules} | ${s.conditional} | ${s.components.map((c) => `\`${c}\``).join(", ")} |`);
  out.push("");
  out.push("### Keyframes");
  out.push("");
  out.push("| Keyframes | Defined | Used by |");
  out.push("|---|---|---|");
  for (const k of inv.keyframes) out.push(`| \`${k.name}\` | ${k.at.replace("src/styles/", "")} | ${k.usedAt.map((a) => a.replace("src/styles/", "")).join(", ") || "(none)"} |`);
  out.push("");
  out.push(`### Classes styled in more than one section (${inv.crossSection.length})`);
  out.push("");
  out.push("A class here is the subject of rules under two or more banners, so a change to it has to read every one.");
  out.push("");
  out.push("| Class | Sections |");
  out.push("|---|---|");
  for (const c of inv.crossSection) out.push(`| \`.${c.class}\` | ${c.sections.join("; ")} |`);
  out.push("");
  out.push(`### Custom properties read but not defined in these sheets (${inv.customProperties.readButNotDefined.length})`);
  out.push("");
  out.push("Set at run time (inline style from `brand.ts`, the sky, a component), or a fallback: " + (inv.customProperties.readButNotDefined.map((p) => `\`${p}\``).join(", ") || "none") + ".");
  out.push("");
  out.push(`### Classes no source file names (${inv.unconsumed.length})`);
  out.push("");
  out.push("Candidates only: a class built at run time (`\\`seg-${x}\\``) is not found by a whole-word search. " + (inv.unconsumed.map((c) => `\`.${c}\``).join(", ") || "none") + ".");
  return out.join("\n");
}

function generatedFile(inv, revision) {
  return [
    "# Operator CSS inventory (generated)",
    "",
    "Generated by `node apps/web/scripts/css-inventory.mjs --write`; do not edit by hand. The hand-written ownership map is [README.md](README.md).",
    "",
    `Stylesheets as of revision \`${revision}\`.`,
    "",
    summary(inv),
    "",
  ].join("\n");
}

const withoutRevision = (text) => text.replace(/^Stylesheets as of revision .*$/m, "");

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const arg = process.argv[2];
  const inv = inventory();
  if (arg === "--json") process.stdout.write(JSON.stringify(inv, null, 2) + "\n");
  else if (arg === "--expanded") process.stdout.write(inv.expanded.join("\n") + "\n");
  else if (arg === "--footprint") {
    // The rules a change to these classes has to read: every rule whose selector names one of them.
    const want = new Set(process.argv.slice(3).filter((a) => !a.startsWith("--")).map((c) => c.replace(/^\./, "")));
    const hits = inv.expanded.filter((l) => {
      const sel = l.split(" | ")[2];
      return [...sel.replace(/\[[^\]]*\]/g, "").matchAll(classOf)].some((m) => want.has(m[1]));
    });
    const lines = hits.map((l) => Number(/:(\d+) \|/.exec(l)[1]));
    const files = [...new Set(hits.map((l) => l.split(":")[0]))];
    const sections = new Set(hits.map((l) => {
      const [file, line] = l.split(" | ")[0].split(":");
      const sheet = inv.sheetSections[file] ?? [];
      let cur = file;
      for (const sec of sheet) if (sec.line <= Number(line)) cur = sec.title;
      return `${file} › ${cur}`;
    }));
    const conditions = new Set(hits.map((l) => l.split(" | ")[1]).filter((c) => c !== "-"));
    console.log(JSON.stringify({ classes: [...want], rules: hits.length, files, sections: sections.size, conditions: [...conditions], firstLine: Math.min(...lines), lastLine: Math.max(...lines) }));
    if (process.argv.includes("--list")) for (const h of hits) console.log(h);
  } else if (arg === "--compare") {
    const rev = process.argv[3];
    if (!rev) {
      console.error("usage: css-inventory.mjs --compare <git revision>");
      process.exit(2);
    }
    const result = compareCascades(loadCascade(atRevision(rev)), loadCascade());
    if (result.equal) console.log(`cascade unchanged against ${rev}: ${result.rules.after} rules, same selectors, declarations, conditions and order`);
    else {
      console.error(`cascade differs from ${rev} (${result.rules.before} rules before, ${result.rules.after} after); first differences by position:`);
      for (const d of result.diffs) console.error(`  #${d.index}\n  - ${d.before}\n  + ${d.after}`);
      process.exit(1);
    }
  } else if (arg === "--write") {
    const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
    writeFileSync(generated, generatedFile(inv, revision));
    console.log(`wrote ${relative(repo, generated)}`);
  } else if (arg === "--check") {
    const current = readFileSync(generated, "utf8");
    if (withoutRevision(current) !== withoutRevision(generatedFile(inv, ""))) {
      console.error(`${relative(repo, generated)} no longer matches the stylesheets: run node apps/web/scripts/css-inventory.mjs --write`);
      process.exit(1);
    }
    console.log("css inventory matches the stylesheets");
  } else console.log(summary(inv));
}
