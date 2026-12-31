import type { Persona, PersonaId } from "../contract/operator.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/**
 * Persona identity glyphs. Each is a single-colour mark on the same 24-unit
 * grid, with enough open space to keep its silhouette at the smallest size.
 */
const GLYPHS: Record<PersonaId, React.ReactNode> = {
  // Confluence: three paths meet at one junction.
  rowan: <path d="M4 5h2c3 0 4 7 7 7h7M4 12h9M4 19h2c3 0 4-7 7-7" />,
  // Search sweep: an open lens and a point of interest.
  mira: (
    <>
      <path d="M19 8a7.8 7.8 0 1 0-3.7 11.3" />
      <circle cx="19.8" cy="15.25" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  // Fitted joint: two right-angle pieces facing across a stepped channel.
  ellis: <path d="M4 5h5v5h6M20 19h-5v-5H9" />,
  // Counterpoint: opposing strokes.
  nadia: <path d="M4 5l6 4-6 4M20 11l-6 4 6 4" />,
  // Inspection corner: an open square and a short interior stroke.
  sage: <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l5-5" />,
  // Matched measures: two comparisons with the same reference.
  quinn: <path d="M3.5 8H12m-8.5 8H12m5-8h3.5M17 16h3.5" />,
  // Vital samples: three uprights of different heights.
  vida: <path d="M5.5 18v-5M12 18V5.5M18.5 18V9" />,
  // Clear line: one continuous, flowing stroke.
  clara: <path d="M3.5 15h3.25c4.75 0 3.75-6 7.25-6 2.25 0 2.25 2 4.5 2h2" />,
  // Aperture: an eye with a central focal point.
  iris: (
    <>
      <path d="M3 12Q12 2.75 21 12Q12 21.25 3 12Z" />
      <circle cx="12" cy="12" r="2.05" fill="currentColor" stroke="none" />
    </>
  )
};

export function Insignia({ persona, size = "lg", plate = false, people, decorative = false }: { persona: PersonaId; size?: GlyphSize; plate?: boolean; people?: Persona[]; decorative?: boolean }) {
  const p = people?.find((x) => x.id === persona);
  const name = p ? `${p.name}, ${p.title}` : persona[0].toUpperCase() + persona.slice(1);
  const svg = (
    <svg
      className={`insignia sz-${size}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {!decorative && <title>{name}</title>}
      {GLYPHS[persona]}
    </svg>
  );
  return plate ? <span className={`insignia-plate sz-${size}`}>{svg}</span> : svg;
}
