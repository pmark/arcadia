/**
 * The Lab: one repository of quick experiments (contract: src/contract/lab.ts).
 *
 * - Set up: copies templates/lab/ into a new folder, commits it, makes a
 *   private GitHub repository with the host's gh (only when the operator
 *   names one), and registers it as a Project through the New project flow.
 * - New experiment: a starter page in experiments/<name>/, committed to the
 *   Lab's main and pushed, then (where launching is on) a task for Rowan's
 *   crew to build the operator's idea on it.
 * - Graduate: the experiment's folder with its history (git subtree split)
 *   becomes a new repository and Project beside the Lab.
 * - Pages: GET /lab/<name>/… serves the experiment's files in a sandbox (an
 *   opaque origin, so a page can't call the operator API), and
 *   /lab/_lab/kv/<name>/<key> is its key-value store, kept in the host's state
 *   folder. The deployed Lab answers the same paths from a Cloudflare Worker.
 * - Previews: a pull request (checked out beside the Lab) or a worker's own copy
 *   (its git worktree, before any pull request) opens under its own token and store.
 * - Other projects (docs/proposals/lab-in-any-project.md, step 1): a project whose
 *   Experiments are on (experiments-on.json in the host's state; off for every
 *   project until the operator turns them on) keeps experiments in its own
 *   experiments/<name>/. One is known as "@<project>/<name>", so it has its own
 *   address (/lab/@<project>/<name>/), token, store and idea board, apart from the
 *   Lab's and every other project's. A new one starts on the branch
 *   experiment/<name>, checked out beside the project (never its own folder), and
 *   goes up with a pull request: nothing is pushed to the project's main.
 *
 * ARCADIA_LAB=0 turns all of it off.
 */
import { execFile } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { OPERATOR_API_PREFIX, OperatorError, type LoopTask, type OperatorSource } from "../src/contract/operator.ts";
import { PICTURE_EXT } from "../src/contract/ask.ts";
import type { Picture } from "./pictures.ts";
import { EXPERIMENT_NAME, LAB_NOTES_DIR, PROJECT_STARTERS_DIR, askTitle, experimentBranch, experimentRef, experimentsChanged, namesExperiment, parseExperimentRef, type ExperimentsSwitchRequest, type GraduateRequest, type KeepRequest, type LabAskRequest, type LabCopy, type LabExperiment, type LabReport, type LabSetUpRequest, type LabPull, type LabTask, type LabView, type NewExperimentRequest, type PreviewRequest, type ProjectExperimentsState, type RepoVisibility, type StarterChoice } from "../src/contract/lab.ts";
import { outputProblem, projectsWithExperiments, setExperimentsOn } from "./experimentsOn.ts";
import { readSitePublish, readSitePublishes, readSiteSettings, siteSettingsFor } from "../../../src/loop/sitePublish.ts";
import { LAB_SITE_COVER_PREFIX, SITE_RESERVED, pageIdFrom, type LabSiteView, type SiteChange, type SiteChangeReport, type SitePreview, type SitePublished, type SitePublishReview } from "../src/contract/labSite.ts";
import { applyChange, bringUpToDate, checkLook, chromiumCapture, coverOf, COVER_TYPES, deployRisk, labSiteOn, readDoc, readPostFile, siteIrisChange, siteIrisPrompt, siteView, upToDatePlan, writeDoc, writePostFile, writeWhole, type Capture, type SiteIris } from "./labSite.ts";
import { LAB_ADDRESS_HINT, buildDigest, buildDir, labWorker, legacyPieces, makeBuild, parsePlayCounts, servePreview, workerName, type Build } from "./labSitePublish.ts";
import { sendSite, siteAddress, type Wrangler } from "./publishing/site.ts";
import { Refused, addressProblem, fetchPublic, linkDetails, type FetchOptions } from "./publicFetch.ts";
import { borrowedEntry, findSite } from "./labSiteBorrow.ts";
import { folderNameProblem, projectsRoot, resolveFolder, shownPath, slugFrom } from "../../../src/loop/newProject.ts";
import { coordinatorName } from "../../../src/loop/personas.ts";

export const LAB_ENV = "ARCADIA_LAB";
/** In the host's state folder: { "projects": [<slug>, …] }, the projects whose Experiments are on. None by default. */
export { EXPERIMENTS_ON_FILE } from "./experimentsOn.ts";
/** What marks a folder as a Lab: lab.json with this kind. */
export const LAB_KIND = "arcadia-lab";
export const LAB_ACCENT = "#7c5cff";
export const LAB_MARK = "🧪";
const KEY = /^[A-Za-z0-9._:-]{1,200}$/;
/** A key is a store key, never a path step: "." and ".." are refused everywhere. */
const keyOk = (key: string) => KEY.test(key) && !/^\.+$/.test(key);
export const MAX_VALUE = 64 * 1024;
export const MAX_KEYS = 1000;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

export const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".csv": "text/csv; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".avif": "image/avif",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".webm": "video/webm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".pdf": "application/pdf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm"
};

/**
 * Every Lab page runs as an opaque origin: its scripts run, but it can't read
 * the app's storage or call the operator API (which refuses foreign origins).
 */
export const LAB_PAGE_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock; frame-ancestors 'self'";
/** Where an experiment is served: /lab/_/<its token>/<name>/, so every relative address on the page carries its token. */
const KEYED = "_";
/** A project's experiments are served under /lab/_/x<project>.<token>/<name>/: the token is for "@<project>/<name>" alone. */
const PROJECT_SEG = /^x([a-z0-9][a-z0-9-]{0,62})\.(.+)$/;

export type Run = (cmd: "git" | "gh", args: string[], cwd: string) => Promise<{ ok: boolean; out: string; err: string }>;

/** Settings a folder's own .git/config could use to run a program, turned off (as in src/loop/newProject.ts). */
const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never"];

export const runCommand: Run = (cmd, args, cwd) =>
  new Promise((resolve) => {
    execFile(cmd, cmd === "git" ? [...SAFE_GIT, ...args] : args, { cwd, encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      const said = `${stderr ?? ""}`.trim().split("\n").filter(Boolean).at(-1);
      resolve({ ok: !error, out: `${stdout ?? ""}`.trim(), err: said || (error ? error.message : "") });
    });
  });

export interface LabOptions {
  source: OperatorSource;
  /** The host's web state folder: lab-kv/ and lab-state.json live here. */
  stateDir: string;
  env?: NodeJS.ProcessEnv;
  /** Default: templates/lab in this checkout. */
  templateDir?: string;
  /** Default: templates/lab-starters in this checkout; one folder per starter beside the plain page. */
  startersDir?: string;
  run?: Run;
  /** Pictures the operator added (pictures.ts); absent, a request with pictures is refused. */
  pictures?: { held(id: string): Picture | null };
  /** Takes a piece's picture for Your site; default: headless Chromium on this host (labSite.ts). */
  capture?: Capture;
  /** Iris for Your site's words (one tool-less turn, agentSdkRuntime.ts); absent, words are kept and tapping still works. */
  siteIris?: SiteIris;
  /** How the host reads another site's page (publicFetch.ts); tests stand in for the network. */
  fetch?: FetchOptions;
  wrangler?: Wrangler;
  /** The loop's state folder, where each project's site settings and last publish are kept (sitePublish.ts). Default: the folder above stateDir. */
  loopStateDir?: string;
}

export interface ExperimentContext {
  title: string;
  about: string;
  /** Newest first: the experiment's last commits' subjects. */
  recent: string[];
  /** The page's visible words, cut short. */
  page: string;
  /** The Lab's other experiments, title and about. */
  others: { title: string; about: string }[];
}

export interface Lab {
  view(): Promise<LabView>;
  setUp(req: LabSetUpRequest): Promise<LabReport>;
  newExperiment(req: NewExperimentRequest): Promise<LabReport>;
  graduate(req: GraduateRequest): Promise<LabReport>;
  /**
   * Links the changed experiments of a pull request (checked out beside the Lab) or of a
   * worker's own copy (served as it stands), to try before merging or before any pull request.
   */
  preview(req: PreviewRequest): Promise<LabReport>;
  /**
   * The experiment page's message box: starts a task for Rowan's crew in the Lab
   * Project with the operator's words, naming the experiment's folder so the task
   * (and its thread's replies) show on that experiment's page.
   */
  ask(req: LabAskRequest): Promise<LabReport>;
  /** The same ask with pictures already read (the idea board's), saved in notes/ the same way. */
  askWithFiles(req: LabAskRequest, files: Picture[]): Promise<LabReport>;
  /** What Iris reads about one experiment (labIdeas.ts): its title and about, recent changes, page text, and the Lab's other experiments. */
  context(name: string): Promise<ExperimentContext>;
  /** A project's experiments (each named "@<project>/<name>"); refused while its Experiments are off. */
  experiments(project: string): Promise<LabExperiment[]>;
  /** A project's Experiments switch, why it can't be on, who can read its repository and its starters. */
  experimentsState(project: string): Promise<ProjectExperimentsState>;
  /** Turns a project's Experiments on (refused with the reason while its published folder could include them) or off (hides them, deletes nothing). */
  switchExperiments(req: ExperimentsSwitchRequest): Promise<ProjectExperimentsState>;
  /** Keep it: starts one ordinary task in the project naming the experiment and the revision tried; a second press links the same task. */
  keep(req: KeepRequest): Promise<LabReport>;
  /** Opening Your site brings an older Lab up to date and commits the changes like a new experiment. */
  site(): Promise<LabSiteView>;
  changeSite(change: SiteChange): Promise<SiteChangeReport>;
  /** A piece's picture from site/covers/, or null. */
  siteCover(piece: string): Promise<{ bytes: Buffer; type: string } | null>;
  siteDestination(): Promise<{ address: string | null; worker?: string } | null>;
  /** Builds what Publish will send (labSitePublish.ts) and gives its private address and what will change. */
  sitePreview(): Promise<SitePreview>;
  reviewPublish(input: { address: string; preview?: string }): Promise<SitePublishReview>;
  confirmPublish(confirmation: string): Promise<SitePublished>;
  publishing(): boolean;
  /** Serves /lab/… pages and the store. False when the path isn't the Lab's. */
  serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean>;
}

export function labOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LAB_ENV] !== "0";
}

interface Found {
  slug: string;
  title: string;
  path: string;
  url: string | null;
}

/** A project (not the Lab) whose Experiments are on, and its folder. */
interface Home {
  slug: string;
  title: string;
  path: string;
}

/** A worker's copy: a worktree of the Lab's repository, by its real path. */
interface Copy {
  id: string;
  path: string;
  branch: string;
}

/** The folder's real path, or the path as given when it can't be resolved. */
function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** True for a folder whose lab.json says it is a Lab. */
export function isLabFolder(folder: string): boolean {
  return readJson<{ kind?: unknown }>(join(folder, "lab.json"))?.kind === LAB_KIND;
}

/** Copies the template, renaming _gitignore, _github and *.tmpl to their real names. Never overwrites. */
export function copyTemplate(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const name = entry.name === "_gitignore" ? ".gitignore" : entry.name === "_github" ? ".github" : entry.name.replace(/\.tmpl$/, "");
    const source = join(from, entry.name);
    const target = join(to, name);
    if (entry.isDirectory()) copyTemplate(source, target);
    else if (entry.isFile() && !existsSync(target)) copyFileSync(source, target);
  }
}

/** The starter page a new experiment opens with, until its idea is built. */
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function starterPage(title: string, idea: string): string {
  const esc = escapeHtml;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <style>
      :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
      body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 1.5rem; box-sizing: border-box; }
      main { max-width: 32rem; }
      p { opacity: 0.75; line-height: 1.5; }
    </style>
  </head>
  <body>
    <main>
      <h1>${esc(title)}</h1>
      <p>${idea.trim() ? esc(idea.trim()) : "A new experiment."}</p>
      <p>This is the starter page. It changes once the experiment is built.</p>
    </main>
    <script src="../_lab/lab.js"></script>
  </body>
