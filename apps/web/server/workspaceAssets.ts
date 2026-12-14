/**
 * Serves workspace assets (src/assets/workspaceAssets.ts in the CLI, which
 * this mirrors without importing src/): GET /api/v1/assets/<project>/<key>
 * reads <assetsDir>/<project>/<key>. Read-only. A request names a project
 * slug and a key of plain segments; anything else, a link, or a file outside
 * the store is not found.
 */
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { extname, join, sep } from "node:path";

export const ASSET_ROUTE = /^\/assets\/([a-z0-9][a-z0-9-]{0,63})\/(.+)$/;
export const MAX_SERVED_ASSET_BYTES = 64 * 1024 * 1024;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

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
  ".pdf": "application/pdf",
  // Reports and designs, previewed as Markdown in the Library (docs/design/library/where-it-runs.md R17).
  // Served as plain text under the sandbox CSP and nosniff, so a browser shows it and never runs it; the Library renders it itself.
  ".md": "text/plain; charset=utf-8"
};

export interface AssetFile {
  type: string;
  bytes: Buffer;
}

export interface AssetReader {
  read(project: string, key: string): AssetFile | null;
}

/** A reader over <assetsDir>/<project>/<key>. */
export function workspaceAssetReader(assetsDir: string): AssetReader {
  return {
    read(project, key) {
      const segments = key.split("/");
      if (segments.length > 8 || !segments.every((s) => SEGMENT.test(s) && !s.includes(".."))) return null;
      const type = ASSET_TYPES[extname(key).toLowerCase()];
      if (!type) return null;
      const file = join(assetsDir, project, ...segments);
      let root: string;
      let real: string;
      try {
        // The project's own folder, so a link in one project can't serve another's file.
        root = realpathSync(join(assetsDir, project));
        real = realpathSync(file);
      } catch {
        return null;
      }
      if (!real.startsWith(root + sep)) return null;
      let fd: number;
      try {
        fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch {
        return null;
      }
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > MAX_SERVED_ASSET_BYTES) return null;
        const bytes = Buffer.alloc(stat.size);
        let read = 0;
        while (read < stat.size) {
          const n = readSync(fd, bytes, read, stat.size - read, read);
          if (n === 0) break;
          read += n;
        }
        return { type, bytes: bytes.subarray(0, read) };
      } catch {
        return null;
      } finally {
        closeSync(fd);
      }
    }
  };
}
