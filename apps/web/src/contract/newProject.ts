/**
 * What the New project flow offers and says, shared by the app, the host and
 * the fixtures so every one of them writes the same words.
 */
import { coordinatorName } from "./personaNames.ts";

/**
 * Brand colours a new Project can pick from. Each keeps clear of the status
 * hues (DESIGN.md §4: brand never looks like a status), which a test checks
 * with statusHueClash. The name is what a screen reader and voice say.
 */
export const BRAND_SWATCHES: readonly { name: string; hex: string }[] = [
  { name: "Copper", hex: "#b8552e" },
  { name: "Rose", hex: "#c2387a" },
  { name: "Plum", hex: "#a43fa0" },
  { name: "Ocean", hex: "#2f6f8f" },
  { name: "Teal", hex: "#2f8f8a" },
  { name: "Moss", hex: "#6f8a2a" },
  { name: "Sand", hex: "#9a7b4f" },
  { name: "Slate", hex: "#55657a" }
];

/** Marks offered first; the operator may type any one emoji instead. Each has a spoken name. */
export const MARK_CHOICES: readonly { mark: string; name: string }[] = [
  { mark: "🚀", name: "rocket" },
  { mark: "🌐", name: "globe" },
  { mark: "🛰️", name: "satellite" },
  { mark: "📱", name: "phone" },
  { mark: "🎮", name: "game controller" },
  { mark: "🎵", name: "music note" },
  { mark: "🎨", name: "palette" },
  { mark: "🌿", name: "leaf" },
  { mark: "🧭", name: "compass" },
  { mark: "✨", name: "sparkles" }
];

/** "Martian Rover .com!" → "martian-rover-com". Mirrors src/loop/newProject.ts slugFrom. */
export function slugFrom(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 63)
      .replace(/-+$/g, "") || "project"
  );
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const GITHUB_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;

/** owner/name from what the operator pasted: a github.com URL or owner/name. */
export function githubFrom(text: string): string | null {
  const t = text.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(t) ?? /^git@github\.com:([^/\s]+\/[^/\s]+)$/i.exec(t);
  const repo = m ? m[1] : t;
  return GITHUB_RE.test(repo) && repo.length <= 200 ? repo : null;
}

/** The first note in a new Project's room. */
export function newProjectNote(title: string, goal: string): string {
  const what = goal.trim() ? ` It's for: ${goal.trim()}` : "";
  return `${title} is new.${what} This is its room. Tell ${coordinatorName()} what you want first, and ${coordinatorName()} will plan it with you. Nothing starts until you say so.`;
}

/** How many characters a person sees (a family emoji or a flag is one). */
export function graphemes(text: string): number {
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;
}

/** Why a typed mark isn't one emoji, or null (empty is fine: the name's first letter). Mirrors src/loop/newProject.ts markProblem. */
export function markIssue(mark: string): string | null {
  const m = mark.trim();
  if (!m) return null;
  if (graphemes(m) !== 1 || [...m].length > 12 || /[./\\\s]/.test(m) || /^[\p{L}\p{N}]$/u.test(m)) return "Just one emoji, please.";
  return null;
}

/** Why a new folder's name won't do, or null. Mirrors src/loop/newProject.ts folderNameProblem. */
export function folderNameIssue(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the new folder a name.";
  if (n.startsWith(".")) return "A folder name can't start with a dot.";
  if (/[/\\:\0]/.test(n)) return "A folder name can't have / \\ or : in it.";
  if (n.length > 100) return "That folder name is too long.";
  return null;
}
