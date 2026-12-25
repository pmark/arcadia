import "../styles/card-pattern.css";

/** Decorative siblings of the content in a .card-surface. */
export function CardPattern({ loading = false, wide = false }: { loading?: boolean; wide?: boolean }) {
  return (
    <>
      <span className="card-pattern" aria-hidden="true" />
      {loading && <span className="card-shimmer" data-wide={wide ? "" : undefined} aria-hidden="true" />}
    </>
  );
}
