/**
 * Any Project's site, from Operator: a preview is merged main built in a clean copy, served as that exact build
 * with what changed since the live one. Once `watch` is on, a merge (or saved settings) builds the next preview
 * by itself, so the newest version is always the one to look at. Publish sends that build with core publishing
 * (site.ts), only on the operator's own press on it, then records the release and lets the board close the
 * waiting deploy step.
 *
 * The settings live in the host's settings (src/loop/sitePublish.ts). A site with its own Wrangler config at
 * the top of its repository keeps it: it is used as it is and nothing is written over it. Building a preview
 * sends nothing anywhere. Nothing is ever published on a merge, a plan or an agent's word: the handler calls
 * save, preview and publish only for the verified operator, and publish needs the one-use press this module
 * gave for that build.
 */
import { experimentsOnFor } from "../experimentsOn.ts";
import { execFile, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { delimiter, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";
import {
  firstSent, readSitePublish, readSitePublishes, recordFirstSent, recordSitePublish, recordSiteRelease, saveSiteSettings, siteSettingsFor, siteSettingsProblem,
  readSiteSettings, siteShips, type SiteSettings
} from "../../../../src/loop/sitePublish.ts";
import { countingProblem, type CountingChoice, type UsageSource } from "../../../../src/loop/productUsage.ts";
import {
  ADDED_TAG, builtDuplicateTags, countDetailsProblem, dailyJobs, prepareCounting, reportEntryState, sharedTag, splitCounting, syncReportEntry, tagStep,
  type SiteCountDetails, type SiteCounting
} from "../../../../src/loop/siteCounting.ts";
import { readBoard } from "../../../../src/loop/board.ts";
import { isDeployStep, stepDeploys } from "../../../../src/loop/deployStep.ts";
import { OperatorError } from "../../src/contract/operator.ts";
import { SITE_PREVIEW_PREFIX, shortSha, siteWaitingTitle, type ProjectSiteLatest, type ProjectSiteState, type SiteWaiting, type ProjectPiecesView, type ProjectSiteChanges, type ProjectSiteCountingView, type ProjectSiteGuess, type ProjectSitePreview, type ProjectSitePublished, type ProjectSiteSettings, type ProjectSiteView } from "../../src/contract/projectSite.ts";
import type { SiteChange, SiteChangeReport } from "../../src/contract/labSite.ts";
import { isLabFolder } from "../lab.ts";
import { jsonc, labSiteOn, writeDoc, type Doc } from "../labSite.ts";
import { buildSitePieces, labWorker, parsePlayCounts, OUT } from "../labSitePublish.ts";
import { fetchPublic, type FetchOptions } from "../publicFetch.ts";
import { changePieces, hasPieceManifest, pieceDocument, pieceRevision, pieceView, readPieceCover, type PieceDraft } from "./projectPieces.ts";
import { liveVersion, PRINTS_KEPT, type Served, type SitePrint, workerPaths } from "./siteVersions.ts";
import { commitMarker, readMarkers, sendSite, siteAddress, versionMarker, type Wrangler } from "./site.ts";

const fail = (message: string) => new OperatorError("conflict", message);
const OWN_CONFIGS = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"];
const BUILDS = "site-builds";
const ID = /^[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BUILD_MINUTES = 20;
/** How long the live site's own answer stands before it is read again, and how soon an open Site page may ask again. */
const LIVE_READ_MS = 5 * 60_000;
const LIVE_READ_OPEN_MS = 30_000;
const OPEN_LOOK_MS = 10_000;
/** Merges in a row ring once: the ping's link always opens the newest build. */
const READY_PING_MS = 15 * 60_000;
/** The newest merges built again, one a look, to name a live version that carries no mark. */
const VERSIONS_BUILT = 15;
/** How long a live file's answer stands while the front page does, when no merge is known to have changed it. */
const FILES_STAND_MS = 6 * 60 * 60_000;
/** Changes that never reach a visitor, whatever the site's Worker does. */
const NOT_SERVED = [":(exclude,icase)*.md", ":(exclude).github"];
const PIECE_WORKER = "arcadia-piece-worker.mjs";
const PIECE_TEMPLATE = fileURLToPath(new URL("../../../../templates/lab/", import.meta.url));

/** Runs one program and says how it went; output is kept for the operator's own error line only. */
export type Run = (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; /** Ends everything the program started when its time is up, not only the program. */ group?: boolean }) => Promise<{ ok: boolean; out: string }>;
const OUTPUT_KEPT = 1024 * 1024;
/** A build in a process group of its own, so one that never ends leaves nothing running behind it. */
export const runGroup: Run = (file, args, opts) => new Promise((resolve) => {
  const child = spawn(file, args, { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let late = false;
  const end = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  };
  const timer = setTimeout(() => {
    late = true;
    end();
    // A helper that left the group may still hold the output open; the build's turn is over all the same.
    child.stdout.destroy();
    child.stderr.destroy();
  }, opts.timeoutMs);
  process.once("exit", end);
  const take = (chunk: Buffer) => { out = (out + chunk.toString("utf8")).slice(-OUTPUT_KEPT); };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const done = (ok: boolean, why = "") => {
    clearTimeout(timer);
    process.off("exit", end);
    resolve({ ok, out: `${out}${why}`.trim() });
  };
  child.once("error", (error) => done(false, error.message));
  child.once("close", (code) => done(code === 0 && !late, late ? `\nIt was still running after ${Math.round(opts.timeoutMs / 60_000)} minutes, so it was stopped.` : ""));
});
const run: Run = (file, args, opts) => opts.group ? runGroup(file, args, opts) : new Promise((resolve) => {
  execFile(file, args, { cwd: opts.cwd, env: opts.env, timeout: opts.timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
    resolve({ ok: !error, out: `${stdout}${stderr}`.trim() });
  });
});

export interface ProjectSitesOptions {
  /** The loop's state folder: the host's settings, the publish record and the release record live here. */
  stateDir: string;
  /** The app's own state folder: builds and the preview secret live here. */
  webState: string;
  /** A registered Project's title and checkout, its counting choice and usage sources, or null. */
  project: (slug: string) => { title: string; repoPath: string | null; counting?: CountingChoice | null; usage?: UsageSource[] } | null;
  /** Saves the Project's counting choice (the one list Releases → Counting reads), and its daily usage source when one is added. */
  setCounting?: (slug: string, choice: CountingChoice, usage?: UsageSource[]) => void;
  /** The daily report jobs on this host; read from the user's launchd plists when absent. */
  dailyJobs?: () => { config: string; out: string }[];
  env: NodeJS.ProcessEnv;
  /** After a confirmed Publish: refreshes the board so the waiting deploy step can close; resolves with this project's step codes it closed. */
  afterPublish?: (slug: string) => Promise<string[]>;
  run?: Run;
  wrangler?: Wrangler;
  fetch?: FetchOptions;
  now?: () => Date;
  labDestination?: () => Promise<{ address: string | null; worker?: string } | null>;
  /** A merge's build is ready to look at; told once for merges that come close together. */
  onReady?: (site: SiteWaiting) => void | boolean | Promise<void | boolean>;
  log?: (line: string) => void;
}

export interface ProjectSites {
  open(slug: string): Promise<ProjectSiteView>;
  openPieces(slug: string): Promise<ProjectPiecesView>;
  changePieces(slug: string, change: SiteChange): Promise<SiteChangeReport>;
  resetPieces(slug: string): Promise<ProjectPiecesView>;
  pieceCover(slug: string, piece: string): { bytes: Buffer; type: string } | null;
  save(slug: string, settings: unknown): Promise<ProjectSiteView>;
  preview(slug: string): Promise<ProjectSiteView>;
  publish(slug: string, input: { build: string; press: string }): Promise<ProjectSitePublished>;
  /** Serves a preview under SITE_PREVIEW_PREFIX; false when the path isn't one. */
  serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean>;
  /** The sites with a version the operator can look at and publish now, or one that didn't build. */
  waiting(): SiteWaiting[];
  /** Looks for new merges now and every `everyMs`, and builds each one's preview. Publishes nothing. Returns its stop. */
  watch(everyMs: number): () => void;
  /** One look at one site: its newest merge and what its address serves. Resolves once any build it started has ended. */
  look(slug: string): Promise<void>;
  /** A save, preview or publish is under way; the app's own restart would cut it off, so it waits. */
  active(): boolean;
}

/** What a build keeps beside its clean copy, as build.json. */
interface BuildRecord {
  id: string;
  slug: string;
  sha: string;
  builtAt: string;
  settings: string;
  ownConfig: string | null;
  worker: string;
  files: string[];
  hashes: Record<string, string>;
  digest: string;
  changes: ProjectSiteChanges;
  missing: string[];
  refused?: string[];
  tag?: { added: number; own: boolean; uncounted?: number; skip: string[] } | null;
  press: string | null;
  pieceDraft?: string | null;
  pieces?: Doc;
  pieceWorker?: string;
  /** Which live version `changes` was compared with (liveKey). */
  basis?: string;
  /** Nothing a visitor gets differs from the live version. */
  quiet?: boolean;
  /** Built by itself and not yet said to be ready. */
  untold?: boolean;
}

/** What is known about merged main, read on each look. */
interface Head { sha: string; at: string; checkedAt: string }
/** What the site's address itself served when last read: the version recorded here, or another way's. */
interface LiveSeen {
  at: number;
  buildId: string;
  same: boolean;
  sha: string | null;
  /** The front page of a version with no mark, which its files have to name; `told` once they were looked through. */
  front?: string;
  told?: boolean;
}
/** A build that failed by itself is tried once more before the operator hears of it: a network hiccup isn't theirs. */
interface Failed { sha: string; wanted: string; why: string; again: boolean }

const readText = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

function writeWhole(file: string, bytes: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, bytes, { mode: 0o600 });
  renameSync(tmp, file);
}

/** The Worker name a Wrangler config gives, when it is a plain one. */
export function configName(text: string | null): string | null {
  if (!text) return null;
  const m = /^\s*"?name"?\s*[:=]\s*"([a-z0-9][a-z0-9-]{0,62})"/m.exec(text);
  return m ? m[1] : null;
}

/** The folder a Wrangler config serves, when it says. */
const configAssets = (text: string | null) => (text ? /"?directory"?\s*[:=]\s*"(?:\.\/)?([^"]+?)\/?"/.exec(text)?.[1] ?? null : null);

function checkPieceAssets(file: string, text: string, out: string) {
  const config = (file.endsWith(".toml") ? parseToml(text) : jsonc(text)) as { assets?: { directory?: string }; build?: unknown; site?: unknown } | null;
  if (config?.build || config?.site || config?.assets?.directory?.replace(/^\.\//, "").replace(/\/$/, "") !== out) {
    throw fail(`${file} must serve the Site page's built folder, ${out}, without a second build or a legacy site bucket.`);
  }
}

/** The guided setup's first answers, read from the Project's checkout. Never runs anything. */
export function guessSite(repoPath: string | null, slug: string): { guess: ProjectSiteGuess; ownConfig: string | null } {
  const notes: string[] = [];
  const has = (name: string) => !!repoPath && existsSync(join(repoPath, name));
  const ownConfig = OWN_CONFIGS.find(has) ?? null;
  const configText = ownConfig && repoPath ? readText(join(repoPath, ownConfig)) : null;
  let build = "";
  try {
    const pkg = repoPath ? (JSON.parse(readFileSync(join(repoPath, "package.json"), "utf8")) as { scripts?: Record<string, unknown> }) : null;
    if (pkg && typeof pkg.scripts?.build === "string") {
      build = has("pnpm-lock.yaml") ? "pnpm install --frozen-lockfile && pnpm run build" : has("yarn.lock") ? "yarn install --frozen-lockfile && yarn build" : has("package-lock.json") ? "npm ci && npm run build" : "npm install && npm run build";
      notes.push("package.json has a build script, so the site is built with it in a clean copy.");
    }
  } catch {
    // No package.json: the folder is the site as it is.
  }
  const pieces = !!repoPath && hasPieceManifest(repoPath);
  if (!build) notes.push(pieces ? "With a piece manifest and no build command, Arcadia builds the pieces." : "No build script was found, so the folder is published as it is.");
  const fromConfig = configAssets(configText);
  const out = fromConfig ?? (pieces && !build ? OUT : ["dist", "build", "public", "out", "_site", "site"].find(has) ?? ".");
  notes.push(fromConfig ? `${ownConfig} serves ${fromConfig}, so that folder holds the built site.` : out === "." ? "No usual build folder was found; the repository's top is the site." : `${out} looks like the built site's folder.`);
  const named = configName(configText);
  if (ownConfig) notes.push(`${ownConfig} is the site's own Cloudflare config; Publish uses it as it is.`);
  const route = configText ? /"?pattern"?\s*[:=]\s*"([a-z0-9.-]+\.[a-z]{2,})"/i.exec(configText)?.[1] : undefined;
  return { guess: { build, out, worker: named ?? slug, address: route ? `https://${route}/` : "", notes }, ownConfig };
}

/** Every regular file under `root`, sorted; a link or special file is refused, named. */
function listFiles(root: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(root, name));
    else if (entry.isFile()) out.push(name);
    else throw fail(`The build left a link or special file, ${name}, so it can't be previewed or sent.`);
  }
  return out;
}

