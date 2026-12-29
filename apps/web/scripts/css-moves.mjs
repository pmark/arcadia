#!/usr/bin/env node
/**
 * Movement manifest for the operator app's CSS (docs/design/operator-css/baseline.md,
 * rubric lines 1–5).
 *
 * Compares the cascade at a Git revision with the working tree. Every edit must be a
 * pure move: the same expanded rules (selector list, declarations, conditions), only
 * in another order or file. Rules whose relative order changed are found from the
 * longest common subsequence of the two expanded sequences; the rules outside it are
 * the moved ones (the smallest set that explains the new order).
 *
 * For each moved rule the manifest records its original and destination positions,
 * every rule it now sits on the other side of ("crossed"), and for each crossed rule
 * whether the move could change a computed value:
 *
 *   - both rules may match one element: subjects not told apart by tag, pseudo-element,
 *     a class against :not(that class), or conditions that cannot hold together
 *     (min/max width, colour scheme, reduced motion/transparency, print);
 *   - with equal specificity for some pair of their selectors (order decides only
 *     ties; :where() counts zero, :is()/:not()/:has() their most specific argument);
 *   - setting an overlapping property at the same importance, with shorthands
 *     expanded to their longhands and logical sides to both physical sides.
 *
 * A crossed pair that meets all three is a conflict, and the move is unproven: keep
 * that fragment where it was. Inheritance and custom properties are listed for each
 * moved rule. They create no order dependence across elements (an inherited or var()
 * value is resolved from each element's own cascade), so they are checked through the
 * same-element pairs above, and in the browser by check-css-moves.mjs.
 *
 *   node apps/web/scripts/css-moves.mjs <rev>            markdown manifest; exit 1 on a conflict or a non-move edit
 *   node apps/web/scripts/css-moves.mjs <rev> --json     the same as JSON (check-css-moves.mjs reads it)
 *
 * No dependencies; shares the parser with css-inventory.mjs.
 */
import { fileURLToPath } from "node:url";
import { atRevision, expandRule, loadCascade } from "./css-inventory.mjs";

/* ---------- Selectors ---------- */

/** Split a selector list or argument list on top-level commas. */
function splitList(s) {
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
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Tokens of one complex selector: compounds and the combinators between them.
 * Each simple selector is { kind: "type"|"universal"|"class"|"id"|"attr"|"pseudo-class"|"pseudo-element", name, arg }.
 */
export function parseSelector(sel) {
  const compounds = [[]];
  const combinators = [];
  let k = 0;
  const s = sel.trim();
  const ident = () => {
    const m = /^-?(?:[_a-zA-Z]|\\.)(?:[\w-]|\\.)*/.exec(s.slice(k));
    if (!m) throw new Error(`cannot read selector ${sel} at ${k}`);
    k += m[0].length;
    return m[0];
  };
  const balanced = (open, close) => {
    let depth = 0;
    const start = k;
    for (; k < s.length; k++) {
      if (s[k] === open) depth++;
      else if (s[k] === close && --depth === 0) {
        k++;
        return s.slice(start + 1, k - 1);
      } else if (s[k] === '"' || s[k] === "'") {
        const q = s[k];
        for (k++; k < s.length && s[k] !== q; k++) if (s[k] === "\\") k++;
      }
    }
    throw new Error(`unbalanced ${open} in ${sel}`);
  };
  while (k < s.length) {
    const ch = s[k];
    const cur = compounds[compounds.length - 1];
    if (/\s|>|\+|~/.test(ch)) {
      let comb = " ";
      while (k < s.length && /\s|>|\+|~/.test(s[k])) {
        if (s[k] !== " " && !/\s/.test(s[k])) comb = s[k];
        k++;
      }
      if (k < s.length) {
        combinators.push(comb);
        compounds.push([]);
      }
      continue;
    }
    if (ch === ".") {
      k++;
      cur.push({ kind: "class", name: ident() });
    } else if (ch === "#") {
      k++;
      cur.push({ kind: "id", name: ident() });
    } else if (ch === "[") {
      const body = balanced("[", "]");
      const m = /^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*(?:[is])?)?\s*$/.exec(body);
      cur.push({ kind: "attr", name: m ? m[1] : body, op: m?.[2], value: m ? (m[3] ?? m[4] ?? m[5]) : undefined });
    } else if (ch === ":") {
      const element = s[k + 1] === ":";
      k += element ? 2 : 1;
      const name = ident().toLowerCase();
      let arg;
      if (s[k] === "(") arg = balanced("(", ")");
      const legacyElement = ["before", "after", "first-line", "first-letter"].includes(name);
      cur.push({ kind: element || legacyElement ? "pseudo-element" : "pseudo-class", name, arg });
    } else if (ch === "*") {
      k++;
      cur.push({ kind: "universal", name: "*" });
    } else if (ch === "&") {
      throw new Error(`nesting selector in ${sel} is not modelled`);
    } else cur.push({ kind: "type", name: ident().toLowerCase() });
  }
  return { compounds, combinators };
}

