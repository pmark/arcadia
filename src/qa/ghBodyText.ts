import { createHash } from "node:crypto";

/**
 * Issue #3373. `gh` (go-gh v2.17.0, `pkg/asciisanitizer`, JSON mode) rewrites JSON
 * control escapes in every API response into caret notation, so a pull-request
 * body that quotes the six characters backslash-u-0-0-1-b is read back as backslash,
 * caret, bracket. GitHub stores the right text; only the gh read is lossy, and the
 * mapping cannot be inverted (a real ESC after a backslash reads back the same).
 * This module is the forward mapping only: `caretSanitizeBody` says what gh would
 * return for a host-known body, so the host text can be compared with the gh text.
 */

/** C0 controls gh rewrites: everything below 0x20 except tab, newline, VT and CR. C1 (0x80-0x9f) is rewritten too. DEL (0x7f) is not. */
function caretFor(code: number): string | null {
  if (code <= 0x1f) return code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0d ? null : `^${String.fromCharCode(code + 0x40)}`;
  if (code >= 0x80 && code <= 0x9f) return `^${String.fromCharCode(code - 0x80 + 0x40)}`;
  return null;
}

/** A JSON escape text: backslash, lowercase u, 00, two hex digits (hex case-insensitive). Capital U is not an escape. */
const ESCAPE_TEXT = /\\u00([0-9a-fA-F]{2})/g;

function mapped(text: string, unmapped: ReadonlySet<number>): string {
  // One pass over the text escapes first (the backslash survives, the u00XX becomes the caret pair), then real
  // control characters. The second pass cannot create a new escape text, so the rule never loops.
  const escaped = text.replace(ESCAPE_TEXT, (whole: string, hex: string) => {
    // Escape TEXT is always sent escaped (a doubled backslash), so gh always rewrites it.
    const caret = caretFor(Number.parseInt(hex, 16));
    return caret === null ? whole : `\\${caret}`;
  });
  let out = "";
  for (const character of escaped) {
    const code = character.codePointAt(0) ?? 0;
    const caret = unmapped.has(code) ? null : caretFor(code);
    out += caret ?? character;
  }
  return out;
}

const SHORT_ESCAPE_CODES: ReadonlySet<number> = new Set([0x08, 0x0c]);

/**
 * What gh returns for `local`. U+0008 and U+000C have two possible wire forms (a short escape, which gh leaves
 * alone, or the six-character form, which it rewrites); no observed body has either, so both outcomes are
 * returned when the text contains one, and a comparison accepts either.
 */
export function caretSanitizeBodyVariants(local: string): string[] {
  const primary = mapped(local, new Set());
  if (![0x08, 0x0c].some((code) => local.includes(String.fromCharCode(code)))) return [primary];
  const alternative = mapped(local, SHORT_ESCAPE_CODES);
  return alternative === primary ? [primary] : [primary, alternative];
}

/**
 * The primary mapping (every mapped code point rewritten), exactly ONE pass. gh applies its sanitizer once on the
 * wire, so this is not idempotent (a control character before the text u001b yields text that itself contains
 * an escape): apply it once to the host text, never to its own output.
 */
export function caretSanitizeBody(local: string): string {
  return mapped(local, new Set());
}

export const CODERABBIT_TAIL_START = "\n\n<!-- This is an auto-generated comment: release notes by coderabbit.ai -->";
export const CODERABBIT_TAIL_END = "<!-- end of auto-generated comment: release notes by coderabbit.ai -->";

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export type GhBodyMatch =
  | { kind: "exact"; local: string }
  | { kind: "with-coderabbit-appendix"; local: string; appendix: string };

const CODERABBIT_MARKER = "<!-- coderabbit-ai-generated:v1 -->";
const CODERABBIT_HEADING = "## Summary by CodeRabbit";

/**
 * The shape of the block CodeRabbit appends (live: pmark/arcadia#3370): the start marker, the generated-by
 * marker, the summary heading, then bullet lines only, then the end marker last. Exactly one of each marker.
 * Prose between the markers, a second block or any text after the end marker is not CodeRabbit's block.
 */
function isCodeRabbitTail(rest: string): boolean {
  if (!rest.startsWith(CODERABBIT_TAIL_START)) return false;
  const trimmed = rest.trimEnd();
  if (!trimmed.endsWith(CODERABBIT_TAIL_END)) return false;
  const startMarker = CODERABBIT_TAIL_START.trim();
  const count = (needle: string) => rest.split(needle).length - 1;
  if (count(startMarker) !== 1 || count(CODERABBIT_TAIL_END) !== 1 || count(CODERABBIT_MARKER) !== 1 || count(CODERABBIT_HEADING) !== 1) return false;
  const inside = trimmed.slice(CODERABBIT_TAIL_START.length, trimmed.length - CODERABBIT_TAIL_END.length);
  const lines = inside.split("\n").map((line) => line.trimEnd());
  const first = lines.findIndex((line) => line !== "");
  if (lines[first] !== CODERABBIT_MARKER) return false;
  const heading = lines.findIndex((line, index) => index > first && line !== "");
  if (lines[heading] !== CODERABBIT_HEADING) return false;
  return lines.slice(heading + 1).every((line) => line === "" || /^ {0,4}[*-] \S/.test(line));
}

