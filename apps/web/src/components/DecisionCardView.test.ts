import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DecisionCardView, firstFence } from "./DecisionCardView.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { fixtureCards } from "../fixtures/data.ts";
import type { DecisionCard } from "../contract/operator.ts";

const render = (card: DecisionCard) =>
  renderToStaticMarkup(createElement(SourceProvider, { source: createFixtureSource(), children: createElement(DecisionCardView, { card }) }));
const permit = fixtureCards().find((c) => c.id === "card-ppn-permit")!;

describe("DecisionCardView with everyday words", () => {
  it("leads with the plain sentence and the four facts, and keeps the request behind Details", () => {
    const html = render(permit);
    expect(html).toMatch(/<h3[^>]*>The builder wants to test and build its work on Private Practice Now\.<\/h3>/);
    for (const term of ["Happens", "Undo", "Costs", "Seen by"]) expect(html).toContain(`<dt class="t-label">${term}</dt>`);
    // The raw command is still reachable, inside the Details fold, after the options.
    const details = html.indexOf("<summary class=\"t-small\">Details</summary>");
    expect(details).toBeGreaterThan(html.indexOf('role="radiogroup"'));
    expect(html.indexOf("cd apps/web &amp;&amp; pnpm test")).toBeGreaterThan(details);
    expect(html.indexOf("Ellis wants to run a shell command")).toBeGreaterThan(details);
  });

  it("marks the safe pick in words, announced as recommended, without choosing it", () => {
    const html = render(permit);
    const always = /<button[^>]*aria-checked="false"[^>]*data-recommended=""[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(always).toContain("Allow for this run");
    expect(always).toContain("Safe pick");
    expect(always).toContain('<span class="sr-only">, recommended</span>');
    expect(html.match(/Safe pick/g)).toHaveLength(1);
    // Nothing is preselected: Answer stays disabled until the operator picks.
    expect(html).not.toContain('aria-checked="true"');
    expect(html).toMatch(/<button[^>]*class="btn btn-answer"[^>]*disabled=""/);
  });

  it("says Always ask on asks that are never routine, and names a safe pick worded apart from its button", () => {
    const html = render({ ...permit, plain: { ...permit.plain!, tier: "always-ask", safe: { label: "Not yet", optionId: "deny" } } });
    expect(html).toContain("<dd>Always ask</dd>");
    expect(html).toMatch(/Safe pick(<!-- -->)?: Not yet(<!-- -->)?<span class="sr-only">, recommended<\/span>/);
    expect(render(permit)).not.toContain("Always ask");
  });

  it("keeps the exact command in view above the options on every ask but a routine one", () => {
    const command = '<code class="plain-command t-small">cd apps/web &amp;&amp; pnpm test &amp;&amp; pnpm build</code>';
    for (const tier of ["check", "always-ask", "never-routine"] as const) {
      const html = render({ ...permit, plain: { ...permit.plain!, tier } });
      expect(html, tier).toContain(command);
      expect(html.indexOf(command), tier).toBeLessThan(html.indexOf('role="radiogroup"'));
    }
    expect(render(permit)).not.toContain("plain-command");
    // Sealed, the request waits behind Details again.
    expect(render({ ...permit, plain: { ...permit.plain!, tier: "never-routine" }, answer: { optionId: "deny", note: null, by: "operator", answeredAt: permit.createdAt } })).not.toContain("plain-command");
  });

  it("finds the first fenced block, and only a whole one", () => {
    expect(firstFence("Why.\n\n```\nnpm i -g x\n```\n\nIts stated reason:\n\n```\nsetup\n```")).toBe("npm i -g x");
    expect(firstFence("````\nhas ``` inside\n````")).toBe("has ``` inside");
    expect(firstFence("no fence here")).toBeNull();
    expect(firstFence("```\nnever closed")).toBeNull();
  });

  it("is unchanged without everyday words", () => {
    const { plain: _plain, ...bare } = permit;
    const html = render(bare);
    expect(html).toMatch(/<h3[^>]*>Ellis wants to run a shell command \(cd, pnpm\)<\/h3>/);
    expect(html).not.toContain("Details");
    expect(html).not.toContain("Safe pick");
    expect(html).not.toContain("<dl");
    expect(html.indexOf("cd apps/web &amp;&amp; pnpm test")).toBeLessThan(html.indexOf('role="radiogroup"'));
  });
});
