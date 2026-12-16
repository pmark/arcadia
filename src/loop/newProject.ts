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
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { guidanceResourcesForTarget } from "../projects/agentGuidance.js";
import { arcadiaRepoRoot, readAdoptedFile, setupArcadiaProjectContext } from "../projects/contextSetup.js";
import { NOTES_FILE, PROJECT_DOCUMENT, type ProjectIdentity } from "../projects/projectFiles.js";
import type { WorkspaceRegistration } from "../projects/registerProject.js";
import { isArcadiaSource } from "../projects/wayDrift.js";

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
  /** Puts it in the workspace database too; null when this host has no workspace database. */
  addWorkspaceProject(entry: { slug: string; title: string; repoPath: string; goal: string }): WorkspaceRegistration | null;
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
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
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

/**
 * Settings a folder's own .git/config could use to run a program, turned off:
 * browsing runs git inside folders the operator hasn't vetted yet.
 */
const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never"];

function git(cwd: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile("git", [...SAFE_GIT, "-C", cwd, ...args], { encoding: "utf8", timeout: 15_000 }, (error, stdout, stderr) => {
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
  // Only a repository whose top is this folder counts: a folder inside another repository (a dotfiles
  // home, a monorepo) is not its own, so git init still runs and origin is never read from or added to the parent.
  const top = await git(full, ["rev-parse", "--show-toplevel"]);
  let own: boolean;
  try {
    own = top.ok && !!top.out && realpathSync(top.out) === realpathSync(full);
  } catch {
    own = false;
  }
  if (!own) return { repo: false, github: null, remote: null };
  const origin = await git(full, ["remote", "get-url", "origin"]);
  if (!origin.ok || !origin.out) return { repo: true, github: null, remote: null };
  const github = githubOf(origin.out);
  // A URL with a password in it is never shown.
  return { repo: true, github, remote: github ? null : origin.out.replace(/\/\/[^@/]+@/, "//") };
}

function readTheme(full: string): FolderFacts["theme"] {
  const file = path.join(full, "docs", "design", "theme.json");
  // A theme reached through a link (docs/ pointing elsewhere) isn't this folder's: never read it.
  if (!existsSync(file) || linkProblem(full, "docs/design/theme.json")) return null;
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

/** A room's look, as its Settings shows and saves it. */
export interface ProjectLook {
  accent: string;
  /** One emoji, empty for the name's first letter, or DRAWN_MARK for the room's own drawn (.svg) mark. */
  mark: string;
}

/** The mark value that means the room's own drawn mark, the .svg its theme names (docs/design/themes/README.md). */
export const DRAWN_MARK = "drawn";

/**
 * Changes the accent and mark in a Project folder's docs/design/theme.json
 * (the Settings view's Look row). The checks are New project's: a #rrggbb
 * colour, one emoji or none, and no write through a link. Everything else the
 * file holds (its sky, its description, a tint, or none) is kept, the tint
 * capped at DESIGN.md §4's 0.08; the name is the Project's. A drawn .svg mark
 * that an emoji replaces is kept beside it as `drawnMark`, so DRAWN_MARK can
 * put it back. Returns the look before, so a save can be undone.
 */
export function writeProjectLook(folder: string, look: ProjectLook, name: string): { before: ProjectLook | null; after: ProjectLook } {
  const accent = String(look.accent ?? "").trim().toLowerCase();
  const mark = String(look.mark ?? "").trim();
  if (!HEX.test(accent)) throw new Error("Pick a colour, written #rrggbb.");
  const problem = mark === DRAWN_MARK ? null : markProblem(mark);
  if (problem) throw new Error(problem);
  if (!existsSync(folder)) throw new Error(`The project's folder isn't there any more: ${shownPath(folder)}.`);
  const link = linkProblem(folder, "docs/design/theme.json");
  if (link) throw new Error(link);
  const old = readTheme(folder);
  const file = path.join(folder, "docs", "design", "theme.json");
  type Token = { $value?: Record<string, unknown> };
  type ThemeJson = { $extensions?: Record<string, unknown>; color?: { brand?: { accent?: Token; tint?: Token } } };
  let existing: ThemeJson | null = null;
  if (existsSync(file)) {
    // A theme that is there but unreadable is the operator's to repair: overwriting it would lose it, with nothing to undo.
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("docs/design/theme.json isn't a readable theme; fix or remove it, then save again.");
    existing = parsed;
  }
  const ext = (existing?.$extensions?.["com.arcadia.brand"] ?? {}) as Record<string, unknown>;
  const svg = (v: unknown): string | null => (typeof v === "string" && v.endsWith(".svg") ? v : null);
  const drawn = svg(ext.mark) ?? svg(ext.drawnMark);
  if (mark === DRAWN_MARK && !drawn) throw new Error("This room has no drawn mark; pick an emoji or the first letter.");
  const fresh = JSON.parse(themeFile({ accent, mark: "", name, tint: THEME_TINT })) as Required<ThemeJson> & { color: { brand: { accent: Token; tint: Token } } };
  // An existing theme is changed in place: only the accent, the tint's colour (its alpha capped at 0.08, or no tint if it had none), the mark and the name.
  const next = (existing ? structuredClone(existing) : fresh) as ThemeJson & { color: { brand: { accent?: Token; tint?: Token } } };
  if (existing) {
    next.color = { $type: "color", ...next.color, brand: { ...next.color?.brand } } as typeof next.color;
    next.color.brand.accent = { ...next.color.brand.accent, $value: fresh.color.brand.accent.$value };
    const tint = next.color.brand.tint;
    if (tint) {
      const alpha = tint.$value?.alpha;
      tint.$value = { ...fresh.color.brand.tint.$value, alpha: typeof alpha === "number" && alpha >= 0 ? Math.min(0.08, alpha) : THEME_TINT };
    }
  }
  const { mark: _mark, drawnMark: _drawn, ...kept } = ext;
  next.$extensions = {
    ...existing?.$extensions,
    "com.arcadia.brand": {
      ...kept,
      scope: "project",
      ...(mark === DRAWN_MARK ? { mark: drawn } : mark ? { mark } : {}),
      ...(mark !== DRAWN_MARK && drawn ? { drawnMark: drawn } : {}),
      name
    }
  };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  const oldMark = svg(old?.mark) ? DRAWN_MARK : (old?.mark ?? "");
  return { before: old ? { accent: old.accent, mark: oldMark } : null, after: { accent, mark } };
}

/** How many characters a person sees (a family emoji or a flag is one). */
export function graphemes(text: string): number {
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;
}

/** A mark is one emoji (or none): up to two code points, no letters a path could hide in. */
export function markProblem(mark: string): string | null {
  const m = mark.trim();
  if (!m) return null;
  if (graphemes(m) !== 1 || [...m].length > 12 || /[./\\\s]/.test(m) || /^[\p{L}\p{N}]$/u.test(m)) return "A mark is one emoji.";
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
  if (req.github && (!REPO.test(req.github.trim()) || req.github.trim().length > 200)) throw new NewProjectError("invalid", "A GitHub repo reads owner/name, like octocat/hello-world.");
}

/**
 * Refuses a write path that leaves the folder: any part of it, below the
 * folder, that already exists as a link (a repository's docs/ pointing
 * elsewhere) is refused, so nothing is written outside the folder.
 */
function linkProblem(folder: string, rel: string): string | null {
  let at = folder;
  for (const part of rel.split("/")) {
    at = path.join(at, part);
    let stat;
    try {
      stat = lstatSync(at);
    } catch {
      return null; // nothing there yet: it will be made as a plain folder or file
    }
    if (stat.isSymbolicLink()) return `${path.relative(folder, at)} in that folder is a link, so Arcadia won't write through it.`;
  }
  return null;
}

/**
 * Makes the Project: the folder (if asked), git (if asked), the theme, the
 * registration, the memory index and the Focus Board entry. Checks everything
 * it can before the first write, and never overwrites a file other than the
 * theme the operator just chose. Pressing again after a failure part way
 * finishes the same Project rather than refusing it.
 */
/** One make at a time in this process, so two presses can't both claim one folder between their checks and their writes. */
let making: Promise<unknown> = Promise.resolve();

export function createProjectFromFolder(req: NewProjectRequest, loop: NewProjectLoop, env: NodeJS.ProcessEnv = process.env): Promise<NewProjectReport> {
  const run = making.then(() => makeProject(req, loop, env));
  making = run.catch(() => undefined);
  return run;
}

/**
 * Written into a folder the moment this flow makes it, holding the short name,
 * and removed once the Project is registered and on the board. Only a folder
 * carrying it for the same short name counts as an earlier press's own.
 */
const MAKING_MARK = ".arcadia-making";

/**
 * A folder this flow made on an earlier press for this short name that stopped
 * before registering: it carries the making mark and nothing but what the flow
 * writes (.git, the theme, the memory index). A folder that only looks like
 * that, without the mark, is someone else's.
 */
function onlyOurs(folder: string, slug: string): boolean {
  const names = (dir: string) => readdirSync(dir).filter((n) => n !== ".DS_Store");
  try {
    if (lstatSync(folder).isSymbolicLink()) return false;
    const mark = path.join(folder, MAKING_MARK);
    if (!lstatSync(mark).isFile() || readFileSync(mark, "utf8").trim() !== slug) return false;
    const top = names(folder);
    if (!top.every((n) => n === ".git" || n === "docs" || n === MAKING_MARK)) return false;
    if (!top.includes("docs")) return true;
    const docs = names(path.join(folder, "docs"));
    if (!docs.every((n) => n === "design" || n === "INDEX.md")) return false;
    return !docs.includes("design") || names(path.join(folder, "docs", "design")).every((n) => n === "theme.json");
  } catch {
    return false;
  }
}

/** Anything at all at this path, a broken link included. */
function present(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Undo a folder this press made, if nothing but the making mark is in it.
 * When git (or anything else) left something behind, the mark stays, so the
 * next press can finish the folder.
 */
export function dropMadeFolder(folder: string): boolean {
  let mark: string;
  try {
    if (readdirSync(folder).some((n) => n !== MAKING_MARK)) return false;
    mark = readFileSync(path.join(folder, MAKING_MARK), "utf8");
    unlinkSync(path.join(folder, MAKING_MARK));
  } catch {
    return false;
  }
  try {
    rmdirSync(folder);
    return true;
  } catch {
    // The folder stays: put the mark back so the next press can finish it.
    try {
      writeFileSync(path.join(folder, MAKING_MARK), mark, "utf8");
    } catch {
      /* nothing more to do */
    }
    return false;
  }
}

/**
 * Give the folder the Arcadia Way files, exactly as `arcadia setup-context`
 * does (AGENTS.md region, CLAUDE.md wrapper, Constitution, the indexed agent
 * guidance), so `arcadia way` and the app see it current from the start. Text
 * a repository already has outside the managed regions is kept, and a folder
 * that already has a Constitution or agent policy (or is Arcadia itself) is
 * left alone: setup would replace those, so it is updated by pull request. A refusal
 * (say, an AGENTS.md too big to add to) is reported, never fatal: the Project
 * is still made, and shows as stale until it is fixed.
 */
/** Every file setup-context writes outside the guidance library (src/projects/contextSetup.ts setupArcadiaProjectContext). */
const WAY_SETUP_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "CONSTITUTION.md",
  ".arcadia/AGENT_CONTEXT_POLICY.md",
  ".arcadia/repo-context.md",
  ".arcadia/context-policy.json",
  "docs/agent-continuation-protocol.md",
  "scripts/services.sh",
  PROJECT_DOCUMENT,
  NOTES_FILE
];

function setUpWay(folder: string, identity: ProjectIdentity | undefined): string {
  if (isArcadiaSource(folder, realpathSafe(arcadiaRepoRoot()))) return "Left the Arcadia Way files alone: this is Arcadia's own repository, the source the others copy.";
  // An earlier adoption, or a repository's own Constitution or agent policy: setup would replace
  // those outright, so an update goes through a reviewable pull request instead.
  const owned = ["CONSTITUTION.md", ".arcadia/AGENT_CONTEXT_POLICY.md", ".arcadia/context-policy.json"].filter((rel) => present(path.join(folder, rel)));
  if (owned.length) return `Left its own ${owned.join(", ")} alone. If \`arcadia way\` shows it stale, \`arcadia way propagate\` brings it current in a pull request (once the folder is a git repository with a GitHub origin).`;
  try {
    // Never write through a link: every file setup writes, and every folder on the way to it.
    const targets = [
      ...WAY_SETUP_FILES,
      ...guidanceResourcesForTarget(folder, readAdoptedFile).map((resource) => resource.path)
    ];
    const linked = targets.map((rel) => linkProblem(folder, rel)).find((problem) => problem !== null);
    if (linked) return `Couldn't set it up with the Arcadia Way: ${linked}`;
    const result = setupArcadiaProjectContext({ repoPath: folder, identity });
    const claude = result.files.claude ? "CLAUDE.md, " : "";
    const kept = result.files.claude ? "" : " Its own CLAUDE.md was kept as it is, without Arcadia's wrapper.";
    return `Set it up with the Arcadia Way (AGENTS.md, ${claude}CONSTITUTION.md, ${result.files.projectDocument ? "PROJECT.md " : ""}and the agent guidance in docs/).${kept}`;
  } catch (error) {
    return `Couldn't set it up with the Arcadia Way: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** The workspace entry is a help to other commands, never a reason to fail: the Project is already made. */
function addToWorkspace(loop: NewProjectLoop, input: { slug: string; title: string; repoPath: string; goal: string }): { slug: string | null; line: string } | null {
  try {
    const result = loop.addWorkspaceProject(input);
    if (!result || result.status === "missing") return null;
    if (result.status === "conflict") return { slug: null, line: `Didn't add it to the Arcadia workspace: ${result.reason}. PROJECT.md wasn't started either, so it can't claim that name.` };
    return { slug: result.slug, line: result.status === "added" ? "Added it to the Arcadia workspace." : "It was already in the Arcadia workspace." };
  } catch (error) {
    return { slug: input.slug, line: `Couldn't add it to the Arcadia workspace: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function realpathSafe(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

async function makeProject(req: NewProjectRequest, loop: NewProjectLoop, env: NodeJS.ProcessEnv): Promise<NewProjectReport> {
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
  } else if (base === root) {
    throw new NewProjectError("invalid", `${shownPath(root)} itself can't be a project. Pick the folder inside it that holds the project.`);
  }

  const registered = registeredAt(loop);
  const taken = loop.listProjects().find((p) => p.slug === req.slug);
  let takenAt: string | null = null;
  if (taken) {
    try {
      takenAt = path.resolve(loop.getProject(taken.slug).repoPath);
    } catch {
      takenAt = null;
    }
  }
  // The same short name on the same folder is this Project, made part way before: finish it.
  const resuming = !!taken && takenAt !== null && (takenAt === folder || registered.get(folder)?.slug === taken.slug);
  if (taken && !resuming) throw new NewProjectError("conflict", `There's already a project called ${taken.title} (${req.slug}). Pick another short name.`);
  const here = registered.get(folder);
  if (here && here.slug !== req.slug) throw new NewProjectError("conflict", `That folder is already the project ${here.title}.`);
  if (req.makeFolder && present(folder)) {
    // An existing folder is taken only as this flow's own, never through a link, and only inside the root.
    let real: string | null;
    try {
      real = lstatSync(folder).isSymbolicLink() ? null : realpathSync(folder);
    } catch {
      real = null;
    }
    const ours = real !== null && real === folder && inside(root, real) && (resuming || (!here && onlyOurs(folder, req.slug)));
    if (!ours) throw new NewProjectError("conflict", `${shownPath(folder)} already exists. Pick it instead, or use another name.`);
  }
  for (const rel of ["docs/design/theme.json", "docs/INDEX.md"]) {
    const problem = existsSync(folder) ? linkProblem(folder, rel) : null;
    if (problem) throw new NewProjectError("invalid", problem);
  }

  let made = false;
  if (req.makeFolder && !present(folder)) {
    mkdirSync(folder);
    writeFileSync(path.join(folder, MAKING_MARK), `${req.slug}\n`, "utf8");
    made = true;
    did.push(`Made the folder ${shownPath(folder)}.`);
  }

  let gitFacts = await folderGit(folder);
  if (!gitFacts.repo && req.startGit) {
    const init = await git(folder, ["init"]);
    if (!init.ok) {
      // Leave nothing behind for a retry to trip over.
      if (made) dropMadeFolder(folder);
      throw new NewProjectError("invalid", `git couldn't start a repository there: ${init.err}`);
    }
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

  const slug = resuming ? taken.slug : loop.registerProject({ slug: req.slug, title, repoPath: folder }).slug;
  did.push(resuming ? `${title} was already registered with Arcadia.` : `Registered ${title} with Arcadia.`);

  const index = loop.ensureMemoryIndex(slug);
  did.push(index.created ? "Started its memory index, docs/INDEX.md." : "Kept its memory index, docs/INDEX.md.");

  const entry = addToWorkspace(loop, { slug, title, repoPath: folder, goal: req.goal.trim() });
  if (entry) did.push(entry.line);

  did.push(setUpWay(folder, entry && entry.slug === null ? undefined : { slug: entry?.slug ?? slug, name: title, goal: req.goal.trim() || null }));

  const board = loop.addBoardProject({ slug, title, ...(gitFacts.github ? { repo: gitFacts.github } : {}), goal: req.goal.trim() });
  did.push(board.added ? "Put it on the Focus Board." : "It was already on the Focus Board.");

  if (req.makeFolder) {
    try {
      unlinkSync(path.join(folder, MAKING_MARK));
    } catch {
      /* already gone */
    }
  }

  return { slug, title, path: folder, did };
}
