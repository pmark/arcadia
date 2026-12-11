import type { Persona, PersonaId } from "../contract/operator.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/**
 * Persona identity glyphs, drawn from docs/design/arcadia-agent-insignia-prompts.md
 * ("Eight identity glyphs") as single-colour strokes on a 24-unit grid. Iris has
 * no glyph in that document yet; hers is provisional (the shaping arc).
 */
const GLYPHS: Record<PersonaId, React.ReactNode> = {
  // The gathering stem: three branches of differing height from one junction.
  rowan: <path d="M12 21 V13.5 M12 13.5 Q12 9 12 4 M12 13.5 Q7 12 5 6 M12 13.5 Q17 12.5 19 8" />,
  // The evidence trace: bent path, then a detached point beyond its end.
  mira: (
    <>
      <path d="M3 18 H7 Q10 18 10.5 13 Q11 9 14 9 H16" />
      <circle cx="20.2" cy="9" r="1.9" fill="currentColor" stroke="none" />
    </>
  ),
  // The fitted joint: two right-angle pieces facing across a stepped channel.
  ellis: <path d="M4 4 V10 Q4 12 6 12 H10 M20 20 V14 Q20 12 18 12 H14" />,
  // The opposing premise: two offset inward bends.
  nadia: <path d="M5 4 L9 9 L5 14 M19 10 L15 15 L19 20" />,
  // The inspected corner: square with its upper-right corner open, a short inner stroke.
  sage: (
    <>
      <path d="M14 3.5 H6 Q3.5 3.5 3.5 6 V18 Q3.5 20.5 6 20.5 H18 Q20.5 20.5 20.5 18 V10" />
      <path d="M10 14 L14 10" />
    </>
  ),
  // The comparison bars: two equal bars and a separate short upright.
  quinn: <path d="M3 8.5 H14 M3 15.5 H14 M19.5 9.5 V14.5" />,
  // The sampled columns: three capsules, centre tallest, right shortest.
  vida: <path d="M6 20 V11 M12 20 V4.5 M18 20 V14.5" />,
  // The clear ribbon: one stroke, crest left of centre, valley right of centre.
  clara: <path d="M2.5 16 Q6 15 8.5 10 Q10.5 6.5 12.5 11 Q14.5 16 17 13 Q19 10.5 21.5 10" />,
  // Provisional: the shaping arc, an open curve with a guide point.
  iris: (
    <>
      <path d="M4 19 Q4 6 17 5" />
      <path d="M9 19 Q9 11 17 10.5" />
      <circle cx="19.5" cy="17.5" r="1.9" fill="currentColor" stroke="none" />
    </>
  )
};

export function Insignia({ persona, size = "lg", plate = false, people }: { persona: PersonaId; size?: GlyphSize; plate?: boolean; people?: Persona[] }) {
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
      role="img"
      aria-label={name}
    >
      <title>{name}</title>
      {GLYPHS[persona]}
    </svg>
  );
  return plate ? <span className={`insignia-plate sz-${size}`}>{svg}</span> : svg;
}
