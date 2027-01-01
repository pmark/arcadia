/**
 * Portfolio and Project theming (DESIGN.md §4). A brand sets one accent, a
 * tint alpha, a mark and a name. Everything else is derived here so text on
 * and in the accent passes AA in both schemes:
 *   accent-ink   text on an accent fill (white or near-black, whichever passes)
 *   accent-text  accent-coloured text on a panel over the sky (lightness walked in OKLCH)
 *   accent       walked (darker in light, lighter in dark) until it reads as a glyph there
 * The result is a map of CSS custom properties for a `data-scope` element;
 * styles/app.css picks the light or dark set.
 */
import type { Brand } from "../contract/operator.ts";
import { SKY } from "../sky/sol-phase.ts";

type RGB = [number, number, number];

export const TINT_ALPHA_MAX = 0.08;

// The translucent surfaces brand colour sits on, from the base tokens: [hex, alpha] for panel and raised.
const SURFACES: Record<"light" | "dark", [string, number][]> = {
  light: [["#fbf9f6", 0.97], ["#fcfbf9", 0.97]],
  dark: [["#1f1e27", 0.94], ["#282731", 0.96]]
};
const INK_DARK: RGB = hexToRgb("#1a0a04");
const WHITE: RGB = [1, 1, 1];

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a #rrggbb colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const c = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const luminance = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/* OKLCH, per Björn Ottosson's reference matrices. */
export function toOklch([r, g, b]: RGB): [number, number, number] {
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

export function fromOklch([L, C, H]: [number, number, number]): RGB {
  const h = (H * Math.PI) / 180;
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    delin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    delin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    delin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ].map((x) => Math.min(1, Math.max(0, x))) as RGB;
}

const over = (top: RGB, alpha: number, under: RGB): RGB => top.map((c, i) => c * alpha + under[i] * (1 - alpha)) as RGB;

/**
 * Every backdrop brand colour can land on in a scheme: each surface over each
 * colour of the sol sky (the sky shows through the panels, DESIGN.md §3), and
 * over the plain surface. Rooms re-hue the day but keep its lightness
 * (design/rooms.ts), and rooms.test.ts samples each room's own sky all sol long.
 */
export function backdrops(scheme: "light" | "dark"): RGB[] {
  const skies = SKY[scheme].flatMap(([, ...cols]) => cols.map(hexToRgb));
  return SURFACES[scheme].flatMap(([hex, alpha]) => [hexToRgb(hex), ...skies.map((sky) => over(hexToRgb(hex), alpha, sky))]);
}
const BACKDROPS = { light: backdrops("light"), dark: backdrops("dark") };

/** The lowest contrast of `color` on any of `bgs`. */
export const worstContrast = (color: RGB, bgs: RGB[]): number => Math.min(...bgs.map((bg) => contrast(color, bg)));

/** Walk OKLCH lightness (keeping hue, easing chroma) until `min` contrast on `bg` (every one, when a list). */
export function walkTo(color: RGB, bg: RGB | RGB[], min: number, direction: "darker" | "lighter"): RGB {
  const bgs = (Array.isArray(bg[0]) ? bg : [bg]) as RGB[];
  const [, , H] = toOklch(color);
  let [L, C] = toOklch(color);
  // Check the colour as it will be written (rounded to #rrggbb), so a value
  // that passes only before rounding never ships.
  let out = hexToRgb(rgbToHex(color));
  for (let i = 0; i < 100 && worstContrast(out, bgs) < min; i += 1) {
    L = direction === "darker" ? L - 0.01 : L + 0.01;
    if (L <= 0 || L >= 1) break;
    C *= 0.99;
    out = hexToRgb(rgbToHex(fromOklch([L, C, H])));
  }
  return out;
}

export interface BrandVars {
  light: Record<string, string>;
  dark: Record<string, string>;
}

export function deriveBrand(brand: Pick<Brand, "accent" | "tintAlpha">): BrandVars {
  const accent = hexToRgb(brand.accent);
  const tint = Math.min(TINT_ALPHA_MAX, Math.max(0, brand.tintAlpha ?? 0));
  const ink = (fill: RGB) => (contrast(WHITE, fill) >= contrast(INK_DARK, fill) ? WHITE : INK_DARK);

  // The tint sits between the surface and the colour, so it is part of the backdrop too. It is the
  // derived accent's own cast, so take its worst case: toward ink in light, toward white in dark.
  const tinted = (scheme: "light" | "dark") => [...BACKDROPS[scheme], ...BACKDROPS[scheme].map((bg) => over(scheme === "light" ? INK_DARK : WHITE, tint, bg))];
  const [LIGHT, DARK] = [tinted("light"), tinted("dark")];
  // A fill must also carry its ink (white or near-black) at 4.5:1. A mid-tone passes neither, so
  // keep walking the same way until the ink on that side does.
  const fill = (c: RGB, dir: "darker" | "lighter"): RGB =>
    Math.max(contrast(WHITE, c), contrast(INK_DARK, c)) >= 4.5 ? c : walkTo(c, dir === "darker" ? WHITE : INK_DARK, 4.5, dir);
  const lightAccent = fill(walkTo(accent, LIGHT, 3, "darker"), "darker");
  const darkAccent = fill(walkTo(accent, DARK, 3, "lighter"), "lighter");
  const rgba = (c: RGB, a: number) => `rgb(${c.map((x) => Math.round(x * 255)).join(" ")} / ${a})`;
  const set = (a: RGB, text: RGB) => ({
    "--scope-accent": rgbToHex(a),
    "--scope-accent-ink": rgbToHex(ink(a)),
    "--scope-accent-text": rgbToHex(text),
    "--scope-tint": tint ? rgba(a, tint) : "transparent"
  });
  return {
    light: set(lightAccent, walkTo(lightAccent, LIGHT, 4.5, "darker")),
    dark: set(darkAccent, walkTo(darkAccent, DARK, 4.5, "lighter"))
  };
}

/** Inline style for a `data-scope` element: both schemes' sets, suffixed. */
export function brandStyle(brand: Brand | null): Record<string, string> | undefined {
  if (!brand) return undefined;
  const { light, dark } = deriveBrand(brand);
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(light)) out[`${k}-light`] = val;
  for (const [k, val] of Object.entries(dark)) out[`${k}-dark`] = val;
  return out;
}

/** Status hues (light scheme) the build warns about when an accent sits near one. */
export const STATUS_HUES: Record<string, string> = {
  done: "#1c9153",
  working: "#2f7fd8",
  attention: "#b5750a",
  blocked: "#7b4fd0",
  failed: "#c0203a"
};

/** DESIGN.md §4: warn when a saturated accent sits within 20° of a status hue. */
export function statusHueClash(accentHex: string): string | null {
  const [, C, H] = toOklch(hexToRgb(accentHex));
  if (C < 0.08) return null;
  for (const [name, hex] of Object.entries(STATUS_HUES)) {
    const [, , h] = toOklch(hexToRgb(hex));
    const d = Math.abs(((H - h + 540) % 360) - 180);
    if (d < 20) return name;
  }
  return null;
}
