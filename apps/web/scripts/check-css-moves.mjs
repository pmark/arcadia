#!/usr/bin/env node
/**
 * Computed-style proof for a CSS move (docs/design/operator-css/baseline.md, rubric 1–5).
 * Run from the repo root after css-moves.mjs reports every move proven:
 *
 *   node apps/web/scripts/check-css-moves.mjs <rev>            synthetic elements only
 *   node apps/web/scripts/check-css-moves.mjs <rev> --app      also the built app (pnpm --filter arcadia-web build first)
 *
 * It loads the whole cascade twice in Chromium, as it stands at <rev> and in the
 * working tree (fonts → tokens → app parts → vision, each sheet inlined the way Vite
 * does), and compares every computed property of the affected elements:
 *
 *   - synthetic: for each moved rule, an element built to match each of its
 *     selectors, and for each crossed rule that sets an overlapping property, one
 *     element built to match both (its subject merged with the moved rule's). Elements
 *     the builder cannot make match (a :hover, an impossible pair) are counted, not
 *     hidden;
 *   - --app: every element on the fixture pages that matches a moved selector
 *     (?source=fixtures, served from apps/web/dist through request routing).
 *
 * Each runs at 390×844 and 1280×780, light and dark, and with reduced motion, so
 * width, scheme and motion conditions take both sides. Exit 1 on any difference.
 */
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { atRevision } from "./css-inventory.mjs";
import { loadCascade } from "./css-inventory.mjs";
import { movementManifest, parseSelector } from "./css-moves.mjs";
import { effectiveText, entryPoints, workingTree } from "./css-sources.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const DIST = process.env.DIST ?? join(here, "..", "dist");
const CONTEXTS = [
  { width: 390, height: 844, colorScheme: "light", reducedMotion: "no-preference" },
  { width: 390, height: 844, colorScheme: "dark", reducedMotion: "no-preference" },
  { width: 1280, height: 780, colorScheme: "light", reducedMotion: "no-preference" },
  { width: 1280, height: 780, colorScheme: "dark", reducedMotion: "reduce" },
];
const PAGES = ["#/", "#/brief", "#/projects", "#/p/ppn", "#/p/arcadia", "#/board/PPN-2", "#/pair", "#/settings", "#/p/ppn/task/talk-typo", "#/p/ppn/task/talk-typo/session", "#/library", "#/activity"];

/** The whole cascade as one stylesheet text, at a revision's reader. */
export function cascadeText(read) {
  return entryPoints(read).map((f) => effectiveText(f, { read })).join("\n");
}

/** A selector split into compounds a builder can make: { tag, classes, attrs, has, pseudoElement, root }. */
export function buildSpec(sel) {
  const { compounds, combinators } = parseSelector(sel);
  return {
    combinators,
    compounds: compounds.map((c) => {
      const out = { tag: null, classes: [], attrs: [], has: [], pseudoElement: null, root: false };
      for (const x of c) {
        if (x.kind === "type") out.tag = x.name;
        else if (x.kind === "class") out.classes.push(x.name);
        else if (x.kind === "id") out.attrs.push(["id", x.name]);
        else if (x.kind === "attr") out.attrs.push([x.name, x.value ?? ""]);
        else if (x.kind === "pseudo-element") out.pseudoElement = x.name;
        else if (x.kind === "pseudo-class" && x.name === "root") out.root = true;
        else if (x.kind === "pseudo-class" && x.name === "has" && x.arg && !/^\s*[>+~]/.test(x.arg)) {
          try {
            out.has.push(buildSpec(x.arg.split(",")[0].trim()));
          } catch {
            /* an argument the builder can't read stays unbuilt; the match check reports it */
          }
        }
      }
      if (out.tag === "html") out.root = true;
      return out;
    }),
  };
}

