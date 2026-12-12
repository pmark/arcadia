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
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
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
  return searchCheckouts(repo, root, options).found;
}

/** findCheckouts, saying whether the whole root was searched (false when the folder budget ran out). */
export function searchCheckouts(repo: string, root: string, options: { cached?: boolean; depth?: number; budget?: number } = {}): Search {
  const { depth = SEARCH_DEPTH, budget = SEARCH_FOLDERS } = options;
  const key = `${root}\0${repo.toLowerCase()}\0${depth}\0${budget}`;
  const cached = options.cached ? recent.get(key) : undefined;
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.search;
  const search = walk(repo, root, depth, budget);
  // Every search is remembered for automatic set-up; an operator's press never reads it, so a fresh clone is found at once.
  recent.set(key, { at: Date.now(), search });
  return search;
}

interface Search {
  found: Checkout[];
  /** False when the folder budget ran out before the whole root was searched. */
  complete: boolean;
}

/** Automatic set-up remembers a search this long, so board reads don't walk the disk each time; an operator's press always looks again. */
const SEARCH_CACHE_MS = 60_000;
const recent = new Map<string, { at: number; search: Search }>();

function walk(repo: string, root: string, depth: number, budget: number): Search {
  const want = repo.toLowerCase();
  const found: Checkout[] = [];
  let queue: string[] = [root];
  let opened = 0;
  for (let level = 0; level <= depth && queue.length > 0; level += 1) {
    const next: string[] = [];
    for (const folder of queue) {
      if (opened >= budget) return { found, complete: false };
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
  return { found, complete: true };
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
  options: { folder?: string | null; env?: NodeJS.ProcessEnv; cached?: boolean; budget?: number } = {}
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
    let own: boolean;
    try {
      own = statSync(path.join(folder, ".git")).isDirectory();
    } catch {
      own = false;
    }
    // A worktree (.git is a file) belongs to another checkout: only a repository's own folder can be a Project's.
    if (!own) throw new Error(`${shownPath(folder)} isn't a git repository of its own (or is a worktree of one), so pick the repository's main folder.`);
    const origin = originRepo(folder);
    // A GitHub origin must be the board's repo; a clone with another kind of origin (an SSH alias, a mirror) is the operator's call.
    if (entry.repo && origin && origin.toLowerCase() !== entry.repo.toLowerCase()) {
      throw new Error(`${shownPath(folder)} is a checkout of ${origin}, not ${entry.repo}.`);
    }
    return register(folder);
  }
  if (!entry.repo) return { state: "choose", slug, title, repo: null, candidates: [], reason: `The board doesn't say which repository ${title} lives in, so pick its folder.` };
  const seen = new Set<string>();
  const search = searchCheckouts(entry.repo, root, { cached: options.cached, budget: options.budget });
  const candidates = search.found.filter((c) => {
    const key = realOrSame(c.path);
    if (seen.has(key) || taken.has(key)) return false;
    seen.add(key);
    return true;
  });
  // A search cut short can't say a copy is the only one, so it registers nothing on its own.
  if (candidates.length === 1 && search.complete) return register(candidates[0].path);
  const reason = !search.complete
    ? `The search for ${entry.repo} stopped before it looked everywhere; pick its folder${candidates.length > 0 ? " from what it found, or another" : ""}.`
    : candidates.length === 0
    ? `No copy of ${entry.repo} was found on this computer, so pick its folder.`
    : `${candidates.length} copies of ${entry.repo} are on this computer; pick the one to work in.`;
  return { state: "choose", slug, title, repo: entry.repo, candidates, reason };
}
