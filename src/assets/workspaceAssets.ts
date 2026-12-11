/**
 * Workspace assets: development pictures, recordings and other media that
 * belong to a Project but not to its repository (design screenshots, QA
 * captures, concept art, report evidence). Arcadia is an open-source Project
 * like any other, so its repository carries code and the documents people
 * read; the media an operator's agents make while working live in the
 * operator's workspace, beside the Project's database and loop state.
 *
 * Layout: <workspace>/assets/<project slug>/<key>, where a key is a relative
 * path of plain segments (e.g. design/project-coordinator/1-room-working.jpg).
 * A document cites one as `asset:<project>/<key>`; `arcadia asset path`
 * resolves it here and the operator app serves it at
 * /api/v1/assets/<project>/<key>. Media that ship (the public site, the web
 * app's own icons) stay committed; scripts/check-large-files.mjs enforces it.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const ASSET_REF_PREFIX = "asset:";
export const MAX_ASSET_BYTES = 64 * 1024 * 1024;
const MAX_DEPTH = 8;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Media types a workspace asset may have, by extension, with the type the app serves it as. */
export const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf"
};

export function assetsRoot(workspacePath: string): string {
  return path.join(workspacePath, "assets");
}

export function safeProjectSlug(slug: unknown): string | null {
  return typeof slug === "string" && SLUG.test(slug) ? slug : null;
}

/** A relative key of plain segments with an allowed media extension, or null. */
export function safeAssetKey(key: unknown): string | null {
  if (typeof key !== "string") return null;
  const segments = key.split("/");
  if (segments.length === 0 || segments.length > MAX_DEPTH) return null;
  if (!segments.every((s) => SEGMENT.test(s) && !s.includes(".."))) return null;
  return ASSET_TYPES[path.extname(key).toLowerCase()] ? key : null;
}

export interface AssetRef {
  project: string;
  key: string;
}

/** Parses `asset:<project>/<key>` (the prefix is optional). */
export function parseAssetRef(ref: string): AssetRef | null {
  const body = ref.startsWith(ASSET_REF_PREFIX) ? ref.slice(ASSET_REF_PREFIX.length) : ref;
  const slash = body.indexOf("/");
  if (slash < 0) return null;
  const project = safeProjectSlug(body.slice(0, slash));
  const key = safeAssetKey(body.slice(slash + 1));
  return project && key ? { project, key } : null;
}

export function formatAssetRef(ref: AssetRef): string {
  return `${ASSET_REF_PREFIX}${ref.project}/${ref.key}`;
}

export function assetFile(workspacePath: string, ref: AssetRef): string {
  return path.join(assetsRoot(workspacePath), ref.project, ...ref.key.split("/"));
}

/** The app link for an asset, when the operator app's URL is known. */
export function assetUrl(appUrl: string, ref: AssetRef): string {
  return `${appUrl.replace(/\/+$/, "")}/api/v1/assets/${ref.project}/${ref.key.split("/").map(encodeURIComponent).join("/")}`;
}

/** The slug in PROJECT.md's frontmatter at the repository root containing cwd, or null. */
export function projectSlugFrom(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (;;) {
    const file = path.join(dir, "PROJECT.md");
    if (existsSync(file)) {
      const match = /^---\n[\s\S]*?^slug:\s*["']?([a-z0-9-]+)["']?\s*$[\s\S]*?^---/m.exec(readFileSync(file, "utf8"));
      return match ? safeProjectSlug(match[1]) : null;
    }
    if (existsSync(path.join(dir, ".git"))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export interface AddedAsset {
  ref: string;
  file: string;
  bytes: number;
  replaced: boolean;
}

/**
 * Copies a media file into the workspace store under key. Refuses links,
 * non-files, oversize files and keys that aren't plain; replaces an existing
 * asset only with `replace`.
 */
export function addAsset(workspacePath: string, ref: AssetRef, source: string, options: { replace?: boolean } = {}): AddedAsset {
  const stat = lstatSync(source, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error(`${source} is not a plain file.`);
  if (stat.size > MAX_ASSET_BYTES) throw new Error(`${source} is over ${MAX_ASSET_BYTES / 1024 / 1024} MiB.`);
  const target = assetFile(workspacePath, ref);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error(`${formatAssetRef(ref)} exists and is not a plain file.`);
  if (existing && !options.replace) throw new Error(`${formatAssetRef(ref)} already exists; pass --replace to overwrite it.`);
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
  return { ref: formatAssetRef(ref), file: target, bytes: stat.size, replaced: Boolean(existing) };
}

export interface ListedAsset {
  ref: string;
  bytes: number;
}

/** Every asset of a project, optionally under a key prefix (a folder), sorted by key. */
export function listAssets(workspacePath: string, project: string, prefix = ""): ListedAsset[] {
  const root = path.join(assetsRoot(workspacePath), project);
  const out: ListedAsset[] = [];
  const walk = (dir: string, rel: string[]): void => {
    if (rel.length > MAX_DEPTH) return;
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      const parts = [...rel, name];
      if (stat.isDirectory()) walk(full, parts);
      else if (stat.isFile()) {
        const key = safeAssetKey(parts.join("/"));
        if (key && key.startsWith(prefix)) out.push({ ref: formatAssetRef({ project, key }), bytes: statSync(full).size });
      }
    }
  };
  walk(root, []);
  return out;
}