/** The built site's files: with the repository's top as the site, its Wrangler config isn't one of them. */
const siteFiles = (outDir: string, settings: SiteSettings) => listFiles(outDir).filter((file) => settings.out !== "." || !OWN_CONFIGS.includes(file));

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/** Pins the exact files (names and bytes) and the site's own config, so Publish sends what Preview showed. */
function digestOf(outDir: string, files: string[], config: string | null): string {
  const hash = createHash("sha256");
  for (const file of files) hash.update(JSON.stringify([file, sha256(readFileSync(join(outDir, file)))]));
  if (config) hash.update(readFileSync(config));
  return hash.digest("hex");
}

/** What must appear and doesn't, a line each. */
export function missingFrom(outDir: string, settings: SiteSettings): string[] {
  return settings.must.flatMap((must) => {
    const file = join(outDir, must.file);
    if (!existsSync(file) || !statSync(file).isFile()) return [`${must.label}: the build has no ${must.file}`];
    if (must.text && !readFileSync(file, "utf8").includes(must.text)) return [`${must.label}: ${must.file} doesn't contain “${must.text}”`];
    return [];
  });
}

/** A build's environment: what a build tool needs, never Arcadia's keys or the host's other secrets. */
function buildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = Object.fromEntries(["HOME", "USER", "TMPDIR", "LANG", "TERM", "SHELL"].flatMap((key) => (env[key] ? [[key, env[key]]] : [])));
  child.PATH = [env.PATH, env.HOME && join(env.HOME, ".local/bin"), dirname(process.execPath)].filter(Boolean).join(delimiter);
  child.CI = "1";
  return child;
}

const tail = (text: string) => (text.length > 600 ? `…${text.slice(-600)}` : text);

