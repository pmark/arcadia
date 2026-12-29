/**
 * A class that sets `display` (`.stack { display: flex }`) beats the
 * `hidden` attribute, so `<ol className="stack" hidden>` still shows. Hide
 * such an element by not rendering it. PR #3569's review found the Plan
 * sheet's step list staying visible under the Revise editor this way.
 * A tag whose inline style sets `display` itself is allowed.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appCss } from "../../scripts/css-sources.mjs";

const src = fileURLToPath(new URL("..", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });

// Every class a rule in app.css gives a `display` other than none.
const css = appCss();
const displayed = new Set<string>();
for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  if (!/(^|;|\s)display\s*:\s*(?!none)/.test(body)) continue;
  for (const [, name] of selectors.matchAll(/\.([A-Za-z][\w-]*)(?=[\s,{:>+~]|$)/g)) displayed.add(name);
}

describe("no hidden attribute on a class that sets display", () => {
  it("finds the display classes, stack among them", () => {
    expect(displayed.has("stack")).toBe(true);
  });
  for (const file of files(src)) {
    it(file.slice(src.length), () => {
      const text = readFileSync(file, "utf8");
      const hits = [...text.matchAll(/<[a-z][\w-]*\b[^<>]*?(?<![\w-])hidden(?:=|\s|\/?>)[^<>]*?>/g)].flatMap(([tag]) => {
        // An inline style that sets display itself (as Focus does) decides on its own.
        if (/\bdisplay\s*:/.test(tag)) return [];
        const classes = /className="([^"]*)"/.exec(tag)?.[1]?.split(/\s+/) ?? [];
        const bad = classes.filter((c) => displayed.has(c));
        return bad.length ? [`.${bad.join(", .")}: ${tag.slice(0, 120)}`] : [];
      });
      expect(hits).toEqual([]);
    });
  }
});