/**
 * Whether `ghBody` is consistent with what gh would return for `local`: exactly, or exactly plus the CodeRabbit
 * auto-generated block appended at the end (CodeRabbit edits the body of the PR it reviews). Anything else,
 * including a human edit, is no match. A match proves CONSISTENCY with the gh text, not what GitHub holds: the
 * mapping is not injective, so another preimage (a real ESC after a backslash instead of escape text, a body
 * round-tripped through gh, a planted record) can produce the same gh text. Accepted, low-impact residual.
 */
export function matchGhBody(local: string, ghBody: string): GhBodyMatch | null {
  for (const expected of caretSanitizeBodyVariants(local)) {
    if (expected === ghBody) return { kind: "exact", local };
    if (ghBody.startsWith(expected)) {
      const rest = ghBody.slice(expected.length);
      if (isCodeRabbitTail(rest)) {
        return { kind: "with-coderabbit-appendix", local, appendix: rest };
      }
    }
  }
  return null;
}

/** The text signature of the loss: a backslash then a caret pair gh writes (also true of text that really says that). */
export function looksCaretRewritten(ghBody: string): boolean {
  return /\\\^[@A-Z[\\\]^_]/.test(ghBody);
}

export interface BodyEvidence {
  bodySource: "host-render" | "gh";
  /** True when the gh text differs from the host text, or (gh source only) shows the rewrite's signature. */
  ghReadLossy: boolean;
  /** sha256 of the gh text: the unchanged `bodySha256` pin. */
  ghBodySha256: string;
  /** sha256 of the host text handed to the reviewer, when there was a forward match. */
  hostBodySha256: string | null;
  /** sha256 of the verbatim CodeRabbit block appended after the host text, when there was one. */
  appendixSha256: string | null;
  /** Why the host text was not used (never a gate input), or null. */
  note: string | null;
}

export interface BodyResolution {
  /** The body the reviewer is given as `body`. */
  reviewBody: string;
  /** Labelled UNVERIFIED third-party text that followed the host text on GitHub; null when none. */
  appendix: string | null;
  evidence: BodyEvidence;
}

/**
 * Chooses the body text the reviewer sees. `storedBodies` are the host's own records of bodies it wrote for this
 * branch. Exactly one distinct stored body must forward-match the gh text; none or several (or anything else)
 * means the gh text is used, and the loss is recorded, never raised.
 */
export function resolveReviewBody(ghBody: string, storedBodies: readonly string[]): BodyResolution {
  const ghBodySha256 = sha256Text(ghBody);
  const matches = new Map<string, GhBodyMatch>();
  for (const stored of new Set(storedBodies)) {
    const match = matchGhBody(stored, ghBody);
    if (match) matches.set(stored, match);
  }
  if (matches.size === 1) {
    const [match] = [...matches.values()];
    const differs = caretSanitizeBody(match.local) !== match.local;
    return {
      reviewBody: match.local,
      appendix: match.kind === "with-coderabbit-appendix" ? match.appendix : null,
      evidence: {
        bodySource: "host-render",
        ghReadLossy: differs,
        ghBodySha256,
        hostBodySha256: sha256Text(match.local),
        appendixSha256: match.kind === "with-coderabbit-appendix" ? sha256Text(match.appendix) : null,
        note: null
      }
    };
  }
  return {
    reviewBody: ghBody,
    appendix: null,
    evidence: {
      bodySource: "gh",
      ghReadLossy: looksCaretRewritten(ghBody),
      ghBodySha256,
      hostBodySha256: null,
      appendixSha256: null,
      note: storedBodies.length === 0
        ? "no host record of the written body"
        : matches.size > 1 ? "more than one recorded body matched the gh text" : "no recorded body matches the gh text (edited on GitHub, or written elsewhere)"
    }
  };
}

/**
 * Shown only when the reviewer holds the gh text and it shows the rewrite signature. Deliberately hedged: a
 * criterion that really quotes caret notation must not be equated with an escape.
 */
export const GH_LOSSY_CAVEAT =
  "The pull-request body below was read through gh, which rewrites JSON control escapes to caret notation. A `^X` pair may be literal text, a rewritten JSON control escape (`\\u00XX`) or a control character. Where a criterion depends on it, report not-checked, never pass.";
