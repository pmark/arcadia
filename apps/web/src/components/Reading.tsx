import { StatusGlyph } from "./StatusGlyph.tsx";
import { CardPattern } from "./CardPattern.tsx";

/** DESIGN.md §6.6: the place changes at once, with a line saying what it is reading. */
export function Reading({ what, card }: { what: string; card?: "standard" | "wide" }) {
  const message = (
    <p className="reading" role="status">
      <StatusGlyph status="working" size="md" label="Reading" />
      Reading {what}…
    </p>
  );
  return card ? (
    <div className="panel card-surface reading-card">
      <CardPattern loading wide={card === "wide"} />
      {message}
    </div>
  ) : message;
}

export function Failed({ error }: { error: Error }) {
  return (
    <div className="panel error row" role="alert">
      <StatusGlyph status="failed" size="lg" />
      <p className="grow" style={{ margin: 0 }}>
        {error.message}
      </p>
    </div>
  );
}

/**
 * A refresh failed but older data is still on screen: say so quietly, beside
 * the data, until the next good read clears it.
 */
export function Stale({ read }: { read: { state: string; error?: Error; data?: unknown } }) {
  if (read.state !== "error" || read.data === undefined) return null;
  return (
    <p className="stale" role="status" title={read.error?.message}>
      <StatusGlyph status="failed" size="sm" label="Not refreshed" />
      Not refreshed. Showing what was last read.
    </p>
  );
}
