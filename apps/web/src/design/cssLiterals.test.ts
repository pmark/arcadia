/**
 * DESIGN.md §1 rule 1 for the stylesheets. literals.test.ts keeps components
 * (.tsx) free of raw values and build-tokens.mjs checks the tokens' contrast;
 * this keeps the stylesheets from gaining new raw values. The ones already
 * there are inventoried, scoped to file, conditions, selector list and
 * property, in docs/design/operator-css/literal-exceptions.json
 * (scripts/css-literals.mjs). It also pins which custom properties are
 * supplied at run time rather than by a sheet, so nothing assumes a value
 * (a brand colour, say) that only a component knows.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brandStyle } from "./brand.ts";
import { inventory } from "../../scripts/css-inventory.mjs";
import { compareLiterals, findLiterals, literalsInValue, loadLiteralCascade, readExceptions } from "../../scripts/css-literals.mjs";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");

describe("raw values in the stylesheets", () => {
  it("reads hex, colour functions, px, pt, rem, em and times; allows 0, ±1px hairlines and relative units", () => {
    expect(literalsInValue(" 0 1px 2px rgb(0 0 0 / 0.15), #fff")).toEqual(["2px", "rgb(0 0 0 / 0.15)", "#fff"]);
    expect(literalsInValue(" -4px calc(var(--space-2) + 0.5rem) 1.25em")).toEqual(["-4px", "0.5rem", "1.25em"]);
    expect(literalsInValue(" opacity 200ms, transform .3s")).toEqual(["200ms", ".3s"]);
    expect(literalsInValue(' 0 -1px 0px 50% 1fr 100dvh 60ch 2lh 45deg 1.4 "12px" url(#a1b2c3)')).toEqual([]);
    expect(literalsInValue(" var(--space-2-5) var(--motion-duration-settle)")).toEqual([]);
  });

  it("adds no literal beyond the inventoried exceptions, and lists none that are gone", () => {
    const { fresh, stale } = compareLiterals(findLiterals(), readExceptions());
    expect(fresh, "use a token (DESIGN.md §1 rule 1); an exception needs a reason in the PR").toEqual([]);
    expect(stale, "run node apps/web/scripts/css-literals.mjs --prune").toEqual([]);
  });

  it("scopes each exception to its file, conditions, selector and property", () => {
    const exceptions = readExceptions();
    const [file, rules] = Object.entries(exceptions).find(([f]) => !f.startsWith("$"))! as [string, Record<string, string[]>];
    const [key, lits] = Object.entries(rules)[0];
    const at = (f: string, k: string) => ({ [f]: { [k]: lits } });
    // The same literal in another rule, under another condition or in another file is new.
    expect(compareLiterals(at(file, key.replace(/› [^›]+ ›/, "› .some-other-rule ›")), exceptions).fresh).toHaveLength(lits.length);
    expect(compareLiterals(at(file, `@media (max-width: 700px) && ${key}`), exceptions).fresh).toHaveLength(lits.length);
    expect(compareLiterals(at("src/styles/app/999-new.css", key), exceptions).fresh).toHaveLength(lits.length);
    // A second copy in the same declaration is new as well.
    expect(compareLiterals({ ...exceptions, [file]: { ...rules, [key]: [...lits, lits[0]] } }, exceptions).fresh).toHaveLength(1);
  });

  it("checks the cascade and the card stylesheet, excluding generated tokens and font faces", () => {
    const sheets = loadLiteralCascade().sheets.filter((s) => s.rules.length).map((s) => s.file);
    const found = Object.keys(findLiterals());
    for (const f of found) expect(sheets).toContain(f);
    expect(found).toContain("src/styles/vision.css");
    expect(found).toContain("src/styles/card-pattern.css");
    expect(found).not.toContain("src/styles/tokens.css");
  });
});

describe("custom properties supplied at run time", () => {
  // Read by a sheet, defined by none: each has to be set by the component named here.
  const SUPPLIED: Record<string, string> = {
    "--clamp-lines": "src/components/Clamp.tsx",
    "--cols": "src/views/Ambient.tsx",
    "--swatch": "src/views/Settings.tsx",
    ...Object.fromEntries(["--l-paper", "--l-accent", "--l-tile", "--l-tile-ink", "--l-drawn", "--l-drawn-ink"].map((p) => [p, "src/views/LabSite.tsx"])),
  };
  const inv = inventory();
  const brandVars = inv.customProperties.readButNotDefined.filter((p) => p.startsWith("--scope-"));

  it("names a supplier for every property no sheet defines", () => {
    expect(inv.customProperties.readButNotDefined.filter((p) => !p.startsWith("--scope-"))).toEqual(Object.keys(SUPPLIED).sort());
    for (const [prop, file] of Object.entries(SUPPLIED)) expect(read(file), `${file} sets ${prop}`).toContain(`"${prop}"`);
  });

  it("reads the brand only as brand.ts supplies it: names brandStyle writes, under [data-branded]", () => {
    // A Project's accent is the operator's choice, so no sheet may define it or rely on a fixed value;
    // brandStyle sets these inline on the Scope element, which also carries data-branded.
    expect(brandVars.length).toBeGreaterThan(0);
    const written = Object.keys(brandStyle({ accent: "#336699", tintAlpha: 0.08 } as never)!);
    for (const p of brandVars) expect(written, p).toContain(p);
    expect(read("src/components/Scope.tsx")).toMatch(/data-branded=\{brand \? "" : undefined\} style=\{brandStyle\(brand\)\}/);
    const readers = inv.expanded.filter((l) => /var\(--scope-/.test(l.split(" | ")[3]));
    expect(readers.length).toBeGreaterThan(0);
    for (const l of readers) for (const sel of l.split(" | ")[2].split(", ")) expect(sel, l).toMatch(/\[data-branded\]$/);
  });
});
