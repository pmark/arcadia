import { describe, expect, it } from "vitest";
import { TINT_ALPHA_MAX, contrast, deriveBrand, fromOklch, hexToRgb, rgbToHex, statusHueClash, toOklch } from "./brand.ts";
import { BRAND_SWATCHES } from "../contract/newProject.ts";
import { BRANDS, PORTFOLIO_BRAND } from "../fixtures/data.ts";

const PANEL_LIGHT = hexToRgb("#fbf9f6");
const PANEL_DARK = hexToRgb("#282731");

describe("brand derivation (DESIGN.md §4)", () => {
  const accents = ["#2f8f8a", "#c43f16", "#8a4fbf", "#b8860b", "#ffe14d", "#0a0a40", "#2f6f8f", "#ff00aa", "#b64859"];

  it.each(accents)("%s: accent-text passes 4.5:1 and accent-ink passes on the fill, both schemes", (accent) => {
    const { light, dark } = deriveBrand({ accent });
    expect(contrast(hexToRgb(light["--scope-accent-text"]), PANEL_LIGHT)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexToRgb(dark["--scope-accent-text"]), PANEL_DARK)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexToRgb(light["--scope-accent"]), PANEL_LIGHT)).toBeGreaterThanOrEqual(3);
    expect(contrast(hexToRgb(dark["--scope-accent"]), PANEL_DARK)).toBeGreaterThanOrEqual(3);
    for (const set of [light, dark]) {
      expect(contrast(hexToRgb(set["--scope-accent-ink"]), hexToRgb(set["--scope-accent"]))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("caps the tint alpha", () => {
    expect(deriveBrand({ accent: "#2f8f8a", tintAlpha: 0.5 }).light["--scope-tint"]).toContain(`/ ${TINT_ALPHA_MAX}`);
    expect(deriveBrand({ accent: "#2f8f8a" }).light["--scope-tint"]).toBe("transparent");
  });

  it("round-trips OKLCH", () => {
    const rgb = hexToRgb("#2f8f8a");
    const back = fromOklch(toOklch(rgb));
    rgb.forEach((c, i) => expect(back[i]).toBeCloseTo(c, 3));
  });

  it("warns when a saturated accent sits near a status hue", () => {
    expect(statusHueClash("#1f9d5a")).toBe("done");
    expect(statusHueClash("#2f8f8a")).toBeNull();
    expect(statusHueClash("#808080")).toBeNull();
  });
});

/**
 * Every theme a room can wear passes contrast in light and dark: the colours
 * Settings › Look and New project offer, every fixture room's theme, and a
 * sweep of any colour the custom colour well can pick (DESIGN.md §4, §7).
 */
describe("room themes pass contrast in light and dark", () => {
  function passes(accent: string) {
    const { light, dark } = deriveBrand({ accent, tintAlpha: TINT_ALPHA_MAX });
    for (const [set, panel] of [
      [light, PANEL_LIGHT],
      [dark, PANEL_DARK]
    ] as const) {
      // Accent-coloured text on the panel: AA body text.
      expect(contrast(hexToRgb(set["--scope-accent-text"]), panel), `${accent} accent-text`).toBeGreaterThanOrEqual(4.5);
      // The accent as an edge or glyph on the panel: AA non-text.
      expect(contrast(hexToRgb(set["--scope-accent"]), panel), `${accent} accent`).toBeGreaterThanOrEqual(3);
      // Text on an accent fill (the primary button).
      expect(contrast(hexToRgb(set["--scope-accent-ink"]), hexToRgb(set["--scope-accent"])), `${accent} accent-ink`).toBeGreaterThanOrEqual(4.5);
    }
  }

  it.each(BRAND_SWATCHES.map((s) => [s.name, s.hex]))("offered colour %s (%s)", (_name, hex) => passes(hex));

  it.each(Object.entries({ ...BRANDS, portfolio: PORTFOLIO_BRAND }).map(([slug, b]) => [slug, b.accent]))("the %s theme (%s)", (_slug, hex) => passes(hex));

  it("any custom colour: a sweep of hues, lightness and chroma", () => {
    let checked = 0;
    for (let h = 0; h < 360; h += 15)
      for (const l of [0.15, 0.35, 0.55, 0.75, 0.95])
        for (const c of [0, 0.05, 0.12, 0.2]) {
          passes(rgbToHex(fromOklch([l, c, h])));
          checked += 1;
        }
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#ffff00"]) passes(hex);
    expect(checked).toBe(480);
  });

  it("no offered colour looks like a status", () => {
    for (const s of BRAND_SWATCHES) expect(statusHueClash(s.hex), s.name).toBeNull();
  });
});
