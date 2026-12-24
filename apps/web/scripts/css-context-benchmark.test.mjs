import { describe, expect, it } from "vitest";
import { briefs, contextFootprint, editComposer, revisions, selectorRules, verifyComposer } from "./css-context-benchmark.mjs";
import { parseCss } from "./css-inventory.mjs";

const fixture = `
.ask-box { border: 1px solid var(--color-line-subtle); }
.room-composer .ask-box {
  border: 1px solid var(--color-line-subtle);
}
@media (max-width: 700px) {
  .shell:has(.room-composer textarea:focus) .companion-fab { display: none; }
}
`;
const parse = (css) => parseCss(css, "sample.css").rules;

describe("Operator CSS context benchmark", () => {
  it("pins the original, prior and candidate independently and includes both kinds of brief", () => {
    expect(new Set(Object.values(revisions)).size).toBe(3);
    expect(Object.values(revisions).every((sha) => /^[a-f0-9]{40}$/.test(sha))).toBe(true);
    expect(briefs.map(({ id }) => id)).toEqual(["B1", "B2", "B3", "B4", "B5", "B6"]);
    expect(new Set(briefs.map(({ kind }) => kind))).toEqual(new Set(["feature-local", "cross-cutting"]));
  });

  it("charges map and tool reads, including repeated bytes and empty search requests", () => {
    const reads = [
      { request: ["map"], output: "Å\n", files: ["map.md"] },
      { request: ["find"], output: "Å\n", files: ["map.md"] },
      { request: ["miss"], output: "", files: [] },
    ];
    const toolRequestBytes = reads.reduce((sum, read) => sum + Buffer.byteLength(JSON.stringify(read.request)), 0);
    expect(contextFootprint("é", reads)).toEqual({ files: ["map.md"], readBytes: 6,
      toolRequestBytes, contextBytes: 8 + toolRequestBytes, toolCalls: 3 });
  });

  it("retains contextual selectors and condition blocks, ignoring class substrings and attribute values", () => {
    const rules = parse(`.places-other, [data-label=".places"] { color: red; }
      @media (max-width: 700px) { .shell:has(.places), .places > a { color: blue; } }
      .places { color: green; }`);
    const hits = selectorRules(rules, ["places"]);
    expect(hits.map(({ conditions }) => conditions)).toEqual([["@media (max-width: 700px)"], []]);
    expect(hits[0].selectors).toEqual([".shell:has(.places)", ".places > a"]);
  });

  it("adds just the empty-room border while preserving the shared box and phone focus rules", () => {
    const after = editComposer(fixture);
    expect(() => verifyComposer(parse(fixture), parse(after))).not.toThrow();
    expect(() => verifyComposer(parse(fixture), parse(after.replace("display: none", "display: block")))).toThrow();
    expect(() => verifyComposer(parse(fixture), parse(after.replace(".room-composer .ask-box:has", ".ask-box:has")))).toThrow();
    expect(() => editComposer(`${fixture}\n${fixture}`)).toThrow(/exactly one/);
  });
});