const ZERO = [0, 0, 0];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const cmpSpec = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const maxSpec = (list) => list.reduce((m, x) => (cmpSpec(x, m) > 0 ? x : m), ZERO);

/** Selectors Level 4 specificity [ids, classes/attributes/pseudo-classes, types/pseudo-elements]. */
export function specificity(sel) {
  const { compounds } = parseSelector(sel);
  let total = ZERO;
  for (const c of compounds) for (const simple of c) total = add(total, simpleSpec(simple));
  return total;
}

function simpleSpec(x) {
  switch (x.kind) {
    case "id":
      return [1, 0, 0];
    case "class":
    case "attr":
      return [0, 1, 0];
    case "type":
      return [0, 0, 1];
    case "pseudo-element":
      return [0, 0, 1];
    case "pseudo-class":
      if (x.name === "where") return ZERO;
      if (["is", "not", "has", "matches"].includes(x.name)) return maxSpec(splitList(x.arg ?? "").map(specificity));
      if (x.name === "nth-child" || x.name === "nth-last-child") {
        const of = / of (.+)$/.exec(x.arg ?? "");
        return add([0, 1, 0], of ? maxSpec(splitList(of[1]).map(specificity)) : ZERO);
      }
      return [0, 1, 0];
    default:
      return ZERO;
  }
}

/** The subject compound (after the last combinator), summarised for the "same element?" test. */
function subjectOf(sel) {
  const { compounds } = parseSelector(sel);
  const subject = compounds[compounds.length - 1];
  const out = { types: new Set(), classes: new Set(), notClasses: new Set(), pseudoElement: null, root: false };
  for (const x of subject) {
    if (x.kind === "type") out.types.add(x.name);
    else if (x.kind === "class") out.classes.add(x.name);
    else if (x.kind === "pseudo-element") out.pseudoElement = x.name;
    else if (x.kind === "pseudo-class" && x.name === "root") out.root = true;
    else if (x.kind === "pseudo-class" && x.name === "not") {
      // :not(.a) or :not(.a, .b) with simple class arguments excludes those classes.
      for (const arg of splitList(x.arg ?? "")) if (/^\.[\w-]+$/.test(arg)) out.notClasses.add(arg.slice(1));
    }
  }
  if (out.root) out.types.add("html");
  return out;
}

/** False only when no element can match both subjects. */
export function couldShareElement(a, b) {
  const x = subjectOf(a);
  const y = subjectOf(b);
  if ((x.pseudoElement ?? "") !== (y.pseudoElement ?? "")) return false;
  if (x.types.size && y.types.size && ![...x.types].some((t) => y.types.has(t))) return false;
  for (const c of x.classes) if (y.notClasses.has(c)) return false;
  for (const c of y.classes) if (x.notClasses.has(c)) return false;
  return true;
}

/* ---------- Conditions ---------- */

const px = (v, unit) => (unit === "rem" || unit === "em" ? v * 16 : v);

/** What a condition stack constrains: width range and the feature values it pins. */
function conditionFacts(conditions) {
  const f = { min: -Infinity, max: Infinity, features: new Map(), print: null };
  for (const c of conditions) {
    // Only conjunctions inside one @media/@supports: an "or"/comma or "not" leaves the facts open.
    if (/,|\bor\b|\bnot\b/.test(c)) continue;
    if (c.startsWith("@supports")) continue;
    for (const m of c.matchAll(/\((min|max)-width:\s*([\d.]+)(px|rem|em)\)/g)) {
      const v = px(Number(m[2]), m[3]);
      if (m[1] === "min") f.min = Math.max(f.min, v);
      else f.max = Math.min(f.max, v);
    }
    for (const m of c.matchAll(/\(width\s*(<=|>=|<|>)\s*([\d.]+)(px|rem|em)\)/g)) {
      const v = px(Number(m[2]), m[3]);
      if (m[1].startsWith("<")) f.max = Math.min(f.max, m[1] === "<" ? v - 0.01 : v);
      else f.min = Math.max(f.min, m[1] === ">" ? v + 0.01 : v);
    }
    for (const m of c.matchAll(/\((prefers-[\w-]+|forced-colors|hover|pointer|any-hover|any-pointer|display-mode):\s*([\w-]+)\)/g)) f.features.set(m[1], m[2]);
    if (/@media\s+print\b/.test(c)) f.print = true;
    else if (/@media\s+screen\b/.test(c)) f.print = false;
  }
  return f;
}

