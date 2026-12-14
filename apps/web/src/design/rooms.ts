/**
 * The rooms: each current Project's colour, mark and sky (docs/design/themes/README.md).
 *
 * Colour and mark are an ordinary Brand (DESIGN.md §4), derived by brand.ts.
 * The sky is a room's own daylight: the shared Mars sol (its clock, night,
 * stars and weather) keeps running, and only the hue of the day and twilight
 * rows changes. Lightness and chroma are kept, so the panels the sky shows
 * through hold the same contrast; rooms.test.ts proves it for every room.
 *
 * Keys are the loop's Project slugs. The theme files in docs/design/themes
 * carry the same values; rooms.test.ts keeps the two in step.
 */
import type { Brand } from "../contract/operator.ts";
import { SKY, type SkyRow } from "../sky/sol-phase.ts";
import { fromOklch, hexToRgb, rgbToHex, toOklch } from "./brand.ts";

export type SkyName = "mars-sol" | "olivine" | "trail" | "morning-calm" | "encore";

export interface RoomSky {
  name: string;
  /** One line, for the Settings row and the accessible description. */
  says: string;
  /** OKLCH hue for the day rows (phase 0.32 to 0.74); null keeps Mars. */
  dayHue: number | null;
  /** OKLCH hue for the sunrise and sunset rows (0.25, 0.775); null keeps Mars. */
  twilightHue: number | null;
}

/** Rows by phase: night rows (0, 0.2, 0.83, 1) are never touched, so every room shares one night and its stars. */
const DAY_ROWS = new Set([0.32, 0.5, 0.68, 0.74]);
const TWILIGHT_ROWS = new Set([0.25, 0.775]);

export const ROOM_SKIES: Record<SkyName, RoomSky> = {
  "mars-sol": { name: "Mars sol", says: "Butterscotch day, blue sunset: Mission Control's own sky.", dayHue: null, twilightHue: null },
  olivine: { name: "Olivine", says: "Green-mineral day with the studio's rust at sunset.", dayHue: 130, twilightHue: 40 },
  trail: { name: "Trail sky", says: "Clear teal day with a golden hour, like the game's sky and sun.", dayHue: 205, twilightHue: 80 },
  "morning-calm": { name: "Morning calm", says: "Soft periwinkle day with a peach sunrise, the practice's sun on its horizon.", dayHue: 265, twilightHue: 25 },
  encore: { name: "Encore", says: "Magenta stage light by day, a cool blue house at sunset.", dayHue: 335, twilightHue: 235 }
};

export interface RoomTheme extends Brand {
  sky: SkyName;
}

/* Marks: one-colour 24x24 paths, filled even-odd (components/Mark.tsx), each drawn from the Project's own icon. */
const MARK = {
  /** Arcadia: the A of Arcadia Mission Control, an open triangle. */
  arcadia: "M12 3 L21 20 H3 Z M12 9 L16.5 17.5 H7.5 Z",
  /** MartianRover: treads in orbit (the studio's favicon): an orbit ring, Mars, two rover tracks across it. */
  martianrover:
    "M1 12 A11 11 0 1 0 23 12 A11 11 0 1 0 1 12 Z M2.4 12 A9.6 9.6 0 1 1 21.6 12 A9.6 9.6 0 1 1 2.4 12 Z " +
    "M4.6 12 A7.4 7.4 0 1 0 19.4 12 A7.4 7.4 0 1 0 4.6 12 Z " +
    "M6.48 14.77 L17.38 8.97 L18.09 10.29 L7.18 16.09 Z M8.81 16.70 L17.68 11.98 L18.39 13.30 L9.51 18.02 Z",
  /** Private Practice Now: the sun rising over the horizon (its favicon). */
  ppn: "M5 14.5 A7 7 0 0 1 19 14.5 Z M2 16.5 H22 V18.5 H2 Z",
  /** MIDI Opener: two beamed eighth notes. */
  "midi-opener":
    "M11 18 L11 8.24 L9.6 8.5 L9.6 15.46 A3 3 0 1 0 11 18 Z M21 16 L21 6.4 L19.6 6.66 L19.6 13.46 A3 3 0 1 0 21 16 Z M9.6 8.5 L21 6.4 L21 3.4 L9.6 5.5 Z",
  /** Number Trek: the game's icon, a plus in a sun. */
  "number-trek": "M2 12 A10 10 0 1 0 22 12 A10 10 0 1 0 2 12 Z M10.2 6 H13.8 V10.2 H18 V13.8 H13.8 V18 H10.2 V13.8 H6 V10.2 H10.2 Z"
} as const;

export const ROOM_THEMES: Record<string, RoomTheme> = {
  arcadia: { name: "Arcadia", accent: "#c43f16", mark: { kind: "path", d: MARK.arcadia }, sky: "mars-sol" },
  martianrover: { name: "MartianRover", accent: "#6b7d2a", tintAlpha: 0.05, mark: { kind: "path", d: MARK.martianrover }, sky: "olivine" },
  ppn: { name: "Private Practice Now", accent: "#102443", tintAlpha: 0.04, mark: { kind: "path", d: MARK.ppn }, sky: "morning-calm" },
  "midi-opener": { name: "MIDI Opener", accent: "#a23b84", tintAlpha: 0.05, mark: { kind: "path", d: MARK["midi-opener"] }, sky: "encore" },
  "number-trek": { name: "Number Trek", accent: "#00a093", tintAlpha: 0.06, mark: { kind: "path", d: MARK["number-trek"] }, sky: "trail" }
};

/** A colour with its OKLCH hue moved, lightness and chroma kept (gamut-clamped). */
function rehue(hex: string, hue: number | null): string {
  if (hue === null) return hex;
  const [L, C] = toOklch(hexToRgb(hex));
  return rgbToHex(fromOklch([L, C, hue]));
}

/** The base sol table with a room's day and twilight rows re-hued. Mars sol returns the base table itself. */
export function roomSkyTable(sky: SkyName): Record<"light" | "dark", SkyRow[]> {
  const { dayHue, twilightHue } = ROOM_SKIES[sky];
  if (dayHue === null && twilightHue === null) return SKY;
  const one = (rows: SkyRow[]) =>
    rows.map(([p, ...cols]): SkyRow => {
      const hue = DAY_ROWS.has(p) ? dayHue : TWILIGHT_ROWS.has(p) ? twilightHue : null;
      const [a, b, c] = cols.map((x) => rehue(x, hue));
      return [p, a, b, c];
    });
  return { light: one(SKY.light), dark: one(SKY.dark) };
}
