/**
 * The CSS inventory (docs/design/operator-css/README.md) reads the stylesheets
 * the way the browser applies them, and the ownership map records every
 * condition the stylesheets use.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expandRule, inventory, parseCss } from "./css-inventory.mjs";

const readme = readFileSync(new URL("../../../docs/design/operator-css/README.md", import.meta.url), "utf8");

describe("parseCss", () => {
  it("expands each rule with its conditions, in source order, ignoring comments and braces in strings", () => {
    const css = [
      "/* ---------- Base ---------- */",
      ".a, .b:not(.c) { color: red; content: \"}{;\" }",
      "@media (max-width: 700px) {",
      "  @media (prefers-reduced-motion: reduce) { .a { animation: none } }",
      "  .b { margin: 0 }",
      "}",
      "@keyframes spin { from { opacity: 0 } to { opacity: 1 } }",
    ].join("\n");
    const sheet = parseCss(css, "x.css");
    expect(sheet.sections).toEqual([{ title: "Base", line: 1 }]);
    expect(sheet.rules.map((r) => expandRule(r))).toEqual([
      'x.css:2 | - | .a, .b:not(.c) | color: red; content: "}{;"',
      "x.css:4 | @media (max-width: 700px) && @media (prefers-reduced-motion: reduce) | .a | animation: none",
      "x.css:5 | @media (max-width: 700px) | .b | margin: 0",
      "x.css:7 | @keyframes spin | from | opacity: 0",
      "x.css:7 | @keyframes spin | to | opacity: 1",
    ]);
  });

  it("refuses CSS it does not model rather than guess", () => {
    expect(() => parseCss("@layer base { .a { color: red } }", "x.css")).toThrow(/unsupported at-rule @layer/);
    expect(() => parseCss(".a { .b { color: red } }", "x.css")).toThrow(/nesting/);
    expect(() => parseCss(".a { color: red", "x.css")).toThrow(/unclosed/);
  });
});

describe("the operator app's cascade", () => {
  const inv = inventory();

  it("follows main.tsx's imports: app.css (with fonts and tokens first), then vision.css", () => {
    expect(inv.entry).toEqual(["src/styles/app.css", "src/styles/vision.css"]);
    expect(inv.order).toEqual(["src/styles/fonts.css", "src/styles/tokens.css", "src/styles/app.css", "src/styles/vision.css"]);
  });

  it("keeps every declaration: the expanded sequence holds as many as the source has", () => {
    // A rough independent count: every ';' or last declaration before '}' outside comments and strings.
    for (const file of inv.order) {
      const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/"[^"]*"|'[^']*'/g, '""');
      const blocks = [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
      const decls = blocks.reduce((n, b) => n + b.split(";").filter((d) => d.trim()).length, 0);
      const counted = inv.expanded.filter((l) => l.startsWith(`${file}:`)).reduce((n, l) => n + l.split(" | ")[3].split("; ").filter(Boolean).length, 0);
      expect(counted, file).toBe(decls);
    }
  });

  it("is deterministic", () => {
    expect(inventory().fingerprints).toEqual(inv.fingerprints);
  });

  it("finds the breakpoints and preference conditions the plan names", () => {
    const conditions = inv.conditions.map((c) => c.condition);
    for (const c of [
      "@media (max-width: 1199px)",
      "@media (max-width: 900px)",
      "@media (min-width: 901px)",
      "@media (max-width: 859px)",
      "@media (max-width: 700px)",
      "@media (max-width: 370px)",
      "@media (max-width: 40rem)",
      "@media (max-width: 48rem)",
      "@media (prefers-color-scheme: dark)",
      "@media print",
      "@media (prefers-reduced-motion: reduce)",
      "@media (prefers-reduced-transparency: reduce)",
    ]) {
      expect(conditions).toContain(c);
    }
  });

  it("the ownership map records every condition the stylesheets use", () => {
    const missing = inv.conditions.map((c) => c.condition.replace(/^@media /, "")).filter((c) => !readme.includes(c));
    expect(missing, "add each new condition to docs/design/operator-css/README.md's Conditions table").toEqual([]);
  });
});