/** False only when the two condition stacks cannot hold at once. */
export function conditionsCompatible(a, b) {
  const x = conditionFacts(a);
  const y = conditionFacts(b);
  if (Math.max(x.min, y.min) > Math.min(x.max, y.max)) return false;
  for (const [k, v] of x.features) if (y.features.has(k) && y.features.get(k) !== v) return false;
  if (x.print !== null && y.print !== null && x.print !== y.print) return false;
  return true;
}

/* ---------- Properties ---------- */

/** Properties that inherit by default (the ones this app sets). */
export const INHERITED = new Set([
  "color", "cursor", "direction", "font", "font-family", "font-feature-settings", "font-kerning", "font-size", "font-size-adjust",
  "font-stretch", "font-style", "font-variant", "font-variant-numeric", "font-variation-settings", "font-weight", "font-optical-sizing",
  "hyphens", "letter-spacing", "line-height", "list-style", "list-style-image", "list-style-position", "list-style-type", "orphans",
  "overflow-wrap", "quotes", "tab-size", "text-align", "text-align-last", "text-indent", "text-justify", "text-rendering",
  "text-shadow", "text-transform", "text-wrap", "text-wrap-mode", "text-wrap-style", "visibility", "white-space", "white-space-collapse",
  "widows", "word-break", "word-spacing", "word-wrap", "caret-color", "accent-color", "color-scheme", "paint-order",
  "-webkit-font-smoothing", "-moz-osx-font-smoothing", "-webkit-text-size-adjust", "text-size-adjust", "-webkit-tap-highlight-color",
  "line-break", "text-underline-position", "text-decoration-skip-ink", "font-synthesis", "image-rendering", "pointer-events",
  "speak", "user-select", "-webkit-user-select",
]);

const SIDES = { block: ["top", "bottom"], inline: ["left", "right"], "block-start": ["top", "bottom"], "block-end": ["top", "bottom"], "inline-start": ["left", "right"], "inline-end": ["left", "right"] };
const BOXES = ["margin", "padding", "scroll-margin", "scroll-padding", "inset", "border"];

/**
 * The longhand-ish atoms a property sets, so that two properties overlap exactly when
 * their atom sets meet. Logical sides map to both physical sides (direction-agnostic),
 * shorthands to everything they reset. Unknown properties are their own atom.
 */
