/**
 * #3631's layout rules, held in app.css (jsdom draws no layout; the browser
 * proof is scripts/check-phone-controls.mjs). Each rule here is one the
 * browser check showed was needed: remove it and a choice goes back under the
 * merge button, a target under 44, or a heading onto the bare sky.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("../styles/app.css", import.meta.url)), "utf8");

/** Every rule as [selectors, body], with the media query it sits in (or ""). */
function rules(text: string): { media: string; selectors: string; body: string }[] {
  const out: { media: string; selectors: string; body: string }[] = [];
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  const walk = (media: string, end: number) => {
    while (i < end) {
      const open = plain.indexOf("{", i);
      if (open < 0 || open >= end) return;
      const head = plain.slice(i, open).trim();
      if (head.startsWith("@media")) {
        let depth = 1;
        let j = open + 1;
        while (depth && j < plain.length) {
          depth += plain[j] === "{" ? 1 : plain[j] === "}" ? -1 : 0;
          j++;
        }
        i = open + 1;
        walk(head, j - 1);
        i = j;
        continue;
      }
      const close = plain.indexOf("}", open);
      out.push({ media, selectors: head, body: plain.slice(open + 1, close) });
      i = close + 1;
    }
  };
  walk("", plain.length);
  return out;
}
const all = rules(css);
/** A selector list split at its own commas, not those inside :has() or :not(). */
function selectorList(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let k = 0; k < list.length; k++) {
    if (list[k] === "(") depth++;
    else if (list[k] === ")") depth--;
    else if (list[k] === "," && depth === 0) {
      out.push(list.slice(from, k));
      from = k + 1;
    }
  }
  out.push(list.slice(from));
  return out.map((s) => s.replace(/\s+/g, " ").trim());
}
const find = (selector: string | RegExp, media = "") =>
  all.filter((r) => r.media === media && selectorList(r.selectors).some((s) => (typeof selector === "string" ? s === selector : selector.test(s))));
const decl = (selector: string | RegExp, property: string, media = "") =>
  find(selector, media)
    .flatMap((r) => [...r.body.matchAll(new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1].trim()))
    .at(-1);

const RESERVED = /^\.shell:has\(\.main \.options, \.main \.answer-soon, \.main \.fix-it\) \.corner::before$/;

describe("floating controls stay off choices", () => {
  it("reserves the corner row while a question is on the page: fixed, full width, under the buttons, catching taps", () => {
    expect(find(RESERVED)).toHaveLength(1);
    expect(decl(RESERVED, "position")).toBe("fixed");
    expect(decl(RESERVED, "inset-inline")).toBe("0");
    expect(decl(RESERVED, "bottom")).toBe("0");
    expect(decl(RESERVED, "height")).toBe("var(--corner-row)");
    expect(decl(RESERVED, "z-index")).toBe("calc(var(--elevation-overlay-z) - 1)");
    // A tap on the reserved row must not reach a hidden choice beneath it.
    expect(decl(RESERVED, "pointer-events")).toBeUndefined();
    // Typing in the room on a phone moves the corner's buttons aside; their strip goes with them.
    expect(decl(".shell:has(.room-composer textarea:focus) .corner::before", "display", "@media (max-width: 700px)")).toBe("none");
  });

  it("keeps keyboard focus clear of the corner row and the header, from root variables", () => {
    expect(decl("html", "scroll-padding-bottom")).toBe("var(--corner-row)");
    expect(decl("html", "scroll-padding-top")).toBeTruthy();
    expect(decl(":root", "--corner-row")).toBe("calc(var(--corner-bottom) + var(--corner-button) + var(--space-gap-related))");
    // The page still scrolls past the row: its end is never under it.
    expect(decl(".main", "padding-bottom")).toBe("calc(var(--space-gap-section) + var(--corner-button))");
  });
});

describe("words on the sky", () => {
  it("ride a plate, solid where transparency is reduced", () => {
    expect(decl(".on-sky", "background")).toBe("var(--color-surface-panel)");
    const reduced = "@media (prefers-reduced-transparency: reduce)";
    expect(find(".on-sky", reduced).length).toBeGreaterThan(0);
    expect(decl(".on-sky", "background", reduced)).toBe("linear-gradient(var(--color-surface-raised), var(--color-surface-raised)), var(--color-surface-canvas)");
    expect(decl(RESERVED, "background", reduced)).toContain("var(--color-surface-canvas)");
  });
});

describe("targets are 44 by 44", () => {
  for (const [selector, properties] of [
    [".brief-link", ["min-height"]],
    [".place-home", ["min-width"]],
    [".link-target", ["min-height", "min-width"]]
  ] as const)
    it(selector, () => {
      for (const p of properties) expect(decl(selector, p), `${selector} ${p}`).toBe("var(--size-target-min)");
    });
});

describe("a sheet's head stays on one line", () => {
  it("never wraps, and only the project's name truncates", () => {
    expect(decl(".sheet-head", "flex-wrap")).toBe("nowrap");
    expect(decl(".sheet-head > .row-tight", "flex-wrap")).toBe("nowrap");
    expect(decl(".sheet-head > .row-tight", "min-width")).toBe("0");
    expect(decl(".sheet-head > .btn", "flex")).toBe("none");
    expect(decl(".sheet-place", "text-overflow")).toBe("ellipsis");
    expect(decl(".sheet-place", "white-space")).toBe("nowrap");
  });
});

describe("a desk's header words", () => {
  it("show where the header has room, keeping the update's count everywhere", () => {
    expect(decl(".chrome-tools .tool-word:not(.update-word)", "display", "@media (max-width: 1199px)")).toBe("none");
    // The narrowest desk keeps the count and drops the words around it.
    expect(decl(".chrome-tools .update-lead", "display", "@media (max-width: 859px)")).toBe("none");
  });
});
