/**
 * The agents' insignias as data: one single-colour stroke each on the same
 * 24-unit grid, with enough open space to keep its silhouette at the smallest
 * size. `components/Insignia.tsx` draws them on screen and `world/models.ts`
 * builds them in 3D, so a changed insignia changes in both.
 */
import type { PersonaId } from "../contract/operator.ts";

export interface InsigniaShape {
  /** The stroke, as an SVG path. */
  path: string;
  /** A filled point: across, down, radius. */
  dot?: readonly [number, number, number];
}

/** How thick the stroke is, on the same grid. */
export const INSIGNIA_STROKE = 2.6;

export const INSIGNIAS: Record<PersonaId, InsigniaShape> = {
  // Confluence: three paths meet at one junction.
  rowan: { path: "M4 5h2c3 0 4 7 7 7h7M4 12h9M4 19h2c3 0 4-7 7-7" },
  // Search sweep: an open lens and a point of interest.
  mira: { path: "M19 8a7.8 7.8 0 1 0-3.7 11.3", dot: [19.8, 15.25, 2] },
  // Fitted joint: two right-angle pieces facing across a stepped channel.
  ellis: { path: "M4 5h5v5h6M20 19h-5v-5H9" },
  // Counterpoint: opposing strokes.
  nadia: { path: "M4 5l6 4-6 4M20 11l-6 4 6 4" },
  // Inspection corner: an open square and a short interior stroke.
  sage: { path: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l5-5" },
  // Matched measures: two comparisons with the same reference.
  quinn: { path: "M3.5 8H12m-8.5 8H12m5-8h3.5M17 16h3.5" },
  // Vital samples: three uprights of different heights.
  vida: { path: "M5.5 18v-5M12 18V5.5M18.5 18V9" },
  // Clear line: one continuous, flowing stroke.
  clara: { path: "M3.5 15h3.25c4.75 0 3.75-6 7.25-6 2.25 0 2.25 2 4.5 2h2" },
  // Aperture: an eye with a central focal point.
  iris: { path: "M3 12Q12 2.75 21 12Q12 21.25 3 12Z", dot: [12, 12, 2.05] }
};