export function atoms(prop) {
  let p = prop.trim().toLowerCase();
  if (p.startsWith("--")) return [p];
  p = p.replace(/^-(webkit|moz|ms)-/, "");
  if (p === "all") return ["*"];
  const out = new Set([p]);
  const box = (family, sides, suffix = "") => sides.forEach((s) => out.add(`${family}-${s}${suffix}`));
  const ALL4 = ["top", "right", "bottom", "left"];
  // Box families: margin, padding, scroll-margin/padding, inset (top/left…), border (+ width/style/color).
  for (const fam of BOXES) {
    const m = new RegExp(`^${fam}(?:-(block-start|block-end|inline-start|inline-end|block|inline|top|right|bottom|left))?(?:-(width|style|color))?$`).exec(p);
    if (!m) continue;
    if (fam !== "border" && m[2]) continue;
    const sides = m[1] ? SIDES[m[1]] ?? [m[1]] : ALL4;
    const suffixes = fam === "border" ? (m[2] ? [m[2]] : ["width", "style", "color"]) : [""];
    for (const suf of suffixes) {
      if (fam === "inset") sides.forEach((s) => out.add(s));
      else box(fam, sides, suf ? `-${suf}` : "");
    }
    if (fam === "border" && !m[1] && !m[2]) ["image-source", "image-slice", "image-width", "image-outset", "image-repeat"].forEach((x) => out.add(`border-${x}`));
  }
  if (["top", "right", "bottom", "left"].includes(p)) out.add(p);
  // Every radius property, physical or logical, may set any corner (direction-agnostic).
  if (/^border(-[a-z]+)*-radius$/.test(p)) ["tl", "tr", "bl", "br"].forEach((c) => out.add(`radius-${c}`));
  const GROUPS = {
    font: ["font-style", "font-variant", "font-weight", "font-stretch", "font-size", "line-height", "font-family", "font-variant-numeric", "font-kerning", "font-size-adjust", "font-optical-sizing", "font-variation-settings", "font-feature-settings"],
    background: ["background-color", "background-image", "background-position", "background-position-x", "background-position-y", "background-size", "background-repeat", "background-attachment", "background-origin", "background-clip"],
    "background-position": ["background-position-x", "background-position-y"],
    flex: ["flex-grow", "flex-shrink", "flex-basis"],
    "flex-flow": ["flex-direction", "flex-wrap"],
    gap: ["row-gap", "column-gap"],
    "grid-gap": ["row-gap", "column-gap"],
    "place-items": ["align-items", "justify-items"],
    "place-content": ["align-content", "justify-content"],
    "place-self": ["align-self", "justify-self"],
    grid: ["grid-template-rows", "grid-template-columns", "grid-template-areas", "grid-auto-rows", "grid-auto-columns", "grid-auto-flow"],
    "grid-template": ["grid-template-rows", "grid-template-columns", "grid-template-areas"],
    "grid-area": ["grid-row-start", "grid-row-end", "grid-column-start", "grid-column-end"],
    "grid-row": ["grid-row-start", "grid-row-end"],
    "grid-column": ["grid-column-start", "grid-column-end"],
    overflow: ["overflow-x", "overflow-y", "overflow-block", "overflow-inline"],
    "overflow-x": ["overflow-inline"],
    "overflow-y": ["overflow-block"],
    outline: ["outline-color", "outline-style", "outline-width"],
    transition: ["transition-property", "transition-duration", "transition-timing-function", "transition-delay", "transition-behavior"],
    animation: ["animation-name", "animation-duration", "animation-timing-function", "animation-delay", "animation-iteration-count", "animation-direction", "animation-fill-mode", "animation-play-state", "animation-composition", "animation-timeline"],
    "list-style": ["list-style-type", "list-style-position", "list-style-image"],
    "text-decoration": ["text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness"],
    columns: ["column-width", "column-count"],
    "column-rule": ["column-rule-width", "column-rule-style", "column-rule-color"],
    mask: ["mask-image", "mask-mode", "mask-position", "mask-size", "mask-repeat", "mask-origin", "mask-clip", "mask-composite"],
    container: ["container-name", "container-type"],
    "white-space": ["white-space-collapse", "text-wrap-mode"],
    "text-wrap": ["text-wrap-mode", "text-wrap-style"],
    "word-wrap": ["overflow-wrap"],
    "overflow-wrap": ["overflow-wrap"],
    "contain-intrinsic-size": ["contain-intrinsic-width", "contain-intrinsic-height"],
    "text-emphasis": ["text-emphasis-style", "text-emphasis-color"],
    offset: ["offset-path", "offset-distance", "offset-rotate", "offset-anchor", "offset-position"],
  };
  if (GROUPS[p]) GROUPS[p].forEach((x) => out.add(x));
  if (p === "word-wrap") out.add("overflow-wrap");
  if (p === "overflow-wrap") out.add("word-wrap");
  // Logical sizes overlap both physical sizes (writing-mode agnostic).
  const size = /^(min-|max-)?(width|height|inline-size|block-size)$/.exec(p);
  if (size) ["width", "height"].forEach((d) => out.add(`${size[1] ?? ""}${d}`));
  return [...out];
}

export function propertiesOverlap(a, b) {
  const x = atoms(a);
  const y = new Set(atoms(b));
  return x.includes("*") || y.has("*") || x.some((t) => y.has(t));
}

/** Declarations as { prop, value, important }. */
export function declarationsOf(rule) {
  return rule.declarations.map((d) => {
    const at = d.indexOf(":");
    const prop = d.slice(0, at).trim();
    let value = d.slice(at + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/!\s*important\s*$/i, "").trim();
    return { prop, value, important };
  });
}

/** Custom properties a rule defines and reads through var(). */
export function customProperties(rule) {
  const decls = declarationsOf(rule);
  return {
    defines: decls.filter((d) => d.prop.startsWith("--")).map((d) => d.prop),
    reads: [...new Set(decls.flatMap((d) => [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])))],
  };
}

