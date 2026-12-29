import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { skyAt, type RGB as Rgb255 } from "../sky/sol-phase.ts";
import { TINT_ALPHA_MAX, contrast, deriveBrand, hexToRgb, statusHueClash, toOklch, fromOklch } from "./brand.ts";
import { ROOM_SKIES, ROOM_THEMES, roomSkyTable, type SkyName } from "./rooms.ts";

/*
 * The plan's bar for this design: every room's colour, mark and sky, and
 * "contrast passes in light and dark". Each translucent surface is
 * composited over every room's own sky through the whole sol (every 0.005
 * of a day, zenith, mid-sky and horizon), then the room's tint over that,
 * and every DESIGN.md §3 pair a surface carries is checked on the result.
 */

type RGB = [number, number, number];
const here = dirname(fileURLToPath(import.meta.url));
const docs = join(here, "../../../../docs/design");
const tokens = (file: string) => JSON.parse(readFileSync(join(docs, "tokens", file), "utf8")).color;
const LIGHT = tokens("base.tokens.json");
const DARK = { ...LIGHT, ...tokens("base.dark.tokens.json") };
const SCHEMES = { light: LIGHT, dark: DARK } as const;
const patternCss = readFileSync(join(here, "../styles/card-pattern.css"), "utf8");
const patternAlpha = Number(patternCss.match(/\.card-pattern \{[^}]*opacity:\s*([\d.]+);/)?.[1]);
const shimmerAlpha = Number(patternCss.match(/var\(--color-ink-inverse\)\s+(\d+)%, transparent/)?.[1]) / 100;

const val = (scheme: "light" | "dark", group: string, role: string) => {
  const v = (SCHEMES[scheme][group] ?? LIGHT[group])[role].$value as { hex: string; alpha?: number };
  return { rgb: hexToRgb(v.hex), alpha: v.alpha ?? 1 };
};
const over = (top: RGB, alpha: number, under: RGB): RGB => top.map((c, i) => c * alpha + under[i] * (1 - alpha)) as RGB;
const to1 = (c: Rgb255): RGB => c.map((x) => x / 255) as RGB;

const PHASES = Array.from({ length: 201 }, (_, i) => i / 200);
const SURFACES = ["panel", "raised"] as const;
const INKS = ["primary", "secondary", "muted"] as const;
const GLYPHS = ["done", "working", "waiting", "attention", "blocked", "failed", "idle"] as const;

/** Every colour a sky shows through the sol: zenith, mid-sky and horizon at each sampled phase. */
function skyColours(sky: SkyName, dark: boolean): RGB[] {
  const table = roomSkyTable(sky);
  return PHASES.flatMap((p) => skyAt(p, dark, table).map(to1));
}

/** The lowest contrast of `fg` over each surface the room puts over its sky, with its tint. */
function worst(slug: string, scheme: "light" | "dark", fg: (vars: Record<string, string>) => RGB, decorationAlpha = 0): number {
  const room = ROOM_THEMES[slug];
  const vars = deriveBrand(room)[scheme];
  const accent = hexToRgb(vars["--scope-accent"]);
  const tint = Math.min(TINT_ALPHA_MAX, room.tintAlpha ?? 0);
  const inverse = val(scheme, "ink", "inverse").rgb;
  let min = Infinity;
  for (const sky of skyColours(room.sky, scheme === "dark")) {
    for (const s of SURFACES) {
      const { rgb, alpha } = val(scheme, "surface", s);
      const bg = over(accent, tint, over(rgb, alpha, sky));
      min = Math.min(min, contrast(fg(vars), over(inverse, decorationAlpha, bg)));
    }
  }
  return min;
}

/** The lowest contrast of `fg` on the base surfaces over the base Mars sol, with no room and no tint. */
function baseWorst(scheme: "light" | "dark", fg: RGB): number {
  let min = Infinity;
  for (const sky of skyColours("mars-sol", scheme === "dark")) {
    for (const s of SURFACES) {
      const { rgb, alpha } = val(scheme, "surface", s);
      min = Math.min(min, contrast(fg, over(rgb, alpha, sky)));
    }
  }
  return min;
}

const SLUGS = ["arcadia", "martianrover", "ppn", "midi-opener", "number-trek"];

