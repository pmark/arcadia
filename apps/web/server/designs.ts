/**
 * A Project's designs, read from its repository: every folder under
 * docs/design/ with a README.md, design.md or brief.md is one design. The
 * card shows its title, where it stands, one line of what it is, and its first
 * picture from the workspace asset store (asset:<project>/<key>), never a file
 * from git. Read-only: the doc is the design; this only summarizes it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DesignEntry, DesignState } from "../src/contract/operator.ts";

const DOC_NAMES = ["design.md", "README.md", "brief.md"];
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** Where a design stands, from its front matter `status:` or its "**Status:**" line. */
export function designState(status: string): DesignState {
  const s = status.toLowerCase();
  if (/\b(built|shipped|merged|live|done)\b/.test(s)) return "built";
  if (/\b(chosen|approved|decided|accepted|building)\b/.test(s)) return "chosen";
  if (/\b(review|choose|choice|choices|decide|decision|waiting|for the operator)\b/.test(s)) return "choosing";
  return "exploring";
}

/** One design doc summarized: pure, so it is tested without a disk. */
export function readDesign(slug: string, path: string, markdown: string, updatedAt: string | null): DesignEntry {
  let body = markdown;
  const front: Record<string, string> = {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown);
  if (fm) {
    for (const line of fm[1].split(/\r?\n/)) {
      const at = line.indexOf(":");
      if (at > 0) front[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, "");
    }
    body = markdown.slice(fm[0].length);
  }
  const title = front.title || /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || slug;
  const statusLine = /^\*\*Status:\*\*\s*(.+)$/im.exec(body)?.[1] ?? "";
  const status = front.status || statusLine;
  const summary =
    front.description ||
    body
      .split(/\r?\n\s*\r?\n/)
      .map((block) => block.trim())
      .find((block) => block && !block.startsWith("#") && !/^\*\*Status:\*\*/i.test(block) && !block.startsWith("|") && !block.startsWith("!") && !block.startsWith("<")) ||
    "";
  const asset = /asset:([a-z0-9][a-z0-9-]*)\/([^\s)"'`]+\.(?:png|jpe?g|webp|gif))/i.exec(body);
  const image = asset && SAFE_KEY.test(asset[2]) && !asset[2].split("/").includes("..") ? { project: asset[1], key: asset[2] } : null;
  return {
    slug,
    path,
    title,
    state: designState(status),
    summary: summary.replace(/\s+/g, " ").replace(/[*_`]/g, "").slice(0, 200),
    image,
    planId: front.plan || null,
    updatedAt
  };
}

/** Every design in <repo>/docs/design/, newest first. Missing folder: none. */
export function listDesigns(repoPath: string): DesignEntry[] {
  const root = join(repoPath, "docs", "design");
  if (!existsSync(root)) return [];
  const out: DesignEntry[] = [];
  for (const name of readdirSync(root)) {
    if (name.startsWith(".")) continue;
    const dir = join(root, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const doc = DOC_NAMES.find((file) => existsSync(join(dir, file)));
    if (!doc) continue;
    const file = join(dir, doc);
    try {
      out.push(readDesign(name, `docs/design/${name}/${doc}`, readFileSync(file, "utf8"), statSync(file).mtime.toISOString()));
    } catch {
      // An unreadable doc is left out rather than failing the list.
    }
  }
  return out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}