/** Shorthands among a rule's properties, with the longhands they set. */
function shorthandsOf(rule) {
  const out = {};
  for (const { prop } of declarationsOf(rule)) {
    if (prop.startsWith("--")) continue;
    const longs = atoms(prop).filter((a) => a !== prop.toLowerCase());
    if (longs.length) out[prop] = longs;
  }
  return out;
}

/* ---------- Pairs ---------- */

/** Why two rules' relative order can or cannot change a computed value. */
export function pairConflict(a, b) {
  const label = (r) => r.keyframes ?? null;
  // Keyframe steps only compete within keyframes of the same name; style rules never meet them.
  if (label(a) !== label(b)) return { conflict: false, reason: label(a) || label(b) ? "different @keyframes block" : "" };
  if (a.selectors[0] === "@font-face" || b.selectors[0] === "@font-face") {
    const fam = (r) => declarationsOf(r).find((d) => d.prop === "font-family")?.value;
    const same = a.selectors[0] === b.selectors[0] && fam(a) === fam(b);
    return same ? { conflict: true, reason: `two @font-face rules for ${fam(a)}` } : { conflict: false, reason: "not the same @font-face family" };
  }
  if (!conditionsCompatible(a.conditions, b.conditions)) return { conflict: false, reason: "conditions cannot hold together" };
  const da = declarationsOf(a);
  const db = declarationsOf(b);
  const overlaps = [];
  for (const x of da) for (const y of db) if (x.important === y.important && propertiesOverlap(x.prop, y.prop)) overlaps.push(x.prop === y.prop ? x.prop : `${x.prop} ~ ${y.prop}`);
  const properties = [...new Set(overlaps)];
  if (!properties.length) return { conflict: false, reason: "no overlapping property at the same importance" };
  if (a.keyframes) return { conflict: true, reason: `same @keyframes step order: ${properties.join(", ")}`, properties };
  const ties = [];
  let sharable = false;
  for (const sa of a.selectors)
    for (const sb of b.selectors) {
      if (!couldShareElement(sa, sb)) continue;
      sharable = true;
      if (cmpSpec(specificity(sa), specificity(sb)) === 0) ties.push(`${sa} ≡ ${sb}`);
    }
  if (!sharable) return { conflict: false, reason: `subjects cannot be one element (overlap ${properties.join(", ")})`, properties };
  if (!ties.length) return { conflict: false, reason: `specificity differs for every element both could match (overlap ${properties.join(", ")})`, properties };
  return { conflict: true, reason: `equal specificity on a possibly shared element: ${ties.slice(0, 3).join("; ")}${ties.length > 3 ? "; …" : ""}`, properties };
}

/* ---------- Moves ---------- */

