/**
 * Starting a new Project from a folder on the host, step by step, for the
 * Operator app's "New project" flow (apps/web, docs/loop.md "New projects").
 *
 * Folders are browsed only inside one root (the host user's home folder, or
 * ARCADIA_PROJECTS_ROOT), so the app can't be walked out to the rest of the
 * disk. Names only: no file is read except the facts below (git, the theme,
 * the memory index). Every git call runs without a shell.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const PROJECTS_ROOT_ENV = "ARCADIA_PROJECTS_ROOT";
/** The most folders one listing returns. */
export const MAX_FOLDERS = 300;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
const HEX = /^#[0-9a-f]{6}$/i;
/** DESIGN.md §4: a theme's tint is a low-alpha cast, capped at 0.08. */
export const THEME_TINT = 0.06;

export interface FolderGit {
  /** The folder is (inside) a git repository. */
  repo: boolean;
  /** origin, as owner/name when it is on GitHub. */
  github: string | null;
  /** origin's URL when it is somewhere else, or null. */
  remote: string | null;
}

export interface FolderFacts {
  /** Absolute path on the host. */
  path: string;
  /** The same path with the home folder written as ~. */
  shown: string;
  name: string;
  git: FolderGit;
  /** The Project already registered on this folder, if any. */
  project: { slug: string; title: string } | null;
  /** The folder's own theme (docs/design/theme.json), when it has one. */
  theme: { accent: string; mark: string | null; name: string | null } | null;
  /** docs/INDEX.md (the Project's memory index) is already there. */
  hasIndex: boolean;
  /** A name and short name made from the folder's name. */
  suggestion: { title: string; slug: string };
}

export interface FolderEntry {
  name: string;
  path: string;
  /** Has a .git inside (cheap check; no git call). */
  git: boolean;
  /** Registered as this Project's folder. */
  project: string | null;
}

export interface FolderListing {
  root: string;
  rootShown: string;
  folder: FolderFacts;
  /** One level up, or null at the root. */
  parent: string | null;
  folders: FolderEntry[];
  truncated: boolean;
}

export interface NewProjectRequest {
  /** The folder to use, or (with makeFolder) the folder to make it in. */
  path: string;
  /** Make a new folder with this name inside `path`. */
  makeFolder?: string | null;
  title: string;
  slug: string;
  /** #rrggbb */
  accent: string;
  /** One emoji, or empty for the name's first letter. */
  mark: string;
  /** One sentence: what the Project is for. May be empty. */
  goal: string;
  /** Run git init when the folder isn't a repository yet. */
  startGit: boolean;
  /** owner/name to add as origin when the folder has no origin yet. */
  github?: string | null;
}

/** What a new Project needs from the loop (LoopApi). */
export interface NewProjectLoop {
  listProjects(): { slug: string; title: string }[];
  getProject(slug: string): { repoPath: string; title: string };
  registerProject(input: { slug: string; title: string; repoPath: string }): { slug: string; title: string; repoPath: string };
  ensureMemoryIndex(slug: string): { path: string; created: boolean };
  addBoardProject(entry: { slug: string; title: string; repo?: string; goal: string }): { added: boolean };
}

export interface NewProjectReport {
  slug: string;
  title: string;
  path: string;
  /** What was done, one plain sentence each, in order. */
  did: string[];
}

export class NewProjectError extends Error {
  constructor(
    readonly code: "invalid" | "conflict" | "not_found",
    message: string
  ) {
    super(message);
  }
}

export function projectsRoot(env: NodeJS.ProcessEnv = process.env): string {
  const set = env[PROJECTS_ROOT_ENV]?.trim();
  const root = set ? path.resolve(expandHome(set)) : homedir();
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

function expandHome(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/")) return path.join(homedir(), value.slice(2));
  return value;
}

export function shownPath(full: string): string {
  const home = homedir();
  if (full === home) return "~";
  return full.startsWith(home + path.sep) ? `~${full.slice(home.length)}` : full;
}

function inside(root: string, full: string): boolean {
  const rel = path.relative(root, full);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Resolves what the operator typed or picked to a real folder inside the
 * root, following links, or explains why not.
 */
export function resolveFolder(input: string | null | undefined, root: string): string {
  const raw = (input ?? "").trim();
  if (!raw) return root;
  if (raw.includes("\0")) throw new NewProjectError("invalid", "That isn't a folder path.");
  const full = path.resolve(root, expandHome(raw));
  if (!existsSync(full)) throw new NewProjectError("not_found", `There's no folder at ${shownPath(full)}.`);
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    throw new NewProjectError("not_found", `${shownPath(full)} can't be opened.`);
  }
  if (!statSync(real).isDirectory()) throw new NewProjectError("invalid", `${shownPath(full)} is a file, not a folder.`);
  if (!inside(root, real)) throw new NewProjectError("invalid", `Projects live inside ${shownPath(root)}; ${shownPath(full)} is outside it.`);
  return real;
}

/** "martianrover-com3" → "Martianrover Com3". */
export function titleFromFolder(name: string): string {
  const words = name.split(/[-_\s]+/).filter(Boolean);
  return words.map((w) => (/[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ") || name;
}

/** "Martian Rover .com!" → "martian-rover-com". */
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

function git(cwd: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 15_000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: (stdout ?? "").trim(), err: (stderr ?? "").trim() || (error ? error.message : "") });
    });
  });
}

