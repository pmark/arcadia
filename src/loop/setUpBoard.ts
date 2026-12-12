/**
 * Giving a Focus Board project its coordinator: registering it with the
 * loop on its local checkout, found by its GitHub repo. Nothing inside the
 * checkout is written; only the loop's own state changes.
 *
 * The search stays inside the projects root (newProject.ts), walks at most a
 * few levels, never enters a repository it finds, and reads only each
 * repository's .git/config for its origin. A worktree (a .git file, not a
 * folder) is never a candidate, so Arcadia's own worker copies don't count.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { githubOf, projectsRoot, resolveFolder, shownPath } from "./newProject.js";

/** Folders the search never enters: big, system or generated ones. */
const SKIP = new Set(["node_modules", "Library", "Applications", "Pictures", "Music", "Movies", "Photos", "Public", "Downloads", "dist", "build", "Pods", "DerivedData", "vendor", "target"]);
/** How deep under the root the search looks, and how many folders it opens at most. */
export const SEARCH_DEPTH = 5;
export const SEARCH_FOLDERS = 20_000;

export interface Checkout {
  path: string;
  shown: string;
}

export type SetUpResult =
  | { state: "registered"; slug: string; title: string; path: string; shown: string; already: boolean }
  | { state: "choose"; slug: string; title: string; repo: string | null; candidates: Checkout[]; reason: string };

/** What setting up needs from the loop (LoopApi). */
export interface SetUpLoop {
  listProjects(): { slug: string }[];
  getProject(slug: string): { slug: string; title: string; repoPath: string };
  registerProject(input: { slug: string; title: string; repoPath: string }): { slug: string; title: string; repoPath: string };
}

/** origin's owner/name from a repository's .git/config, or null. */
export function originRepo(folder: string): string | null {
  let text: string;
  try {
    text = readFileSync(path.join(folder, ".git", "config"), "utf8");
  } catch {
    return null;
  }
  let inOrigin = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/.test(line);
      continue;
    }
    const m = inOrigin ? /^url\s*=\s*(.+)$/.exec(line) : null;
    if (m) return githubOf(m[1]);
  }
  return null;
}

/**
 * Checkouts of `repo` (owner/name, any letter case) under root: folders whose
 * own .git is a folder and whose origin is that repository. Breadth first, so
 * shallow checkouts come first.
 */
export function findCheckouts(repo: string, root: string, options: { cached?: boolean; depth?: number; budget?: number } = {}): Checkout[] {
  const { depth = SEARCH_DEPTH, budget = SEARCH_FOLDERS } = options;
  const key = `${root}\0${repo.toLowerCase()}\0${depth}\0${budget}`;
  const cached = options.cached ? recent.get(key) : undefined;
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.found;
  const found = walk(repo, root, depth, budget);
  recent.set(key, { at: Date.now(), found });
  return found;
}

/** Automatic set-up remembers a search this long, so board reads don't walk the disk each time; an operator's press always looks again. */
const SEARCH_CACHE_MS = 60_000;
const recent = new Map<string, { at: number; found: Checkout[] }>();

function walk(repo: string, root: string, depth: number, budget: number): Checkout[] {
  const want = repo.toLowerCase();
  const found: Checkout[] = [];
  let queue: string[] = [root];
  let opened = 0;
  for (let level = 0; level <= depth && queue.length > 0; level += 1) {
    const next: string[] = [];
    for (const folder of queue) {
      if (opened >= budget) return found;
      opened += 1;
      let isRepo: boolean;
      try {
        isRepo = statSync(path.join(folder, ".git")).isDirectory();
      } catch {
        isRepo = false;
      }
      if (isRepo) {
        if (originRepo(folder)?.toLowerCase() === want) found.push({ path: folder, shown: shownPath(folder) });
        continue;
      }
      if (level === depth) continue;
      let names: { name: string; dir: boolean }[];
      try {
        names = readdirSync(folder, { withFileTypes: true }).map((entry) => ({ name: entry.name, dir: entry.isDirectory() }));
      } catch {
        continue;
      }
      for (const entry of names) {
        // Links are never followed, so the walk can't loop or leave the root.
        if (!entry.dir || entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
        next.push(path.join(folder, entry.name));
      }
    }
    queue = next;
  }
  return found;
}

function realOrSame(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Registers a board project with the loop. With a folder, that folder (inside
 * the projects root, a repository of its own). Without one, the only checkout
 * of the board's repo; when there is none, or more than one, it registers
 * nothing and says which folders it found.
 */
export function setUpBoardProject(
  entry: { slug: string; title: string; repo?: string },
  loop: SetUpLoop,
  options: { folder?: string | null; env?: NodeJS.ProcessEnv; cached?: boolean } = {}
): SetUpResult {
  const { slug, title } = entry;
  if (loop.listProjects().some((item) => item.slug === slug)) {
    const project = loop.getProject(slug);
    return { state: "registered", slug, title: project.title, path: project.repoPath, shown: shownPath(project.repoPath), already: true };
  }
  const root = projectsRoot(options.env);
  const taken = new Map(loop.listProjects().map((item) => [realOrSame(loop.getProject(item.slug).repoPath), item.slug] as const));
  const register = (folder: string): SetUpResult => {
    const owner = taken.get(realOrSame(folder));
    if (owner) throw new Error(`${shownPath(folder)} is already the folder of the ${owner} Project.`);
    loop.registerProject({ slug, title, repoPath: folder });
    return { state: "registered", slug, title, path: folder, shown: shownPath(folder), already: false };
  };
  if (options.folder) {
    const folder = resolveFolder(options.folder, root);
    if (!existsSync(path.join(folder, ".git"))) throw new Error(`${shownPath(folder)} isn't a git repository, so no worker could branch from it.`);
    const origin = originRepo(folder);
    if (entry.repo && origin && origin.toLowerCase() !== entry.repo.toLowerCase()) {
      throw new Error(`${shownPath(folder)} is a checkout of ${origin}, not ${entry.repo}.`);
    }
    return register(folder);
  }
  if (!entry.repo) return { state: "choose", slug, title, repo: null, candidates: [], reason: `The board doesn't say which repository ${title} lives in, so pick its folder.` };
  const seen = new Set<string>();
  const candidates = findCheckouts(entry.repo, root, { cached: options.cached }).filter((c) => {
    const key = realOrSame(c.path);
    if (seen.has(key) || taken.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (candidates.length === 1) return register(candidates[0].path);
  const reason = candidates.length === 0
    ? `No copy of ${entry.repo} was found on this computer, so pick its folder.`
    : `${candidates.length} copies of ${entry.repo} are on this computer; pick the one to work in.`;
  return { state: "choose", slug, title, repo: entry.repo, candidates, reason };
}