/** Indices of `a` and `b` in a longest common subsequence of two string arrays. */
function lcs(a, b) {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

const where = (r) => `${r.file.replace(/^src\/styles\//, "")}:${r.line}`;

/** The movement manifest between two cascades (see the header). */
export function movementManifest(before, after) {
  const A = before.sheets.flatMap((s) => s.rules);
  const B = after.sheets.flatMap((s) => s.rules);
  const ka = A.map((r) => expandRule(r, { withSource: false }));
  const kb = B.map((r) => expandRule(r, { withSource: false }));
  const pairs = lcs(ka, kb);
  const toAfter = new Array(A.length).fill(-1);
  for (const [i, j] of pairs) toAfter[i] = j;
  const usedAfter = new Set(pairs.map(([, j]) => j));
  const freeAfter = new Map();
  kb.forEach((k, j) => {
    if (usedAfter.has(j)) return;
    if (!freeAfter.has(k)) freeAfter.set(k, []);
    freeAfter.get(k).push(j);
  });
  const removed = [];
  const moved = [];
  A.forEach((r, i) => {
    if (toAfter[i] >= 0) return;
    const q = freeAfter.get(ka[i]);
    if (q?.length) {
      toAfter[i] = q.shift();
      moved.push(i);
    } else removed.push(ka[i]);
  });
  const added = [...freeAfter.values()].flat().map((j) => kb[j]);

  const movedSet = new Set(moved);
  const entries = moved.map((i) => {
    const r = A[i];
    const crossed = [];
    for (let k = 0; k < A.length; k++) {
      if (k === i) continue;
      if (Math.sign(i - k) === Math.sign(toAfter[i] - toAfter[k])) continue;
      // A pair of moved rules is reported once, under the earlier one.
      if (movedSet.has(k) && k < i) continue;
      const verdict = pairConflict(r, A[k]);
      crossed.push({ index: k, at: where(A[k]), selectors: A[k].selectors.join(", "), conditions: A[k].conditions, ...verdict });
    }
    const custom = customProperties(r);
    const definedBy = Object.fromEntries(
      custom.reads.map((v) => [v, A.filter((x) => customProperties(x).defines.includes(v)).map((x) => `${where(x)} ${x.selectors.join(", ")}`.slice(0, 120))]),
    );
    const props = declarationsOf(r).map((d) => d.prop);
    return {
      index: i,
      from: { at: where(r), position: i },
      to: { at: where(B[toAfter[i]]), position: toAfter[i] },
      conditions: r.conditions,
      keyframes: r.keyframes ?? null,
      selectors: r.selectors.map((s) => ({ selector: s, specificity: s === "@font-face" || r.keyframes ? null : specificity(s) })),
      declarations: r.declarations,
      shorthands: shorthandsOf(r),
      inherited: props.filter((p) => INHERITED.has(p.toLowerCase())),
      customProperties: { ...custom, definedBy },
      crossed: crossed.length,
      overlapping: crossed.filter((c) => c.properties?.length),
      conflicts: crossed.filter((c) => c.conflict),
    };
  });
  return {
    rules: { before: A.length, after: B.length },
    pureMove: removed.length === 0 && added.length === 0,
    removed,
    added,
    moved: entries,
    safe: removed.length === 0 && added.length === 0 && entries.every((e) => e.conflicts.length === 0),
  };
}

const fmtSpec = (s) => (s ? `(${s.join(",")})` : "—");

export function manifestMarkdown(m, rev) {
  const out = [];
  out.push(`Movement manifest against \`${rev}\`: ${m.moved.length} rule(s) moved, ${m.rules.before} → ${m.rules.after} rules, ${m.pureMove ? "pure move" : "NOT a pure move"}, ${m.safe ? "every move proven" : "UNPROVEN"}.`);
  for (const r of m.removed) out.push(`- removed: ${r}`);
  for (const r of m.added) out.push(`- added: ${r}`);
  for (const e of m.moved) {
    out.push("", `### ${e.selectors.map((s) => s.selector).join(", ")}`, "");
    out.push(`- From \`${e.from.at}\` (rule #${e.from.position}) to \`${e.to.at}\` (rule #${e.to.position}).`);
    out.push(`- Conditions: ${e.keyframes ? e.keyframes + " " : ""}${e.conditions.length ? e.conditions.join(" && ") : "none"}.`);
    out.push(`- Specificity: ${e.selectors.map((s) => `\`${s.selector}\` ${fmtSpec(s.specificity)}`).join("; ")}.`);
    out.push(`- Declarations: \`${e.declarations.join("; ")}\`.`);
    const sh = Object.entries(e.shorthands);
    out.push(`- Shorthands expanded: ${sh.length ? sh.map(([p, l]) => `\`${p}\` → ${l.join(", ")}`).join("; ") : "none"}.`);
    out.push(`- Inherited properties: ${e.inherited.length ? e.inherited.join(", ") : "none"}.`);
    const cp = e.customProperties;
    out.push(`- Custom properties: defines ${cp.defines.join(", ") || "none"}; reads ${cp.reads.map((v) => `${v} (${(cp.definedBy[v] ?? []).length ? cp.definedBy[v].length + " rule(s) in app, else tokens.css/inline" : "tokens.css or inline"})`).join(", ") || "none"}.`);
    out.push(`- Crossed ${e.crossed} rule(s); ${e.overlapping.length} set an overlapping property; ${e.conflicts.length} conflict(s).`);
    for (const c of e.overlapping) out.push(`  - ${c.conflict ? "**CONFLICT**" : "ok"} \`${c.at}\` \`${c.selectors}\`${c.conditions.length ? ` under ${c.conditions.join(" && ")}` : ""}: ${c.reason}.`);
  }
  return out.join("\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rev = process.argv[2];
  if (!rev || rev.startsWith("--")) {
    console.error("usage: css-moves.mjs <git revision> [--json]");
    process.exit(2);
  }
  const m = movementManifest(loadCascade(atRevision(rev)), loadCascade());
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify(m, null, 2) + "\n");
  else console.log(manifestMarkdown(m, rev));
  process.exit(m.safe ? 0 : 1);
}