/** owner/name from a GitHub remote URL (https or ssh), or null. */
export function githubOf(remote: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(remote.trim());
  return m && REPO.test(m[1]) ? m[1] : null;
}

export async function folderGit(full: string): Promise<FolderGit> {
  const inRepo = await git(full, ["rev-parse", "--is-inside-work-tree"]);
  if (!inRepo.ok || inRepo.out !== "true") return { repo: false, github: null, remote: null };
  const origin = await git(full, ["remote", "get-url", "origin"]);
  if (!origin.ok || !origin.out) return { repo: true, github: null, remote: null };
  const github = githubOf(origin.out);
  // A URL with a password in it is never shown.
  return { repo: true, github, remote: github ? null : origin.out.replace(/\/\/[^@/]+@/, "//") };
}

function readTheme(full: string): FolderFacts["theme"] {
  const file = path.join(full, "docs", "design", "theme.json");
  if (!existsSync(file)) return null;
  try {
    const theme = JSON.parse(readFileSync(file, "utf8")) as {
      $extensions?: { "com.arcadia.brand"?: { mark?: unknown; name?: unknown } };
      color?: { brand?: { accent?: { $value?: { hex?: unknown } } } };
    };
    const accent = theme.color?.brand?.accent?.$value?.hex;
    if (typeof accent !== "string" || !HEX.test(accent)) return null;
    const ext = theme.$extensions?.["com.arcadia.brand"];
    return { accent: accent.toLowerCase(), mark: typeof ext?.mark === "string" ? ext.mark : null, name: typeof ext?.name === "string" ? ext.name : null };
  } catch {
    return null;
  }
}

function registeredAt(loop: Pick<NewProjectLoop, "listProjects" | "getProject">): Map<string, { slug: string; title: string }> {
  const out = new Map<string, { slug: string; title: string }>();
  for (const item of loop.listProjects()) {
    try {
      const project = loop.getProject(item.slug);
      let where = path.resolve(project.repoPath);
      try {
        where = realpathSync(where);
      } catch {
        /* a moved folder still counts at its old path */
      }
      out.set(where, { slug: item.slug, title: project.title });
    } catch {
      /* a project that can't be read isn't in the way */
    }
  }
  return out;
}

export async function inspectFolder(full: string, loop: Pick<NewProjectLoop, "listProjects" | "getProject">): Promise<FolderFacts> {
  const name = path.basename(full) || full;
  const title = titleFromFolder(name);
  return {
    path: full,
    shown: shownPath(full),
    name,
    git: await folderGit(full),
    project: registeredAt(loop).get(full) ?? null,
    theme: readTheme(full),
    hasIndex: existsSync(path.join(full, "docs", "INDEX.md")),
    suggestion: { title, slug: slugFrom(name) }
  };
}

/** One folder's facts and the folders inside it (hidden ones left out), for the browser. */
export async function listFolders(input: string | null | undefined, loop: Pick<NewProjectLoop, "listProjects" | "getProject">, env: NodeJS.ProcessEnv = process.env): Promise<FolderListing> {
  const root = projectsRoot(env);
  const full = resolveFolder(input, root);
  const registered = registeredAt(loop);
  const entries: FolderEntry[] = [];
  let truncated = false;
  let names: string[];
  try {
    names = readdirSync(full, { withFileTypes: true })
      .filter((d) => !d.name.startsWith(".") && (d.isDirectory() || d.isSymbolicLink()))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  } catch {
    names = [];
  }
  for (const name of names) {
    const child = path.join(full, name);
    let real: string;
    try {
      real = realpathSync(child);
      if (!statSync(real).isDirectory() || !inside(root, real)) continue;
    } catch {
      continue;
    }
    if (entries.length >= MAX_FOLDERS) {
      truncated = true;
      break;
    }
    entries.push({ name, path: real, git: existsSync(path.join(real, ".git")), project: registered.get(real)?.slug ?? null });
  }
  return {
    root,
    rootShown: shownPath(root),
    folder: await inspectFolder(full, loop),
    parent: full === root ? null : path.dirname(full),
    folders: entries,
    truncated
  };
}

/** A folder name the operator typed: one plain name, no slashes, not hidden. */
export function folderNameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the new folder a name.";
  if (n.length > 100) return "That folder name is too long.";
  if (n.startsWith(".")) return "A folder name can't start with a dot.";
  if (/[/\\:\0]/.test(n)) return "A folder name can't have / \\ or : in it.";
  return null;
}

