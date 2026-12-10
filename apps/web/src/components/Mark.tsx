import type { Brand } from "../contract/operator.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/** A portfolio's or Project's brand mark (DESIGN.md §4): reads in one colour. */
export function Mark({ brand, size = "lg", fallback }: { brand: Brand | null; size?: GlyphSize; fallback: string }) {
  const name = brand?.name ?? fallback;
  if (!brand) {
    return (
      <span className={`mark sz-${size}`} role="img" aria-label={name}>
        {fallback.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  if (brand.mark.kind === "emoji") {
    return (
      <span className={`mark sz-${size}`} role="img" aria-label={name}>
        {brand.mark.value}
      </span>
    );
  }
  return (
    <span className={`mark sz-${size}`} role="img" aria-label={name}>
      <svg viewBox="0 0 24 24" width="70%" height="70%" aria-hidden="true">
        <path d={brand.mark.d} fill="currentColor" fillRule="evenodd" />
      </svg>
    </span>
  );
}