export function createProjectSites(opts: ProjectSitesOptions): ProjectSites {
  const exec = opts.run ?? run;
  const now = opts.now ?? (() => new Date());
  const root = join(opts.webState, BUILDS);
  const secret = (() => {
    const file = join(opts.webState, "site-preview-secret");
    const kept = readText(file);
    if (kept && Buffer.from(kept.trim(), "base64url").length >= 32) return Buffer.from(kept.trim(), "base64url");
    const made = randomBytes(32);
    writeWhole(file, made.toString("base64url"));
    return made;
  })();
  const tokenFor = (slug: string, id: string) => createHmac("sha256", secret).update(`${slug}/${id}`).digest("base64url");
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const sending = new Set<string>();
  /** Saves, previews and publishes running or waiting their turn. */
  let pending = 0;
  const queues = new Map<string, Promise<unknown>>();
  const inTurn = <T,>(key: string, work: () => Promise<T>): Promise<T> => {
    const before = queues.get(key) ?? Promise.resolve();
    const next = before.then(work, work);
    queues.set(key, next.catch(() => undefined));
    return next;
  };
  /** One save, preview or publish at a time for a site; another site's long build never holds a press up. */
  const serial = <T,>(slug: string, work: () => Promise<T>): Promise<T> => {
    pending += 1;
    return inTurn(`site ${slug}`, work).finally(() => { pending -= 1; });
  };
  const heads = new Map<string, Head>();
  const headProblems = new Map<string, string>();
  const seen = new Map<string, LiveSeen>();
  const failures = new Map<string, Failed>();
  const building = new Set<string>();
  const looking = new Map<string, Promise<void>>();
  const lookedAt = new Map<string, number>();
  const pinged = new Map<string, number>();
  /** Sites whose live version is being worked out from its files. */
  const naming = new Set<string>();
  /** What the address gave for its files, while its front page stays the same. */
  const filesRead = new Map<string, { front: string; answers: Map<string, { answer: Served; at: number }> }>();
  const printed = new Map<string, Map<string, SitePrint>>();
  /** What the address answered once that differs from this host's publish: believed when the next read says it too. */
  const doubted = new Map<string, string>();
  let watching = false;
  const log = opts.log ?? (() => undefined);

  const project = (slug: string) => {
    if (!SLUG.test(slug)) throw new OperatorError("invalid", "That isn't a project's name.");
    const found = opts.project(slug);
    if (!found) throw new OperatorError("not_found", `There's no project ${slug} on this host.`);
    return found;
  };
  const projectRepo = (slug: string) => {
    const { repoPath } = project(slug);
    if (repoPath && isLabFolder(repoPath)) throw fail("Open Your site in the Lab to publish its site.");
    return repoPath;
  };
  const draftFile = (slug: string) => join(opts.webState, "site-piece-drafts", `${slug}.json`);
  const draftFor = (slug: string): PieceDraft | null => {
    const text = readText(draftFile(slug));
    return text ? JSON.parse(text) as PieceDraft : null;
  };
  const pieceRepo = (slug: string) => {
    const repo = projectRepo(slug);
    if (!labSiteOn(opts.env) || !repo || !hasPieceManifest(repo)) throw new OperatorError("not_found", "This project has no Your site editor.");
    return repo;
  };
  const playKey = (slug: string, address: string) => tokenFor(slug, `plays/${address}`);
  async function openPieces(slug: string, includePlays = true): Promise<ProjectPiecesView> {
    const repo = pieceRepo(slug);
    const base = pieceDocument(repo);
    const draft = draftFor(slug);
    const changed = draft && draft.base !== pieceRevision(base) && pieceRevision(draft.doc) !== pieceRevision(base);
    const live = readSitePublish(opts.stateDir, slug);
    const address = live?.address;
    const view: ProjectPiecesView = { ...pieceView(repo, slug, draft?.doc ?? base, live?.pieces ?? null,
      changed ? "The repository's site settings changed. Use the repository version to start editing again." : null), publicAddress: address, draft: !!draft };
    if (!address || !includePlays) return view;
    if (live?.piecePlays === false) return { ...view, plays: "own-worker" };
    if (!live?.piecePlays) return { ...view, plays: "publish" };
    try {
      const response = await fetchPublic(new URL("/_lab/plays", address).href, { ...opts.fetch, authorization: `Bearer ${playKey(slug, address)}`, timeoutMs: 2500 });
      return { ...view, plays: response.type === "application/json" ? parsePlayCounts(response.body.toString()) : null };
    } catch {
      return { ...view, plays: null };
    }
  }
  async function guardDestination(slug: string, address: URL, worker: string) {
    const lab = await opts.labDestination?.();
    const legacy = JSON.parse(readText(join(opts.webState, "lab-site-published.json")) ?? "null") as { publicAddress?: string } | null;
    const first = JSON.parse(readText(join(opts.webState, "lab-site-first.json")) ?? "null") as { address?: string; name?: string } | null;
    const sameAddress = (at: string | null | undefined) => !!at && URL.canParse(at) && new URL(at).hostname === address.hostname;
    if (lab?.worker === worker || first?.name === worker || [lab?.address, legacy?.publicAddress, first?.address].some(sameAddress)) throw fail("This address or Worker belongs to the Lab. Publish it from Your site in the Lab.");
    const claims = [...Object.entries(readSitePublishes(opts.stateDir)), ...Object.entries(readSiteSettings(opts.stateDir))];
    const other = claims.find(([key, site]) => key !== slug && (site.worker === worker || sameAddress(site.address)));
    if (other) throw fail(`This address or Worker belongs to ${other[0]}. Open that project's Site to publish it.`);
  }
  const buildsOf = (slug: string) => join(root, slug);
  /** Records already read, by file: a build lists every file's hash, and the home screen asks often. */
  const read = new Map<string, { stamp: string; record: BuildRecord }>();
  /** A site's builds, newest first: the one to publish, and the one before it, still served to a page left open on it. */
  const readBuilds = (slug: string): { record: BuildRecord; dir: string }[] => {
    let ids: string[] = [];
    try {
      ids = readdirSync(buildsOf(slug)).filter((id) => ID.test(id));
    } catch {
      // No build yet.
    }
    return ids.flatMap((id) => {
      const dir = join(buildsOf(slug), id);
      const file = join(dir, "build.json");
      try {
        const { mtimeMs, size, ino } = statSync(file);
        const stamp = `${mtimeMs} ${size} ${ino}`;
        const kept = read.get(file);
        if (kept?.stamp === stamp) return [{ record: kept.record, dir }];
        const record = JSON.parse(readFileSync(file, "utf8")) as BuildRecord;
        read.set(file, { stamp, record });
        return [{ record, dir }];
      } catch {
        return [];
      }
    }).sort((a, b) => b.record.builtAt.localeCompare(a.record.builtAt));
  };
  const readBuild = (slug: string, id?: string) => readBuilds(slug).find(({ record }) => !id || record.id === id) ?? null;
  const keep = (dir: string, record: BuildRecord) => writeWhole(join(dir, "build.json"), `${JSON.stringify(record, null, 2)}\n`);
  const previewOf = (record: BuildRecord): ProjectSitePreview => ({
    id: record.id, sha: record.sha, builtAt: record.builtAt, files: record.files.length, changes: record.changes, missing: record.missing,
    refused: record.refused ?? [], tag: record.tag ?? null, press: record.press,
    href: `${SITE_PREVIEW_PREFIX}${record.slug}/${record.id}.${tokenFor(record.slug, record.id)}/`
  });

  const jobs = () => (opts.dailyJobs ?? (() => dailyJobs(opts.env.HOME)))();
  const choiceOf = (found: ReturnType<typeof project>) => (found.counting && !countingProblem(found.counting) ? found.counting : null);

  /** The site's settings as the Site page shows them: the host's settings, with the Project's counting choice. */
  function shown(slug: string, found: ReturnType<typeof project>): ProjectSiteSettings | null {
    const settings = siteSettingsFor(opts.stateDir, slug);
    if (!settings) return null;
    const { counting: details, ...rest } = settings;
    const choice = choiceOf(found);
    return choice ? { ...rest, counting: { ...choice, ...(details ?? {}) } } : rest;
  }

  function countingView(slug: string, found: ReturnType<typeof project>, settings: SiteSettings | null, address: string): ProjectSiteCountingView {
    const choice = choiceOf(found);
    const details: SiteCountDetails = settings?.counting ?? {};
    let host = "";
    try {
      host = new URL(address).hostname;
    } catch {
      // No address yet.
    }
    const config = details.config ?? jobs()[0]?.config ?? null;
    const siteTag = host ? sharedTag(config ?? undefined, host) : null;
    const token = siteTag ? Object.values(readSiteSettings(opts.stateDir)).find((other) => other.counting?.siteTag === siteTag && other.counting.token)?.counting?.token ?? null : null;
    const guess = { config, siteTag, token, hosts: host ? [host] : [] };
    // A new domain gets one prepared step; a domain another site already counts gives its tag (and token, when Arcadia has it).
    const step = !(details.token ?? token) || !(details.siteTag ?? siteTag) ? tagStep(host || "the site's address", config ?? undefined) : null;
    const base = { choice: choice?.choice ?? null, report: null, step, guess };
    if (!choice) return { label: "Needs a choice", words: "Choose one: counted, counted elsewhere, or not counted with a reason. Publish waits for it.", ...base };
    const key = details.key ?? slug;
    if (choice.choice === "counted-elsewhere") return { label: "Counted elsewhere", words: choice.where, ...base };
    if (choice.choice === "not-counted") {
      // A hand-made entry the report still counts is said; Arcadia never takes one out.
      const handMade = details.config ? reportEntryState(details.config, key).state === "hand-made" : false;
      return { label: "Not counted", words: choice.reason, ...base,
        report: handMade ? { state: "hand-made", words: `The daily report's config still has a hand-made entry for ${key}; it is kept, so the report counts it until you take it out.` } : null };
    }
    const left = details.skip?.length ? `, leaving ${details.skip.join(", ")} out` : "";
    return {
      label: "Visits are counted",
      words: details.token
        ? `With Cloudflare Web Analytics. When the build has no counting of its own, Preview adds Cloudflare's public tag to its pages${left}.`
        : `With Cloudflare Web Analytics, when the build counts itself${left}. Add the public token and Preview adds the tag when it doesn't.`,
      ...base,
      report: details.config ? reportEntryState(details.config, key) : { state: "waiting", words: "Name the daily report's config on this host, so the daily report counts it." },
      step: !details.token || !details.siteTag ? tagStep(host || "the site's address", config ?? undefined) : null
    };
  }

  /** What a build must have been made with to be publishable: the settings as shown (counting too) and the piece draft. */
  const wanted = (slug: string, settings: ProjectSiteSettings | null) => {
    const draft = draftFor(slug);
    return JSON.stringify([settings, draft ? pieceRevision(draft.doc) : null]);
  };
  /** The newest build, unless the settings or the pieces changed since: it would publish something they don't say. */
  function currentBuild(slug: string, settings: ProjectSiteSettings | null): BuildRecord | null {
    const kept = readBuild(slug)?.record;
    return kept && settings && JSON.stringify([JSON.parse(kept.settings), kept.pieceDraft ?? null]) === wanted(slug, settings) ? kept : null;
  }

  /** What is live: the address's own answer when it was read, this host's record otherwise. `sha` is null when a version published another way doesn't say. */
  function liveOf(slug: string): { sha: string | null; elsewhere: boolean } | null {
    const record = readSitePublish(opts.stateDir, slug);
    if (!record) return null;
    const answer = seen.get(slug);
    return answer && answer.buildId === record.buildId && !answer.same ? { sha: answer.sha, elsewhere: true } : { sha: record.sha, elsewhere: false };
  }
  /** Names the live version a build's changes were compared with. */
  const liveKey = (slug: string) => {
    const live = liveOf(slug);
    return live ? `${live.elsewhere ? "elsewhere" : readSitePublish(opts.stateDir, slug)!.buildId} ${live.sha}` : "none";
  };

  function stateOf(slug: string, settings: ProjectSiteSettings): ProjectSiteState {
    if (building.has(slug)) return "building";
    const head = heads.get(slug);
    if (!head) return "checking";
    const failed = failures.get(slug);
    if (failed && !failed.again && failed.sha === head.sha && failed.wanted === wanted(slug, settings)) return "failed";
    const kept = currentBuild(slug, settings);
    const live = liveOf(slug);
    const record = readSitePublish(opts.stateDir, slug);
    if (kept?.sha === head.sha) {
      if (!live?.elsewhere && record?.buildId === kept.id) return "live";
      if (kept.missing.length || kept.refused?.length) return "refused";
      // Another way already put the newest merge up.
      // Named by its files alone, something they don't show (its Worker) may still differ: publishing stays possible.
      if (live?.elsewhere && live.sha === head.sha) return seen.get(slug)?.front && kept.press ? "same" : "live";
      if (!kept.press && !sending.has(slug)) return "behind";
      return kept.quiet && kept.basis === liveKey(slug) ? "same" : "ready";
    }
    // Nothing to build when the newest merge is already live and nothing about the site was changed since.
    return live?.sha === head.sha && (kept || !readBuild(slug)) ? "live" : "behind";
  }

  /** How many merged commits `sha` lacks; null when that can't be told. */
  async function behind(repo: string, sha: string, head: string): Promise<number | null> {
    if (sha === head) return 0;
    const count = await exec("git", ["-C", repo, "rev-list", "--count", `${sha}..${head}`, "--"], { cwd: repo, env: buildEnv(opts.env), timeoutMs: 15_000 });
    return count.ok && /^\d+$/.test(count.out) ? Number(count.out) : null;
  }

  async function latestOf(slug: string): Promise<ProjectSiteLatest | null> {
    const found = project(slug);
    const settings = shown(slug, found);
    if (!watching || !settings || !found.repoPath || isLabFolder(found.repoPath)) return null;
    const head = heads.get(slug);
    const kept = currentBuild(slug, settings);
    const live = liveOf(slug);
    const [liveBehind, previewBehind] = head ? await Promise.all([
      live?.sha ? behind(found.repoPath, live.sha, head.sha) : null,
      kept ? behind(found.repoPath, kept.sha, head.sha) : null
    ]) : [null, null];
    const state = stateOf(slug, settings);
    return {
      state, sha: head?.sha ?? null, at: head?.at ?? null, checkedAt: head?.checkedAt ?? null, liveSha: live?.sha ?? null, liveElsewhere: !!live?.elsewhere, ...(live?.elsewhere && !live.sha && naming.has(slug) ? { liveNaming: true } : {}), liveBehind, previewBehind,
      why: state === "failed" ? failures.get(slug)!.why : null, problem: headProblems.get(slug) ?? null
    };
  }
  const full = async (slug: string): Promise<ProjectSiteView> => ({ ...view(slug), latest: await latestOf(slug) });

  function waitingFor(slug: string): SiteWaiting | null {
    const found = opts.project(slug);
    if (!found?.repoPath || isLabFolder(found.repoPath)) return null;
    const settings = shown(slug, found);
    const head = heads.get(slug);
    if (!settings || !head) return null;
    const state = stateOf(slug, settings);
    if (state !== "ready" && state !== "refused" && state !== "failed") return null;
    const kept = state === "failed" ? null : currentBuild(slug, settings);
    const changes = kept && kept.basis === liveKey(slug) ? kept.changes : null;
    const steps = (readBoard(opts.stateDir)?.steps ?? []).filter((step) => step.project === slug && isDeployStep(step) && !step.taskId && !step.doneAt && !step.keepOpen && stepDeploys(step).every((deploy) => siteShips(deploy.ship, settings.address)));
    const one = { project: slug, state, sha: head.sha, changes: changes && !changes.first && !changes.unknown ? changes.commits.length + changes.more : null, steps: steps.map((step) => step.code) };
    return { ...one, title: siteWaitingTitle(found.title, one) };
  }

  /** Reads what the address serves now: this host's last publish, or a version published another way. */
  async function readLive(slug: string, every: number): Promise<void> {
    const record = readSitePublish(opts.stateDir, slug);
    if (!record) return void seen.delete(slug);
    const last = seen.get(slug);
    const at = now().getTime();
    if (last && last.buildId === record.buildId && at - last.at < every) return;
    try {
      const url = new URL(record.address);
      url.searchParams.set("build", randomBytes(6).toString("hex"));
      const answer = await fetchPublic(url.href, { timeoutMs: 8000, ...opts.fetch, maxRedirects: 0, maxBytes: 10_000_000 });
      // A publish may have finished while this was on its way: then this answer is about the version before it.
      if (answer.type !== "text/html" || readSitePublish(opts.stateDir, slug)?.buildId !== record.buildId) return;
      const marks = readMarkers(answer.body.toString("utf8"));
      const same = marks.build === record.buildId;
      // Right after a publish a cache can still hand out the page before it: one odd answer isn't another publish.
      const odd = same ? null : `${record.buildId} ${marks.build} ${marks.commit}`;
      const unmarked = !same && !marks.commit ? sha256(answer.body) : undefined;
      const known = last?.buildId === record.buildId && !last.same && (unmarked ? !!last.front : last.sha === marks.commit);
      if (odd && !known && doubted.get(slug) !== odd) return void doubted.set(slug, odd);
      doubted.delete(slug);
      // The same front page keeps its answer while its other files are looked through again.
      if (unmarked) seen.set(slug, { at, buildId: record.buildId, same, sha: unmarked === last?.front ? last.sha : null, front: unmarked });
      else seen.set(slug, { at, buildId: record.buildId, same, sha: same ? record.sha : marks.commit });
    } catch {
      // The address didn't answer: what was last known stands.
    }
  }

  /** The newest merge, asked for cheaply; its commit is fetched only when it moved. */
  async function readHead(slug: string, repo: string): Promise<void> {
    const env = buildEnv(opts.env);
    try {
      const known = heads.get(slug);
      if (known && await hasOrigin(repo)) {
        const asked = await exec("git", ["-C", repo, "ls-remote", "origin", "refs/heads/main"], { cwd: repo, env, timeoutMs: 30_000 });
        if (!asked.ok) throw fail("The project's remote didn't answer.");
        if (new RegExp(`^${known.sha}\\s`, "m").test(asked.out)) heads.set(slug, { ...known, checkedAt: now().toISOString() });
        else await mergedMain(repo, slug);
      } else await mergedMain(repo, slug);
      headProblems.delete(slug);
    } catch {
      headProblems.set(slug, "Arcadia couldn't check for newer merges just now. It keeps trying.");
    }
  }

  /** Compares a build again when another version went live after it was made, so what changed is never against an old one. */
  async function compareAgain(slug: string, repo: string): Promise<void> {
    const key = liveKey(slug);
    const kept = readBuild(slug);
    if (!kept || kept.record.basis === key || kept.record.id === readSitePublish(opts.stateDir, slug)?.buildId) return;
    await serial(slug, async () => {
      const at = readBuild(slug);
      if (!at || at.record.id !== kept.record.id) return;
      const compared = await changesSince(slug, repo, at.record);
      keep(at.dir, { ...at.record, ...compared, basis: key });
    });
  }

  /** Says once that a build made by itself is ready. One held for the night, or too soon after the last, stays untold (kept with the build) for a later look. */
  async function tell(slug: string): Promise<void> {
    const kept = readBuild(slug);
    const ready = kept?.record.untold ? waitingFor(slug) : null;
    const last = pinged.get(slug);
    if (!kept || ready?.state !== "ready" || !opts.onReady || (last !== undefined && now().getTime() - last < READY_PING_MS)) return;
    // A ping that failed on the way isn't repeated each minute: the card is on the home screen all the same.
    let taken: void | boolean = undefined;
    try {
      taken = await opts.onReady(ready);
    } catch (error) {
      log(`The ping for ${slug}'s site preview failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (taken === false) return;
    pinged.set(slug, now().getTime());
    await serial(slug, () => {
      const at = readBuild(slug);
      if (at?.record.id === kept.record.id) keep(at.dir, { ...at.record, untold: undefined });
      return Promise.resolve();
    });
  }

  /** The prints kept for a site, by commit; made with other settings, they say nothing about today's build. */
  const printsFile = (slug: string) => join(root, `${slug}.prints.json`);
  const howBuilt = (settings: SiteSettings) => JSON.stringify([settings.build, settings.out]);
  function printsOf(slug: string): Map<string, SitePrint> {
    const how = howBuilt(siteSettingsFor(opts.stateDir, slug)!);
    let prints = printed.get(slug);
    if (!prints) {
      try {
        prints = new Map((JSON.parse(readText(printsFile(slug)) ?? "[]") as SitePrint[]).map((print) => [print.sha, print]));
      } catch {
        prints = new Map();
      }
      printed.set(slug, prints);
    }
    for (const [sha, print] of prints) if (print.how !== how) prints.delete(sha);
    return prints;
  }
  /** A hash of a site's own Worker: its config, and the files beside its entry, or the entry alone at the top. */
  function workerCode(copy: string, config: string | null): string {
    const main = /["']?\bmain["']?\s*[:=]\s*["']([^"']+)["']/.exec(config ?? "")?.[1];
    const entry = main ? relative(copy, resolve(copy, main)) : "";
    const parts = [config ?? ""];
    try {
      const dir = dirname(entry);
      const files = !entry || entry.startsWith("..") ? [] : dir === "." ? [entry] : readdirSync(join(copy, dir), { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => relative(copy, join(file.parentPath, file.name))).sort();
      for (const file of files) parts.push(file, sha256(readFileSync(join(copy, file))));
    } catch {
      // Wrangler makes the entry only when it publishes, or the config names none that is here: the config alone counts.
    }
    return sha256(parts.join("\n"));
  }
  function keepPrints(slug: string): void {
    const prints = printsOf(slug);
    for (const sha of [...prints.keys()].slice(0, -PRINTS_KEPT)) prints.delete(sha);
    writeWhole(printsFile(slug), JSON.stringify([...prints.values()].filter((print) => print.files)));
  }

  /** Names a live version that carries no mark by its files, building the commits it may be, one on each look. True when its answer changed. */
  async function recognize(slug: string, repo: string): Promise<boolean> {
    const record = readSitePublish(opts.stateDir, slug);
    const settings = siteSettingsFor(opts.stateDir, slug);
    const head = heads.get(slug);
    const answer = seen.get(slug);
    if (!record || !settings || !head || !answer?.front || answer.told) return false;
    const env = buildEnv(opts.env);
    const merged = await exec("git", ["-C", repo, "rev-list", "--first-parent", `--max-count=${PRINTS_KEPT}`, head.sha, "--"], { cwd: repo, env, timeoutMs: 15_000 });
    if (!merged.ok) return false;
    const all = merged.out.split("\n").filter(Boolean);
    const from = all.indexOf(record.sha);
    const commits = from === -1 ? all : all.slice(0, from + 1);
    if (filesRead.get(slug)?.front !== answer.front) filesRead.set(slug, { front: answer.front, answers: new Map() });
    const { answers } = filesRead.get(slug)!;
    const read = async (path: string, varies: boolean): Promise<Served> => {
      const kept = answers.get(path);
      if (kept && now().getTime() - kept.at < (varies ? LIVE_READ_MS : FILES_STAND_MS)) return kept.answer;
      const got = await readFile(path);
      answers.set(path, { answer: got, at: now().getTime() });
      return got;
    };
    const readFile = async (path: string): Promise<Served> => {
      const url = new URL(path, record.address);
      url.searchParams.set("build", randomBytes(6).toString("hex"));
      try {
        return sha256((await fetchPublic(url.href, { timeoutMs: 15_000, ...opts.fetch, maxRedirects: 0, maxBytes: 30_000_000 })).body);
      } catch (error) {
        const why = error instanceof Error ? error.message : "";
        if (/ answered 4(04|10)\.$/.test(why)) return null;
        // An answer, but not the file: a redirect, a sign-in, or more than is read. One that is the host's trouble is asked again later.
        if (/ answered [1-4]\d\d\.$|too many redirects|larger than/.test(why) && !/ answered 4(08|29)\./.test(why)) return undefined;
        throw error;
      }
    };
    const version = await liveVersion(commits, printsOf(slug), answer.front, read, VERSIONS_BUILT).catch((error: unknown) => {
      // Nothing is being worked out while the address doesn't answer.
      naming.delete(slug);
      throw error;
    });
    // Read again, or published, while the files were compared: the next look starts from that.
    if (seen.get(slug) !== answer) return false;
    if (version.settled) {
      naming.delete(slug);
      seen.set(slug, { ...answer, sha: version.sha, told: true });
      return version.sha !== answer.sha;
    }
    naming.add(slug);
    pending += 1;
    try {
      await inTurn("builds", async () => {
        const dir = join(root, `${slug}.version`);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        try {
          await produce(slug, repo, settings, version.build, dir, null);
        } catch (error) {
          // Passed over until the app starts again.
          printsOf(slug).set(version.build, { sha: version.build, how: howBuilt(settings), files: null });
          log(`Building ${slug} at ${version.build.slice(0, 7)} to name its live version failed: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      });
    } finally {
      pending -= 1;
    }
    return false;
  }

  const look = (slug: string, fresh = false): Promise<void> => {
    const running = looking.get(slug);
    if (running) return running;
    const next = (async () => {
      const found = opts.project(slug);
      const settings = found && shown(slug, found);
      if (!found?.repoPath || !settings || isLabFolder(found.repoPath)) return;
      if (!existsSync(found.repoPath)) return void headProblems.set(slug, "This project's folder isn't on this host any more, so newer merges can't be seen. Check the project's folder in its settings.");
      lookedAt.set(slug, now().getTime());
      await Promise.all([readHead(slug, found.repoPath), readLive(slug, fresh ? LIVE_READ_OPEN_MS : LIVE_READ_MS)]);
      await compareAgain(slug, found.repoPath);
      // One build by itself at a time on this host. A failed one is shown on the page, and is not news for a ping.
      if (stateOf(slug, settings) === "behind") await inTurn("builds", () => build(slug, true));
      await tell(slug);
      if (await recognize(slug, found.repoPath)) await compareAgain(slug, found.repoPath);
    })().catch((error: unknown) => log(`Preparing ${slug}'s site preview failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => looking.delete(slug));
    looking.set(slug, next);
    return next;
  };

  /** Builds the newest merge's preview in this site's turn. By itself, only when it is still due by then. */
  const build = (slug: string, byItself = false): Promise<ProjectSiteView> => serial(slug, async () => {
    const settings = shown(slug, project(slug));
    if (byItself && (!settings || stateOf(slug, settings) !== "behind")) return full(slug);
    building.add(slug);
    try {
      await makePreview(slug, byItself);
    } finally {
      building.delete(slug);
    }
    return full(slug);
  });

  function view(slug: string): ProjectSiteView {
    const found = project(slug);
    const settings = shown(slug, found);
    const { guess, ownConfig } = guessSite(found.repoPath, slug);
    const live = readSitePublish(opts.stateDir, slug);
    const lab = !!found.repoPath && isLabFolder(found.repoPath);
    const pieces = !lab && labSiteOn(opts.env) && !!found.repoPath && hasPieceManifest(found.repoPath);
    const kept = lab ? null : currentBuild(slug, settings);
    const preview = kept ? previewOf(kept) : null;
    return {
      project: slug, title: found.title, settings, guess, ownConfig, live: live && { sha: live.sha, address: live.address, at: live.at, buildId: live.buildId }, preview,
      counting: countingView(slug, found, siteSettingsFor(opts.stateDir, slug), settings?.address ?? guess.address), sending: sending.has(slug), ...(pieces ? { pieces } : {}), ...(lab ? { lab } : {})
    };
  }

  /** Whether the Project's repository has a remote named origin. */
  async function hasOrigin(repo: string): Promise<boolean> {
    return (await exec("git", ["-C", repo, "remote", "get-url", "origin"], { cwd: repo, env: buildEnv(opts.env), timeoutMs: 10_000 })).ok;
  }

  /** Merged main's commit: GitHub's, fetched now, when the project has a remote; its own main otherwise. */
  async function mergedMain(repo: string, slug: string): Promise<string> {
    const env = buildEnv(opts.env);
    let ref = "refs/heads/main";
    if (await hasOrigin(repo)) {
      const fetched = await exec("git", ["-C", repo, "fetch", "-q", "origin", "main"], { cwd: repo, env, timeoutMs: 120_000 });
      if (!fetched.ok) throw fail("Couldn't fetch merged main from the project's remote, so nothing was built. Check the host's network and GitHub sign-in.");
      ref = "refs/remotes/origin/main";
    }
    const sha = await exec("git", ["-C", repo, "rev-parse", "--verify", `${ref}^{commit}`], { cwd: repo, env, timeoutMs: 10_000 });
    if (!sha.ok || !/^[0-9a-f]{40}$/.test(sha.out)) throw fail("The project has no main branch to build.");
    const when = await exec("git", ["-C", repo, "show", "-s", "--format=%cI", sha.out], { cwd: repo, env, timeoutMs: 10_000 });
    heads.set(slug, { sha: sha.out, at: when.ok ? when.out : now().toISOString(), checkedAt: now().toISOString() });
    return sha.out;
  }

  /** What a build changes against the live version, and whether a visitor would get anything different. */
  async function changesSince(slug: string, repo: string, build: Pick<BuildRecord, "sha" | "hashes" | "ownConfig" | "worker" | "settings">): Promise<{ changes: ProjectSiteChanges; quiet: boolean }> {
    const live = liveOf(slug);
    const record = readSitePublish(opts.stateDir, slug);
    const none = { commits: [], more: 0, added: [], changed: [], removed: [] };
    if (!live || !record) return { changes: { ...none, first: true, added: Object.keys(build.hashes) }, quiet: false };
    if (!live.sha) return { changes: { ...none, first: false, unknown: true }, quiet: false };
    const env = buildEnv(opts.env);
    const range = `${live.sha}..${build.sha}`;
    const log = await exec("git", ["-C", repo, "log", "--format=%h %s", "--max-count=20", range], { cwd: repo, env, timeoutMs: 15_000 });
    const count = await exec("git", ["-C", repo, "rev-list", "--count", range], { cwd: repo, env, timeoutMs: 15_000 });
    if (!log.ok || !count.ok) return { changes: { ...none, first: false, unknown: true }, quiet: false };
    const commits = log.out ? log.out.split("\n").map((line) => line.slice(0, 160)) : [];
    const changes: ProjectSiteChanges = { ...none, first: false, commits, more: Math.max(0, Number(count.out) - commits.length) };
    // The files are known only for a version this host sent.
    if (live.elsewhere) return { changes, quiet: false };
    const before = record.hashes ?? {};
    changes.added = Object.keys(build.hashes).filter((file) => !(file in before));
    changes.changed = Object.keys(build.hashes).filter((file) => file in before && before[file] !== build.hashes[file]);
    changes.removed = Object.keys(before).filter((file) => !(file in build.hashes));
    const settings = JSON.parse(build.settings) as SiteSettings;
    let quiet = !changes.added.length && !changes.changed.length && !changes.removed.length && record.worker === build.worker && record.address === siteAddress(settings.address).href;
    // A site's own Worker can change what visitors get without changing a file of the site.
    if (quiet && build.ownConfig) quiet = (await exec("git", ["-C", repo, "diff", "--quiet", live.sha, build.sha, "--", ".", ...NOT_SERVED], { cwd: repo, env, timeoutMs: 15_000 })).ok;
    return { changes, quiet };
  }

  /** Builds one merged commit in a clean folder: the site's files, before anything of Arcadia's is added. */
  async function produce(slug: string, repo: string, settings: SiteSettings, sha: string, copy: string, draft: ReturnType<typeof draftFor>) {
    // A clean copy: merged main's files only, nothing from the working folder, no history.
    const env = buildEnv(opts.env);
    const archived = await exec("/bin/sh", ["-c", 'git -C "$1" archive --format=tar "$2" | tar -x -f - -C "$3"', "sh", repo, sha, copy], { cwd: copy, env, timeoutMs: 300_000 });
    if (!archived.ok) throw fail(`Couldn't make a clean copy of merged main: ${tail(archived.out)}`);
    if (isLabFolder(copy)) throw fail("Open Your site in the Lab to publish its site.");
    const ownConfig = OWN_CONFIGS.find((name) => existsSync(join(copy, name))) ?? null;
    const base = hasPieceManifest(copy) ? pieceDocument(copy) : null;
    if (draft && (!base || (draft.base !== pieceRevision(base) && pieceRevision(draft.doc) !== pieceRevision(base)))) {
      throw fail("The draft's site settings differ from merged main. Open Your site to check them before you preview.");
    }
    const pieces = draft?.doc ?? base;
    if (draft) writeDoc(copy, draft.doc);
    if (pieces && (settings.out === "." || settings.out === "site" || settings.out.startsWith("site/"))) {
      throw fail("Choose a separate output folder for the built pieces, such as public-site.");
    }
    if (pieces && ownConfig) checkPieceAssets(ownConfig, readFileSync(join(copy, ownConfig), "utf8"), settings.out);
    const outDir = settings.out === "." ? copy : join(copy, settings.out);
    if (settings.build) {
      const built = await exec("/bin/sh", ["-c", settings.build], { cwd: copy, env, timeoutMs: BUILD_MINUTES * 60_000, group: true });
      if (!built.ok) throw fail(`The site's build failed, so there is nothing to preview: ${tail(built.out) || "it gave no reason"}`);
    } else if (pieces) {
      if (existsSync(outDir)) throw fail("The built pieces need an output folder that isn't already in the repository.");
      await buildSitePieces(copy, outDir, PIECE_TEMPLATE);
    }
    if (!existsSync(outDir) || !lstatSync(outDir).isDirectory() || !realpathSync(outDir).startsWith(realpathSync(copy))) throw fail(`The build left no ${settings.out} folder. Check the site's folder in its settings.`);
    if (!existsSync(join(outDir, "index.html"))) throw fail(`${settings.out}/index.html isn't there, so the build isn't a site Publish can check.`);
    const files = siteFiles(outDir, settings);
    // An experiment never reaches customers by itself: while the project's Experiments are on, a build holding them isn't sent.
    const trial = pieces || experimentsOnFor(opts.webState, slug) ? files.find((file) => file.startsWith("experiments/")) : undefined;
    if (trial) throw fail(`The build has ${trial} in it, and experiments never go live by themselves. Change the build or the site's folder so it leaves experiments/ out.`);
    // What this commit's own build looks like, to know it again at the address. A draft's pieces are this host's alone.
    if (!draft) {
      const prints = printsOf(slug);
      prints.delete(sha);
      const ownText = ownConfig ? readText(join(copy, ownConfig)) : null;
      prints.set(sha, { sha, how: howBuilt(settings), files: Object.fromEntries(files.map((file) => [file, sha256(readFileSync(join(outDir, file)))])), worker: workerPaths(ownText), code: workerCode(copy, ownText) });
      keepPrints(slug);
    }
    return { ownConfig, pieces, outDir, files };
  }

  async function makePreview(slug: string, byItself: boolean): Promise<void> {
    const found = project(slug);
    projectRepo(slug);
    const settings = siteSettingsFor(opts.stateDir, slug);
    if (!settings) throw fail("Set the site up first: how it is built, its folder and its address.");
    const choice = choiceOf(found);
    const details = settings.counting ?? {};
    if (!found.repoPath || !existsSync(found.repoPath)) throw fail("The project's checkout isn't on this host, so its site can't be built.");
    const sha = await mergedMain(found.repoPath, slug).catch((error: unknown) => {
      headProblems.set(slug, "Arcadia couldn't fetch the newest merge just now, so it isn't built yet. It keeps trying.");
      throw error;
    });
    headProblems.delete(slug);
    const asked = wanted(slug, shown(slug, found));
    const id = randomBytes(6).toString("hex");
    const dir = join(buildsOf(slug), id);
    const copy = join(dir, "copy");
    // Everything past the fetch is in here, so whatever stops a build is kept as its reason.
    try {
      mkdirSync(copy, { recursive: true, mode: 0o700 });
      const draft = draftFor(slug);
      const { ownConfig, pieces, outDir, files } = await produce(slug, found.repoPath, settings, sha, copy, draft);
      // Cloudflare's tag goes in before the files are fixed, so Publish sends exactly what Preview checked.
      const { tag, refused } = prepareCounting(outDir, files, choice, details, settings.address);
      const hashes = Object.fromEntries(files.map((file) => [file, sha256(readFileSync(join(outDir, file)))]));
      const missing = missingFrom(outDir, settings);
      // Publish confirms this build at the address by finding the first mark in its front page; the second says later which commit is live.
      appendFileSync(join(outDir, "index.html"), versionMarker(id) + commitMarker(sha));
      const worker = settings.worker ?? configName(ownConfig ? readText(join(copy, ownConfig)) : null) ?? slug;
      const pieceWorker = pieces && !ownConfig ? readFileSync(join(PIECE_TEMPLATE, "worker/index.js"), "utf8") : null;
      if (pieceWorker) writeWhole(join(copy, PIECE_WORKER), pieceWorker);
      const settingsShown = JSON.stringify(shown(slug, found));
      const basis = liveKey(slug);
      const { changes, quiet } = await changesSince(slug, found.repoPath, { sha, hashes, ownConfig, worker, settings: settingsShown });
      const record: BuildRecord = {
        id, slug, sha, builtAt: now().toISOString(), settings: settingsShown, ownConfig, worker, files, hashes,
        digest: digestOf(outDir, files, ownConfig ? join(copy, ownConfig) : null), changes, quiet, basis, missing, refused, tag, ...(byItself ? { untold: true } : {}),
        press: missing.length || refused.length ? null : randomBytes(18).toString("base64url"),
        ...(pieces ? { pieces, pieceDraft: draft ? pieceRevision(draft.doc) : null } : {}),
        ...(pieceWorker ? { pieceWorker: sha256(pieceWorker) } : {})
      };
      keep(dir, record);
      // The build before this one is still served, so a page open on it keeps working; only the newest can be published.
      const before = readBuilds(slug).find((other) => other.record.id !== id);
      for (const other of readdirSync(buildsOf(slug))) if (other !== id && other !== before?.record.id) rmSync(join(buildsOf(slug), other), { recursive: true, force: true });
      failures.delete(slug);
      if (before) rmSync(join(before.dir, "copy/node_modules"), { recursive: true, force: true });
      for (const file of read.keys()) if (!existsSync(file)) read.delete(file);
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      const why = error instanceof OperatorError ? error : fail(`Couldn't build the site: ${error instanceof Error ? error.message : String(error)}`);
      const last = failures.get(slug);
      failures.set(slug, { sha, wanted: asked, why: why.message, again: byItself && !(last?.sha === sha && last.wanted === asked) });
      throw why;
    }
  }

  async function publish(slug: string, input: { build: string; press: string }): Promise<ProjectSitePublished> {
    const found = project(slug);
    projectRepo(slug);
    const settings = siteSettingsFor(opts.stateDir, slug);
    const kept = readBuild(slug);
    if (!settings || !kept || kept.record.id !== input.build) throw fail("That preview isn't the latest one; open a fresh preview before publishing.");
    const { record, dir } = kept;
    if (record.settings !== JSON.stringify(shown(slug, found))) throw fail("The site's settings changed after this preview; preview again before publishing.");
    const draft = draftFor(slug);
    if ((record.pieceDraft ?? null) !== (draft ? pieceRevision(draft.doc) : null)) throw fail("The site's pieces changed after this preview; preview again before publishing.");
    if (record.missing.length) throw fail(`Publish is refused: ${record.missing.join("; ")}. Fix the site, merge it and preview again.`);
    if (record.refused?.length) throw fail(`Publish is refused: ${record.refused.join("; ")}. Fix it and preview again.`);
    if (!record.press || !same(record.press, input.press)) throw fail("Publish needs your press on this exact preview. Press Publish on it again.");
    // One press, one attempt: whatever happens next, this press is spent.
    keep(dir, { ...record, press: null });
    const copy = join(dir, "copy");
    const outDir = settings.out === "." ? copy : join(copy, settings.out);
    if (digestOf(outDir, record.files, record.ownConfig ? join(copy, record.ownConfig) : null) !== record.digest || siteFiles(outDir, settings).join("\n") !== record.files.join("\n")) {
      throw fail("The saved preview changed on this host; open a fresh preview before publishing.");
    }
    if (record.pieceWorker && sha256(readFileSync(join(copy, PIECE_WORKER))) !== record.pieceWorker) throw fail("The saved preview changed on this host; open a fresh preview before publishing.");
    const duplicates = builtDuplicateTags(outDir, record.files, settings.address, settings.counting?.skip);
    if (duplicates.length) throw fail(`Publish is refused: ${duplicates.join("; ")}. Fix it and preview again.`);
    const address = siteAddress(settings.address);
    await guardDestination(slug, address, record.worker);
    const live = readSitePublish(opts.stateDir, slug);
    const first = firstSent(opts.stateDir, slug);
    const worker = record.pieceWorker ? labWorker(playKey(slug, address.href), { main: PIECE_WORKER, out: settings.out, site: address.hostname })
      : { assets: { directory: settings.out === "." ? "." : `./${settings.out}` } };
    sending.add(slug);
    try {
      try {
        // One site is sent at a time on this host.
        await inTurn("send", () => sendSite({
          dir: copy, id: record.id, name: record.worker, address,
          published: Boolean(live && live.worker === record.worker),
          // Naming the Worker in the site's settings is the operator saying this Worker is this site's own.
          known: Boolean(settings.worker) || (live?.address === address.href && live.worker === record.worker) || (first?.address === address.href && first.worker === record.worker),
          addressHint: "name the Worker in the site's settings if it is this site's own",
          ...(record.ownConfig ? { config: record.ownConfig } : { worker }),
          onFirst: () => recordFirstSent(opts.stateDir, slug, record.worker, address.href),
          env: opts.env, network: opts.fetch, wrangler: opts.wrangler
        }));
      } catch (error) {
        // A failed send leaves the build: a new press on it may try again. What is live is read afresh.
        seen.delete(slug);
        keep(dir, { ...record, press: randomBytes(18).toString("base64url") });
        throw error;
      }
      const at = now();
      recordSitePublish(opts.stateDir, slug, { sha: record.sha, buildId: record.id, address: address.href, worker: record.worker, at: at.toISOString(), hashes: record.hashes,
        ...(record.pieces ? { pieces: record.pieces, piecePlays: !!record.pieceWorker } : {}) });
      seen.set(slug, { at: at.getTime(), buildId: record.id, same: true, sha: record.sha });
      const said = [`The new version (${shortSha(record.sha)}) answers at ${address.href}.`];
      const changes = record.changes.commits.length ? record.changes.commits.slice(0, 5).join("; ") : record.changes.first ? "First publish from Operator" : null;
      const entry = recordSiteRelease(opts.stateDir, { project: slug, product: found.title, address: address.href, sha: record.sha, buildId: record.id, changes, now: at, pieceRevision: record.pieceDraft ?? undefined });
      said.push(entry ? `Recorded as ${entry.kind === "rollback" ? "a return to" : "release"} ${entry.version} on the Releases page.` : "That version was already the live release, so the record is unchanged.");
      const closed = await opts.afterPublish?.(slug).catch(() => null);
      if (closed && closed.length) said.push(`The waiting deploy step closed by itself (${closed.length === 1 ? "1 step" : `${closed.length} steps`}).`);
      else if (opts.afterPublish) said.push("No waiting deploy step had a site change this version holds yet; one closes once the board reads its pull requests.");
      return { view: await full(slug), said };
    } finally {
      sending.delete(slug);
    }
  }

  const TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm", ".wasm": "application/wasm"
  };

  /**
   * In an opaque origin the browser refuses localStorage, and a site may then leave out what needs it (the arcade's
   * player button). A page of the preview gets one of its own, before its first script, that lasts while it is open.
   */
  const STORAGE = `<script>(() => {
  class PreviewStorage {
    get length() { return Object.keys(this).length; }
    key(i) { return Object.keys(this)[i] ?? null; }
    getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }
    setItem(k, v) { this[k] = String(v); }
    removeItem(k) { delete this[k]; }
    clear() { for (const k of Object.keys(this)) delete this[k]; }
  }
  for (const name of ["localStorage", "sessionStorage"])
    try { window[name]; } catch { Object.defineProperty(window, name, { value: new PreviewStorage(), configurable: true }); }
})();</script>`;
  const withStorage = (html: string) => {
    const start = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
    const at = start ? start.index + start[0].length : 0;
    return html.slice(0, at) + STORAGE + html.slice(at);
  };

  /** Root-relative links in a page or style sheet point into the preview, so the build shows as it will at its address. */
  const rebase = (body: string, base: string, type: string) => type.startsWith("text/html")
    ? body.replace(/(\s(?:href|src|action|poster)\s*=\s*["'])\/(?!\/)/gi, `$1${base}`).replace(/(url\(\s*["']?)\/(?!\/)/gi, `$1${base}`)
    : type.startsWith("text/css") ? body.replace(/(url\(\s*["']?)\/(?!\/)/gi, `$1${base}`) : body;

  async function serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
    if (!pathname.startsWith(SITE_PREVIEW_PREFIX)) return false;
    const send = (status: number, body: Buffer | string, type = "text/plain; charset=utf-8") => {
      res.statusCode = status;
      // An opaque origin: the build's scripts run, but can never call the operator API as the operator.
      res.setHeader("content-security-policy", "sandbox allow-scripts allow-forms allow-popups allow-modals");
      res.setHeader("content-type", type);
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("cache-control", "no-store");
      res.setHeader("referrer-policy", "no-referrer");
      res.end(body);
      return true;
    };
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "A preview only answers GET.");
    if (req.headers.origin && req.headers.origin !== "null") return send(403, "A preview answers only its own pages.");
    let parts: string[];
    try {
      parts = pathname.slice(SITE_PREVIEW_PREFIX.length).split("/").map(decodeURIComponent);
    } catch {
      return send(404, "There's no such page in this preview.");
    }
    const [slug, seg, ...rest] = parts;
    const m = /^([0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(seg ?? "");
    if (!slug || !SLUG.test(slug) || !m || !same(m[2], tokenFor(slug, m[1]))) return send(404, "There's no such preview. Open a fresh one from the project's Site.");
    const kept = readBuild(slug, m[1]);
    if (!kept) return send(404, "This preview was replaced by a newer one. Open it again from the project's Site.");
    const settings = JSON.parse(kept.record.settings) as SiteSettings;
    const outDir = realpathSync(settings.out === "." ? join(kept.dir, "copy") : join(kept.dir, "copy", settings.out));
    const base = `${SITE_PREVIEW_PREFIX}${slug}/${seg}/`;
    if (rest.some((part) => part === ".." || part.startsWith(".")) || (settings.out === "." && OWN_CONFIGS.includes(rest.join("/")))) return send(404, "There's no such page in this preview.");
    try {
      let real = realpathSync(join(outDir, ...rest.filter(Boolean)));
      if (real !== outDir && !real.startsWith(outDir + sep)) return send(404, "There's no such page in this preview.");
      if (statSync(real).isDirectory()) {
        if (!pathname.endsWith("/")) {
          res.setHeader("location", `${pathname}/`);
          return send(308, "");
        }
        real = join(real, "index.html");
      } else if (!existsSync(real) && existsSync(`${real}.html`)) real = `${real}.html`;
      const type = TYPES[extname(real).toLowerCase()] ?? "application/octet-stream";
      const bytes = readFileSync(real);
      // The tag Preview added stays out of the preview itself, so looking at a preview is never counted as a visit.
      const page = (text: string) => text.replace(ADDED_TAG, "<!-- Cloudflare's counting tag: in the published page, left out of the preview -->");
      if (type.startsWith("text/html")) return send(200, withStorage(rebase(page(bytes.toString("utf8")), base, type)), type);
      return send(200, type.startsWith("text/css") ? rebase(bytes.toString("utf8"), base, type) : bytes, type);
    } catch {
      const missing = join(outDir, "404.html");
      return existsSync(missing) ? send(404, withStorage(rebase(readFileSync(missing, "utf8"), base, "text/html")), TYPES[".html"]) : send(404, "There's no such page in this preview.");
    }
  }

  return {
    async open(slug) {
      // Opening the page looks for a newer merge at once; the page reads again for what it found.
      if (watching && now().getTime() - (lookedAt.get(slug) ?? 0) > OPEN_LOOK_MS) void look(slug, true);
      return full(slug);
    },
    waiting: () => (watching ? Object.keys(readSiteSettings(opts.stateDir)).flatMap((slug) => {
      try {
        return waitingFor(slug) ?? [];
      } catch (error) {
        // One site whose records can't be read never hides the others.
        log(`Reading ${slug}'s site failed: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    }) : []),
    look: (slug) => look(slug),
    watch(everyMs) {
      watching = true;
      const all = () => { for (const slug of Object.keys(readSiteSettings(opts.stateDir))) void look(slug); };
      all();
      const timer = setInterval(all, everyMs);
      timer.unref();
      return () => {
        watching = false;
        clearInterval(timer);
      };
    },
    openPieces,
    changePieces: (slug, change) => serial(slug, async () => {
      const repo = pieceRepo(slug);
      const base = pieceDocument(repo);
      const prior = draftFor(slug);
      const current = await openPieces(slug, false);
      if (current.risk) throw fail(current.risk);
      const doc = prior?.doc ?? base;
      const baseRevision = pieceRevision(base);
      const report = changePieces(repo, doc, change);
      if (pieceRevision(doc) === baseRevision) rmSync(draftFile(slug), { force: true });
      else writeWhole(draftFile(slug), JSON.stringify({ base: baseRevision, doc } satisfies PieceDraft));
      return { ...report, view: await openPieces(slug, false) };
    }),
    resetPieces: (slug) => serial(slug, async () => {
      pieceRepo(slug);
      rmSync(draftFile(slug), { force: true });
      return openPieces(slug, false);
    }),
    pieceCover: (slug, piece) => readPieceCover(pieceRepo(slug), piece),
    async save(slug, settings) {
      const found = project(slug);
      projectRepo(slug);
      const input = settings && typeof settings === "object" ? (settings as ProjectSiteSettings) : null;
      const counting = input?.counting as SiteCounting | undefined;
      if (!counting) throw new OperatorError("invalid", "Say whether the site's visits are counted: counted, counted elsewhere, or not counted with a reason.");
      const { choice: picked, where, reason, ...detailsIn } = counting as SiteCounting & { where?: unknown; reason?: unknown };
      const choiceProblem = countingProblem({ choice: picked, ...(picked === "counted-elsewhere" ? { where: typeof where === "string" ? where.trim() : where } : picked === "not-counted" ? { reason: typeof reason === "string" ? reason.trim() : reason } : {}) });
      if (choiceProblem) throw new OperatorError("invalid", choiceProblem);
      const detailProblem = countDetailsProblem(detailsIn);
      if (detailProblem) throw new OperatorError("invalid", detailProblem);
      const { choice, details } = splitCounting(counting);
      const stored = { ...input, counting: details } as SiteSettings;
      const problem = siteSettingsProblem(stored);
      if (problem) throw new OperatorError("invalid", problem);
      let address: URL;
      try {
        address = siteAddress(stored.address.trim());
      } catch (error) {
        throw new OperatorError("invalid", error instanceof Error ? error.message : String(error));
      }
      if (choice.choice === "counted" && !details.hosts?.length) throw new OperatorError("invalid", "A counted site needs its address filter: the hosts whose visits are its own.");
      if (!opts.setCounting) throw new OperatorError("unavailable", "This host can't save a counting choice, so the site's settings weren't saved.");
      return serial(slug, async () => {
        const key = details.key ?? slug;
        // A counted site the daily report can read gets its daily source, so Customers and Releases check it.
        const job = details.config ? jobs().find((one) => one.config === details.config) : undefined;
        const usage = found.usage ?? [];
        const addUsage = choice.choice === "counted" && job && !usage.some((source) => source.kind === "site-analytics")
          ? [...usage, { kind: "site-analytics" as const, report: join(job.out, "latest.json"), site: key }] : undefined;
        saveSiteSettings(opts.stateDir, slug, stored);
        opts.setCounting!(slug, choice, addUsage);
        const said = details.config
          ? syncReportEntry(details.config, { key, counted: choice.choice === "counted", name: found.title, url: address.href, siteTag: details.siteTag, hosts: details.hosts ?? [] })
          : null;
        if (watching) void look(slug);
        const next = await full(slug);
        // What happened to the daily report's config this time (a refusal or removal isn't visible from the config alone).
        return said && said.state !== "absent" ? { ...next, counting: { ...next.counting, report: said } } : next;
      });
    },
    preview: (slug) => build(slug),
    publish: (slug, input) => {
      // Said at once: after that build this preview would be refused anyway.
      if (building.has(slug)) return Promise.reject(new OperatorError("conflict", "A newer version is being built, so nothing was published. Look at it when it's ready, then publish."));
      return serial(slug, () => publish(slug, input));
    },
    serve,
    active: () => pending > 0
  };
}
