import type { Persona, PersonaId } from "../contract/operator.ts";
import { INSIGNIA_STROKE, INSIGNIAS } from "../design/insignia.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/** A persona's identity glyph (design/insignia.ts). */
export function Insignia({ persona, size = "lg", plate = false, people, decorative = false }: { persona: PersonaId; size?: GlyphSize; plate?: boolean; people?: Persona[]; decorative?: boolean }) {
  const p = people?.find((x) => x.id === persona);
  const name = p ? `${p.name}, ${p.title}` : persona[0].toUpperCase() + persona.slice(1);
  const { path, dot } = INSIGNIAS[persona];
  const svg = (
    <svg
      className={`insignia sz-${size}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={INSIGNIA_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {!decorative && <title>{name}</title>}
      <path d={path} />
      {dot && <circle cx={dot[0]} cy={dot[1]} r={dot[2]} fill="currentColor" stroke="none" />}
    </svg>
  );
  return plate ? <span className={`insignia-plate sz-${size}`}>{svg}</span> : svg;
}
