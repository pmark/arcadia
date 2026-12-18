import type { Status } from "../contract/operator.ts";
import { STATUS_WORD } from "../design/status.ts";

/** xs is the room's 18-unit insignia plate (a thread row's "who"). */
export type GlyphSize = "xs" | "sm" | "md" | "lg" | "xl";

/**
 * DESIGN.md §3 status vocabulary: one shape + colour role per state, with the
 * word as its accessible name. Drawn on a 16-unit grid.
 */
export function StatusGlyph({ status, size = "md", label, still = false }: { status: Status; size?: GlyphSize; label?: string; still?: boolean }) {
  const name = label ?? STATUS_WORD[status];
  const color = `var(--color-status-${status})`;
  // still: a past event or a key, drawn without motion (DESIGN.md §5a Feeds).
  return (
    <svg className={`glyph sz-${size}`} data-status={status} data-still={still ? "" : undefined} viewBox="0 0 16 16" role="img" aria-label={name}>
      <title>{name}</title>
      {shape(status, color)}
    </svg>
  );
}

function shape(status: Status, color: string) {
  switch (status) {
    case "done":
      return <circle cx="8" cy="8" r="6.5" fill={color} />;
    case "working":
      return (
        <>
          <circle cx="8" cy="8" r="5.5" fill="none" stroke={color} strokeOpacity="0.35" strokeWidth="2.5" />
          <path className="glyph-arc" d="M8 2.5 A5.5 5.5 0 0 1 13.5 8" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
        </>
      );
    case "waiting":
      return <path d="M10.8 3.2 A5.5 5.5 0 1 1 5.2 3.2" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />;
    case "attention":
      return <path d="M8 1.5 L15 14 H1 Z" fill={color} strokeLinejoin="round" stroke={color} strokeWidth="1" />;
    case "blocked":
      return <rect x="2" y="2" width="12" height="12" rx="1.5" fill={color} />;
    case "failed":
      return (
        <>
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d="M5.3 5.3 L10.7 10.7 M10.7 5.3 L5.3 10.7" stroke="var(--color-ink-inverse)" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case "idle":
      return <circle cx="8" cy="8" r="5.5" fill="none" stroke={color} strokeWidth="2" strokeDasharray="2.6 2.2" />;
    default:
      return <path d="M8 1.5 L14.5 8 L8 14.5 L1.5 8 Z" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />;
  }
}

/** Glyph plus the status word in type.label, for places with no hover. */
export function StatusPair({ status, size = "md", word }: { status: Status; size?: GlyphSize; word?: string }) {
  return (
    <span className="status-pair">
      <StatusGlyph status={status} size={size} label={word} />
      <span className="t-label" aria-hidden="true">
        {word ?? STATUS_WORD[status]}
      </span>
    </span>
  );
}
