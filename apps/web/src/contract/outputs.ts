/**
 * Outputs: what a reply delivered (docs/design/library/README.md).
 *
 * An output is one object: a kind, a name, who made it and when. A message
 * carries its outputs in an `outputs` part; the same objects are appended to
 * the Project's ledger in the workspace asset store
 * (<workspace>/assets/<project>/library.jsonl, server/library.ts), which the
 * Library view reads. Nothing here reads git.
 *
 * Outputs come from what workers and Rowan already name: a worker outcome's
 * `links` (a GitHub PR, an `asset:<project>/<key>` ref, any other web link)
 * and the `asset:` refs Rowan cites in its own replies.
 */
import type { PersonaId } from "./operator.ts";

export type OutputKind = "picture" | "recording" | "pr" | "design" | "report" | "file";

export interface Output {
  /** Stable: the same link from the same task is the same output. */
  id: string;
  kind: OutputKind;
  title: string;
  /** The persona that made it. */
  by: PersonaId;
  at: string;
  /** The task whose worker delivered it, when one did. */
  task?: string;
  /** A workspace asset key under the Project (`asset:<project>/<asset>`). */
  asset?: string;
  /** A web link (a PR, an artifact, a page). */
  url?: string;
}

/** A reply shows this many rows; the rest are in the Library. */
export const OUTPUTS_SHOWN = 3;

export const OUTPUT_KIND_WORD: Record<OutputKind, string> = {
  picture: "Picture",
  recording: "Recording",
  pr: "Pull request",
  design: "Design",
  report: "Report",
  file: "File"
};

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PICTURE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"]);
const RECORDING = new Set(["mp4", "webm", "mov", "mp3", "m4a", "wav", "flac", "ogg"]);
/** Every `asset:` ref in a text (a reply's words or a link list). */
const ASSET_REF = /asset:([a-z0-9][a-z0-9-]{0,63})\/([A-Za-z0-9][A-Za-z0-9._/-]{0,800}[A-Za-z0-9])/g;

const ext = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";

/** A key of plain segments (no `..`, no empty parts), or null. */
export function plainAssetKey(key: string): string | null {
  const segments = key.split("/");
  return segments.length > 0 && segments.length <= 8 && segments.every((s) => SEGMENT.test(s) && !s.includes("..")) ? key : null;
}

/** Whether the app's asset route serves this key (server/workspaceAssets.ts ASSET_TYPES). */
export function servedAsset(key: string): boolean {
  const e = ext(key);
  return PICTURE.has(e) || RECORDING.has(e) || e === "pdf" || e === "md";
}

/** Whether an asset previews as Markdown in the Library (reports and designs). */
export const markdownAsset = (key: string | undefined): boolean => !!key && ext(key) === "md";

/** What kind an asset is, from its extension and folder. */
export function assetKind(key: string): OutputKind {
  const e = ext(key);
  if (PICTURE.has(e)) return "picture";
  if (RECORDING.has(e)) return "recording";
  if (e === "md") return /(^|\/)design\//.test(key) ? "design" : "report";
  return "file";
}

/** A readable name from a file name: "phone-reply-light.png" reads "phone reply light". */
function nameOf(key: string): string {
  const last = key.split("/").at(-1) ?? key;
  const bare = last.replace(/\.[A-Za-z0-9]+$/, "").replace(/[-_]+/g, " ").trim();
  return bare || last;
}

function hash(text: string): string {
  // FNV-1a, 32 bits twice: short, stable and the same in the browser and on the server.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export interface OutputSource {
  /** The Project the message is in: `asset:` refs to another Project are not its outputs. */
  project: string;
  by: PersonaId;
  at: string;
  task?: string;
}

/**
 * The outputs a list of links names, in order, each once. A GitHub PR is a
 * `pr`; an `asset:<project>/<key>` of this Project is classed by its
 * extension; another web link is a `file`. GitHub issues, CI runs and
 * anything that isn't a web link or an asset are not outputs.
 */
export function outputsFromLinks(links: readonly string[], source: OutputSource): Output[] {
  const out: Output[] = [];
  const seen = new Set<string>();
  const push = (o: Omit<Output, "id" | "by" | "at" | "task">, identity: string) => {
    if (seen.has(identity)) return;
    seen.add(identity);
    out.push({ id: `out_${hash(`${source.project}|${source.task ?? ""}|${identity}`)}`, ...o, by: source.by, at: source.at, ...(source.task ? { task: source.task } : {}) });
  };
  for (const raw of links) {
    const link = raw.trim();
    if (link.startsWith("asset:")) {
      for (const asset of assetRefsIn(link, source.project)) push({ kind: assetKind(asset), title: nameOf(asset), asset }, `asset:${asset}`);
      continue;
    }
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const pr = /^\/[^/]+\/[^/]+\/pull\/(\d+)/.exec(url.pathname);
    if (url.hostname === "github.com" && pr) {
      const canonical = `https://github.com${url.pathname.split("/").slice(0, 5).join("/")}`;
      push({ kind: "pr", title: `PR ${pr[1]}`, url: canonical }, canonical);
      continue;
    }
    if (url.hostname === "github.com" && /\/(issues|actions|commit|compare)\b/.test(url.pathname)) continue;
    push({ kind: "file", title: nameOf(safeDecode(url.pathname.split("/").filter(Boolean).at(-1) ?? url.hostname)) || url.hostname, url: url.href }, url.href);
  }
  return out;
}

/** Decodes a URL path segment; malformed percent-encoding (a stray `%E0%A4%A`) stays as written. */
function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The asset keys of this Project cited as `asset:<project>/<key>` in a text, each once. */
export function assetRefsIn(text: string, project: string): string[] {
  const keys: string[] = [];
  for (const m of text.matchAll(ASSET_REF)) {
    if (m[1] !== project || !SLUG.test(m[1])) continue;
    const key = plainAssetKey(m[2].replace(/[.]+$/, ""));
    if (key && ext(key) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** The outputs part for a message, or none when there is nothing to show. */
export function outputsPart(items: Output[]): { kind: "outputs"; items: Output[] }[] {
  return items.length ? [{ kind: "outputs", items }] : [];
}

/* ---------- The Library (docs/design/library/README.md §4) ---------- */

/** A Library row: an output and the message (and thread) it came in. */
export type LibraryItem = Output & { message: string; thread?: string };

/** GET <api>/projects/<slug>/library: every output of a Project, newest first, read from the workspace asset store only. */
export const LIBRARY_ROUTE = /^\/projects\/([a-z0-9][a-z0-9-]{0,63})\/library$/;
export const libraryPath = (slug: string) => `/projects/${encodeURIComponent(slug)}/library`;

export interface LibraryView {
  items: LibraryItem[];
  at: string;
}

const time = (at: string) => {
  const t = Date.parse(at);
  return Number.isNaN(t) ? -Infinity : t;
};

/** Newest first; an output recorded later wins a tie, so the list reads as the ledger grew. */
export function newestFirst<T extends { at: string }>(items: readonly T[]): T[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => time(b.item.at) - time(a.item.at) || b.i - a.i)
    .map(({ item }) => item);
}
