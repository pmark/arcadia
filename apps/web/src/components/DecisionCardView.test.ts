import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DecisionCardView } from "./DecisionCardView.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { fixtureCards } from "../fixtures/data.ts";
import type { DecisionCard } from "../contract/operator.ts";
import { needsYouNow } from "../design/attention.ts";
import { settingsHref } from "../design/settingsRows.ts";

const render = (card: DecisionCard) =>
  renderToStaticMarkup(createElement(SourceProvider, { source: createFixtureSource(), children: createElement(DecisionCardView, { card }) }));
const permit = fixtureCards().find((c) => c.id === "card-ppn-permit")!;
/** Where the options start, one-tap group or deliberate radiogroup. */
const optionsAt = (html: string) => html.indexOf('class="options"');

describe("DecisionCardView with everyday words", () => {
  it("leads with the plain sentence and the four facts, with the exact command in view and the record behind Details", () => {
    const html = render(permit);
    expect(html).toMatch(/<h3[^>]*>The builder wants to test and build its work on Private Practice Now\.<\/h3>/);
    for (const term of ["What happens and where", "Reversing the work", "Costs", "Who can see it"]) expect(html).toContain(`<dt class="t-label">${term}</dt>`);
    // The exact command sits above the options; the worker's record waits inside the Details fold, after them.
    const details = html.indexOf("<summary class=\"t-small\">Details</summary>");
    expect(details).toBeGreaterThan(optionsAt(html));
    expect(html.indexOf("cd apps/web &amp;&amp; pnpm test")).toBeLessThan(optionsAt(html));
    expect(html.indexOf("Ellis wants to run a shell command")).toBeGreaterThan(details);
  });

  it("leads with the risk and ends the facts with why auto mode asked; an older card has neither", () => {
    const html = render({ ...permit, plain: { ...permit.plain!, risk: "Medium: worth a look", why: "Auto mode is off for this project." } });
    const risk = html.indexOf('<dt class="t-label">Risk</dt>');
    const why = html.indexOf('<dt class="t-label">Why you&#x27;re asked</dt>');
    expect(risk).toBeGreaterThan(-1);
    expect(risk).toBeLessThan(html.indexOf('<dt class="t-label">What happens and where</dt>'));
    expect(why).toBeGreaterThan(html.indexOf('<dt class="t-label">Who can see it</dt>'));
    expect(why).toBeLessThan(optionsAt(html));
    expect(html).toContain("Auto mode is off for this project.");
    expect(render(permit)).not.toContain('<dt class="t-label">Risk</dt>');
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
      const html = render({ ...permit, recommended: "allow", plain: { ...permit.plain!, tier } });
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

  it("shows the exact request when supplied and retains scope facts when only the record has the command", () => {
    const html = render({ ...permit, body: "While working on \"a\n```\nnpm test\n```\n\", Ellis asked.\n\n```\ncd apps/web && pnpm test && pnpm build\n```" });
    expect(html).toContain('<code class="plain-command t-small" tabindex="0">cd apps/web &amp;&amp; pnpm test &amp;&amp; pnpm build</code>');
    const { request: _request, ...old } = permit.plain!;
    const legacy = render({ ...permit, plain: old });
    expect(legacy).not.toContain("plain-command");
    expect(legacy).toContain("Ellis wants to run a shell command");
    expect(legacy).toContain(old.happens);
    expect(legacy).toContain(`<dd>${old.seenBy}</dd>`);
    expect(legacy).toContain("cd apps/web &amp;&amp; pnpm test &amp;&amp; pnpm build");

    const nonPermission = render({ ...permit, questionKey: "coordinator:where-open", plain: old });
    expect(nonPermission).toContain(`<dd>${old.seenBy}</dd>`);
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

  it("uses the card’s exact scope even when a run covers more than one request", () => {
    const html = render({
      ...permit,
      plain: { ...permit.plain!, request: "https://example.com/start", happens: "It opens a page on example.com", seenBy: "example.com sees the address" },
      options: permit.options.map((option) => option.id === "always" ? { ...option, consequence: "Open any page on example.com until this worker finishes." } : option)
    });
    expect(html).toContain("It opens a page on example.com");
    expect(html).toContain("example.com sees the address");
    expect(html).toContain("https://example.com/start</code>");
    expect(html).toContain("Open any page on example.com until this worker finishes.");
  });
});

describe("DecisionCardView for a fix-it card", () => {
  const fixIt = (over: Partial<DecisionCard> & { action: NonNullable<DecisionCard["fixIt"]>["action"]; check: NonNullable<DecisionCard["fixIt"]>["check"] }): DecisionCard => ({
    id: `card-fixit-${over.check}`,
    project: "number-trek",
    taskId: null,
    kind: "fix-it",
    questionKey: `fixit:${over.check}`,
    title: over.title ?? "Something broke",
    body: "",
    links: [],
    options: [],
    recommended: null,
    createdAt: "2026-12-14T17:00:00Z",
    batchId: null,
    answer: over.answer ?? null,
    fixIt: {
      check: over.check,
      cause: "x",
      blocks: ["every worker", "the coordinator"],
      action: over.action,
      closesWhen: "Claude says you're signed in",
      command: "claude auth status",
      output: "Not logged in",
      firstSeenAt: "2026-12-14T17:00:00Z",
      checkedAt: "2026-12-14T17:01:00Z"
    }
  });

  it("shows what broke, what it blocks, one copyable step and the check that closes it, with nothing to answer", () => {
    const card = fixIt({ check: "claude-signin", title: "Claude is signed out", action: { kind: "copy", lead: "On your Mac, in Terminal:", text: "claude auth login" } });
    expect(needsYouNow(card)).toBe(true);
    const html = render(card);
    expect(html).toMatch(/<h3[^>]*>Claude is signed out<\/h3>/);
    expect(html).toContain("every worker");
    expect(html).toContain("the coordinator");
    expect(html).toContain('aria-label="Copy claude auth login"');
    expect(html).toContain("Closes itself when Claude says you&#x27;re signed in");
    // No options and no Seen: the check closes it, or the operator's own word that it's fixed or the check is wrong.
    expect(html).not.toContain("btn-answer");
    expect(html).not.toContain('class="options"');
    expect(html).not.toContain("Seen");
    expect(html).toContain("It&#x27;s fixed");
    expect(html).toContain("This check is wrong");
  });

  it("links to the matching Settings row when there is one", () => {
    const card = fixIt({ check: "ntfy", title: "Pings to your phone aren't arriving", action: { kind: "settings", label: "Fix ntfy", row: "push", field: "ntfy" } });
    const html = render(card);
    expect(html).toContain(`href="${settingsHref("number-trek", "push", "ntfy")}"`);
    expect(html).toContain("Fix ntfy ›");
  });

  it("once Arcadia closes it, shows it fixed and no longer counts it", () => {
    const card = fixIt({
      check: "claude-signin",
      title: "Claude is signed out",
      action: { kind: "copy", lead: "On your Mac, in Terminal:", text: "claude auth login" },
      answer: { optionId: "fixed", note: "Fixed: Claude is signed in", answeredAt: "2026-12-14T17:05:00Z", by: "arcadia" }
    });
    expect(needsYouNow(card)).toBe(false);
    const html = render(card);
    expect(html).toMatch(/<h3[^>]*>Fixed: Claude is signed in<\/h3>/);
    expect(html).not.toContain("Copy claude auth login");
  });

  it("says when the operator called it fixed but the check still fails", () => {
    const card = fixIt({ check: "tailnet", title: "Tailscale is signed out on this Mac", action: { kind: "copy", lead: "On your Mac, in Terminal, then sign in:", text: "open -a Tailscale" } });
    card.fixIt!.saidFixedAt = "2026-12-14T17:00:30Z";
    expect(render(card)).toContain("but the check still fails");
  });

  it("once the operator calls the check wrong, keeps their words and says it stays quiet", () => {
    const card = fixIt({
      check: "tailnet",
      title: "Tailscale is signed out on this Mac",
      action: { kind: "copy", lead: "On your Mac, in Terminal, then sign in:", text: "open -a Tailscale" },
      answer: { optionId: "check-wrong", note: "Tailscale is running and connected", answeredAt: "2026-12-14T17:05:00Z", by: "operator" }
    });
    expect(needsYouNow(card)).toBe(false);
    const html = render(card);
    expect(html).toMatch(/<h3[^>]*>You said this check is wrong: Tailscale is signed out on this Mac<\/h3>/);
    expect(html).toContain("stays quiet about this until its check passes once");
    expect(html).toContain("Tailscale is running and connected");
    expect(html).not.toContain("This check is wrong<");
  });
});
