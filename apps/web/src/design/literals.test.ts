/**
 * DESIGN.md §1 rule 1: a component never contains a raw colour, size or
 * duration. SVG geometry inside a viewBox is unitless and allowed.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("..", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });

const BANNED = [
  { name: "hex colour", re: /["'`]#[0-9a-fA-F]{3,8}\b/ },
  { name: "rgb()/hsl()", re: /\b(?:rgba?|hsla?|oklch)\(/ },
  { name: "px length", re: /\b\d+(?:\.\d+)?px\b/ },
  { name: "ms duration", re: /\b\d+(?:\.\d+)?m?s\b["'`]/ }
];

describe("components use tokens only", () => {
  for (const file of files(src)) {
    it(file.slice(src.length), () => {
      const text = readFileSync(file, "utf8");
      const hits = BANNED.flatMap(({ name, re }) =>
        text.split("\n").flatMap((line, i) => (re.test(line) ? [`${name} at line ${i + 1}: ${line.trim()}`] : []))
      );
      expect(hits).toEqual([]);
    });
  }
});