</html>
`;
}

function inside(root: string, full: string): boolean {
  const rel = relative(root, full);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep));
}

/**
 * Reads one experiment's file only if, with every symlink resolved, the experiment's folder is
 * inside the Lab's checkout and the file is inside the experiment's folder: a committed symlink
 * can't hand Iris (or anyone) a file from elsewhere on the host or elsewhere in the Lab.
 */
export function readInside(lab: string, experiment: string, file: string): string {
  const within = (outer: string, real: string) => real === outer || real.startsWith(`${outer}${sep}`);
  const root = realpathSync(lab);
  const folder = realpathSync(join(lab, experiment));
  if (!within(root, folder)) throw new Error("outside the Lab");
  const real = realpathSync(join(folder, file));
  if (!within(folder, real)) throw new Error("outside the experiment");
  return readFileSync(real, "utf8");
}

/** A page's visible words, for Iris: no scripts, styles or tags, cut short. */
export function pageText(html: string, max = 1500): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** What a worker's ask says first about the operator's pictures, or nothing. */
export function picturesNote(paths: string[]): string {
  if (!paths.length) return "";
  const list = paths.map((p) => `- ${p}`).join("\n");
  return `The operator added ${paths.length === 1 ? "a picture" : `${paths.length} pictures`} for this. Open and look at ${paths.length === 1 ? "it" : "each one"} before changing anything; ${paths.length === 1 ? "it is" : "they are"} their reference (a sketch, a screenshot or a look they want). Leave ${paths.length === 1 ? "it" : "them"} where ${paths.length === 1 ? "it is" : "they are"}:\n${list}\n\n`;
}

export function createLab(opts: LabOptions): Lab {
  const env = opts.env ?? process.env;
  const run = opts.run ?? runCommand;
  const templateDir = opts.templateDir ?? fileURLToPath(new URL("../../../templates/lab/", import.meta.url));
  const startersDir = opts.startersDir ?? fileURLToPath(new URL("../../../templates/lab-starters/", import.meta.url));
  const kvDir = join(opts.stateDir, "lab-kv");
  /** Where a pull request of the Lab is checked out to preview: a git worktree, outside the Lab's folder. */
  const previewDir = (pr: number) => join(opts.stateDir, "lab-previews", `pr-${pr}`);

  /** The Lab's open pull requests, looked up at most once a minute. */
  let pullsSeen: { at: number; repo: string; pulls: Promise<LabPull[]> } | null = null;
  function pulls(repo: string): Promise<LabPull[]> {
    if (pullsSeen && pullsSeen.repo === repo && Date.now() - pullsSeen.at < 60_000) return pullsSeen.pulls;
    // With each one's changed files, so an experiment's page shows only the pull requests that change it.
    const asked = run("gh", ["pr", "list", "--repo", repo, "--state", "open", "--limit", "20", "--json", "number,title,url,files"], opts.stateDir).then((got) => {
      if (!got.ok) return [];
      try {
        const list = JSON.parse(got.out) as unknown;
        type Listed = LabPull & { files?: unknown };
        const paths = (files: unknown) => (Array.isArray(files) ? files.map((f) => (f as { path?: unknown } | null)?.path).filter((p): p is string => typeof p === "string") : []);
        return Array.isArray(list)
          ? list
              .filter((p): p is Listed => !!p && typeof (p as LabPull).number === "number" && typeof (p as LabPull).title === "string" && typeof (p as LabPull).url === "string")
              .map((p) => ({ number: p.number, title: p.title.slice(0, 120), url: p.url, experiments: experimentsChanged(paths(p.files)) }))
          : [];
      } catch {
        return [];
      }
    });
    pullsSeen = { at: Date.now(), repo, pulls: asked };
    return asked;
  }
  /**
   * Each experiment is served under its own token: /lab/_/<token>/<name>/. The
   * page runs in a sandbox (origin "null"), and a foreign site's sandboxed frame
   * is "null" too, so the token is what tells them apart: every relative address
   * on the page (its files, modules, fonts, ../_lab/lab.js and its store) carries
   * it, and nothing under a wrong token answers. /lab/<name>/ only redirects
   * there, and a redirect is never readable across origins.
   */
  const secret = labSecret(opts.stateDir);
  const tokenFor = (name: string) => createHmac("sha256", secret).update(name).digest("base64url");
  const tokenOk = (name: string, given: string | null) => {
    if (!given) return false;
    const want = Buffer.from(tokenFor(name));
    const got = Buffer.from(given);
    return want.length === got.length && timingSafeEqual(want, got);
  };
  const stateFile = join(opts.stateDir, "lab-state.json");
  // One change at a time: two presses can't both make the Lab or the same experiment.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work);
    chain = next.catch(() => undefined);
    return next;
  };

  /** The Lab found by the last look, kept briefly: every page, file and store call asks. */
  let found: { at: number; lab: Promise<Found | null> } | null = null;
  const FIND_TTL_MS = 30_000;
  function find(): Promise<Found | null> {
    if (found && Date.now() - found.at < FIND_TTL_MS) return found.lab;
    const lab = look();
    found = { at: Date.now(), lab };
    lab.catch(() => {
      if (found?.lab === lab) found = null;
    });
    return lab;
  }
  const registeredAt = (folder: string) => registeredAtWith(opts.source, folder);
  const forget = () => {
    found = null;
  };

  async function look(): Promise<Found | null> {
    const portfolio = await opts.source.portfolio();
    for (const p of portfolio.projects) {
      const project = await opts.source.project(p.slug).catch(() => null);
      if (!project?.repoPath || !isLabFolder(project.repoPath)) continue;
      const url = readJson<{ url?: unknown }>(join(project.repoPath, "lab.json"))?.url;
      return { slug: p.slug, title: project.title ?? p.title, path: project.repoPath, url: typeof url === "string" && /^https:\/\/[^\s"<>]+$/.test(url) ? url.replace(/\/?$/, "/") : null };
    }
    return null;
  }

  async function need(): Promise<Found> {
    const lab = await find();
    if (!lab) throw new OperatorError("not_found", "There's no Lab yet. Set it up first.");
    return lab;
  }

  /** Experiment name → the Project it became; only names saved there (never "constructor" and the like). */
  const graduations = (): Map<string, string> => {
    const saved = readJson<{ graduated?: Record<string, unknown> }>(stateFile)?.graduated ?? {};
    return new Map(Object.entries(saved).filter((e): e is [string, string] => typeof e[1] === "string"));
  };
  /** A name started again as a new experiment is no longer the graduated one. */
  const forgetGraduation = (name: string) => {
    const state = readJson<{ graduated?: Record<string, unknown> }>(stateFile);
    if (!state?.graduated || !Object.hasOwn(state.graduated, name)) return;
    const { [name]: _gone, ...rest } = state.graduated;
    writeFileSync(stateFile, `${JSON.stringify({ ...state, graduated: rest }, null, 2)}\n`, "utf8");
  };

  async function origin(folder: string): Promise<string | null> {
    // As written in the config (get-url would apply url.*.insteadOf rewrites).
    const got = await run("git", ["-C", folder, "config", "--get", "remote.origin.url"], folder);
    const m = got.ok ? /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(got.out) : null;
    return m ? m[1] : null;
  }

  /** Commits what is staged with the host's git identity, or Arcadia's when it has none. */
  async function commit(folder: string, message: string, paths: string[]): Promise<{ ok: boolean; err: string }> {
    const add = await run("git", ["-C", folder, "add", "--", ...paths], folder);
    if (!add.ok) return add;
    const staged = await run("git", ["-C", folder, "diff", "--cached", "--quiet", "--", ...paths], folder);
    if (staged.ok) return { ok: true, err: "" }; // nothing to commit
    return run("git", ["-C", folder, ...(await identityFor(folder)), "commit", "-q", "-m", message, "--", ...paths], folder);
  }

  /**
   * Writes held pictures into experiments/<name>/notes/ (named by their content, so the
   * same one twice is one file) and returns their paths from the Lab's root. They are
   * committed with the experiment, because a worker builds in its own copy of the Lab.
   */
  function heldPictures(ids: string[] | undefined): Picture[] {
    if (!ids?.length) return [];
    if (!opts.pictures) throw new OperatorError("unavailable", "Pictures need the live coordinator on this host.");
    const held = ids.map((id) => opts.pictures!.held(id));
    if (held.some((p) => !p)) throw new OperatorError("invalid", "A picture waited too long and was dropped. Add it again.");
    return held as Picture[];
  }

  function savePictures(root: string, name: string, held: Picture[]): string[] {
    if (!held.length) return [];
    const dir = join(root, "experiments", name, LAB_NOTES_DIR);
    mkdirSync(dir, { recursive: true });
    return held.map((p) => {
      const file = `${createHash("sha256").update(p.bytes).digest("hex").slice(0, 16)}${PICTURE_EXT[p.type]}`;
      const at = join(dir, file);
      if (!existsSync(at)) writeFileSync(at, p.bytes);
      return `experiments/${name}/${LAB_NOTES_DIR}/${file}`;
    });
  }

  async function commitPictures(lab: Found, name: string, held: Picture[], did: string[]): Promise<string[]> {
    const behind = await sync(lab.path, true);
    if (behind) did.push(behind);
    const branch = await run("git", ["-C", lab.path, "rev-parse", "--abbrev-ref", "HEAD"], lab.path);
    if (!branch.ok || branch.out !== "main") throw new OperatorError("conflict", branch.ok ? `The Lab's folder is on branch ${branch.out}, not main. Switch it back to main first.` : `Couldn't tell which branch the Lab's folder is on: ${branch.err}`);
    const paths = savePictures(lab.path, name, held);
    const saved = await commit(lab.path, `Add the operator's pictures to ${name}`, paths);
    if (!saved.ok) throw new OperatorError("conflict", `Couldn't commit your pictures: ${saved.err}`);
    did.push(`Saved your ${paths.length === 1 ? "picture" : `${paths.length} pictures`} in experiments/${name}/${LAB_NOTES_DIR}/.`);
    if (await origin(lab.path)) {
      const push = await run("git", ["-C", lab.path, "push", "-q", "origin", "main"], lab.path);
      if (!push.ok) did.push(`Committed them, but couldn't push: ${push.err}`);
    }
    return paths;
  }

  /** The host's own git identity, filled in with Arcadia's only where it has none. */
  async function identityFor(folder: string): Promise<string[]> {
    const email = await run("git", ["-C", folder, "config", "user.email"], folder);
    const name = await run("git", ["-C", folder, "config", "user.name"], folder);
    return [...(name.ok && name.out ? [] : ["-c", "user.name=Arcadia"]), ...(email.ok && email.out ? [] : ["-c", "user.email=arcadia@localhost"])];
  }

  /** A private repository from the folder, pushed; or the reason it couldn't be. */
  async function publish(folder: string, github: string, did: string[]): Promise<boolean> {
    const have = await origin(folder);
    if (have) {
      const push = await run("git", ["-C", folder, "push", "-q", "-u", "origin", "main"], folder);
      did.push(push.ok ? `Pushed it to github.com/${have}.` : `Couldn't push to github.com/${have}: ${push.err}`);
      return push.ok;
    }
    const made = await run("gh", ["repo", "create", github, "--private", "--source", folder, "--remote", "origin", "--push"], folder);
    did.push(made.ok ? `Made the private repository github.com/${github} and pushed it.` : `Couldn't make github.com/${github}: ${made.err}. It works on this computer; press again to try GitHub once more.`);
    return made.ok;
  }

  /** gh's signed-in account, asked once in a while (it is a network call). */
  let who: { at: number; keep: number; login: Promise<string | null> } | null = null;
  function login(): Promise<string | null> {
    if (who && Date.now() - who.at < who.keep) return who.login;
    const asked = run("gh", ["api", "user", "--jq", ".login"], opts.stateDir).then((got) => (got.ok && /^[A-Za-z0-9-]{1,39}$/.test(got.out) ? got.out : null));
    const entry = { at: Date.now(), keep: 10 * 60_000, login: asked };
    who = entry;
    // A failed look is kept only briefly: once the operator signs in to gh, a look soon after finds them.
    void asked.then((login) => {
      if (login === null) entry.keep = 30_000;
    });
    return asked;
  }

  /**
   * Brings the Lab's main level with GitHub's (the crew's merged work) before
   * anything is committed, split or served from it. Only a fast-forward;
   * anything else is reported and left alone.
   */
  let synced = 0;
  let syncing = false;
  let syncProblem: string | null = null;
  async function sync(folder: string, mend = false): Promise<string | null> {
    synced = Date.now();
    if (!(await origin(folder))) return null;
    syncProblem = null;
    // Only main follows GitHub: a folder someone switched to another branch is left as it is.
    const branch = await run("git", ["-C", folder, "rev-parse", "--abbrev-ref", "HEAD"], folder);
    if (!branch.ok || branch.out !== "main") return `The Lab's folder is on ${branch.out || "no branch"}, not main, so it didn't take GitHub's latest.`;
    const fetched = await run("git", ["-C", folder, "fetch", "-q", "origin", "main"], folder);
    // A repository whose first push never landed has no main yet: nothing to take.
    if (!fetched.ok && /couldn't find remote ref/i.test(fetched.err)) return null;
    if (!fetched.ok) return `Couldn't fetch the Lab from GitHub: ${fetched.err}`;
    const merged = await run("git", ["-C", folder, "merge", "-q", "--ff-only", "FETCH_HEAD"], folder);
    if (merged.ok) return null;
    // Uncommitted edits in the folder stop a fast-forward too: say so rather than blame GitHub.
    const dirty = await run("git", ["-C", folder, "status", "--porcelain", "--untracked-files=no"], folder);
    if (dirty.ok && dirty.out) return `The Lab's folder has changes that aren't committed, so it didn't take GitHub's latest. Commit or undo them first.`;
    // Only a press mends a folder that has its own commits; just looking at the Lab changes nothing on GitHub.
    if (!mend) return `The Lab's folder has commits GitHub doesn't, and GitHub has new ones too. Starting an experiment puts them together.`;
    // Commits made here that never reached GitHub (a push that failed) go on top of GitHub's latest, then up.
    const rebased = await run("git", ["-C", folder, ...(await identityFor(folder)), "rebase", "-q", "FETCH_HEAD"], folder);
    if (!rebased.ok) {
      await run("git", ["-C", folder, "rebase", "--abort"], folder);
      return `The Lab's folder and GitHub both changed and couldn't be put together: ${rebased.err}`;
    }
    const pushed = await run("git", ["-C", folder, "push", "-q", "origin", "main"], folder);
    return pushed.ok ? null : `The Lab's folder took GitHub's latest, but its own commits couldn't be pushed: ${pushed.err}`;
  }

  function experimentNames(lab: Found): string[] {
    return experimentNamesIn(lab.path);
  }

  function experimentNamesIn(root: string): string[] {
    try {
      return readdirSync(join(root, "experiments"), { withFileTypes: true })
        .filter((d) => d.isDirectory() && EXPERIMENT_NAME.test(d.name))
        .map((d) => d.name)
        .sort();
    } catch {
      return [];
    }
  }

  /**
   * The Lab Project's open tasks, each with the words that may name an experiment's folder:
   * those still under way, and those done whose work hasn't merged yet (their replies, the
   * pull request among them, stay on the experiment's page). Empty when they can't be read.
   */
  async function openTasks(slug: string): Promise<{ task: LabTask; words: string }[]> {
    try {
      const tasks = (await opts.source.project(slug)).tasks;
      if (!Array.isArray(tasks)) return [];
      return tasks
        .filter(
          (t): t is LoopTask & { status: LabTask["status"] } =>
            !t.withdrawn && (t.status === "ready" || t.status === "running" || t.status === "needs-you" || t.status === "failed" || (t.status === "done" && !t.mergedAt && (t.pendingMerges?.length ?? 0) > 0))
        )
        .map((t) => ({ task: { id: t.id, title: t.title, status: t.status }, words: [t.title, t.ask ?? "", ...(t.acceptance ?? [])].join("\n") }));
    } catch {
      return [];
    }
  }

  /**
   * Workers' copies: the Lab repository's other git worktrees (the loop makes one per
   * worker), never the Lab's own folder or a pull request's preview. Looked up at most
   * every few seconds for pages; a preview press always looks again.
   */
  let copiesSeen: { at: number; lab: string; copies: Promise<Copy[]> } | null = null;
  function copiesOf(lab: Found, fresh = false): Promise<Copy[]> {
    if (!fresh && copiesSeen && copiesSeen.lab === lab.path && Date.now() - copiesSeen.at < 10_000) return copiesSeen.copies;
    const copies = (async () => {
      const listed = await run("git", ["-C", lab.path, "worktree", "list", "--porcelain"], lab.path);
      if (!listed.ok) return [];
      const own = realOr(lab.path);
      const previews = join(realOr(opts.stateDir), "lab-previews");
      const found: Copy[] = [];
      for (const block of listed.out.split(/\n\s*\n/)) {
        const lines = block.split("\n");
        const path = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
        if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
        const real = realOr(path);
        if (real === own || inside(previews, real) || !existsSync(join(real, "experiments"))) continue;
        const branch = lines.find((l) => l.startsWith("branch "))?.slice("branch ".length).replace(/^refs\/heads\//, "") ?? "";
        found.push({ id: createHash("sha256").update(real).digest("hex").slice(0, 12), path: real, branch: branch.slice(0, 200) });
      }
      return found;
    })();
    copiesSeen = { at: Date.now(), lab: lab.path, copies };
    return copies;
  }

  /** The view's line for each copy: its branch and latest commit, newest first (the loop keeps old workers' folders, so at most 20). */
  async function copiesShown(lab: Found): Promise<LabCopy[]> {
    const shown = await Promise.all(
      (await copiesOf(lab, true)).map(async (c) => {
        const last = await run("git", ["-C", c.path, "log", "-1", "--format=%cI%x00%s"], c.path);
        const [at, subject] = last.ok && last.out ? last.out.split("\0") : [null, ""];
        return { id: c.id, branch: c.branch, subject: (subject ?? "").slice(0, 120), at: at || null };
      })
    );
    const when = (c: LabCopy) => (c.at ? Date.parse(c.at) || 0 : 0);
    return shown.sort((a, b) => when(b) - when(a)).slice(0, 20);
  }

  /**
   * The links a preview opens: under `dir`, each experiment `files` changes (with none,
   * every experiment it has), each at /lab/_/<seg>.<token>/<name>/ with the token for `key`/<name>.
   */
  function previewLinks(dir: string, files: string[], seg: string, key: string): { title: string; href: string }[] {
    const changed = experimentsChanged(files);
    // Only folders really inside the checkout: a pull request can commit links.
    const realDir = realpathSync(dir);
    const within = (n: string) => {
      try {
        return inside(realDir, realpathSync(join(dir, "experiments", n)));
      } catch {
        return false;
      }
    };
    const names = (changed.length ? changed : experimentNamesIn(dir)).filter((n) => within(n) && (existsSync(join(dir, "experiments", n, "experiment.json")) || existsSync(join(dir, "experiments", n, "index.html"))));
    return names.map((name) => {
      const meta = readJson<{ title?: unknown }>(join(dir, "experiments", name, "experiment.json")) ?? {};
      return { title: typeof meta.title === "string" && meta.title.trim() ? meta.title.trim().slice(0, 80) : name, href: `/lab/${KEYED}/${seg}.${tokenFor(`${key}/${name}`)}/${name}/` };
    });
  }

  /** A worker's copy, served as it stands (committed or not): nothing is checked out or changed. */
  async function previewCopy(lab: Found, id: string): Promise<LabReport> {
    const copy = (await copiesOf(lab, true)).find((c) => c.id === id);
    if (!copy) throw new OperatorError("not_found", "That worker's copy is gone: its work finished or was cleaned up. If it opened a pull request, preview that instead.");
    const dir = copy.path;
    const did: string[] = [];
    const head = await run("git", ["-C", dir, "rev-parse", "--short", "HEAD"], dir);
    did.push(`Opened the worker's own copy${copy.branch ? ` on ${copy.branch}` : ""}${head.ok ? ` at ${head.out}` : ""}, as it stands now, edits not yet committed included. Your Lab and its data are untouched.`);
    // What it changes against the Lab's main: committed or not, and new files too.
    const base = await run("git", ["-C", dir, "merge-base", "HEAD", "main"], dir);
    const diff = base.ok ? await run("git", ["-C", dir, "diff", "-z", "--name-only", base.out, "--", "experiments"], dir) : null;
    const added = await run("git", ["-C", dir, "ls-files", "-z", "--others", "--exclude-standard", "--", "experiments"], dir);
    const files = [...(diff?.ok ? diff.out.split("\0") : []), ...(added.ok ? added.out.split("\0") : [])];
    const links = previewLinks(dir, files, `w${id}`, `copy${id}`);
    did.push(links.length ? "Open it below; reload the page to see the worker's newest changes. It keeps its own store, separate from the merged page's." : "It changes no experiment's page yet.");
    return { did, href: links[0]?.href ?? null, links };
  }

  function experimentsOf(lab: Found, titles: Map<string, string>, open: { task: LabTask; words: string }[]): LabExperiment[] {
    const dir = join(lab.path, "experiments");
    const graduated = graduations();
    const live = published(lab);
    const shareBase = labSiteOn(env) ? publishedAddress(live) : lab.url;
    const livePieces = new Set(Array.isArray(live?.publishedPages) ? live.publishedPages : []);
    return experimentNames(lab).map((name) => {
      const meta = readJson<{ title?: unknown; about?: unknown }>(join(dir, name, "experiment.json")) ?? {};
      const slug = graduated.get(name);
      return {
        name,
        title: typeof meta.title === "string" && meta.title.trim() ? meta.title.trim().slice(0, 80) : name,
        about: typeof meta.about === "string" ? meta.about.trim().slice(0, 200) : "",
        href: `/lab/${name}/`,
        share: shareBase && (!labSiteOn(env) || livePieces.has(name)) ? `${shareBase}${name}/` : null,
        graduated: slug ? { slug, title: titles.get(slug) ?? slug } : null,
        tasks: open.filter((o) => namesExperiment(o.words, name)).map((o) => o.task)
      };
    });
  }

  /** A new experiment's files under root/experiments/<name>/: its starter, experiment.json and the operator's pictures (their paths returned). */
  function makeFiles(root: string, req: NewExperimentRequest): string[] {
    const dir = join(root, "experiments", req.name);
    if (req.starter && req.starter !== "page" && req.starter !== "game") {
      // One of the project's own starters, as its main has it.
      const own = join(root, PROJECT_STARTERS_DIR, req.starter);
      if (!EXPERIMENT_NAME.test(req.starter) || !existsSync(join(own, "index.html"))) throw new OperatorError("not_found", `This project has no starter called ${req.starter} on its main (${PROJECT_STARTERS_DIR}/${req.starter}/index.html).`);
      mkdirSync(dir, { recursive: true });
      copyTemplate(own, dir);
      rmSync(join(dir, "starter.json"), { force: true });
      const page = join(dir, "index.html");
      writeFileSync(page, readFileSync(page, "utf8").replace(/__TITLE__/g, () => escapeHtml(req.title)), "utf8");
      writeFileSync(join(dir, "experiment.json"), `${JSON.stringify({ title: req.title, about: req.idea.split(/(?<=[.!?])\s/)[0]?.slice(0, 200) ?? "" }, null, 2)}\n`, "utf8");
      return savePictures(root, req.name, heldPictures(req.pictures));
    }
    const game = req.starter === "game";
    const starterDir = join(startersDir, "game");
    if (game && !existsSync(join(starterDir, "index.html"))) throw new OperatorError("unavailable", "This Arcadia checkout has no game starter (templates/lab-starters/game). Update it.");
    mkdirSync(dir, { recursive: true });
    if (game) {
      copyTemplate(starterDir, dir);
      const page = join(dir, "index.html");
      // A function, so a "$" in the title is never read as a replacement pattern.
      writeFileSync(page, readFileSync(page, "utf8").replace(/__TITLE__/g, () => escapeHtml(req.title)), "utf8");
      // The start screen shows the game's name too.
      const settings = join(dir, "game-settings.js");
      writeFileSync(settings, readFileSync(settings, "utf8").replace(/^export const GAME_NAME = .*$/m, () => `export const GAME_NAME = ${JSON.stringify(req.title)};`), "utf8");
    } else writeFileSync(join(dir, "index.html"), starterPage(req.title, req.idea), "utf8");
    writeFileSync(join(dir, "experiment.json"), `${JSON.stringify({ title: req.title, about: req.idea.split(/(?<=[.!?])\s/)[0]?.slice(0, 200) ?? "" }, null, 2)}\n`, "utf8");
    return savePictures(root, req.name, heldPictures(req.pictures));
  }

  // ---- experiments in other projects ----

  /** The projects whose Experiments are on: none until the operator turns them on. Read every time, so turning off is at once. */
  const projectsOn = (): Set<string> => projectsWithExperiments(opts.stateDir);
  const loopState = opts.loopStateDir ?? dirname(opts.stateDir);
  /** Why this project's published output could include its experiments, or null (experimentsOn.ts). */
  const outputRisk = (h: Home): string | null =>
    outputProblem({ title: h.title, repoPath: h.path, site: siteSettingsFor(loopState, h.slug), published: Object.keys(readSitePublish(loopState, h.slug)?.hashes ?? {}) });
  /** A registered project (not the Lab) with a folder here, whether or not its Experiments are on. */
  async function anyHome(slug: string): Promise<Home> {
    if (!EXPERIMENT_NAME.test(slug)) throw new OperatorError("invalid", "That isn't a project's short name.");
    const project = await opts.source.project(slug).catch(() => null);
    if (!project) throw new OperatorError("not_found", `There's no project called ${slug}.`);
    if (!project.repoPath || !existsSync(project.repoPath)) throw new OperatorError("unavailable", `${project.title ?? slug} has no folder on this host for its experiments.`);
    if (isLabFolder(project.repoPath)) throw new OperatorError("invalid", "That's the Lab: its experiments are always on.");
    return { slug, title: project.title ?? slug, path: project.repoPath };
  }
  /** Who can read the project's repository, looked up on GitHub at most once a minute. */
  const seenVisibility = new Map<string, { at: number; is: RepoVisibility }>();
  async function visibility(h: Home): Promise<RepoVisibility> {
    const seen = seenVisibility.get(h.slug);
    if (seen && Date.now() - seen.at < 60_000) return seen.is;
    const github = await origin(h.path);
    let is: RepoVisibility = "local";
    if (github) {
      const got = await run("gh", ["repo", "view", github, "--json", "visibility", "--jq", ".visibility"], h.path);
      const word = got.ok ? got.out.trim().toUpperCase() : "";
      is = word === "PUBLIC" ? "public" : word === "PRIVATE" || word === "INTERNAL" ? "private" : "unknown";
    }
    // An answer GitHub couldn't give is asked again next time.
    if (is !== "unknown") seenVisibility.set(h.slug, { at: Date.now(), is });
    return is;
  }
  /** The starters a project offers: experiments/_starters/<id>/ with an index.html, titled by its starter.json. */
  function ownStarters(root: string): StarterChoice[] {
    const dir = join(root, PROJECT_STARTERS_DIR);
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && EXPERIMENT_NAME.test(d.name) && d.name !== "page" && d.name !== "game" && existsSync(join(dir, d.name, "index.html")))
        .map((d) => {
          const title = readJson<{ title?: unknown }>(join(dir, d.name, "starter.json"))?.title;
          return { id: d.name, title: typeof title === "string" && title.trim() ? title.trim().slice(0, 60) : d.name, own: true as const };
        })
        .sort((a, b) => a.title.localeCompare(b.title));
    } catch {
      return [];
    }
  }
  async function stateOf(h: Home): Promise<ProjectExperimentsState> {
    const on = projectsOn().has(h.slug);
    return {
      project: h.slug,
      title: h.title,
      on,
      refused: outputRisk(h),
      // GitHub is asked only once they are on: every project's page reads this for its Views menu.
      visibility: on ? await visibility(h) : "unknown",
      starters: [{ id: "page", title: "A page" }, { id: "game", title: "A game 🎮" }, ...ownStarters(h.path)]
    };
  }
  /** Kept experiments: "@<project>/<name>" → the ordinary task Keep it started. */
  const keptFile = join(opts.stateDir, "experiments-kept.json");
  const keptAll = (): Record<string, { task: string; title: string; sha: string; at: string }> => {
    const saved = readJson<Record<string, unknown>>(keptFile) ?? {};
    return Object.fromEntries(Object.entries(saved).filter((e): e is [string, { task: string; title: string; sha: string; at: string }] => !!e[1] && typeof (e[1] as { task?: unknown }).task === "string"));
  };
  const homesSeen = new Map<string, { at: number; home: Promise<Home> }>();
  /** A project with Experiments on, and its folder; never the Lab, whose experiments go by their names alone. */
  function home(slug: string): Promise<Home> {
    if (!EXPERIMENT_NAME.test(slug) || !projectsOn().has(slug)) return Promise.reject(new OperatorError("not_found", `Experiments are off for ${slug}.`));
    const seen = homesSeen.get(slug);
    if (seen && Date.now() - seen.at < FIND_TTL_MS) return seen.home;
    const got = (async (): Promise<Home> => {
      const project = await opts.source.project(slug).catch(() => null);
      if (!project) throw new OperatorError("not_found", `There's no project called ${slug}.`);
      if (!project.repoPath || !existsSync(project.repoPath)) throw new OperatorError("unavailable", `${project.title ?? slug} has no folder on this host for its experiments.`);
      if (isLabFolder(project.repoPath)) throw new OperatorError("invalid", "That's the Lab: its experiments go by their names alone.");
      return { slug, title: project.title ?? slug, path: project.repoPath };
    })();
    homesSeen.set(slug, { at: Date.now(), home: got });
    got.catch(() => {
      if (homesSeen.get(slug)?.home === got) homesSeen.delete(slug);
    });
    return got;
  }
  /** Where a project's new experiment is checked out on its branch: a git worktree in the host's state, never the project's own folder. */
  const branchDir = (slug: string, name: string) => join(opts.stateDir, "lab-branches", slug, name);
  const hasExperiment = (root: string, name: string) => existsSync(join(root, "experiments", name, "experiment.json"));
  /** The folder holding a project's experiment: the project's own once it is there (merged), else its branch's checkout. */
  const rootFor = (h: Home, name: string): string | null => (hasExperiment(h.path, name) ? h.path : hasExperiment(branchDir(h.slug, name), name) ? branchDir(h.slug, name) : null);
  function namesOf(h: Home): string[] {
    let branched: string[];
    try {
      branched = readdirSync(join(opts.stateDir, "lab-branches", h.slug)).filter((n) => EXPERIMENT_NAME.test(n) && hasExperiment(branchDir(h.slug, n), n));
    } catch {
      branched = [];
    }
    return [...new Set([...experimentNamesIn(h.path).filter((n) => hasExperiment(h.path, n)), ...branched])].sort();
  }

  async function projectExperiments(slug: string): Promise<LabExperiment[]> {
    const h = await home(slug);
    const open = await openTasks(slug);
    return namesOf(h).map((name) => {
      const meta = readJson<{ title?: unknown; about?: unknown }>(join(rootFor(h, name) ?? h.path, "experiments", name, "experiment.json")) ?? {};
      const ref = experimentRef(slug, name);
      const became = graduations().get(ref);
      const kept = keptAll()[ref];
      return {
        name: ref,
        title: typeof meta.title === "string" && meta.title.trim() ? meta.title.trim().slice(0, 80) : name,
        about: typeof meta.about === "string" ? meta.about.trim().slice(0, 200) : "",
        href: `/lab/${ref}/`,
        share: null,
        graduated: became ? { slug: became, title: became } : null,
        ...(kept ? { kept: { task: kept.task, title: kept.title } } : {}),
        tasks: open.filter((o) => namesExperiment(o.words, name)).map((o) => o.task)
      };
    });
  }

  /**
   * A project's new experiment: made on its own branch, experiment/<name>, in a checkout beside
   * the project, committed there and pushed as that branch with a pull request. The project's
   * folder and its main are never changed: in a project, main may go live or run paid checks.
   */
  async function newProjectExperiment(req: NewExperimentRequest, slug: string): Promise<LabReport> {
    const h = await home(slug);
    // Checked again on every new one: the project's site settings may have changed since Experiments went on.
    const risk = outputRisk(h);
    if (risk) throw new OperatorError("conflict", `Nothing was started: ${risk}`);
    const seen = await visibility(h);
    if (seen === "unknown") throw new OperatorError("unavailable", `Couldn't tell from GitHub whether ${h.title}'s repository is public, so nothing was sent. Your words are kept; try again in a moment.`);
    if (seen === "public" && !req.publicSeen) throw new OperatorError("conflict", `${h.title}'s repository is public: anyone can read this experiment once it is pushed. Nothing was sent.`);
    const did: string[] = [];
    const ref = experimentRef(h.slug, req.name);
    const branch = experimentBranch(req.name);
    const dir = branchDir(h.slug, req.name);
    if (rootFor(h, req.name) || existsSync(join(h.path, "experiments", req.name)) || existsSync(dir)) throw new OperatorError("conflict", `${h.title} already has an experiment called ${req.name}.`);
    const taken = await run("git", ["-C", h.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], h.path);
    if (taken.ok) throw new OperatorError("conflict", `${h.title} already has a branch called ${branch}. Pick another name.`);
    const github = await origin(h.path);
    // From GitHub's main where there is one (the project's folder may be behind, or on another branch).
    let base = "HEAD";
    if (github) {
      const fetched = await run("git", ["-C", h.path, "fetch", "-q", "origin", "main"], h.path);
      if (!fetched.ok && !/couldn't find remote ref/i.test(fetched.err)) throw new OperatorError("unavailable", `Couldn't fetch ${h.title} from GitHub: ${fetched.err}`);
      const at = fetched.ok ? await run("git", ["-C", h.path, "rev-parse", "FETCH_HEAD"], h.path) : null;
      if (at?.ok && /^[0-9a-f]{40,64}$/.test(at.out)) base = at.out;
    }
    mkdirSync(dirname(dir), { recursive: true });
    // A checkout deleted by hand leaves its registration behind, which would refuse the add.
    await run("git", ["-C", h.path, "worktree", "prune"], h.path);
    const added = await run("git", ["-C", h.path, "worktree", "add", "-q", "-b", branch, dir, base], h.path);
    if (!added.ok) throw new OperatorError("unavailable", `git couldn't make the experiment's branch: ${added.err}`);
    // Leave nothing half-made behind, so the same name can be tried again.
    const undo = async () => {
      await run("git", ["-C", h.path, "worktree", "remove", "--force", dir], h.path);
      rmSync(dir, { recursive: true, force: true });
      await run("git", ["-C", h.path, "worktree", "prune"], h.path);
      await run("git", ["-C", h.path, "branch", "-D", branch], h.path);
    };
    const paths = [`experiments/${req.name}`];
    let pictured: string[];
    try {
      // The Lab's store script comes along the first time, so the page's ../_lab/lab.js answers.
      if (!existsSync(join(dir, "experiments", "_lab", "lab.js"))) {
        copyTemplate(join(templateDir, "experiments", "_lab"), join(dir, "experiments", "_lab"));
        paths.push("experiments/_lab");
      }
      pictured = makeFiles(dir, req);
    } catch (error) {
      await undo();
      if (error instanceof OperatorError) throw error;
      throw new OperatorError("unavailable", `Couldn't make the experiment's files: ${error instanceof Error ? error.message : String(error)}`);
    }
    const saved = await commit(dir, `Start the ${req.title} experiment`, paths);
    if (!saved.ok) {
      await undo();
      throw new OperatorError("conflict", `Couldn't commit the new experiment, so it was taken back out: ${saved.err}`);
    }
    const starterWords = req.starter === "game" ? "the game starter" : !req.starter || req.starter === "page" ? "a starter page" : `${h.title}'s ${req.starter} starter`;
    did.push(`Made experiments/${req.name}/ in ${h.title} on its own branch, ${branch}, with ${starterWords} you can open now. ${h.title}'s main is untouched.`);
    if (pictured.length) did.push(`Saved your ${pictured.length === 1 ? "picture" : `${pictured.length} pictures`} in its ${LAB_NOTES_DIR}/ folder.`);
    let pr: string | null = null;
    if (github) {
      // Only the branch goes up: an explicit refspec, so nothing can reach main.
      const push = await run("git", ["-C", dir, "push", "-q", "-u", "origin", `HEAD:refs/heads/${branch}`], dir);
      if (!push.ok) did.push(`Committed it on ${branch}, but couldn't push it: ${push.err}`);
      else {
        const opened = await run(
          "gh",
          ["pr", "create", "--repo", github, "--head", branch, "--title", `Start the ${req.title} experiment`, "--body", `A new experiment, experiments/${req.name}/, started from Arcadia.\n\n${req.idea.trim() || "(No idea written yet.)"}\n\nIt is a trial: merging it is the operator's choice, and it never reaches customers by itself.`],
          dir
        );
        pr = opened.ok ? (/https:\/\/\S+/.exec(opened.out)?.[0] ?? null) : null;
        did.push(opened.ok ? `Opened its pull request${pr ? `, ${pr}` : ""}. Nothing goes on main until it is merged.` : `Pushed ${branch}, but couldn't open its pull request: ${opened.err}`);
      }
    } else did.push(`Committed it on ${branch}. ${h.title} isn't on GitHub, so there's no pull request yet.`);
    if (req.idea.trim() || pictured.length) {
      try {
        const task = await opts.source.startTask(h.slug, {
          title: `Build the ${req.title} experiment`,
          ask: `${picturesNote(pictured)}${req.idea.trim() || "Make it match the pictures I added."}\n\nBuild it as the experiment experiments/${req.name}/ on the branch ${branch}${pr ? ` (its pull request: ${pr})` : ""}, where its ${req.starter === "game" ? "game starter (read its GAME.md first)" : !req.starter || req.starter === "page" ? "starter page" : `${req.starter} starter (from ${PROJECT_STARTERS_DIR}/${req.starter}/; read its README.md first if it has one)`} is. Work on that branch and push only to it, never to main. It is a trial, not part of the product: leave the rest of the project alone.`,
          acceptance: [
            `experiments/${req.name}/index.html is the working experiment and works on a phone`,
            `experiments/${req.name}/experiment.json has the title "${req.title}" and a one-line about`,
            "Anything it keeps uses the Lab's store (../_lab/lab.js), not localStorage",
            `Its commits are on the branch ${branch}, not main`
          ],
          persona: null
        });
        did.push(`${coordinatorName()}'s crew started building it (task ${task.id}).`);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        did.push(`Building it didn't start: ${why} Ask ${coordinatorName()} in ${h.title}'s room once launching is on.`);
      }
    }
    return { did, href: `/lab/${ref}/` };
  }

  /** Pictures for a project's experiment still on its branch: committed there and pushed as that branch only. */
  async function commitBranchPictures(h: Home, name: string, held: Picture[], did: string[]): Promise<string[]> {
    const dir = branchDir(h.slug, name);
    const branch = experimentBranch(name);
    const github = await origin(dir);
    // The crew may have pushed to the branch since: take that first, only as a fast-forward.
    if (github) {
      const pulled = await run("git", ["-C", dir, "pull", "-q", "--ff-only", "origin", branch], dir);
      if (!pulled.ok && !/couldn't find remote ref/i.test(pulled.err)) did.push(`Couldn't take ${branch}'s latest from GitHub: ${pulled.err}`);
    }
    const paths = savePictures(dir, name, held);
    const saved = await commit(dir, `Add the operator's pictures to ${name}`, paths);
    if (!saved.ok) throw new OperatorError("conflict", `Couldn't commit your pictures: ${saved.err}`);
    did.push(`Saved your ${paths.length === 1 ? "picture" : `${paths.length} pictures`} in experiments/${name}/${LAB_NOTES_DIR}/ on ${branch}.`);
    if (github) {
      const push = await run("git", ["-C", dir, "push", "-q", "origin", `HEAD:refs/heads/${branch}`], dir);
      if (!push.ok) did.push(`Committed them, but couldn't push: ${push.err}`);
    }
    return paths;
  }

  async function askProject(slug: string, name: string, req: LabAskRequest, files: Picture[]): Promise<LabReport> {
    const h = await home(slug);
    const root = rootFor(h, name);
    if (!root) throw new OperatorError("not_found", `No experiment called ${name} in ${h.title}.`);
    const branched = root !== h.path;
    const branch = experimentBranch(name);
    const did: string[] = [];
    if (files.length && !branched) throw new OperatorError("conflict", `${name} is in ${h.title}'s own folder now, so pictures can't be added from here. Say the change in words.`);
    const pictured = files.length ? await serial(() => commitBranchPictures(h, name, files, did)) : [];
    const title = askTitle(req.words);
    const task = await opts.source.startTask(h.slug, {
      title,
      ask: `${picturesNote(pictured)}${req.words}\n\nThis is about the experiment experiments/${name}/ (sent from its page). ${branched ? `It is on the branch ${branch}: change it there and push only to that branch, never to main.` : "Change it there."} It is a trial, not part of the product: leave the rest of the project alone.`,
      acceptance: [`experiments/${name}/ does what was asked`, `experiments/${name}/index.html still works on a phone`],
      persona: null
    });
    const status: LabTask["status"] = task.status === "running" || task.status === "needs-you" || task.status === "failed" || task.status === "done" ? task.status : "ready";
    did.push(`${coordinatorName()}'s crew started on it (task ${task.id}). Its replies show here.`);
    return { did, href: null, task: { id: task.id, title: task.title || title, status } };
  }

  // ---- the store ----

  /** A Lab experiment's store is <name>.json (a preview's pr<n>.<name>.json or w<id>.<name>.json); a project's is @<project>/<name>.json. */
  function storeFile(name: string): string {
    const ref = parseExperimentRef(name);
    return ref?.project ? join(kvDir, `@${ref.project}`, `${ref.name}.json`) : join(kvDir, `${name}.json`);
  }

  /** The experiment's keys, as a Map so any key (even __proto__) is a plain key; throws when its file exists but can't be read, so a write never wipes the rest. */
  function readStore(name: string): Map<string, unknown> {
    if (!existsSync(storeFile(name))) return new Map();
    const kept = readJson<Record<string, unknown>>(storeFile(name));
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) throw new OperatorError("unavailable", `The Lab's store for ${name} can't be read (${storeFile(name)}); it was left as it is.`);
    return new Map(Object.entries(kept));
  }

  function writeStore(name: string, data: Map<string, unknown>): void {
    mkdirSync(dirname(storeFile(name)), { recursive: true });
    const tmp = `${storeFile(name)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(data)), "utf8");
    renameSync(tmp, storeFile(name));
  }

  function sendJson(res: ServerResponse, status: number, value: unknown): void {
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    // Only the Lab's own sandboxed pages (origin "null") read answers across origins.
    res.setHeader("access-control-allow-origin", "null");
    res.end(JSON.stringify(value));
  }

  /** The request's text, or null when it is too big (read to the end either way, so the 413 still reaches the page). */
  async function body(req: IncomingMessage): Promise<string | null> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size <= MAX_VALUE + 1024) chunks.push(chunk);
    }
    return size > MAX_VALUE + 1024 ? null : Buffer.concat(chunks).toString("utf8");
  }

  let storeChain: Promise<unknown> = Promise.resolve();

  /** One experiment's store: `root` is the folder holding experiments/ (the Lab, or a pull request's preview); `kept` names its file. */
  async function store(req: IncomingMessage, res: ServerResponse, root: string, kept: string, name: string, key: string): Promise<void> {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("access-control-allow-origin", "null");
      res.setHeader("access-control-allow-methods", "GET, POST");
      res.setHeader("access-control-allow-headers", "content-type");
      return void res.end();
    }
    if (!EXPERIMENT_NAME.test(name) || !existsSync(join(root, "experiments", name, "experiment.json"))) return sendJson(res, 404, { message: "No such experiment" });
    if (key && !keyOk(key)) return sendJson(res, 400, { message: "A key is 1 to 200 letters, numbers or . _ : -" });
    if (req.method === "GET" || req.method === "HEAD") {
      let data: Map<string, unknown>;
      try {
        data = readStore(kept);
      } catch (error) {
        return sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
      }
      if (!key) return sendJson(res, 200, { keys: [...data.keys()].slice(0, MAX_KEYS) });
      // A missing key reads as null (not a 404 a page's console would show as an error).
      return sendJson(res, 200, { value: data.has(key) ? data.get(key) : null });
    }
    if (req.method !== "POST" || !key) return sendJson(res, 405, { message: "GET a key or the list; POST a key" });
    const text = await body(req);
    if (text === null) return sendJson(res, 413, { message: "Values are up to 64 KB" });
    let parsed: { value?: unknown; remove?: unknown };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      return sendJson(res, 400, { message: "Send { value } or { remove: true } as JSON" });
    }
    if (!parsed || typeof parsed !== "object" || (parsed.remove !== true && !("value" in parsed))) return sendJson(res, 400, { message: "Send { value } or { remove: true } as JSON" });
    if (parsed.remove !== true && Buffer.byteLength(JSON.stringify(parsed.value ?? null)) > MAX_VALUE) return sendJson(res, 413, { message: "Values are up to 64 KB" });
    // Writes to the files one at a time, so two presses never lose each other's keys.
    const result = storeChain.then(() => {
      const data = readStore(kept);
      if (parsed.remove === true) data.delete(key);
      else {
        if (!data.has(key) && data.size >= MAX_KEYS) return 413;
        data.set(key, parsed.value ?? null);
      }
      writeStore(kept, data);
      return 200;
    });
    storeChain = result.catch(() => undefined);
    let status: number;
    try {
      status = await result;
    } catch (error) {
      return sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
    }
    return status === 200 ? sendJson(res, 200, { ok: true }) : sendJson(res, 413, { message: "An experiment keeps up to 1,000 keys" });
  }

  /** Only for opening a page in a tab: a foreign page's <script>, <link> or <img> (or a frame) must never be led to an experiment's keyed address. */
  function notNavigation(req: IncomingMessage, res: ServerResponse): boolean {
    const mode = req.headers["sec-fetch-mode"];
    const dest = req.headers["sec-fetch-dest"];
    if ((mode === undefined || mode === "navigate") && (dest === undefined || dest === "document")) return false;
    res.statusCode = 404;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.setHeader("referrer-policy", "no-referrer");
    res.end("Open a Lab page in its own tab, from the Lab screen.");
    return true;
  }

  /**
   * /lab/@<project>/<name>/… sends the page to /lab/_/x<project>.<token>/<name>/…, where it is served
   * from the project's folder (or its branch's checkout) under the same sandbox as the Lab's pages.
   * The token is for "@<project>/<name>", so it opens nothing of the Lab's or another project's.
   */
  async function serveProject(req: IncomingMessage, res: ServerResponse, pathname: string, decoded: string[], seg: RegExpExecArray | null, notHere: () => boolean): Promise<boolean> {
    const slug = seg ? seg[1] : decoded[0].slice(1);
    const h = await home(slug).catch(() => null);
    if (!h) return notHere();
    if (!seg) {
      if (req.method !== "GET" && req.method !== "HEAD") return false;
      const name = decoded[1] ?? "";
      if (!EXPERIMENT_NAME.test(name)) return notHere();
      if (notNavigation(req, res)) return true;
      const rest = decoded.slice(2).map(encodeURIComponent).join("/");
      res.statusCode = 303;
      res.setHeader("location", `/lab/${KEYED}/x${slug}.${tokenFor(experimentRef(slug, name))}/${name}/${rest}${queryOf(req.url)}`);
      res.setHeader("referrer-policy", "no-referrer");
      res.end();
      return true;
    }
    const token = seg[2];
    const opens = (name: string) => tokenOk(experimentRef(slug, name), token);
    const rest = decoded.slice(2);
    if (rest[0] === "_lab" && rest[1] === "kv" && rest.length === 4) {
      const root = opens(rest[2]) ? rootFor(h, rest[2]) : null;
      if (!root) {
        res.statusCode = 403;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("access-control-allow-origin", "null");
        res.end(JSON.stringify({ message: "The Lab's store answers only its own pages. Reload the page." }));
        return true;
      }
      await store(req, res, root, experimentRef(slug, rest[2]), rest[2], rest[3]);
      return true;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    // The shared _lab folder, for any of the project's experiment pages; an experiment's own folder, for its page only.
    const owner = rest[0] === "_lab" ? namesOf(h).find(opens) : rest[0];
    if (!owner || !EXPERIMENT_NAME.test(owner) || !opens(owner)) return notHere();
    const root = rootFor(h, owner);
    if (!root) return notHere();
    if (rest.length === 1) {
      res.statusCode = 308;
      res.setHeader("location", `/lab/${KEYED}/${decoded[1]}/${rest[0]}/${queryOf(req.url)}`);
      res.setHeader("access-control-allow-origin", "null");
      res.setHeader("referrer-policy", "no-referrer");
      res.end();
      return true;
    }
    page(res, root, decoded[1], rest[0], rest.slice(1).join("/"), pathname.endsWith("/"), queryOf(req.url), req.headers.range);
    return true;
  }

  // ---- pages ----

  /** A file of an experiment under `root` (the Lab, or a pull request's preview), whose pages live under /lab/_/<seg>/. */
  function page(res: ServerResponse, root: string, seg: string, name: string, rest: string, slashed: boolean, query: string, rangeHeader?: string): void {
    const notFound = () => {
      res.statusCode = 404;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("There's no such page in the Lab.");
    };
    const segments = rest ? rest.split("/") : [];
    if (segments.at(-1) === "") segments.pop();
    if (!segments.every((s) => SEGMENT.test(s))) return notFound();
    const base = join(root, "experiments", name);
    let file = join(base, ...segments);
    try {
      const realBase = realpathSync(base);
      const realExperiments = realpathSync(join(root, "experiments"));
      // experiments/ must be inside its root (a pull request can commit it as a link), and the
      // experiment's own folder inside experiments/ (not a link out of it).
      if (!inside(realpathSync(root), realExperiments) || !inside(realExperiments, realBase)) return notFound();
      let real = realpathSync(file);
      if (statSync(real).isDirectory()) {
        if (!slashed && segments.length > 0) {
          // Relative links in a folder's index.html need the trailing slash.
          res.statusCode = 308;
          res.setHeader("location", `/lab/${KEYED}/${seg}/${name}/${segments.join("/")}/${query}`);
          res.setHeader("access-control-allow-origin", "null");
          res.setHeader("referrer-policy", "no-referrer");
          return void res.end();
        }
        file = join(file, "index.html");
        real = realpathSync(file);
      }
      // Nothing outside the experiment's own folder (or the Lab's shared one), through a link or otherwise.
      if (!inside(realBase, real) || !statSync(real).isFile()) return notFound();
      const type = TYPES[extname(real).toLowerCase()];
      if (!type) return notFound();
      res.statusCode = 200;
      res.setHeader("content-type", type);
      res.setHeader("content-security-policy", LAB_PAGE_CSP);
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("cache-control", "no-store");
      // The token is in the address: never send it on to another site.
      res.setHeader("referrer-policy", "no-referrer");
      // The page is an opaque origin, so its own modules, fonts and fetches are cross-origin (origin "null").
      // Only an address with the right token gets here, so they may be read.
      res.setHeader("access-control-allow-origin", "null");
      res.setHeader("accept-ranges", "bytes");
      const body = readFileSync(real);
      // Audio and video (Safari above all) ask for pieces.
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader ?? ""));
      if (range && (range[1] || range[2])) {
        const size = body.length;
        let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (!range[1]) end = size - 1;
        if (start >= size || start > end) {
          res.statusCode = 416;
          res.setHeader("content-range", `bytes */${size}`);
          return void res.end();
        }
        start = Math.max(0, start);
        res.statusCode = 206;
        res.setHeader("content-range", `bytes ${start}-${end}/${size}`);
        return void res.end(body.subarray(start, end + 1));
      }
      res.end(body);
    } catch {
      notFound();
    }
  }

  async function askNow(req: LabAskRequest, files: Picture[]): Promise<LabReport> {
    const ref = parseExperimentRef(req.name);
    if (ref?.project) return askProject(ref.project, ref.name, req, files);
    const lab = await need();
    if (!experimentNames(lab).includes(req.name)) throw new OperatorError("not_found", `No experiment called ${req.name} in the Lab.`);
    const did: string[] = [];
    // Pictures go into the experiment's notes/ and onto the Lab's main first, so the worker's copy has them.
    const pictured = files.length ? await serial(() => commitPictures(lab, req.name, files, did)) : [];
    const title = askTitle(req.words);
    // The folder named in its words is what puts the task, and its replies, on the experiment's page.
    const task = await opts.source
      .startTask(lab.slug, {
        title,
        ask: `${picturesNote(pictured)}${req.words}\n\nThis is about the Lab experiment experiments/${req.name}/ (sent from its page). Change it there, following the Lab's AGENTS.md.`,
        acceptance: [`experiments/${req.name}/ does what was asked`, `experiments/${req.name}/index.html still works on a phone`, "node scripts/check.mjs passes"],
        persona: null
      })
      .catch((error: unknown) => {
        // The pictures stay committed in notes/ (named by content, so sending again adds no copies); say so with the reason.
        if (!pictured.length) throw error;
        const why = error instanceof Error ? error.message : String(error);
        throw new OperatorError(error instanceof OperatorError ? error.code : "unavailable", `${why} Your pictures are saved in experiments/${req.name}/${LAB_NOTES_DIR}/; sending again won't copy them twice.`);
      });
    const status: LabTask["status"] = task.status === "running" || task.status === "needs-you" || task.status === "failed" || task.status === "done" ? task.status : "ready";
    did.push(`${coordinatorName()}'s crew started on it (task ${task.id}). Its replies show here.`);
    return { did, href: null, task: { id: task.id, title: task.title || title, status } };
  }

  // ---- Your site ----

  const capture = opts.capture ?? chromiumCapture(TYPES);
  const publishFile = join(opts.stateDir, "lab-site-published.json");
  /** Where a first Publish was sent, before it is confirmed: the Worker live there is this Lab's own. */
  const firstFile = join(opts.stateDir, "lab-site-first.json");
  const published = (lab: Found) => {
    const saved = readJson<Record<string, unknown>>(publishFile);
    return saved?.labPath === undefined || saved.labPath === lab.path ? saved : null;
  };
  const publishedAddress = (live: ReturnType<typeof published>) => {
    try {
      return typeof live?.buildId === "string" ? siteAddress(live.publicAddress).href : undefined;
    } catch {
      return undefined;
    }
  };
  const playKey = (address: string) => tokenFor(`site-plays/${address}`);
  async function readPlays(address: string) {
    try {
      const result = await fetchPublic(new URL("/_lab/plays", address).href, { ...opts.fetch, authorization: `Bearer ${playKey(address)}`, timeoutMs: 2500 });
      return result.type === "application/json" ? parsePlayCounts(result.body.toString()) : null;
    } catch {
      return null;
    }
  }
  let reviewedBuild: { build: Build; lab: string; doc: string; digest: string } | undefined;
  let confirmation: { token: string; address: URL; name: string; expires: number } | undefined;
  let sendingSite: URL | undefined;
  const previewOf = (build: Build): SitePreview => ({
    id: build.id,
    href: `/lab/${KEYED}/s${build.id}.${tokenFor(`site/${build.id}`)}/`,
    files: build.files.length,
    changes: build.changes,
    left: build.left
  });
  const siteOff = () => {
    if (!labSiteOn(env)) throw new OperatorError("not_found", "Your site is off on this host. Clear ARCADIA_LAB_SITE=0 to turn it back on.");
  };

  /** The Lab level with GitHub's and on main, as before a new experiment. */
  async function ready(lab: Found, did: string[]): Promise<void> {
    const behind = await sync(lab.path, true);
    if (behind) did.push(behind);
    const branch = await run("git", ["-C", lab.path, "rev-parse", "--abbrev-ref", "HEAD"], lab.path);
    if (!branch.ok || branch.out !== "main") throw new OperatorError("conflict", branch.ok ? `The Lab's folder is on branch ${branch.out}, not main. Switch it back to main first.` : `Couldn't tell which branch the Lab's folder is on: ${branch.err}`);
  }

  /** Commits like a new experiment; pushes only while no Lab file could publish experiments/ as it is. */
  async function commitSite(lab: Found, message: string, paths: string[], did: string[]): Promise<void> {
    const saved = await commit(lab.path, message, paths);
    if (!saved.ok) throw new OperatorError("conflict", `Couldn't commit it: ${saved.err}`);
    if (!(await origin(lab.path))) return;
    if (deployRisk(lab.path)) return void did.push("Committed it on this computer only.");
    const push = await run("git", ["-C", lab.path, "push", "-q", "origin", "main"], lab.path);
    if (!push.ok) did.push(`Committed it, but couldn't push: ${push.err}`);
  }

  /** Only for the Connect Cloudflare guide: a config that can't be read never fails a change already made. */
  const nameOf = (path: string) => {
    try {
      return workerName(path);
    } catch {
      return undefined;
    }
  };
  const siteViewOf = (lab: Found, did: string[]): LabSiteView => {
    const doc = readDoc(lab.path);
    if (!doc) throw new OperatorError("conflict", "site/site.json can't be read. Fix it, or remove it and open Your site again to start it afresh.");
    const live = published(lab);
    const publicAddress = publishedAddress(live);
    return { ...siteView({ lab: lab.path, doc, published: live, experiments: experimentNames(lab), risk: deployRisk(lab.path), did, iris: !!opts.siteIris, coverHref: (id, file) => `${OPERATOR_API_PREFIX}${LAB_SITE_COVER_PREFIX}${id}?v=${statSync(join(lab.path, file)).mtimeMs.toFixed(0)}` }),
      publicAddress, plays: publicAddress && live?.playCounts !== true ? "publish" : undefined,
      publishAddress: publicAddress ?? lab.url ?? (typeof doc.address === "string" ? doc.address : undefined), siteName: publicAddress ? undefined : nameOf(lab.path) };
  };

  const withPlays = async (view: LabSiteView): Promise<LabSiteView> =>
    view.publicAddress && view.plays !== "publish" ? { ...view, plays: await readPlays(view.publicAddress) } : view;

  const document = (lab: Found) => {
    const doc = readDoc(lab.path);
    if (!doc) throw new OperatorError("conflict", "The site's settings can't be read; open Your site again.");
    return doc;
  };
  async function prepareBuild(lab: Found) {
    confirmation = undefined;
    const doc = document(lab);
    const view = siteViewOf(lab, []);
    const build = await makeBuild({ lab: lab.path, stateDir: opts.stateDir, templateDir, doc, live: published(lab), titles: new Map(view.pieces.map((p) => [p.id, p.title])) });
    reviewedBuild = { lab: lab.path, build, doc: JSON.stringify(doc), digest: buildDigest(build.dir) };
    return reviewedBuild;
  }
  const checkPublishRisk = (lab: Found) => {
    const risk = deployRisk(lab.path);
    if (risk) throw new OperatorError("conflict", risk);
  };
  const checkProjectSiteAddress = (lab: Found, address: URL) => {
    const sites = [...Object.entries(readSiteSettings(loopState)), ...Object.entries(readSitePublishes(loopState))];
    const worker = workerName(lab.path);
    if (sites.some(([slug, site]) => slug !== lab.slug && (site.worker === worker || (URL.canParse(site.address) && new URL(site.address).hostname === address.hostname)))) {
      throw new OperatorError("conflict", "This address belongs to a project's Site. Open that project to publish it.");
    }
  };

  /** A free piece id from words: not an experiment's, a piece's, a page's or the site's own. */
  const freeId = (lab: Found, doc: Record<string, unknown>, from: string) => {
    const taken = new Set([...experimentNames(lab), ...SITE_RESERVED, ...[doc.pieces, doc.pages].flatMap((l) => (Array.isArray(l) ? l.map((e) => (e as { id?: string })?.id) : []))]);
    const id = pageIdFrom(from);
    let at = id;
    for (let n = 2; taken.has(at) || existsSync(join(lab.path, "site", "posts", `${at}.md`)); n++) at = `${id}-${n}`;
    return at;
  };
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

  /** Reads a link's page (and its picture) on this host before the change is queued, so a slow site holds nothing up. */
  async function readLink(address: string): Promise<{ title: string; line: string; picture: { ext: string; bytes: Buffer } | null; problem: string | null }> {
    const host = new URL(address).host;
    try {
      const page = await fetchPublic(address, opts.fetch);
      const found = page.type.includes("html") ? linkDetails(page.body.toString("utf8"), page.url) : { title: host, line: "", picture: null };
      const image = found.picture ? await fetchPublic(found.picture, { ...opts.fetch, maxBytes: 2_000_000 }).catch(() => null) : null;
      const ext = image && PICTURE_EXT[image.type as keyof typeof PICTURE_EXT];
      return { title: found.title, line: found.line, picture: image && ext ? { ext, bytes: image.body } : null, problem: null };
    } catch (error) {
      return { title: host, line: "", picture: null, problem: error instanceof Error ? error.message : String(error) };
    }
  }

  async function takePicture(lab: Found, id: string, did: string[]): Promise<Buffer | null> {
    if (!experimentNames(lab).includes(id)) throw new OperatorError("not_found", `Only an experiment's picture can be taken; there's no experiment called ${id}.`);
    try {
      return await capture(join(lab.path, "experiments"), id);
    } catch (error) {
      did.push(`Couldn't take ${id}'s picture (${error instanceof Error ? error.message.split("\n")[0] : String(error)}); it keeps ${coverOf(lab.path, id) ? "its picture" : "its title card"}.`);
      return null;
    }
  }

  async function savePicture(lab: Found, id: string, png: Buffer, did: string[]): Promise<void> {
    setCover(lab, id, ".png", png);
    await commitSite(lab, `Take a picture of ${id} for the site`, ["site/covers"], did);
    did.push(`Took ${id}'s picture from it running.`);
  }

  const backgroundPictures = new Map<string, Map<string, string[]>>();
  async function takeBackgroundPicture(lab: Found, id: string): Promise<void> {
    const did: string[] = [];
    try {
      const png = await takePicture(lab, id, did);
      if (png) await serial(async () => {
        await ready(lab, did);
        const piece = siteViewOf(lab, []).pieces.find((candidate) => candidate.id === id);
        if (piece?.shown && !piece.cover && experimentNames(lab).includes(id)) await savePicture(lab, id, png, did);
      });
    } catch (error) {
      did.push(`Couldn't save ${id}'s picture: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (did.length) {
      const pictures = backgroundPictures.get(lab.path) ?? new Map<string, string[]>();
      pictures.set(id, did);
      backgroundPictures.set(lab.path, pictures);
    }
  }

  function setCover(lab: Found, id: string, ext: string, bytes: Buffer): void {
    for (const other of COVER_TYPES) if (other !== ext) rmSync(join(lab.path, "site", "covers", `${id}${other}`), { force: true });
    writeWhole(join(lab.path, "site", "covers", `${id}${ext}`), bytes);
  }

  return {
    async site() {
      siteOff();
      return serial(async () => {
        const lab = await need();
        const did: string[] = [];
        let plan = upToDatePlan(lab.path, templateDir);
        if (plan.write.length) {
          await ready(lab, did);
          plan = upToDatePlan(lab.path, templateDir);
        }
        if (plan.write.length) {
          bringUpToDate(lab.path, templateDir, plan, lab.title, experimentNames(lab));
          did.push(`Added the site's files to the Lab (${plan.write.length} ${plan.write.length === 1 ? "file" : "files"}); every experiment starts hidden.`);
          await commitSite(lab, "Add the files for the Lab's own site", plan.write.map((w) => w.to), did);
        }
        if (plan.kept.length) did.push(`Left ${plan.kept.join(", ")} as ${plan.kept.length === 1 ? "it is: it was" : "they are: they were"} changed by hand.`);
        const pictures = backgroundPictures.get(lab.path);
        if (pictures) did.push(...[...pictures.values()].flat());
        const view = siteViewOf(lab, did);
        backgroundPictures.delete(lab.path);
        return withPlays(view);
      });
    },

    async changeSite(change) {
      siteOff();
      if (change.op === "ask") {
        const lab = await need();
        const view = siteViewOf(lab, []);
        const page = view.pages.find((p) => p.id === change.page);
        if (!page) throw new OperatorError("not_found", `There's no page called ${change.page}.`);
        if (!opts.siteIris) throw new OperatorError("unavailable", "Iris isn't on this host (she needs the Agent SDK coordinator). Your words are kept, and tapping still works.");
        const reply = await opts.siteIris(siteIrisPrompt(view, page, change.words)).catch((error: unknown) => {
          throw new OperatorError("unavailable", `Iris couldn't answer (${error instanceof Error ? error.message : String(error)}). Your words are kept, and tapping still works.`);
        });
        const { change: arrange, said } = siteIrisChange(lab.path, view, page, reply);
        if (!arrange) return { did: said, view };
        const report = await this.changeSite(arrange);
        return { ...report, did: [...said, ...report.did, "Only you can see it until you publish; Undo puts it back."] };
      }
      if (change.op === "read-site") {
        const lab = await need();
        const found = await findSite(change.address, opts.fetch).catch((error: unknown) => {
          throw new OperatorError("invalid", `Your site reads only public https: addresses. ${error instanceof Error ? error.message : String(error)}`);
        });
        const host = new URL(change.address).host;
        const did = typeof found === "string" ? [`${host} isn't another Arcadia site (${found}), so it can be added as a link.`] : [found.pieces.length ? `${found.name} by ${found.maker} lets others put ${found.pieces.length === 1 ? "1 piece" : `${found.pieces.length} pieces`} on their sites.` : `${found.name} by ${found.maker} lets nobody put its pieces on other sites just now.`];
        return { did, view: siteViewOf(lab, []), found: typeof found === "string" ? null : found };
      }
      // A piece to borrow is read again from its maker's list, so only what the maker offers now is added.
      const borrowing = change.op === "borrow" ? await findSite(change.address, opts.fetch).then((found) => {
        const piece = typeof found === "string" ? undefined : found.pieces.find((p) => p.id === change.piece);
        if (typeof found === "string" || !piece) throw new Refused(`${new URL(change.address).host} doesn't offer ${change.piece} for other sites now.`);
        return { site: found, piece };
      }).catch((error: unknown) => {
        throw new OperatorError("invalid", `Couldn't borrow it: ${error instanceof Error ? error.message : String(error)}`);
      }) : null;
      const link = change.op === "add-link" ? (addressProblem(new URL(change.address)) ?? (await readLink(change.address))) : null;
      if (typeof link === "string") throw new OperatorError("invalid", `Your site links only to public https: addresses. ${link}`);
      const picture = change.op === "cover" ? heldPictures([change.picture])[0] : null;
      return serial(async () => {
        const lab = await need();
        const did: string[] = [];
        await ready(lab, did);
        const doc = readDoc(lab.path);
        if (!doc) throw new OperatorError("conflict", "site/site.json can't be read. Open Your site again, or fix the file.");
        const names = experimentNames(lab);
        if (change.op === "capture") {
          const png = await takePicture(lab, change.piece, did);
          if (png) {
            await ready(lab, did);
            await savePicture(lab, change.piece, png, did);
          }
        } else if (change.op === "cover") {
          if (!names.includes(change.piece) && !(Array.isArray(doc.pieces) && doc.pieces.some((p) => (p as { id?: unknown })?.id === change.piece))) throw new OperatorError("not_found", `There's no piece called ${change.piece}.`);
          setCover(lab, change.piece, PICTURE_EXT[picture!.type], picture!.bytes);
          did.push(`${change.piece} has your picture now.`);
          await commitSite(lab, `Use the operator's picture for ${change.piece}`, ["site/covers"], did);
        }
        const files = ["site/site.json"];
        const pieces = (Array.isArray(doc.pieces) ? doc.pieces : (doc.pieces = [])) as Record<string, unknown>[];
        const entry = "piece" in change ? pieces.find((p) => p?.id === change.piece) : undefined;
        let undo: SiteChange | undefined;
        const mark = did.length;
        if (change.op === "add-link" && link) {
          const id = freeId(lab, doc, new URL(change.address).hostname.replace(/^www\./, ""));
          pieces.push({ id, kind: "link", shown: true, address: change.address, title: link.title, ...(link.line ? { line: link.line } : {}) });
          if (link.picture) {
            setCover(lab, id, link.picture.ext, link.picture.bytes);
            files.push("site/covers");
          }
          did.push(link.problem ? `Couldn't read ${new URL(change.address).host} (${link.problem}); the link is named by its address. Change its name and line below.` : `Added a link to ${link.title}${link.picture ? ", with its picture" : ""}. Change its name, line or picture below.`);
          undo = { op: "remove-piece", piece: id };
        } else if (borrowing) {
          const id = freeId(lab, doc, borrowing.piece.id);
          pieces.push(borrowedEntry(id, borrowing.site, borrowing.piece));
          did.push(`Added ${borrowing.piece.title} by ${borrowing.site.maker}. It keeps running from ${new URL(borrowing.site.address).host}; it goes up when you publish, and leaves by itself if ${borrowing.site.maker} takes it down.`);
          undo = { op: "remove-piece", piece: id };
        } else if (change.op === "add-post") {
          const id = freeId(lab, doc, change.title ?? change.words.split(/\s+/).slice(0, 6).join(" "));
          writePostFile(lab.path, id, { title: change.title, date: today(), words: change.words });
          pieces.push({ id, kind: "post", shown: true });
          files.push(`site/posts/${id}.md`);
          did.push(`Added the post ${change.title ?? id}, dated today; it goes up when you publish.`);
          undo = { op: "remove-piece", piece: id };
        } else if (change.op === "edit-post") {
          const was = entry?.kind === "post" ? readPostFile(lab.path, change.piece) : null;
          if (!was) throw new OperatorError("not_found", `There's no post called ${change.piece}.`);
          writePostFile(lab.path, change.piece, { title: change.title, date: was.date, words: change.words });
          files.push(`site/posts/${change.piece}.md`);
          did.push(`Saved the post ${change.title ?? change.piece}; it keeps its date.`);
          undo = { op: "edit-post", piece: change.piece, words: was.words, ...(was.title ? { title: was.title } : {}) };
        }
        // A look made from words is checked however it arrives (Iris, Undo or the API): it must read before it is saved.
        const look = change.op === "arrange" && change.look && typeof change.look === "object" ? checkLook(lab.path, change.look) : null;
        if (typeof look === "string") throw new OperatorError("invalid", look);
        const done = applyChange(doc, look && change.op === "arrange" ? { ...change, look: look.look } : change, { experiments: names });
        if (change.op === "remove-piece" && entry?.kind === "post") {
          const post = readPostFile(lab.path, change.piece);
          rmSync(join(lab.path, "site", "posts", `${change.piece}.md`), { force: true });
          files.push(`site/posts/${change.piece}.md`);
          if (done.undo?.op === "restore-piece") done.undo.post = post?.source ?? null;
        }
        if (change.op === "restore-piece" && change.post !== null) {
          writeWhole(join(lab.path, "site", "posts", `${String(change.entry.id)}.md`), change.post);
          files.push(`site/posts/${String(change.entry.id)}.md`);
        }
        undo ??= done.undo;
        if (change.op !== "capture" && change.op !== "cover") {
          writeDoc(lab.path, doc);
          did.push(...done.did);
          await commitSite(lab, `Site: ${(did[mark] ?? done.did[0])?.replace(/\.$/, "").slice(0, 70) ?? change.op}`, files, did);
        }
        // A piece switched on without a picture gets one taken from it running, after this change.
        if (change.op === "show" && change.shown && names.includes(change.piece) && !coverOf(lab.path, change.piece)) {
          did.push(`Taking ${change.piece}'s picture on this computer; until then it shows its title card.`);
          void takeBackgroundPicture(lab, change.piece);
        }
        return { did, view: siteViewOf(lab, []), ...(undo ? { undo } : {}) };
      });
    },

    async sitePreview() {
      siteOff();
      const lab = await need();
      return serial(async () => previewOf((await prepareBuild(lab)).build));
    },

    async reviewPublish(input) {
      siteOff();
      const lab = await need();
      return serial(async () => {
        checkPublishRisk(lab);
        const address = siteAddress(input.address);
        checkProjectSiteAddress(lab, address);
        const known = publishedAddress(published(lab)) ?? lab.url;
        // Hand-written in lab.json, so its host may be in capitals.
        const previous = known && URL.canParse(known) ? new URL(known).href : known;
        if (previous && address.href !== previous) throw new OperatorError("conflict", "Use the Lab's existing public address so Publish replaces the site visitors already use.");
        const review = input.preview ? reviewedBuild : await prepareBuild(lab);
        if (!review || (input.preview && input.preview !== review.build.id) || review.lab !== lab.path || review.doc !== JSON.stringify(document(lab))) {
          throw new OperatorError("conflict", "The preview changed; open a fresh preview before publishing.");
        }
        // Include experiments since removed or renamed locally: an old Worker can still have them.
        const history = await run("git", ["-C", lab.path, "log", "--all", "--format=", "--name-only", "--", "experiments/*/experiment.json"], lab.path);
        const historical = history.ok ? [...history.out.matchAll(/^experiments\/([a-z0-9][a-z0-9-]{0,62})\/experiment\.json$/gm)].map((match) => match[1]) : [];
        const legacy = await legacyPieces(address, [...new Set([...experimentNames(lab), ...historical])], opts.fetch);
        const warning = legacy.names.length ? [`The old Lab still shows: ${legacy.names.join(", ")}.`] : [];
        if (legacy.uncertain) warning.push("The host couldn't check every old experiment at this address.");
        if (warning.length) warning.push("If an old Worker is live at this address, publishing replaces it and keeps its stored data, but visitors start fresh in their own browsers.");
        confirmation = { token: randomBytes(24).toString("base64url"), address, name: workerName(lab.path), expires: Date.now() + 10 * 60_000 };
        return { confirmation: confirmation.token, address: address.href, preview: previewOf(review.build), legacy: warning };
      });
    },

    async confirmPublish(token) {
      siteOff();
      const lab = await need();
      return serial(async () => {
        const press = confirmation;
        const review = reviewedBuild;
        if (!press || press.token !== token || press.expires < Date.now() || !review || review.lab !== lab.path) {
          throw new OperatorError("conflict", "This confirmation has expired; review what will change again.");
        }
        confirmation = undefined;
        sendingSite = press.address;
        try {
          checkPublishRisk(lab);
          checkProjectSiteAddress(lab, press.address);
          if (press.name !== workerName(lab.path) || review.doc !== JSON.stringify(document(lab)) || review.digest !== buildDigest(review.build.dir)) {
            throw new OperatorError("conflict", "The preview changed; open a fresh preview before publishing.");
          }
          const doc = document(lab);
          const shown = new Set(review.build.shown);
          const publicPages = review.build.shown.filter((id) => review.build.files.includes(`${id}/index.html`));
          const pieces = Array.isArray(doc.pieces) ? (doc.pieces as Record<string, unknown>[]).filter((p) => p && typeof p.id === "string" && shown.has(p.id)) : [];
          const first = readJson<{ labPath?: string; name?: string; address?: string }>(firstFile);
          const sentHere = first?.labPath === lab.path && first.name === press.name && first.address === press.address.href;
          const onFirst = () => writeWhole(firstFile, JSON.stringify({ labPath: lab.path, name: press.name, address: press.address.href }));
          await sendSite({ dir: review.build.dir, id: review.build.id, name: press.name, address: press.address, worker: labWorker(playKey(press.address.href)), addressHint: LAB_ADDRESS_HINT, published: Boolean(publishedAddress(published(lab))), known: sentHere || Boolean(publishedAddress(published(lab)) ?? lab.url), onFirst, env, network: opts.fetch, wrangler: opts.wrangler });
          const address = press.address.href;
          try {
            writeWhole(publishFile, JSON.stringify({ ...doc, pieces, labPath: lab.path, publicAddress: address, publishedPages: publicPages, buildId: review.build.id, fileHashes: review.build.hashes, playCounts: true }));
          } catch {
            throw new OperatorError("unavailable", "The new version answered, but Arcadia couldn't record its live address on this host.");
          }
          return { address, view: await withPlays(siteViewOf(lab, [])) };
        } catch (error) {
          if (error instanceof OperatorError) throw error;
          throw new OperatorError("unavailable", "Publish couldn't finish checking the build or recording its live address.");
        } finally {
          sendingSite = undefined;
        }
      });
    },

    publishing: () => sendingSite !== undefined,

    async siteDestination() {
      const lab = await find();
      return lab ? { address: sendingSite?.href ?? publishedAddress(published(lab)) ?? lab.url, worker: nameOf(lab.path) } : null;
    },

    async siteCover(piece) {
      siteOff();
      const lab = await need();
      const file = coverOf(lab.path, piece);
      return file ? { bytes: readFileSync(join(lab.path, file)), type: TYPES[extname(file)] ?? "application/octet-stream" } : null;
    },

    async view() {
      const lab = await find();
      // The crew's merged work shows up here: the Lab follows GitHub's main at most once a minute.
      // It runs behind any change under way and never holds this view up; its problem shows on the next look.
      if (lab && !syncing && Date.now() - synced > 60_000) {
        syncing = true;
        void serial(() => sync(lab.path))
          .then((problem) => (syncProblem = problem), (error: unknown) => (syncProblem = `Couldn't check GitHub for the Lab's latest: ${error instanceof Error ? error.message : String(error)}`))
          .finally(() => (syncing = false));
      }
      const root = projectsRoot(env);
      const github = lab ? await origin(lab.path) : null;
      return {
        lab: lab ? { slug: lab.slug, title: lab.title, shown: shownPath(lab.path), github, url: labSiteOn(env) ? publishedAddress(published(lab)) ?? null : lab.url } : null,
        experiments: lab ? experimentsOf(lab, new Map((await opts.source.portfolio()).projects.map((p) => [p.slug, p.title])), await openTasks(lab.slug)) : [],
        suggestedFolder: shownPath(existsSync(join(root, "Dev")) ? join(root, "Dev") : root),
        githubLogin: lab ? null : await login(),
        pulls: lab && github ? await pulls(github) : [],
        copies: lab ? await copiesShown(lab) : [],
        notice: lab ? syncProblem : null,
        ...(labSiteOn(env) ? { site: true } : {})
      };
    },

    setUp(req) {
      return serial(async () => {
        const did: string[] = [];
        const existing = await find();
        if (existing && req.github && !(await origin(existing.path))) {
          // A Lab kept on this computer (or whose GitHub step failed) can be put on GitHub later.
          const behind = await run("git", ["-C", existing.path, "rev-parse", "--abbrev-ref", "HEAD"], existing.path);
          if (!behind.ok || behind.out !== "main") throw new OperatorError("conflict", "The Lab's folder isn't on main. Switch it back to main first.");
          await publish(existing.path, req.github, did);
          return { did, href: "#/lab" };
        }
        if (existing) throw new OperatorError("conflict", `The Lab is already set up at ${shownPath(existing.path)}.`);
        if (!existsSync(join(templateDir, "lab.json"))) throw new OperatorError("unavailable", "This Arcadia checkout has no Lab template (templates/lab). Update it.");
        const root = projectsRoot(env);
        const parent = resolveFolderOr(req.folder ?? null, root);
        const problem = folderNameProblem(req.name);
        if (problem) throw new OperatorError("invalid", problem);
        const folder = join(parent, req.name.trim());
        if (existsSync(folder)) {
          // Only a Lab an earlier press made part way is picked up again; anything else is someone's folder.
          if (lstatSync(folder).isSymbolicLink() || !isLabFolder(folder)) throw new OperatorError("conflict", `${shownPath(folder)} already exists. Pick another name.`);
          did.push(`Picked up the Lab already started at ${shownPath(folder)}.`);
        } else {
          copyTemplate(templateDir, folder);
          did.push(`Made ${shownPath(folder)} from Arcadia's Lab template.`);
        }
        if (!existsSync(join(folder, ".git"))) {
          const init = await run("git", ["init", "-q", "-b", "main", folder], parent);
          if (!init.ok) throw new OperatorError("unavailable", `git couldn't start a repository there: ${init.err}`);
          did.push("Started a git repository.");
        }
        const first = await commit(folder, "Start the Lab from Arcadia's template", ["."]);
        if (!first.ok) throw new OperatorError("unavailable", `git couldn't commit the Lab: ${first.err}`);
        if (req.github) await publish(folder, req.github, did);
        if (!opts.source.createProject) throw new OperatorError("unavailable", "Making projects is off on this host.");
        const report = await opts.source.createProject({
          path: folder,
          makeFolder: null,
          title: "Lab",
          slug: slugFrom(req.name),
          accent: LAB_ACCENT,
          mark: LAB_MARK,
          goal: "Quick experiments: each one a page to try right away.",
          startGit: false,
          github: null
        });
        did.push(...report.did.filter((line) => !/git repository/.test(line)));
        // The theme and memory index the New project flow wrote belong in the repository too.
        const second = await commit(folder, "Lab: theme and memory index", ["docs"]);
        if (second.ok && (await origin(folder))) {
          const push = await run("git", ["-C", folder, "push", "-q", "origin", "main"], folder);
          if (!push.ok) did.push(`Couldn't push the theme and memory index: ${push.err}`);
        }
        forget();
        return { did, href: "#/lab" };
      });
    },

    newExperiment(req) {
      return serial(async () => {
        if (req.project) return newProjectExperiment(req, req.project);
        const lab = await need();
        const did: string[] = [];
        const dir = join(lab.path, "experiments", req.name);
        const behind = await sync(lab.path, true);
        if (behind) did.push(behind);
        if (existsSync(dir)) throw new OperatorError("conflict", `There's already an experiment called ${req.name}.`);
        const branch = await run("git", ["-C", lab.path, "rev-parse", "--abbrev-ref", "HEAD"], lab.path);
        if (!branch.ok || branch.out !== "main") throw new OperatorError("conflict", branch.ok ? `The Lab's folder is on branch ${branch.out}, not main. Switch it back to main first.` : `Couldn't tell which branch the Lab's folder is on: ${branch.err}`);
        const game = req.starter === "game";
        let pictured: string[];
        try {
          pictured = makeFiles(lab.path, req);
        } catch (error) {
          // Leave nothing half-made behind, so the same name can be tried again.
          rmSync(dir, { recursive: true, force: true });
          if (error instanceof OperatorError) throw error;
          throw new OperatorError("unavailable", `Couldn't make the experiment's files: ${error instanceof Error ? error.message : String(error)}`);
        }
        did.push(game ? `Made experiments/${req.name}/ from the game starter: a little game you can play now.` : `Made experiments/${req.name}/ with a starter page you can open now.`);
        if (pictured.length) did.push(`Saved your ${pictured.length === 1 ? "picture" : `${pictured.length} pictures`} in its ${LAB_NOTES_DIR}/ folder.`);
        const saved = await commit(lab.path, `Start the ${req.title} experiment`, [`experiments/${req.name}`]);
        if (!saved.ok) {
          // Leave nothing half-made behind, so the same name can be tried again.
          await run("git", ["-C", lab.path, "reset", "-q", "--", `experiments/${req.name}`], lab.path);
          rmSync(dir, { recursive: true, force: true });
          throw new OperatorError("conflict", `Couldn't commit the new experiment, so it was taken back out: ${saved.err}`);
        }
        // A name started again is a new experiment, no longer the one that graduated.
        forgetGraduation(req.name);
        if (await origin(lab.path)) {
          const push = await run("git", ["-C", lab.path, "push", "-q", "origin", "main"], lab.path);
          did.push(push.ok ? "Committed and pushed it." : `Committed it, but couldn't push: ${push.err}`);
        } else did.push("Committed it.");
        if (req.idea.trim() || pictured.length) {
          try {
            const task = await opts.source.startTask(lab.slug, {
              title: `Build the ${req.title} experiment`,
              ask: picturesNote(pictured) + (game
                ? `${req.idea.trim() || "Make it match the pictures I added."}\n\nBuild it as the Lab experiment experiments/${req.name}/. It starts from Arcadia's game starter, a small game that already plays: read its GAME.md first and follow it and the Lab's AGENTS.md. It's made with a child, so keep each change small, fun and easy to see, and put every new knob in game-settings.js.`
                : `${req.idea.trim() || "Make it match the pictures I added."}\n\nBuild it as the Lab experiment experiments/${req.name}/ (its starter page is there), following the Lab's AGENTS.md.`),
              acceptance: [
                `experiments/${req.name}/index.html is the working experiment and works on a phone`,
                ...(game ? [`experiments/${req.name}/game-settings.js holds the game's settings, each with a comment a child can follow`] : []),
                `experiments/${req.name}/experiment.json has the title "${req.title}" and a one-line about`,
                "Anything it keeps uses the Lab's store (../_lab/lab.js), not localStorage",
                "node scripts/check.mjs passes"
              ],
              persona: null
            });
            did.push(`${coordinatorName()}'s crew started building it (task ${task.id}).`);
          } catch (error) {
            const why = error instanceof Error ? error.message : String(error);
            did.push(`Building it didn't start: ${why} Ask ${coordinatorName()} in the Lab's room once launching is on.`);
          }
        }
        return { did, href: `/lab/${req.name}/` };
      });
    },

    async ask(req) {
      return askNow(req, heldPictures(req.pictures));
    },

    async askWithFiles(req, files) {
      return askNow(req, files);
    },

    async context(ref) {
      const parsed = parseExperimentRef(ref);
      if (!parsed) throw new OperatorError("invalid", "That isn't an experiment's name.");
      const name = parsed.name;
      let rootOf: (n: string) => string;
      let names: string[];
      if (parsed.project) {
        const h = await home(parsed.project);
        if (!rootFor(h, name)) throw new OperatorError("not_found", `No experiment called ${name} in ${h.title}.`);
        names = namesOf(h);
        rootOf = (n) => rootFor(h, n) ?? h.path;
      } else {
        const lab = await need();
        names = experimentNames(lab);
        if (!names.includes(name)) throw new OperatorError("not_found", `No experiment called ${name} in the Lab.`);
        rootOf = () => lab.path;
      }
      const root = rootOf(name);
      const meta = (n: string): { title: string; about: string } => {
        try {
          const m = JSON.parse(readInside(rootOf(n), join("experiments", n), "experiment.json")) as { title?: unknown; about?: unknown };
          return { title: typeof m.title === "string" ? m.title : n, about: typeof m.about === "string" ? m.about : "" };
        } catch {
          return { title: n, about: "" };
        }
      };
      const log = await run("git", ["-C", root, "log", "-n", "12", "--format=%s", "--", `experiments/${name}`], root);
      let page: string;
      try {
        page = pageText(readInside(root, join("experiments", name), "index.html"));
      } catch {
        page = "";
      }
      return { ...meta(name), recent: log.ok && log.out ? log.out.split("\n").filter(Boolean) : [], page, others: names.filter((n) => n !== name).slice(0, 30).map(meta) };
    },

    experiments: (project) => projectExperiments(project),

    async experimentsState(project) {
      return stateOf(await anyHome(project));
    },

    switchExperiments(req) {
      return serial(async () => {
        const h = await anyHome(req.project);
        if (req.on && !projectsOn().has(h.slug)) {
          const risk = outputRisk(h);
          if (risk) throw new OperatorError("conflict", `Experiments stay off: ${risk}`);
        }
        // Off only takes the project out of the list: its experiments, branches, saves and ideas stay.
        setExperimentsOn(opts.stateDir, h.slug, req.on);
        homesSeen.delete(h.slug);
        return stateOf(h);
      });
    },

    keep(req) {
      return serial(async () => {
        const ref = parseExperimentRef(req.name);
        if (!ref?.project) throw new OperatorError("invalid", "Keep it is for a project's experiment.");
        const h = await home(ref.project);
        const root = rootFor(h, ref.name);
        if (!root) throw new OperatorError("not_found", `No experiment called ${ref.name} in ${h.title}.`);
        const already = keptAll()[req.name];
        if (already) return { did: [`Already kept: ${already.title} (task ${already.task}) works it into ${h.title}.`], href: `#/p/${encodeURIComponent(h.slug)}/task/${encodeURIComponent(already.task)}` };
        const meta = readJson<{ title?: unknown }>(join(root, "experiments", ref.name, "experiment.json")) ?? {};
        const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim().slice(0, 80) : ref.name;
        const head = await run("git", ["-C", root, "rev-parse", "HEAD"], root);
        const sha = head.ok && /^[0-9a-f]{40,64}$/.test(head.out) ? head.out : "";
        const branched = root !== h.path;
        const branch = experimentBranch(ref.name);
        const taskTitle = `Work the ${title} experiment into ${h.title}`;
        const task = await opts.source.startTask(h.slug, {
          title: taskTitle,
          ask: `The operator tried the experiment ${req.name} (experiments/${ref.name}/${branched ? `, on the branch ${branch}` : ""}${sha ? `, at ${sha.slice(0, 12)}` : ""}) and wants to keep it. Make what it does part of ${h.title} itself, as ordinary work in this project: build it where the product's own code lives, with the product's tests and checks. The experiment's folder is the reference; leave it as it is.`,
          acceptance: [`What experiments/${ref.name}/ does at ${sha ? sha.slice(0, 12) : "its latest revision"} works in ${h.title} itself, outside experiments/`, `${h.title}'s own tests and checks pass`, `experiments/${ref.name}/ is left as it is`],
          persona: null
        });
        const saved = keptAll();
        mkdirSync(opts.stateDir, { recursive: true });
        writeFileSync(keptFile, `${JSON.stringify({ ...saved, [req.name]: { task: task.id, title: task.title || taskTitle, sha, at: new Date().toISOString() } }, null, 2)}\n`, "utf8");
        return {
          did: [`${coordinatorName()}'s crew has ordinary work in ${h.title} to make it part of the product: ${task.title || taskTitle} (task ${task.id}), naming ${req.name}${sha ? ` at ${sha.slice(0, 12)}` : ""}.`],
          href: `#/p/${encodeURIComponent(h.slug)}/task/${encodeURIComponent(task.id)}`
        };
      });
    },

    preview(req) {
      if ("copy" in req) return need().then((lab) => previewCopy(lab, req.copy));
      return serial(async () => {
        const lab = await need();
        const github = await origin(lab.path);
        if (!github) throw new OperatorError("conflict", "The Lab isn't on GitHub, so it has no pull requests to preview.");
        const dir = previewDir(req.pr);
        const did: string[] = [];
        // A worktree of the Lab's own repository: it shares its history and never touches the Lab's folder.
        if (!existsSync(join(dir, ".git"))) {
          mkdirSync(dirname(dir), { recursive: true });
          // A preview folder deleted by hand leaves its registration behind, which would refuse the add.
          await run("git", ["-C", lab.path, "worktree", "prune"], lab.path);
          const added = await run("git", ["-C", lab.path, "worktree", "add", "-q", "--detach", dir], lab.path);
          if (!added.ok) throw new OperatorError("unavailable", `git couldn't make a place for the preview: ${added.err}`);
        }
        const fetched = await run("git", ["-C", dir, "fetch", "-q", "origin", `pull/${req.pr}/head`], dir);
        if (!fetched.ok) throw new OperatorError("not_found", `Couldn't fetch pull request #${req.pr} from github.com/${github}: ${fetched.err}`);
        const moved = await run("git", ["-C", dir, "checkout", "-q", "-f", "--detach", "FETCH_HEAD"], dir);
        if (!moved.ok) throw new OperatorError("unavailable", `git couldn't check out pull request #${req.pr}: ${moved.err}`);
        await run("git", ["-C", dir, "clean", "-q", "-f", "-d"], dir);
        const head = await run("git", ["-C", dir, "rev-parse", "--short", "HEAD"], dir);
        did.push(`Checked out pull request #${req.pr}${head.ok ? ` at ${head.out}` : ""} to preview. Your Lab and its data are untouched.`);
        // The experiments it changes; with none, every experiment it has.
        // Against GitHub's main, not the Lab folder's (which may be behind).
        const main = await run("git", ["-C", dir, "fetch", "-q", "origin", "main"], dir);
        const base = await run("git", ["-C", dir, "merge-base", "HEAD", main.ok ? "FETCH_HEAD" : "main"], dir);
        const diff = base.ok ? await run("git", ["-C", dir, "diff", "-z", "--name-only", base.out, "HEAD", "--", "experiments"], dir) : null;
        const links = previewLinks(dir, diff?.ok ? diff.out.split("\0") : [], `p${req.pr}`, `pr${req.pr}`);
        did.push(links.length ? "Open it below. It keeps its own store, separate from the merged page's." : "It changes no experiment's page.");
        return { did, href: links[0]?.href ?? null, links };
      });
    },

    graduate(req) {
      return serial(async () => {
        const did: string[] = [];
        const ref = parseExperimentRef(req.name);
        if (!ref) throw new OperatorError("invalid", "That isn't an experiment's name.");
        // Where it is graduated from: the Lab's folder, or a project's (its own folder once merged, else its branch's checkout).
        let src: { root: string; parent: string; label: string };
        if (ref.project) {
          const h = await home(ref.project);
          const root = rootFor(h, ref.name);
          if (!root) throw new OperatorError("not_found", `No experiment called ${ref.name} in ${h.title}.`);
          if (root === h.path) {
            const on = await run("git", ["-C", h.path, "rev-parse", "--abbrev-ref", "HEAD"], h.path);
            if (!on.ok || on.out !== "main") throw new OperatorError("conflict", on.ok ? `${h.title}'s folder is on branch ${on.out}, not main. Switch it back to main first.` : `Couldn't tell which branch ${h.title}'s folder is on: ${on.err}`);
          }
          src = { root, parent: dirname(h.path), label: h.title };
        } else {
          const lab = await need();
          const branch = await run("git", ["-C", lab.path, "rev-parse", "--abbrev-ref", "HEAD"], lab.path);
          if (!branch.ok || branch.out !== "main") throw new OperatorError("conflict", branch.ok ? `The Lab's folder is on branch ${branch.out}, not main. Switch it back to main first.` : `Couldn't tell which branch the Lab's folder is on: ${branch.err}`);
          const behind = await sync(lab.path, true);
          if (behind) did.push(behind);
          src = { root: lab.path, parent: dirname(lab.path), label: "the Lab" };
        }
        const name = ref.name;
        const from = join(src.root, "experiments", name);
        if (!existsSync(join(from, "experiment.json"))) throw new OperatorError("not_found", `There's no experiment called ${name}.`);
        if (graduations().has(req.name)) throw new OperatorError("conflict", `${name} is already a project.`);
        const problem = folderNameProblem(req.folder);
        if (problem) throw new OperatorError("invalid", problem);
        const folder = join(src.parent, req.folder);
        if (existsSync(folder)) throw new OperatorError("conflict", `${shownPath(folder)} already exists. Pick another name.`);
        const meta = readJson<{ title?: string; about?: string }>(join(from, "experiment.json")) ?? {};
        const title = (typeof meta.title === "string" && meta.title.trim()) || name;

        // Only what is committed graduates: edits still lying in the folder would be left behind.
        const dirty = await run("git", ["-C", src.root, "status", "--porcelain", "--", `experiments/${name}`], src.root);
        if (!dirty.ok) throw new OperatorError("unavailable", `git couldn't check the experiment: ${dirty.err}`);
        if (dirty.out) throw new OperatorError("conflict", `experiments/${name} has changes that aren't committed yet. Commit them (or let the crew finish) and graduate it again.`);
        // Its history: the experiment's folder as its own line of commits, through a short-lived branch.
        const split = await run("git", ["-C", src.root, "subtree", "split", "-q", `--prefix=experiments/${name}`, "HEAD"], src.root);
        const init = await run("git", ["init", "-q", "-b", "main", folder], src.parent);
        if (!init.ok) throw new OperatorError("unavailable", `git couldn't start a repository there: ${init.err}`);
        let registered = false;
        try {
          let kept = false;
          if (split.ok && /^[0-9a-f]{40,64}$/.test(split.out)) {
            const temp = `arcadia-graduate-${name}`;
            await run("git", ["-C", src.root, "branch", "-f", temp, split.out], src.root);
            const pulled = await run("git", ["-C", folder, "pull", "-q", src.root, temp], folder);
            await run("git", ["-C", src.root, "branch", "-D", temp], src.root);
            kept = pulled.ok;
          }
          if (!kept) {
            copyTree(from, folder);
            const saved = await commit(folder, `${title}, graduated from ${src.label}`, ["."]);
            if (!saved.ok) throw new OperatorError("unavailable", `git couldn't commit it: ${saved.err}`);
            did.push(`Made ${shownPath(folder)} from the experiment (its history couldn't come along: ${split.err || "git subtree isn't available"}).`);
          } else did.push(`Made ${shownPath(folder)} from the experiment, with its history.`);
          if (!opts.source.createProject) throw new OperatorError("unavailable", "Making projects is off on this host.");
          // Registered first, so a failure here leaves nothing on GitHub to clean up.
          const report = await opts.source.createProject({
            path: folder,
            makeFolder: null,
            title,
            slug: slugFrom(req.folder),
            accent: LAB_ACCENT,
            mark: "",
            goal: typeof meta.about === "string" ? meta.about.slice(0, 500) : "",
            startGit: false,
            github: null
          });
          registered = true;
          did.push(...report.did);
          if (req.github) await publish(folder, req.github, did);
          did.push("It still loads the Lab's store (../_lab/lab.js); give it its own when it needs one.");
          try {
            const state = readJson<{ graduated?: Record<string, string> }>(stateFile) ?? {};
            mkdirSync(opts.stateDir, { recursive: true });
            writeFileSync(stateFile, `${JSON.stringify({ ...state, graduated: { ...(state.graduated ?? {}), [req.name]: report.slug } }, null, 2)}\n`, "utf8");
          } catch (error) {
            // The project is made and registered; only the Lab's note of it is missing.
            did.push(`The Lab couldn't note that it graduated (${error instanceof Error ? error.message : String(error)}), so it may still show as an experiment.`);
          }
          return { did, href: `#/p/${encodeURIComponent(report.slug)}` };
        } catch (error) {
          // This press made the folder; until it is a Project, take it away again so the next press can use the name.
          // A Project registered before a later step failed (or one we can't tell about) keeps its folder.
          if (!registered && (await registeredAt(folder)) === false) rmSync(folder, { recursive: true, force: true });
          throw error;
        }
      });
    },

    async serve(req, res, pathname) {
      if (!pathname.startsWith("/lab/") && pathname !== "/lab") return false;
      if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST" && req.method !== "OPTIONS") return false;
      const parts = pathname.split("/").slice(2); // after "", "lab"
      if (parts.length === 0 || !parts[0]) return false; // /lab and /lab/ are the app's own page
      // A request a foreign page makes carries its Origin: only sandboxed pages ("null") may ask. A foreign page's
      // sandboxed frame is "null" too, so the store also needs the page's token (above), which only a Lab page has.
      const from = req.headers.origin;
      if (from && from !== "null") {
        res.statusCode = 403;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end("Lab pages answer only their own pages.");
        return true;
      }
      let decoded: string[];
      try {
        decoded = parts.map((p) => decodeURIComponent(p));
      } catch {
        decoded = [];
      }
      const notHere = () => {
        res.statusCode = 404;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.setHeader("referrer-policy", "no-referrer");
        res.end("There's no such page in the Lab.");
        return true;
      };
      // A project's experiment: its own address, token and store, apart from the Lab's and every other project's.
      const projectSeg = decoded[0] === KEYED ? PROJECT_SEG.exec(decoded[1] ?? "") : null;
      if (projectSeg || decoded[0]?.startsWith("@")) return serveProject(req, res, pathname, decoded, projectSeg, notHere);
      const lab = await find().catch(() => null);
      if (!lab) {
        res.statusCode = 404;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end("There's no Lab on this host yet.");
        return true;
      }
      if (decoded[0] === KEYED) {
        const seg = decoded[1] ?? "";
        // Your site's Preview: "s<build>.<token>", the build Publish will send, sandboxed throughout.
        const built = /^s([0-9a-f]{12})\.(.+)$/.exec(seg);
        if (built) {
          const dir = labSiteOn(env) && tokenOk(`site/${built[1]}`, built[2]) ? buildDir(opts.stateDir, built[1]) : null;
          if (!dir || (req.method !== "GET" && req.method !== "HEAD")) return notHere();
          await servePreview(res, { dir, templateDir, base: `/lab/${KEYED}/${seg}/`, path: decoded.slice(2).join("/").replace(/\/$/, ""), slashed: pathname.endsWith("/"), query: queryOf(req.url) });
          return true;
        }
        // A pull request's preview is "p<number>.<token>", a worker's copy "w<id>.<token>"; the Lab itself is the bare token.
        const preview = /^p([1-9]\d{0,6})\.(.+)$/.exec(seg);
        const pr = preview ? Number(preview[1]) : null;
        const worker = preview ? null : /^w([0-9a-f]{12})\.(.+)$/.exec(seg);
        const copy = worker ? ((await copiesOf(lab).catch(() => [])).find((c) => c.id === worker[1]) ?? null) : null;
        if (worker && !copy) return notHere();
        const token = preview ? preview[2] : worker ? worker[2] : seg;
        const root = pr ? previewDir(pr) : copy ? copy.path : lab.path;
        const key = pr ? `pr${pr}` : copy ? `copy${copy.id}` : null;
        const opens = (name: string) => tokenOk(key ? `${key}/${name}` : name, token);
        const rest = decoded.slice(2);
        if (key && !existsSync(join(root, "experiments"))) return notHere();
        if (rest[0] === "_lab" && rest[1] === "kv" && rest.length === 4) {
          if (!opens(rest[2])) {
            res.statusCode = 403;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.setHeader("access-control-allow-origin", "null");
            res.end(JSON.stringify({ message: "The Lab's store answers only its own pages. Reload the page." }));
            return true;
          }
          // A preview keeps its own store, so trying a pull request or a worker's copy never touches the merged page's data.
          await store(req, res, root, pr ? `pr${pr}.${rest[2]}` : copy ? `w${copy.id}.${rest[2]}` : rest[2], rest[2], rest[3]);
          return true;
        }
        if (req.method !== "GET" && req.method !== "HEAD") return false;
        // The Lab's shared folder, for any experiment's page; an experiment's own folder, for its page only.
        const owner = rest[0] === "_lab" ? experimentNamesIn(root).find(opens) : rest[0];
        if (!owner || !EXPERIMENT_NAME.test(owner) || !opens(owner)) return notHere();
        if (rest.length === 1) {
          // Relative links need the trailing slash.
          res.statusCode = 308;
          res.setHeader("location", `/lab/${KEYED}/${seg}/${rest[0]}/${queryOf(req.url)}`);
          res.setHeader("access-control-allow-origin", "null");
          res.setHeader("referrer-policy", "no-referrer");
          res.end();
          return true;
        }
        page(res, root, seg, rest[0], rest.slice(1).join("/"), pathname.endsWith("/"), queryOf(req.url), req.headers.range);
        return true;
      }
      if (req.method !== "GET" && req.method !== "HEAD") return false;
      const name = decoded[0] ?? "";
      if (!EXPERIMENT_NAME.test(name)) return notHere();
      // The address to open or share on this host: it sends the page to its keyed address. Only for opening
      // a page in a tab: a foreign page's <script>, <link> or <img> (or a frame) must never be led to it.
      const mode = req.headers["sec-fetch-mode"];
      const dest = req.headers["sec-fetch-dest"];
      if ((mode !== undefined && mode !== "navigate") || (dest !== undefined && dest !== "document")) {
        res.statusCode = 404;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.setHeader("referrer-policy", "no-referrer");
        res.end("Open a Lab page in its own tab, from the Lab screen.");
        return true;
      }
      res.statusCode = 303;
      const query = queryOf(req.url);
      res.setHeader("location", `/lab/${KEYED}/${tokenFor(name)}/${parts.slice(1).join("/") ? `${name}/${parts.slice(1).join("/")}` : `${name}/`}${query}`);
      res.setHeader("referrer-policy", "no-referrer");
      res.end();
      return true;
    }
  };
}

