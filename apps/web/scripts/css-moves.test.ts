/**
 * The movement manifest (css-moves.mjs) proves a CSS move safe only when no rule it
 * crosses could compete with it on one element: same importance, an overlapping
 * property (shorthands and logical sides expanded), equal specificity and conditions
 * that can hold together. Anything else is a conflict, and the fragment stays put.
 */
import { describe, expect, it } from "vitest";
import { loadCascade } from "./css-inventory.mjs";
import { atoms, conditionsCompatible, couldShareElement, movementManifest, propertiesOverlap, specificity } from "./css-moves.mjs";

const tree = (files: Record<string, string>) => (rel: string) => files[rel] ?? null;
// Build the fixture import at runtime so the preservation check only sees real imports.
const main = `import ${JSON.stringify("./styles/app.css")};\n`;
/** A cascade from one app.css text. */
const cascade = (css: string) => loadCascade(tree({ "src/main.tsx": main, "src/styles/app.css": css }));
const manifest = (before: string, after: string) => movementManifest(cascade(before), cascade(after));

describe("specificity", () => {
  it("follows Selectors Level 4, with :where() zero and :is()/:not()/:has() their most specific argument", () => {
    expect(specificity(".a")).toEqual([0, 1, 0]);
    expect(specificity(":where(.a) .b")).toEqual([0, 1, 0]);
    expect(specificity(":is(#x, .a) b")).toEqual([1, 0, 1]);
    expect(specificity(".a::before")).toEqual([0, 1, 1]);
    expect(specificity(".a:before")).toEqual([0, 1, 1]);
    expect(specificity(":not(.a, #b)")).toEqual([1, 0, 0]);
    expect(specificity(':root[data-scheme="dark"] .count:not([data-tone])')).toEqual([0, 4, 0]);
    expect(specificity("details[open] > summary")).toEqual([0, 1, 2]);
  });
});

describe("overlapping properties", () => {
  it("expands shorthands and maps logical sides to both physical sides", () => {
    expect(propertiesOverlap("padding", "padding-inline-start")).toBe(true);
    expect(propertiesOverlap("padding-inline", "padding-left")).toBe(true);
    expect(propertiesOverlap("padding-block", "padding-left")).toBe(false);
    expect(propertiesOverlap("border", "border-top-color")).toBe(true);
    expect(propertiesOverlap("border-color", "border-inline-end-color")).toBe(true);
    expect(propertiesOverlap("border-width", "border-top-color")).toBe(false);
    expect(propertiesOverlap("font", "line-height")).toBe(true);
    expect(propertiesOverlap("grid-template", "grid-template-areas")).toBe(true);
    expect(propertiesOverlap("inset", "top")).toBe(true);
    expect(propertiesOverlap("gap", "row-gap")).toBe(true);
    expect(propertiesOverlap("place-items", "align-items")).toBe(true);
    expect(propertiesOverlap("-webkit-backdrop-filter", "backdrop-filter")).toBe(true);
    expect(propertiesOverlap("max-inline-size", "max-width")).toBe(true);
    expect(propertiesOverlap("border-radius", "border-start-end-radius")).toBe(true);
    expect(propertiesOverlap("color", "background-color")).toBe(false);
    expect(propertiesOverlap("--x", "--y")).toBe(false);
    expect(propertiesOverlap("all", "color")).toBe(true);
    expect(atoms("--corner-row")).toEqual(["--corner-row"]);
  });
});

describe("one element, one moment", () => {
  it("tells subjects apart only by pseudo-element, tag or a class against :not(that class)", () => {
    expect(couldShareElement(".a::before", ".a")).toBe(false);
    expect(couldShareElement("a.x", "button.x")).toBe(false);
    expect(couldShareElement(".x:not(.y)", ".p .y")).toBe(false);
    expect(couldShareElement(".x", ".y")).toBe(true);
    expect(couldShareElement(".p .x", ".q > .x")).toBe(true);
  });

  it("knows which conditions cannot hold together", () => {
    expect(conditionsCompatible(["@media (max-width: 700px)"], ["@media (min-width: 901px)"])).toBe(false);
    expect(conditionsCompatible(["@media (max-width: 40rem)"], ["@media (min-width: 641px)"])).toBe(false);
    expect(conditionsCompatible(["@media (max-width: 700px)"], ["@media (max-width: 900px)"])).toBe(true);
    expect(conditionsCompatible(["@media (prefers-color-scheme: dark)"], ["@media (prefers-color-scheme: light)"])).toBe(false);
    expect(conditionsCompatible(["@media (prefers-reduced-motion: reduce)"], ["@media (prefers-reduced-motion: no-preference)"])).toBe(false);
    expect(conditionsCompatible(["@media print"], ["@media screen"])).toBe(false);
    // An "or" (comma) leaves the facts open rather than guess.
    expect(conditionsCompatible(["@media (max-width: 700px), (hover: none)"], ["@media (min-width: 901px)"])).toBe(true);
  });
});

