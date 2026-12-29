/**
 * The operator app's stylesheets as the browser gets them (docs/design/operator-css/README.md).
 *
 * main.tsx imports app.css, then vision.css. app.css imports fonts.css, tokens.css and
 * then its parts under ./app/, in order, and Vite inlines each @import where it stands.
 * This module walks that graph the same way, and refuses an import that names a missing
 * file, an import cycle, or a sheet imported twice, rather than guess an order.
 *
 * Tests that used to read app.css as text read `appCss()` instead: app.css with each
 * part inlined at its @import, which is the text the single app.css held. fonts.css and
 * tokens.css stay out of it, as they were before (tests read tokens.css on its own).
 *
 * No dependencies, so plain `node` scripts and Vitest share it.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const web = join(here, "..");
export const stylesDir = join(web, "src/styles");

/** Read a path relative to apps/web from the working tree; null when it does not exist. */
export const workingTree = (rel) => {
  const p = join(web, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
};

/** Every `@import "x";` statement outside comments, with its offset, length and line. */
export function importsIn(text) {
  const out = [];
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  for (const m of plain.matchAll(/@import\s+(?:url\()?\s*["']([^"']+)["']\s*\)?[^;]*;/g)) {
    out.push({ href: m[1], index: m.index, length: m[0].length, line: plain.slice(0, m.index).split("\n").length });
  }
  return out;
}

/** The CSS files main.tsx imports, in order, as paths relative to apps/web. */
export function entryPoints(read = workingTree) {
  const main = read("src/main.tsx");
  if (main == null) throw new Error("src/main.tsx not found");
  return [...main.matchAll(/^import\s+["']\.\/(styles\/[^"']+\.css)["']/gm)].map((m) => `src/${m[1]}`);
}

/**
 * The stylesheets in cascade order, each after the sheets it imports.
 * Paths are relative to apps/web (src/styles/app/010-scope.css).
 * Throws on a missing import, a cycle or a sheet imported twice.
 */
export function cascadeOrder(entries = entryPoints(), read = workingTree) {
  const order = [];
  const done = new Set();
  const visit = (file, trail, from) => {
    if (trail.includes(file)) throw new Error(`CSS import cycle: ${[...trail, file].join(" → ")}`);
    if (done.has(file)) throw new Error(`${file} is imported twice (again from ${from}); the cascade order would be ambiguous`);
    const text = read(file);
    if (text == null) throw new Error(`missing CSS import: ${from} imports ${file}, which does not exist`);
    for (const imp of importsIn(text)) {
      if (/^[a-z]+:|^\/\//i.test(imp.href)) throw new Error(`${file}:${imp.line}: remote @import ${imp.href} is not allowed`);
      visit(normalize(join(dirname(file), imp.href)), [...trail, file], `${file}:${imp.line}`);
    }
    done.add(file);
    order.push({ file, text });
  };
  for (const e of entries) visit(e, [], "src/main.tsx");
  return order;
}

/**
 * One sheet's effective text: each @import replaced by the imported sheet's own
 * effective text, as Vite inlines it. Sheets named in `skip` (paths relative to
 * apps/web) are left out, their @import dropped.
 */
export function effectiveText(file, { skip = [], read = workingTree } = {}) {
  cascadeOrder([file], read); // refuse missing imports, cycles and repeats first
  const inline = (f) => {
    const text = read(f);
    let out = "";
    let at = 0;
    for (const imp of importsIn(text)) {
      const target = normalize(join(dirname(f), imp.href));
      out += text.slice(at, imp.index) + (skip.includes(target) ? "" : inline(target));
      at = imp.index + imp.length;
    }
    return out + text.slice(at);
  };
  return inline(file);
}

/** app.css as the single file it used to be: its parts inlined in order, without fonts.css and tokens.css. */
export function appCss(read = workingTree) {
  return effectiveText("src/styles/app.css", { skip: ["src/styles/fonts.css", "src/styles/tokens.css"], read });
}
