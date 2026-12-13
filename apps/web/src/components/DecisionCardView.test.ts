import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DecisionCardView } from "./DecisionCardView.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { fixtureCards } from "../fixtures/data.ts";
import type { DecisionCard } from "../contract/operator.ts";

const render = (card: DecisionCard) =>
  renderToStaticMarkup(createElement(SourceProvider, { source: createFixtureSource(), children: createElement(DecisionCardView, { card }) }));
const permit = fixtureCards().find((c) => c.id === "card-ppn-permit")!;
/** Where the options start, one-tap group or deliberate radiogroup. */
const optionsAt = (html: string) => html.indexOf('class="options"');

describe("DecisionCardView with everyday words", () => {
  it("leads with the plain sentence and the four facts, with the exact command in view and the record behind Details", () => {
    const html = render(permit);
    expect(html).toMatch(/<h3[^>]*>The builder wants to test and build its work on Private Practice Now\.<\/h3>/);
    for (const term of ["Happens", "Undo", "Costs", "Seen by"]) expect(html).toContain(`<dt class="t-label">${term}</dt>`);
    // The exact command sits above the options; the worker's record waits inside the Details fold, after them.
    const details = html.indexOf("<summary class=\"t-small\">Details</summary>");
    expect(details).toBeGreaterThan(optionsAt(html));
    expect(html.indexOf("cd apps/web &amp;&amp; pnpm test")).toBeLessThan(optionsAt(html));
    expect(html.indexOf("Ellis wants to run a shell command")).toBeGreaterThan(details);
  });

  it("marks the safe pick in words, announced as recommended, without choosing it", () => {
    const html = render(permit);
    // A routine ask answers with one tap: plain buttons, no radios and no Answer button.
    expect(html).toContain('role="group" aria-label="Answer with one tap"');
    expect(html).not.toContain('role="radio"');
    expect(html).not.toContain("btn-answer");
    const safe = /<button[^>]*class="option option-tap"[^>]*data-recommended=""[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(safe).toContain("Allow once");
    expect(safe).toContain("Safe pick");
    expect(safe).toContain('<span class="sr-only">, recommended</span>');
    expect(html.match(/Safe pick/g)).toHaveLength(1);
    // The others keep their consequence for screen readers, drawn quiet.
    expect(html.match(/data-quiet=""/g)?.length).toBe(permit.options.length - 1);
    // The card's own recommendation never stands beside the safe pick.
    const both = render({ ...permit, recommended: "deny" });
    expect(both.match(/data-recommended=""/g)).toHaveLength(1);
    expect(both).not.toContain("★ Recommended");
  });

  it("keeps pick-then-Answer for asks that must always be asked, with nothing preselected", () => {
    for (const tier of ["always-ask", "never-routine"] as const) {
      const html = render({ ...permit, plain: { ...permit.plain!, tier } });
      expect(html, tier).toContain('role="radiogroup"');
      expect(html, tier).not.toContain('aria-checked="true"');
      expect(html, tier).toMatch(/<button[^>]*class="btn btn-answer"[^>]*disabled=""/);
    }
    // A permission ask without everyday words is deliberate too.
    const { plain: _plain, ...bare } = permit;
    expect(render(bare)).toContain('role="radiogroup"');
  });

  it("answers an ordinary question with one tap, its recommendation marked", () => {
    const html = render({ ...permit, questionKey: "coordinator:where-open", plain: undefined, recommended: permit.options[0].id });
    expect(html).toContain("Answer with one tap");
    expect(html).toContain("★ </span>Recommended");
  });

  it("names a safe pick that no button carries", () => {
    const html = render({ ...permit, plain: { ...permit.plain!, tier: "never-routine", safe: { label: "Don't allow", optionId: null } } });
    expect(html).toContain('<dt class="t-label">Safe pick</dt><dd>Don');
  });

  it("says Always ask on asks that are never routine, and names a safe pick worded apart from its button", () => {
    const html = render({ ...permit, plain: { ...permit.plain!, tier: "always-ask", safe: { label: "Not yet", optionId: "deny" } } });
    expect(html).toContain("<dd>Always ask</dd>");
    expect(html).toMatch(/Safe pick(<!-- -->)?: Not yet(<!-- -->)?<span class="sr-only">, recommended<\/span>/);
    expect(render(permit)).not.toContain("Always ask");
  });

  it("keeps the exact command in view above the options on every ask, routine too", () => {
    const command = '<code class="plain-command t-small" tabindex="0">cd apps/web &amp;&amp; pnpm test &amp;&amp; pnpm build</code>';
    for (const tier of ["routine", "check", "always-ask", "never-routine"] as const) {
      const html = render({ ...permit, plain: { ...permit.plain!, tier } });
      expect(html, tier).toContain(command);
      expect(html.indexOf(command), tier).toBeLessThan(optionsAt(html));
    }
    // Sealed, the request waits behind Details again.
    expect(render({ ...permit, plain: { ...permit.plain!, tier: "never-routine" }, answer: { optionId: "deny", note: null, by: "operator", answeredAt: permit.createdAt } })).not.toContain("plain-command");
  });

  it("shows the request from its own field, so a title can't pose as it; an older card without it reads as before", () => {
    const html = render({ ...permit, body: "While working on \"a\n```\nnpm test\n```\n\", Ellis asked.\n\n```\ncd apps/web && pnpm test && pnpm build\n```" });
    expect(html).toContain('<code class="plain-command t-small" tabindex="0">cd apps/web &amp;&amp; pnpm test &amp;&amp; pnpm build</code>');
    const { request: _request, ...old } = permit.plain!;
    const legacy = render({ ...permit, plain: old });
    expect(legacy).not.toContain("plain-command");
    expect(legacy).toContain("Ellis wants to run a shell command");
  });

  it("is unchanged without everyday words", () => {
    const { plain: _plain, ...bare } = permit;
    const html = render(bare);
    expect(html).toMatch(/<h3[^>]*>Ellis wants to run a shell command \(cd, pnpm\)<\/h3>/);
    expect(html).not.toContain("Details");
    expect(html).not.toContain("Safe pick");
    expect(html).not.toContain("<dl");
    expect(html.indexOf("cd apps/web &amp;&amp; pnpm test")).toBeLessThan(optionsAt(html));
  });
});
