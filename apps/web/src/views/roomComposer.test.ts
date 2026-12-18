/**
 * The room's composer as a backed card (issue 3631, plan "Make the first
 * session clear and reliable"): its words pass 4.5:1 on the noon and night
 * skies of every room in both themes, empty, focused, filled and disabled;
 * and on a phone the corner's floating buttons, the scroll and the keyboard
 * leave the field clear. The behaviour in a browser is in
 * a11y/roomComposer.test.tsx.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contrast, hexToRgb } from "../design/brand.ts";
import { ROOM_SKIES, roomSkyTable, type SkyName } from "../design/rooms.ts";

const css = readFileSync(fileURLToPath(new URL("../styles/app.css", import.meta.url)), "utf8");
const tokens = readFileSync(fileURLToPath(new URL("../styles/tokens.css", import.meta.url)), "utf8");
const html = readFileSync(fileURLToPath(new URL("../../index.html", import.meta.url)), "utf8");

type RGBA = [number, number, number, number];
function tokenColours(scheme: "light" | "dark"): (name: string) => RGBA {
  const block = (start: string) => {
    const from = tokens.indexOf(start);
    return tokens.slice(from, tokens.indexOf("}", from));
  };
  const read = (text: string) => new Map([...text.matchAll(/(--color-[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const values = read(block(":root {"));
  if (scheme === "dark") for (const [k, v] of read(block(':root[data-scheme="dark"] {'))) values.set(k, v);
  const resolve = (name: string): RGBA => {
    const v = values.get(name);
    if (!v) throw new Error(`no token ${name}`);
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    if (ref) return resolve(ref[1]);
    if (v.startsWith("#")) return [...hexToRgb(v), 1];
    const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(v);
    if (!m) throw new Error(`unread colour ${name}: ${v}`);
    return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, Number(m[4])];
  };
  return resolve;
}
const over = (top: RGBA, under: RGBA): RGBA => [top[0] * top[3] + under[0] * (1 - top[3]), top[1] * top[3] + under[1] * (1 - top[3]), top[2] * top[3] + under[2] * (1 - top[3]), 1];
const rgb = (c: RGBA): [number, number, number] => [c[0], c[1], c[2]];

describe("2. the composer is a backed card whose words pass 4.5:1 on noon and night skies", () => {
  it("draws the card on the opaque canvas, the prompt at full strength, and disabled Send as a full-contrast outline", () => {
    expect(css).toMatch(/\.room-composer \.ask-box \{[^}]*background: linear-gradient\(var\(--color-surface-raised\), var\(--color-surface-raised\)\), var\(--color-surface-canvas\);/s);
    expect(css).toMatch(/\.room-composer \.ask-composer textarea::placeholder \{[^}]*color: var\(--color-ink-secondary\);[^}]*opacity: 1;/s);
    expect(css).toMatch(/\.room-composer \.ask-composer \.btn-primary:disabled \{[^}]*opacity: 1;[^}]*color: var\(--color-ink-secondary\);/s);
  });

  for (const scheme of ["light", "dark"] as const) {
    for (const sky of Object.keys(ROOM_SKIES) as SkyName[]) {
      it(`${scheme} theme, ${sky} sky: every state at noon and night`, () => {
        const t = tokenColours(scheme);
        const rows = roomSkyTable(sky)[scheme];
        const at = (phase: number) => rows.reduce((best, r) => (Math.abs(r[0] - phase) < Math.abs(best[0] - phase) ? r : best));
        for (const [when, row] of [["noon", at(0.5)], ["night", at(0)]] as const) {
          for (const hex of row.slice(1) as string[]) {
            const skyRgba: RGBA = [...hexToRgb(hex), 1];
            // As drawn: the canvas is opaque, so the sky is hidden. The worst case
            // drops the canvas and lets the raised surface sit straight on the sky.
            for (const [how, under] of [["as drawn", t("--color-surface-canvas")], ["raised on bare sky", skyRgba]] as const) {
              const card = over(t("--color-surface-raised"), under);
              const field = over(t("--color-surface-sunken"), card);
              const chip = over(t("--color-surface-raised"), card);
              const text: [string, RGBA, RGBA][] = [
                ["empty: the prompt", t("--color-ink-secondary"), field],
                ["filled: the draft", t("--color-ink-primary"), field],
                ["focused: the draft", t("--color-ink-primary"), field],
                ["disabled: Send's glyph", t("--color-ink-secondary"), field],
                ["who it goes to", t("--color-ink-secondary"), card],
                ["the chip's title", t("--color-ink-primary"), chip],
                ["the chip's labels", t("--color-ink-secondary"), chip],
                ["Return to task", t("--color-ink-primary"), card]
              ];
              for (const [what, fg, bg] of text) expect(contrast(rgb(over(fg, bg)), rgb(bg)), `${scheme} ${sky} ${when} ${hex} ${how}: ${what}`).toBeGreaterThanOrEqual(4.5);
              // Edges: the focus ring and the field's and disabled Send's outline, 3:1 against the card.
              for (const [what, fg] of [["focus ring", t("--color-line-focus")], ["field and disabled Send outline", t("--color-line-strong")]] as const) {
                expect(contrast(rgb(over(fg, card)), rgb(card)), `${scheme} ${sky} ${when} ${how}: ${what}`).toBeGreaterThanOrEqual(3);
              }
            }
          }
        }
      });
    }
  }
});

describe("4. the phone keyboard, scroll and floating buttons leave the field clear", () => {
  it("steps the corner's buttons aside while the field is in use, scrolls the field clear of them, and resizes for the keyboard", () => {
    expect(css).toMatch(/@media \(max-width: 700px\) \{\s*\/\*[^*]*\*\/\s*\.shell:has\(\.room-composer textarea:focus\) :is\(\.companion-fab, \.companion-peek, \.merge-fab, \.jump-end-page, \.catchup\) \{\s*display: none;/s);
    expect(css).toMatch(/\.room-composer \.ask-composer textarea \{[^}]*scroll-margin-block-end: var\(--corner-row\);/s);
    expect(html).toMatch(/<meta name="viewport" content="[^"]*interactive-widget=resizes-content[^"]*"/);
  });
});