describe("rooms: colour, mark and sky for each current Project", () => {
  it("covers exactly the five current Projects", () => {
    expect(Object.keys(ROOM_THEMES).sort()).toEqual([...SLUGS].sort());
  });

  describe.each(SLUGS)("%s", (slug) => {
    const room = ROOM_THEMES[slug];

    it.each(["light", "dark"] as const)("%s: ink reads at 4.5:1 on every surface over its own sky, all sol long", (scheme) => {
      for (const ink of INKS) expect(worst(slug, scheme, () => val(scheme, "ink", ink).rgb), ink).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["light", "dark"] as const)("%s: accent-coloured text reads at 4.5:1 there too", (scheme) => {
      expect(worst(slug, scheme, (v) => hexToRgb(v["--scope-accent-text"]))).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["light", "dark"] as const)("%s: text stays at 4.5:1 over the pattern and the brightest part of the shimmer", (scheme) => {
      for (const alpha of [patternAlpha, shimmerAlpha, 1 - (1 - patternAlpha) * (1 - shimmerAlpha)]) {
        expect(alpha).toBeGreaterThan(0);
        for (const ink of INKS) {
          expect(worst(slug, scheme, () => val(scheme, "ink", ink).rgb, alpha), ink).toBeGreaterThanOrEqual(4.5);
        }
        expect(worst(slug, scheme, (v) => hexToRgb(v["--scope-accent-text"]), alpha)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each(["light", "dark"] as const)("%s: the accent edge reads at 3:1 there", (scheme) => {
      expect(worst(slug, scheme, (v) => hexToRgb(v["--scope-accent"]))).toBeGreaterThanOrEqual(3);
    });

    it.each(["light", "dark"] as const)("%s: status glyphs and the focus ring read at 3:1 there, or no worse than on the base sky", (scheme) => {
      // Status and focus are base tokens, never themed. On the light scheme's night sky four of them
      // (done, working, waiting, attention) already fall under 3:1 with no room at all: a base-token
      // defect recorded in docs/design/themes/README.md §5. A room must not make any of them worse
      // beyond its own tint's small cast, and must hold 3:1 wherever the base sky does.
      for (const fg of [...GLYPHS.map((st) => ["status", st]), ["line", "focus"]] as const) {
        const rgb = val(scheme, fg[0], fg[1]).rgb;
        const floor = Math.min(3, baseWorst(scheme, rgb) - 0.2);
        expect(worst(slug, scheme, () => rgb), fg[1]).toBeGreaterThanOrEqual(floor);
      }
    });

    it.each(["light", "dark"] as const)("%s: text on the accent fill (the primary button) reads at 4.5:1", (scheme) => {
      const v = deriveBrand(room)[scheme];
      expect(contrast(hexToRgb(v["--scope-accent-ink"]), hexToRgb(v["--scope-accent"]))).toBeGreaterThanOrEqual(4.5);
    });

    it("keeps clear of every status hue (Arcadia's base rust is the one exemption: it is the house colour)", () => {
      if (slug !== "arcadia") expect(statusHueClash(room.accent)).toBeNull();
    });

    it("has a one-colour mark inside the 24-unit box", () => {
      expect(room.mark.kind).toBe("path");
      const d = room.mark.kind === "path" ? room.mark.d : "";
      for (const n of d.match(/-?\d+(\.\d+)?/g)!.map(Number)) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(24);
      }
    });

    it("matches its theme file in docs/design/themes", () => {
      const file = JSON.parse(readFileSync(join(docs, "themes", `${slug}.theme.json`), "utf8"));
      const ext = file.$extensions["com.arcadia.brand"];
      expect(file.color.brand.accent.$value.hex).toBe(room.accent);
      expect(file.color.brand.tint?.$value.alpha).toBe(room.tintAlpha);
      expect(ext.name).toBe(room.name);
      expect(ext.sky).toBe(room.sky);
      const svg = readFileSync(join(docs, "themes", ext.mark), "utf8");
      expect(svg).toContain(`d="${room.mark.kind === "path" ? room.mark.d : ""}"`);
      const [r, g, b] = hexToRgb(room.accent);
      file.color.brand.accent.$value.components.forEach((c: number, i: number) => expect(c).toBeCloseTo([r, g, b][i], 3));
    });
  });

  it("tells the rooms apart at a glance: accents and daylight skies differ clearly in both schemes", () => {
    const lab = (hex: string) => {
      const [L, C, H] = toOklch(hexToRgb(hex));
      const h = (H * Math.PI) / 180;
      return [L, C * Math.cos(h), C * Math.sin(h)];
    };
    const dist = (a: string, b: string) => Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));
    const noon = (sky: SkyName, dark: boolean) => {
      const [r, g, b] = skyAt(0.5, dark, roomSkyTable(sky))[1];
      return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    };
    for (const scheme of ["light", "dark"] as const) {
      for (let i = 0; i < SLUGS.length; i += 1) {
        for (let j = i + 1; j < SLUGS.length; j += 1) {
          const [a, b] = [ROOM_THEMES[SLUGS[i]], ROOM_THEMES[SLUGS[j]]];
          expect(dist(deriveBrand(a)[scheme]["--scope-accent"], deriveBrand(b)[scheme]["--scope-accent"]), `${SLUGS[i]}/${SLUGS[j]} accent`).toBeGreaterThan(0.1);
          expect(dist(noon(a.sky, scheme === "dark"), noon(b.sky, scheme === "dark")), `${SLUGS[i]}/${SLUGS[j]} sky`).toBeGreaterThan(0.04);
        }
      }
    }
  });

  it("shares one night: every room's night rows are the base sol's, so the stars and system weather stay one house", () => {
    for (const sky of Object.keys(ROOM_SKIES) as SkyName[]) {
      for (const dark of [false, true]) {
        for (const p of [0, 0.1, 0.9]) expect(skyAt(p, dark, roomSkyTable(sky))).toEqual(skyAt(p, dark));
      }
    }
  });

  it("re-hues without moving lightness, so contrast is the base sky's", () => {
    const [L] = toOklch(hexToRgb("#a45c36"));
    const moved = toOklch(fromOklch([L, toOklch(hexToRgb("#a45c36"))[1], 205]));
    expect(moved[0]).toBeCloseTo(L, 1);
  });
});