/** A Brand-shaped theme file (DESIGN.md §4, docs/design/tokens/theme.example.json). */
export function themeFile(input: { accent: string; mark: string; name: string; tint?: number }): string {
  const hex = input.accent.toLowerCase();
  const components = [1, 3, 5].map((i) => Math.round((parseInt(hex.slice(i, i + 2), 16) / 255) * 10_000) / 10_000);
  const theme = {
    $description: "This Project's theme for Arcadia (DESIGN.md §4). It may set only the brand accent and tint, plus the mark and name.",
    $extensions: { "com.arcadia.brand": { scope: "project", ...(input.mark ? { mark: input.mark } : {}), name: input.name } },
    color: {
      $type: "color",
      brand: {
        accent: { $value: { colorSpace: "srgb", components, hex } },
        tint: { $value: { colorSpace: "srgb", components, hex, alpha: input.tint ?? THEME_TINT } }
      }
    }
  };
  return `${JSON.stringify(theme, null, 2)}\n`;
}

/** A mark is one emoji (or none): up to two code points, no letters a path could hide in. */
export function markProblem(mark: string): string | null {
  const m = mark.trim();
  if (!m) return null;
  if ([...m].length > 2 || /[./\\\s]/.test(m)) return "A mark is one emoji.";
  return null;
}

/** Everything the flow will refuse, checked before anything is written. */
function check(req: NewProjectRequest): void {
  if (!req.title.trim()) throw new NewProjectError("invalid", "Give the project a name.");
  if (req.title.trim().length > 80) throw new NewProjectError("invalid", "That name is too long; keep it under 80 letters.");
  if (!SLUG.test(req.slug)) throw new NewProjectError("invalid", "The short name can use only small letters, numbers and dashes.");
  if (!HEX.test(req.accent)) throw new NewProjectError("invalid", "Pick a colour.");
  const markIssue = markProblem(req.mark);
  if (markIssue) throw new NewProjectError("invalid", markIssue);
  if (req.goal.length > 500) throw new NewProjectError("invalid", "Keep what it's for to a sentence or two.");
  if (req.github && !REPO.test(req.github.trim())) throw new NewProjectError("invalid", "A GitHub repo reads owner/name, like octocat/hello-world.");
}

/**
 * Makes the Project: the folder (if asked), git (if asked), the theme, the
 * registration, the memory index and the Focus Board entry. Checks everything
 * it can before the first write, and never overwrites a file other than the
 * theme the operator just chose.
 */
export async function createProjectFromFolder(req: NewProjectRequest, loop: NewProjectLoop, env: NodeJS.ProcessEnv = process.env): Promise<NewProjectReport> {
  check(req);
  const root = projectsRoot(env);
  const base = resolveFolder(req.path, root);
  const title = req.title.trim();
  const did: string[] = [];

  let folder = base;
  if (req.makeFolder) {
    const problem = folderNameProblem(req.makeFolder);
    if (problem) throw new NewProjectError("invalid", problem);
    folder = path.join(base, req.makeFolder.trim());
    if (existsSync(folder)) throw new NewProjectError("conflict", `${shownPath(folder)} already exists. Pick it instead, or use another name.`);
  }

  const taken = loop.listProjects().find((p) => p.slug === req.slug);
  if (taken) throw new NewProjectError("conflict", `There's already a project called ${taken.title} (${req.slug}). Pick another short name.`);
  const here = registeredAt(loop).get(folder);
  if (here) throw new NewProjectError("conflict", `That folder is already the project ${here.title}.`);

  if (req.makeFolder) {
    mkdirSync(folder);
    did.push(`Made the folder ${shownPath(folder)}.`);
  }

  let gitFacts = await folderGit(folder);
  if (!gitFacts.repo && req.startGit) {
    const init = await git(folder, ["init"]);
    if (!init.ok) throw new NewProjectError("invalid", `git couldn't start a repository there: ${init.err}`);
    did.push("Started a git repository.");
    gitFacts = { repo: true, github: null, remote: null };
  }
  const github = req.github?.trim() || null;
  if (github && gitFacts.repo && !gitFacts.github && !gitFacts.remote) {
    const added = await git(folder, ["remote", "add", "origin", `https://github.com/${github}.git`]);
    if (added.ok) {
      did.push(`Connected it to github.com/${github}.`);
      gitFacts = { ...gitFacts, github };
    } else {
      did.push(`Couldn't connect it to github.com/${github}: ${added.err}`);
    }
  }

  const themePath = path.join(folder, "docs", "design", "theme.json");
  mkdirSync(path.dirname(themePath), { recursive: true });
  writeFileSync(themePath, themeFile({ accent: req.accent, mark: req.mark.trim(), name: title }), "utf8");
  did.push("Saved its colour and mark in docs/design/theme.json.");

  const project = loop.registerProject({ slug: req.slug, title, repoPath: folder });
  did.push(`Registered ${title} with Arcadia.`);

  const index = loop.ensureMemoryIndex(project.slug);
  did.push(index.created ? "Started its memory index, docs/INDEX.md." : "Kept its memory index, docs/INDEX.md.");

  const board = loop.addBoardProject({ slug: project.slug, title, ...(gitFacts.github ? { repo: gitFacts.github } : {}), goal: req.goal.trim() });
  did.push(board.added ? "Put it on the Focus Board." : "It was already on the Focus Board.");

  return { slug: project.slug, title, path: folder, did };
}
