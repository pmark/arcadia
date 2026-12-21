/**
 * The CSS inventory (docs/design/operator-css/README.md) reads the stylesheets
 * the way the browser applies them, and the ownership map records every
 * condition the stylesheets use.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareCascades, expandRule, inventory, loadCascade, parseCss } from "./css-inventory.mjs";
import { appCss, cascadeOrder, effectiveText, importsIn } from "./css-sources.mjs";

/** An in-memory tree of sheets, keyed by path relative to apps/web. */
const tree = (files: Record<string, string>) => (rel: string) => files[rel] ?? null;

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

  it("follows main.tsx's imports: app.css (fonts, tokens, then its parts in order), then vision.css", () => {
    expect(inv.entry).toEqual(["src/styles/app.css", "src/styles/vision.css"]);
    const parts = importsIn(readFileSync(new URL("../src/styles/app.css", import.meta.url), "utf8")).map((i) => i.href);
    expect(parts.slice(0, 2)).toEqual(["./fonts.css", "./tokens.css"]);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts.slice(2)) expect(p).toMatch(/^\.\/app\/\d{3}-[a-z0-9-]+\.css$/);
    // The numbers only help a reader: the import list is the order, and it must not contradict them.
    expect(parts.slice(2)).toEqual([...parts.slice(2)].sort());
    expect(inv.order).toEqual([
      "src/styles/fonts.css",
      "src/styles/tokens.css",
      ...parts.slice(2).map((p) => `src/styles/${p.slice(2)}`),
      "src/styles/app.css",
      "src/styles/vision.css",
    ]);
  });

  it("imports every part under styles/app, and no part imports another", () => {
    const onDisk = readdirSync(new URL("../src/styles/app", import.meta.url)).filter((f) => f.endsWith(".css")).map((f) => `src/styles/app/${f}`).sort();
    expect(inv.order.filter((f) => f.startsWith("src/styles/app/")).sort(), "a part on disk that app.css does not import is silently dropped").toEqual(onDisk);
    for (const s of loadCascade().sheets) if (s.file.startsWith("src/styles/app/")) expect(s.imports, s.file).toEqual([]);
  });

  it("app.css holds no rules of its own: only its header and the ordered imports", () => {
    const own = loadCascade().sheets.find((s) => s.file === "src/styles/app.css")!;
    expect(own.rules).toEqual([]);
    expect(own.atRules).toEqual([]);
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

// main.tsx's side-effect import of app.css, built so the repository's preservation
// self-check (which scans source text for relative imports) does not read this fixture as one.
const MAIN_TSX = `import ${JSON.stringify("./styles/app.css")};`;

describe("the import graph", () => {
  it("puts each sheet after the sheets it imports, resolving paths from the importing file", () => {
    const read = tree({
      "src/main.tsx": MAIN_TSX,
      "src/styles/app.css": '/* @import "./ignored.css"; */\n@import "./tokens.css";\n@import "./app/a.css";\n@import "./app/b.css";\n',
      "src/styles/tokens.css": ":root { --x: 1 }\n",
      "src/styles/app/a.css": ".a { color: red }\n",
      "src/styles/app/b.css": ".b { color: blue }\n",
    });
    expect(cascadeOrder(["src/styles/app.css"], read).map((s) => s.file)).toEqual(["src/styles/tokens.css", "src/styles/app/a.css", "src/styles/app/b.css", "src/styles/app.css"]);
    expect(effectiveText("src/styles/app.css", { read, skip: ["src/styles/tokens.css"] })).toBe('/* @import "./ignored.css"; */\n\n.a { color: red }\n\n.b { color: blue }\n\n');
  });

  it("refuses a missing import, a cycle and a sheet imported twice", () => {
    expect(() => cascadeOrder(["src/styles/app.css"], tree({ "src/styles/app.css": '@import "./app/gone.css";' }))).toThrow(/missing CSS import: src\/styles\/app.css:1 imports src\/styles\/app\/gone.css/);
    expect(() =>
      cascadeOrder(["src/styles/app.css"], tree({ "src/styles/app.css": '@import "./app/a.css";', "src/styles/app/a.css": '@import "../app.css";' })),
    ).toThrow(/CSS import cycle: src\/styles\/app.css → src\/styles\/app\/a.css → src\/styles\/app.css/);
    expect(() =>
      cascadeOrder(["src/styles/app.css"], tree({ "src/styles/app.css": '@import "./a.css";\n@import "./b.css";', "src/styles/a.css": '@import "./b.css";', "src/styles/b.css": "" })),
    ).toThrow(/imported twice/);
    expect(() => cascadeOrder(["src/styles/app.css"], tree({ "src/styles/app.css": '@import "https://example.com/x.css";' }))).toThrow(/remote @import/);
  });

  it("a missing part fails the real inventory too", () => {
    const real = (rel: string) => {
      try {
        return readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
      } catch {
        return null;
      }
    };
    const without = (rel: string) => (rel === "src/styles/app/380-room.css" ? null : real(rel));
    expect(() => loadCascade(without)).toThrow(/missing CSS import: src\/styles\/app.css:\d+ imports src\/styles\/app\/380-room.css/);
  });

  it("appCss() is the former single app.css: the parts' text in import order, without fonts and tokens", () => {
    const css = appCss();
    expect(css).not.toContain("@import");
    expect(css).not.toContain("@font-face");
    expect(css).not.toMatch(/--color-surface-canvas:/); // tokens.css's definitions stay in tokens.css
    const banners = [...css.matchAll(/\/\* -{10} (.+?) -{10} \*\//g)].map((m) => m[1]);
    expect(banners[0]).toMatch(/^Scope/);
    expect(banners.at(-1)).toMatch(/^Threads one turn handed work out to/);
    expect(css.indexOf("---------- The room (views/Room.tsx)")).toBeLessThan(css.indexOf("---------- A thread (views/ThreadView.tsx)"));
  });
});

describe("comparing cascades (the normalized expanded sequence)", () => {
  const cascade = (files: Record<string, string>) => loadCascade(tree({ "src/main.tsx": MAIN_TSX, ...files }));
  const single = cascade({ "src/styles/app.css": ".a { color: red }\n@media (max-width: 700px) { .b { margin: 0 } }\n.c { padding: 1px }\n" });

  it("calls a pure move into ordered parts equal, wherever the rules now live", () => {
    const split = cascade({
      "src/styles/app.css": '@import "./app/1.css";\n@import "./app/2.css";\n',
      "src/styles/app/1.css": "/* moved */\n.a {\n  color: red;\n}\n",
      "src/styles/app/2.css": "@media (max-width: 700px) {\n  .b { margin: 0 }\n}\n.c { padding: 1px }\n",
    });
    expect(compareCascades(single, split)).toEqual({ equal: true, rules: { before: 3, after: 3 }, diffs: [] });
  });

  it("catches a reorder, a lost condition and a changed declaration", () => {
    const reordered = cascade({ "src/styles/app.css": '@import "./app/2.css";\n@import "./app/1.css";\n', "src/styles/app/1.css": ".a { color: red }\n", "src/styles/app/2.css": "@media (max-width: 700px) { .b { margin: 0 } }\n.c { padding: 1px }\n" });
    expect(compareCascades(single, reordered).equal).toBe(false);
    const unconditioned = cascade({ "src/styles/app.css": ".a { color: red }\n.b { margin: 0 }\n.c { padding: 1px }\n" });
    expect(compareCascades(single, unconditioned).diffs).toEqual([{ index: 1, before: "@media (max-width: 700px) | .b | margin: 0", after: "- | .b | margin: 0" }]);
    const changed = cascade({ "src/styles/app.css": ".a { color: red }\n@media (max-width: 700px) { .b { margin: 0 } }\n.c { padding: 2px }\n" });
    expect(compareCascades(single, changed).diffs.map((d) => d.index)).toEqual([2]);
  });
});