describe("movementManifest", () => {
  const base = ".a { color: red }\n.b { margin: 0 }\n.c { padding: 0 }\n";

  it("finds the moved rule, its positions and every rule it crossed", () => {
    const m = manifest(base, ".b { margin: 0 }\n.c { padding: 0 }\n.a { color: red }\n");
    expect(m.pureMove).toBe(true);
    expect(m.safe).toBe(true);
    expect(m.moved).toHaveLength(1);
    const [e] = m.moved;
    expect(e.selectors).toEqual([{ selector: ".a", specificity: [0, 1, 0] }]);
    expect(e.from).toEqual({ at: "app.css:1", position: 0 });
    expect(e.to).toEqual({ at: "app.css:3", position: 2 });
    expect(e.crossed).toBe(2);
    expect(e.inherited).toEqual(["color"]);
    expect(e.overlapping).toEqual([]);
  });

  it("is a conflict when a crossed rule sets an overlapping property at equal specificity", () => {
    const m = manifest(".a { padding: 0 }\n.b { padding-inline-start: 4px }\n", ".b { padding-inline-start: 4px }\n.a { padding: 0 }\n");
    expect(m.safe).toBe(false);
    expect(m.moved[0].conflicts).toHaveLength(1);
    expect(m.moved[0].conflicts[0].properties).toEqual(["padding ~ padding-inline-start"]);
    expect(m.moved[0].shorthands.padding).toContain("padding-left");
  });

  it("proves the move when specificity, conditions, pseudo-element or importance keep the rules apart", () => {
    const pairs = [
      [".a { color: red }", ".p .b { color: blue }"],
      ["@media (max-width: 700px) { .a { color: red } }", "@media (min-width: 701px) { .b { color: blue } }"],
      [".a::before { color: red }", ".b { color: blue }"],
      [".a { color: red !important }", ".b { color: blue }"],
      ["@keyframes x { to { opacity: 0 } }", ".b { opacity: 1 }"],
    ];
    for (const [x, y] of pairs) {
      const m = manifest(`${x}\n${y}\n`, `${y}\n${x}\n`);
      expect(m.safe, `${x} / ${y}`).toBe(true);
      expect(m.moved[0].overlapping.every((c) => !c.conflict)).toBe(true);
    }
  });

  it("lists custom properties a moved rule defines and reads, and which rules define what it reads", () => {
    const m = manifest(":root { --g: 1px }\n.a { --h: 2px; gap: var(--g) }\n.b { margin: 0 }\n", ":root { --g: 1px }\n.b { margin: 0 }\n.a { --h: 2px; gap: var(--g) }\n");
    const e = m.moved.find((x) => x.selectors[0].selector === ".a")!;
    expect(e.customProperties.defines).toEqual(["--h"]);
    expect(e.customProperties.reads).toEqual(["--g"]);
    expect(e.customProperties.definedBy["--g"]).toEqual(["app.css:1 :root"]);
  });

  it("refuses an edit that is not a move", () => {
    const m = manifest(base, ".a { color: blue }\n.b { margin: 0 }\n.c { padding: 0 }\n");
    expect(m.pureMove).toBe(false);
    expect(m.safe).toBe(false);
    expect(m.removed).toEqual(["- | .a | color: red"]);
    expect(m.added).toEqual(["- | .a | color: blue"]);
  });

  it("checks a moved pair against each other too: swapping two same-selector rules is a conflict", () => {
    const m = manifest(".a { max-height: 2px }\n.a { max-height: none }\n", ".a { max-height: none }\n.a { max-height: 2px }\n");
    expect(m.safe).toBe(false);
  });
});
