/** Points on, or down while what it folds is open. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
      <path d={open ? "M4 6 L8 10 L12 6" : "M6 4 L10 8 L6 12"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
