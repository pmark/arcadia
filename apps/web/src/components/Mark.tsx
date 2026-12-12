import type { Brand } from "../contract/operator.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/** A portfolio's or Project's brand mark (DESIGN.md §4): reads in one colour. */
export function Mark({ brand, size = "lg", fallback, decorative = false }: { brand: Brand | null; size?: GlyphSize; fallback: string; decorative?: boolean }) {
  const name = brand?.name ?? fallback;
  // Beside the project's name already spoken, the mark is for the eye only.
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": name };
  if (!brand) {
    return (
      <span className={`mark sz-${size}`} {...a11y}>
        {fallback.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  if (brand.mark.kind === "emoji") {
    return (
      <span className={`mark sz-${size}`} {...a11y}>
        {brand.mark.value}
      </span>
    );
  }
  return (
    <span className={`mark sz-${size}`} {...a11y}>
      <svg viewBox="0 0 24 24" width="70%" height="70%" aria-hidden="true">
        <path d={brand.mark.d} fill="currentColor" fillRule="evenodd" />
      </svg>
    </span>
  );
}