/** The key behind every page's token, kept with the host's state so open and bookmarked Lab pages outlive a restart. */
function labSecret(stateDir: string): Buffer {
  const file = join(stateDir, "lab-secret");
  try {
    const kept = Buffer.from(readFileSync(file, "utf8").trim(), "base64url");
    if (kept.length >= 32) return kept;
  } catch {
    // none yet
  }
  const made = randomBytes(32);
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(file, `${made.toString("base64url")}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Kept for this run only: pages opened now will need reopening after a restart.
  }
  return made;
}

function queryOf(url: string | undefined): string {
  const at = (url ?? "").indexOf("?");
  return at < 0 ? "" : (url ?? "").slice(at);
}

function sameFolder(a: string | undefined, b: string): boolean {
  if (!a) return false;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/** True when a Project is registered at the folder, false when none is, null when the loop can't say. */
async function registeredAtWith(source: OperatorSource, folder: string): Promise<boolean | null> {
  try {
    for (const p of (await source.portfolio()).projects) {
      const project = await source.project(p.slug);
      if (project.repoPath === folder || sameFolder(project.repoPath, folder)) return true;
    }
    return false;
  } catch {
    return null;
  }
}

function resolveFolderOr(input: string | null, root: string): string {
  try {
    return resolveFolder(input, root);
  } catch (error) {
    const code = (error as { code?: string }).code;
    throw new OperatorError(code === "not_found" ? "not_found" : "invalid", error instanceof Error ? error.message : String(error));
  }
}

/** Copies an experiment's files (no links) when its history can't come along. */
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    if (entry.isDirectory()) copyTree(source, join(to, entry.name));
    else if (entry.isFile()) copyFileSync(source, join(to, basename(entry.name)));
  }
}