const mergeCompound = (a, b) => {
  if (a.tag && b.tag && a.tag !== b.tag) return null;
  if ((a.pseudoElement ?? "") !== (b.pseudoElement ?? "")) return null;
  return { tag: a.tag ?? b.tag, classes: [...new Set([...a.classes, ...b.classes])], attrs: [...a.attrs, ...b.attrs], has: [...a.has, ...b.has], pseudoElement: a.pseudoElement, root: a.root || b.root };
};

/** One spec matching both selectors where it can: aligned from the subject outwards, compounds merged. */
export function mergeSpecs(a, b) {
  const ca = [...a.compounds].reverse();
  const cb = [...b.compounds].reverse();
  const ka = [...a.combinators].reverse();
  const kb = [...b.combinators].reverse();
  const compounds = [];
  const combinators = [];
  for (let k = 0; k < Math.max(ca.length, cb.length); k++) {
    const x = ca[k];
    const y = cb[k];
    const m = x && y ? mergeCompound(x, y) : x ?? y;
    if (!m) return null;
    compounds.push(m);
    if (k > 0) {
      const p = ka[k - 1];
      const q = kb[k - 1];
      const comb = p && q ? (p === q ? p : (p === " " && q === ">") || (p === ">" && q === " ") ? ">" : null) : p ?? q;
      if (!comb) return null;
      combinators.push(comb);
    }
  }
  return { compounds: compounds.reverse(), combinators: combinators.reverse() };
}

/** In the page: build a spec under #fixture (or on html/body), return the subject and its pseudo-element. */
function pageProbe({ specs, css, flushRoot }) {
  const style = document.getElementById("cmp") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "cmp" }));
  for (const s of document.styleSheets) if (s.ownerNode !== style) s.disabled = true;
  const host = document.getElementById("fixture") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "fixture" }));
  const apply = (el, c) => {
    for (const cl of c.classes) el.classList.add(cl);
    for (const [k, v] of c.attrs) el.setAttribute(k, v);
    for (const h of c.has) build(h, el);
  };
  const make = (c) => {
    const tag = c.tag && c.tag !== "*" ? c.tag : "div";
    const el = document.createElement(tag);
    apply(el, c);
    return el;
  };
  function build(spec, parent) {
    let at = parent;
    let subject = null;
    spec.compounds.forEach((c, k) => {
      let el;
      if (c.root || c.tag === "html") {
        el = document.documentElement;
        apply(el, c);
      } else if (c.tag === "body") {
        el = document.body;
        apply(el, c);
      } else {
        el = make(c);
        const comb = spec.combinators[k - 1];
        if ((comb === "+" || comb === "~") && subject) subject.parentElement.appendChild(el);
        else (subject && subject !== document.documentElement && subject !== document.body ? subject : at).appendChild(el);
      }
      subject = el;
      if (el === document.documentElement || el === document.body) at = host;
    });
    return subject;
  }
  const once = (el, pe) => {
    const cs = getComputedStyle(el, pe ? `::${pe}` : null);
    void cs.color; // style the tree now, so the swap's transitions exist before they are settled
    for (const a of document.getAnimations()) a.finish();
    const out = {};
    for (let k = 0; k < cs.length; k++) out[cs[k]] = cs.getPropertyValue(cs[k]);
    return JSON.stringify(out);
  };
  // A swap of the whole stylesheet can start transitions, and Chromium's first read after a swap can lag:
  // read until two reads agree (at most five), so each value is the one the CSS settles on.
  const read = (el, pe) => {
    let prev = once(el, pe);
    for (let k = 0; k < 4; k++) {
      const next = once(el, pe);
      if (next === prev) break;
      prev = next;
    }
    return JSON.parse(prev);
  };
  // Parse each stylesheet once before any read: the first read after a page's first parse can miss the sheet.
  for (const text of [...css, ...css]) {
    style.textContent = text;
    void getComputedStyle(document.documentElement).fontSize;
  }
  const results = [];
  for (const { spec, selectors } of specs) {
    // Reset the fixture and whatever a previous spec put on html and body.
    host.replaceChildren();
    for (const el of [document.documentElement, document.body]) {
      for (const a of [...el.attributes]) if (!flushRoot.keep.includes(a.name)) el.removeAttribute(a.name);
      el.className = "";
    }
    document.body.appendChild(host);
    const el = build(spec, host);
    const plain = selectors.map((s) => s.replace(/::?(before|after|placeholder|marker|first-line|first-letter|selection|backdrop|-webkit-[\w-]+)\b/g, ""));
    const matched = plain.map((s) => {
      try {
        return el.matches(s);
      } catch {
        return false;
      }
    });
    if (!matched.every(Boolean)) {
      results.push({ matched: false });
      continue;
    }
    const pe = spec.compounds.at(-1).pseudoElement;
    // Read before, after, before, after: a value that changes between two reads of the same CSS is unstable, not a move.
    // One discarded read first: a form control's first style read can still report its initial line-height.
    style.textContent = css[0];
    read(el, pe);
    const snaps = [...css, ...css].map((text) => {
      style.textContent = text;
      return read(el, pe);
    });
    results.push({ matched: true, snaps });
  }
  return results;
}

