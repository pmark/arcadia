import { StatusGlyph } from "./StatusGlyph.tsx";

/** DESIGN.md §6.6: the place changes at once, with a line saying what it is reading. */
export function Reading({ what }: { what: string }) {
  return (
    <p className="reading" role="status">
      <StatusGlyph status="working" size="md" label="Reading" />
      Reading {what}…
    </p>
  );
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
