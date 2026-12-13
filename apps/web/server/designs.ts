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
import { safePath } from "./safePath.ts";

const DOC_NAMES = ["design.md", "README.md", "brief.md"];
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

// A settled outcome (merged, shipped, approved) speaks first; then an explicit ask for the operator's
// choice, even beside "built" ("built a prototype; for your review").
const SETTLED_BUILT = /\b(shipped|merged|live)\b/;
const SETTLED_CHOSEN = /\b(approved|accepted|decided)\b/;
const ASKS = /\b(for (?:the operator's |your )?review|waiting (?:on|for) (?:the operator|you)|choose between|choose (?:one|which)|your (?:choice|pick)|choices for (?:you|the operator)|to decide|decision (?:needed|pending|wanted)|needs? (?:a |your )?decision)\b/;
const BUILT = /\b(built|shipped|merged|live|done)\b/;
const CHOSEN = /\b(chosen|chose|approved|decided|accepted|building)\b/;
// "Decision 0123" names a record, not a question: only asks to choose count.
const CHOOSING = /\b(review|choose|choices?|decide|waiting|for the operator)\b/;
const NEGATED =
  /\b(?:not|nothing is|nothing has been|isn't|is not|has not been|hasn't been|not been|never|not yet|to be)\s+(?:yet\s+)?(?:built|shipped|merged|live|done|chosen|approved|decided|accepted|building)\b/g;

function stateOf(text: string): DesignState | null {
  const said = text.replace(NEGATED, " ");
  if (SETTLED_BUILT.test(said)) return "built";
  if (SETTLED_CHOSEN.test(said)) return "chosen";
  if (ASKS.test(said)) return "choosing";
  if (BUILT.test(said)) return "built";
  if (CHOSEN.test(said)) return "chosen";
  if (CHOOSING.test(said)) return "choosing";
  return null;
}

/**
 * Where a design stands, from its front matter `status:` or its "**Status:**"
 * line. Its first sentence speaks first ("design for the operator's review",
 * "Approved by the operator (Decision 0123)"), then the rest; negated words
 * never count ("nothing is built until …", "not accepted").
 */
export function designState(status: string): DesignState {
  const s = status.toLowerCase();
  const first = s.split(/\.(?:\s|$)/)[0] ?? "";
  return stateOf(first) ?? stateOf(s) ?? "exploring";
}

/** One design doc summarized: pure, so it is tested without a disk. */
export function readDesign(slug: string, path: string, markdown: string, updatedAt: string | null, project?: string): DesignEntry {
  let body = markdown;
  const front: Record<string, string> = {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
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
      .find((block) => block && !/^(?:#|\||!|<|>|```|~~~|---)/.test(block) && !/^\*\*Status:\*\*/i.test(block)) ||
    "";
  // The first picture from this project's own asset store: a design can't show another project's images.
  let image: DesignEntry["image"] = null;
  for (const m of body.matchAll(/asset:([a-z0-9][a-z0-9-]*)\/([^\s)"'`]+\.(?:png|jpe?g|webp|gif))/gi)) {
    const owner = m[1].toLowerCase();
    if (project && owner !== project.toLowerCase()) continue;
    if (!SAFE_KEY.test(m[2]) || m[2].split("/").includes("..")) continue;
    image = { project: owner, key: m[2] };
    break;
  }
  return {
    slug,
    path,
    title,
    state: designState(status),
    summary: summary
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\s+/g, " ")
      .replace(/[*_`]/g, "")
      .slice(0, 200),
    image,
    planId: front.plan || null,
    updatedAt
  };
}

/** Every design in <repo>/docs/design/, newest first. Missing folder: none. */
export function listDesigns(repoPath: string, project?: string): DesignEntry[] {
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
    // Same rule as a doc sheet: a link can't lead out of the repo.
    const file = safePath(repoPath, `docs/design/${name}/${doc}`);
    if (!file) continue;
    try {
      out.push(readDesign(name, `docs/design/${name}/${doc}`, readFileSync(file, "utf8"), statSync(file).mtime.toISOString(), project));
    } catch {
      // An unreadable doc is left out rather than failing the list.
    }
  }
  return out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}
