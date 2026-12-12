import { existsSync, realpathSync } from "node:fs";
import { extname, isAbsolute, relative, resolve } from "node:path";

/** A repo-relative .md path inside the repo, links followed and checked again; null when it would lead out. */
export function safePath(repoPath: string, rel: string): string | null {
  if (!rel || isAbsolute(rel) || extname(rel).toLowerCase() !== ".md") return null;
  const root = resolve(repoPath);
  const full = resolve(root, rel);
  const inside = (r: string, f: string) => {
    const d = relative(r, f);
    return d !== "" && !d.startsWith("..") && !isAbsolute(d);
  };
  if (!inside(root, full)) return null;
  if (existsSync(full)) {
    // Follow links, then check again, so a symlink can't lead out of the repo.
    try {
      if (!inside(realpathSync(root), realpathSync(full))) return null;
    } catch {
      return null;
    }
  }
  return full;
}
