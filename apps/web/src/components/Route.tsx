import { withoutCode } from "../design/titles.ts";
import type { Status } from "../contract/operator.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

/**
 * Progress as a route with stops (DESIGN.md §5): done stops filled, the
 * current one ringed, ahead ones outlined. "3 of 5 stops" is the text behind it.
 */
export function Route({ stops, label }: { stops: { status: Status; title: string }[]; label?: string }) {
  const done = stops.filter((s) => s.status === "done").length;
  const name = `${label ? `${label}: ` : ""}${done} of ${stops.length} stops done`;
  if (stops.length === 0) return null;
  return (
    <div className="route" role="img" aria-label={name} title={name}>
      {stops.map((stop, i) => (
        <span key={i} className="row-tight" style={{ flex: i === 0 ? "none" : 1 }}>
          {i > 0 && <span className="route-leg" data-done={stops[i - 1].status === "done" ? "" : undefined} />}
          <StatusGlyph status={stop.status} size="sm" label={`${withoutCode(stop.title)}: ${stop.status}`} />
        </span>
      ))}
    </div>
  );
}