/** Properties that differ between the before and after reads, ignoring any that differ between two reads of the same CSS. */
export function diffSnaps([a, b, a2 = a, b2 = b]) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k]) continue;
    out.push(a[k] === a2[k] && b[k] === b2[k] ? `${k}: ${a[k]} → ${b[k]}` : `${k} unstable (${a[k]}, ${b[k]}, ${a2[k]}, ${b2[k]})`);
  }
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rev = process.argv[2];
  if (!rev || rev.startsWith("--")) {
    console.error("usage: check-css-moves.mjs <git revision> [--app]");
    process.exit(2);
  }
  const before = atRevision(rev);
  const manifest = movementManifest(loadCascade(before), loadCascade());
  if (!manifest.pureMove) {
    console.error("not a pure move: run css-moves.mjs first");
    process.exit(1);
  }
  const css = [cascadeText(before), cascadeText(workingTree)];
  // Fixtures: each moved selector alone, then each moved selector with each overlapping crossed selector.
  const jobs = [];
  for (const m of manifest.moved) {
    if (m.keyframes) continue;
    for (const { selector } of m.selectors) {
      jobs.push({ rule: m.from.at, kind: "own", selectors: [selector], spec: buildSpec(selector) });
      for (const c of m.overlapping) {
        for (const t of c.selectors.split(/,(?![^(]*\))/).map((s) => s.trim())) {
          let spec;
          try {
            spec = mergeSpecs(buildSpec(selector), buildSpec(t));
          } catch {
            spec = null;
          }
          jobs.push({ rule: m.from.at, kind: "pair", with: `${c.at} ${t}`, selectors: [selector, t], spec });
        }
      }
    }
  }
  const browser = await chromium.launch();
  let differences = 0;
  const tally = new Map();
  for (const ctx of CONTEXTS) {
    const context = await browser.newContext({ viewport: { width: ctx.width, height: ctx.height }, colorScheme: ctx.colorScheme, reducedMotion: ctx.reducedMotion, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.setContent("<!doctype html><html lang=en><head></head><body></body></html>");
    const buildable = jobs.filter((j) => j.spec);
    const results = await page.evaluate(pageProbe, { specs: buildable.map((j) => ({ spec: j.spec, selectors: j.selectors })), css, flushRoot: { keep: ["lang"] } });
    buildable.forEach((j, k) => {
      const t = tally.get(j.rule) ?? { own: 0, pairs: 0, pairsBuilt: 0, unmatched: [], app: 0 };
      tally.set(j.rule, t);
      const r = results[k];
      if (!r.matched) {
        if (ctx === CONTEXTS[0]) t.unmatched.push(j.kind === "own" ? j.selectors[0] : j.with);
        return;
      }
      if (j.kind === "own") t.own++;
      else t.pairsBuilt++;
      const d = diffSnaps(r.snaps);
      if (d.length) {
        differences++;
        console.log(`  DIFF ${j.rule} ${j.selectors.join(" + ")} at ${ctx.width} ${ctx.colorScheme} ${ctx.reducedMotion}: ${d.slice(0, 4).join("; ")}`);
      }
    });
    for (const j of jobs.filter((x) => x.kind === "pair")) if (ctx === CONTEXTS[0]) (tally.get(j.rule) ?? tally.set(j.rule, { own: 0, pairs: 0, pairsBuilt: 0, unmatched: [], app: 0 }).get(j.rule)).pairs++;
    for (const j of jobs.filter((x) => !x.spec)) if (ctx === CONTEXTS[0]) tally.get(j.rule)?.unmatched.push(j.with ?? j.selectors[0]);
    await context.close();

    if (process.argv.includes("--app")) {
      const selectors = manifest.moved.flatMap((m) => m.selectors.map((s) => ({ rule: m.from.at, sel: s.selector.replace(/::?(before|after|placeholder|marker)\b/g, ""), pe: /::?(before|after|placeholder|marker)\b/.exec(s.selector)?.[1] ?? null })));
      for (const hash of PAGES) {
        const context = await browser.newContext({ viewport: { width: ctx.width, height: ctx.height }, colorScheme: ctx.colorScheme, reducedMotion: ctx.reducedMotion, deviceScaleFactor: 1 });
        const page = await context.newPage();
        await page.route("http://app.test/**", async (route) => {
          const path = new URL(route.request().url()).pathname;
          const file = path === "/" ? "/index.html" : path;
          try {
            const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json" };
            await route.fulfill({ body: await readFile(join(DIST, file)), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
          } catch {
            await route.fulfill({ status: 404, body: "" });
          }
        });
        await page.goto(`http://app.test/?source=fixtures&world=0${hash}`);
        await page.waitForTimeout(1600);
        const found = await page.evaluate(
          ({ selectors, css }) => {
            const style = document.head.appendChild(Object.assign(document.createElement("style"), { id: "cmp" }));
            for (const s of document.styleSheets) if (s.ownerNode !== style) s.disabled = true;
            const els = selectors.flatMap(({ rule, sel, pe }) => [...document.querySelectorAll(sel)].map((el) => ({ rule, sel, pe, el })));
            const read = ({ el, pe }) => {
              const cs = getComputedStyle(el, pe ? `::${pe}` : null);
              void cs.color;
              for (const a of document.getAnimations()) a.finish();
              const o = {};
              for (let k = 0; k < cs.length; k++) o[cs[k]] = cs.getPropertyValue(cs[k]);
              return o;
            };
            const snaps = [...css, ...css].map((t) => ((style.textContent = t), els.map(read)));
            return els.map((e, k) => ({ rule: e.rule, sel: e.sel, snaps: snaps.map((s) => s[k]) }));
          },
          { selectors, css },
        );
        for (const f of found) {
          const t = tally.get(f.rule);
          if (t) t.app++;
          const d = diffSnaps(f.snaps);
          if (d.length) {
            differences++;
            console.log(`  DIFF app ${hash} ${f.sel} at ${ctx.width} ${ctx.colorScheme}: ${d.slice(0, 4).join("; ")}`);
          }
        }
        await context.close();
      }
    }
  }
  await browser.close();
  for (const [rule, t] of tally) {
    console.log(`${rule}: own selector matched ${t.own} time(s) over ${CONTEXTS.length} contexts; ${t.pairsBuilt} shared-element pair checks of ${t.pairs * CONTEXTS.length}${process.argv.includes("--app") ? `; ${t.app} app element reads` : ""}`);
    if (t.unmatched.length) console.log(`  not built (counted, not hidden): ${[...new Set(t.unmatched)].join(" | ")}`);
  }
  console.log(differences ? `${differences} computed-style difference(s)` : "no computed-style difference in any affected element");
  process.exit(differences ? 1 : 0);
}
