/**
 * The links Arcadia finds for a project itself (docs/design/library/where-it-runs.md R9):
 * its GitHub repository, read from the folder's own .git/config, and for the
 * Lab its share address from lab.json. Plain file reads: no git process, no
 * network, nothing stored. A read that fails finds nothing.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FoundLink } from "../src/contract/places.ts";
import { githubOf } from "../../../src/loop/newProject.ts";
import { LAB_KIND } from "./lab.ts";

/** origin's address from a .git/config text, or null. */
export function originOf(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[remote\s+"origin"\]$/.test(line);
    else if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/.exec(line);
      if (m) return m[1].trim();
    }
  }
  return null;
}

const read = (file: string): string | null => {
  try {
    if (statSync(file).size > 256 * 1024) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** The links found for a project folder, each once. */
export function foundLinks(repoPath: string, title: string): FoundLink[] {
  const out: FoundLink[] = [];
  const origin = originOf(read(join(repoPath, ".git", "config")) ?? "");
  const repo = origin ? githubOf(origin) : null;
  if (repo) out.push({ kind: "tool", name: "GitHub repository", url: `https://github.com/${repo}`, found: true });
  const lab = read(join(repoPath, "lab.json"));
  if (lab) {
    try {
      const json = JSON.parse(lab) as { kind?: unknown; url?: unknown };
      if (json.kind === LAB_KIND && typeof json.url === "string" && /^https:\/\/[^\s"<>]+$/.test(json.url)) {
        out.push({ kind: "live", name: `${title} share address`, url: new URL(json.url.replace(/\/?$/, "/")).href, found: true });
      }
    } catch {
      // A lab.json that isn't JSON has no share address.
    }
  }
  return out;
}
