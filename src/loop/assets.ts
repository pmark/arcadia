/**
 * Workspace assets: big development files (concept art, screenshots, QA
 * captures, evidence receipts) live in the Arcadia workspace, not in git.
 *
 * The repository keeps only a small manifest, `.arcadia/assets.json`, that
 * names each asset by its repo path with its SHA-256, size and type. The
 * bytes sit in a content-addressed store under the loop's state folder,
 * `<state>/assets/sha256/<ab>/<sha256>`, which the operator app can serve.
 *
 * `asset add` moves files from the checkout into the store, records them and
 * stages the change; it is then committed like any other. `asset get` puts
 * the files back in the checkout (hidden from git through .git/info/exclude),
 * from the store, or from git history when the manifest names the blob it
 * was once committed as, so existing clones lose nothing. Every copy is
 * checked against its SHA-256.
 *
 * Files that ship with the product (the website's own images, app icons)
 * stay in git: only development assets belong here.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ASSET_MANIFEST = ".arcadia/assets.json";

export interface AssetEntry {
  sha256: string;
  bytes: number;
  type: string;
  /** The git blob id it was last committed as, so `asset get` can recover it from history. */
  blob?: string;
}

export interface AssetManifest {
  version: 1;
  assets: Record<string, AssetEntry>;
}

/** Types by extension; anything else is served as a download. */
export const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".txt": "text/plain",
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".zip": "application/zip"
};

export function assetType(file: string): string {
  return ASSET_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

export function assetStoreDir(stateDir: string): string {
  return path.join(stateDir, "assets");
}

export function assetStorePath(stateDir: string, sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`Not a SHA-256: ${sha256}`);
  return path.join(assetStoreDir(stateDir), "sha256", sha256.slice(0, 2), sha256);
}

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function readAssetManifest(repoPath: string): AssetManifest {
  const file = path.join(repoPath, ASSET_MANIFEST);
  if (!existsSync(file)) return { version: 1, assets: {} };
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<AssetManifest>;
  if (parsed.version !== 1 || typeof parsed.assets !== "object" || parsed.assets === null) throw new Error(`${ASSET_MANIFEST} is not a version 1 asset manifest.`);
  return { version: 1, assets: parsed.assets };
}

export function writeAssetManifest(repoPath: string, manifest: AssetManifest): void {
  const sorted = Object.fromEntries(Object.entries(manifest.assets).sort(([a], [b]) => a.localeCompare(b)));
  const file = path.join(repoPath, ASSET_MANIFEST);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, assets: sorted }, null, 2)}\n`);
}

/**
 * A manifest key: a normalized repo-relative path with no way out of the
 * repository. Throws on anything else.
 */
export function assetKey(repoPath: string, file: string): string {
  const absolute = path.resolve(repoPath, file);
  const relative = path.relative(repoPath, absolute);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${file} is not inside ${repoPath}.`);
  const key = relative.split(path.sep).join("/");
  if (key === ".git" || key.startsWith(".git/") || key === ASSET_MANIFEST) throw new Error(`${key} can't be an asset.`);
  return key;
}

function git(repoPath: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: repoPath, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }).trim();
  } catch {
    return null;
  }
}

/** Puts bytes in the store (atomically, once), checking an existing copy first. */
function store(stateDir: string, sha256: string, bytes: Uint8Array): string {
  const target = assetStorePath(stateDir, sha256);
  if (existsSync(target) && sha256Of(readFileSync(target)) === sha256) return target;
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, target);
  return target;
}

/** Keeps restored assets out of git without changing the tracked .gitignore. */
function exclude(repoPath: string, keys: string[]): void {
  if (keys.length === 0) return;
  const common = git(repoPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return;
  const file = path.join(common, "info", "exclude");
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  const have = new Set(existing.split("\n").map((line) => line.trim()));
  const missing = keys.map((key) => `/${key}`).filter((line) => !have.has(line));
  if (missing.length === 0) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const header = have.has("# arcadia workspace assets (arcadia loop asset get)") ? "" : "# arcadia workspace assets (arcadia loop asset get)\n";
  appendFileSync(file, `${existing === "" || existing.endsWith("\n") ? "" : "\n"}${header}${missing.join("\n")}\n`);
}

export interface AddedAsset {
  path: string;
  sha256: string;
  bytes: number;
}

/**
 * Moves files from the checkout into the workspace store and records them in
 * the manifest. The working copies are removed unless `keep` is set (they are
 * then hidden from git); the caller commits the manifest and the deletions.
 */
export function addAssets(stateDir: string, repoPath: string, files: string[], options: { keep?: boolean } = {}): AddedAsset[] {
  const root = realpathSync(repoPath);
  const manifest = readAssetManifest(root);
  const added: AddedAsset[] = [];
  for (const file of files) {
    const key = assetKey(root, path.resolve(file));
    const absolute = path.join(root, key);
    const info = lstatSync(absolute);
    if (!info.isFile()) throw new Error(`${key} is not a plain file.`);
    if (realpathSync(absolute) !== absolute) throw new Error(`${key} goes through a link.`);
    const bytes = readFileSync(absolute);
    const sha256 = sha256Of(bytes);
    store(stateDir, sha256, bytes);
    const blob = git(root, ["rev-parse", `HEAD:${key}`]) ?? undefined;
    manifest.assets[key] = { sha256, bytes: bytes.length, type: assetType(key), ...(blob && /^[0-9a-f]{40,64}$/.test(blob) ? { blob } : {}) };
    added.push({ path: key, sha256, bytes: bytes.length });
  }
  writeAssetManifest(root, manifest);
  const keys = added.map((item) => item.path);
  if (options.keep) exclude(root, keys);
  else for (const key of keys) rmSync(path.join(root, key));
  // Stage the move: the files leave git's index and the manifest enters it.
  if (keys.length > 0 && git(root, ["rm", "-q", "--cached", "--ignore-unmatch", "--", ...keys]) !== null) git(root, ["add", "--", ASSET_MANIFEST]);
  return added;
}

export type AssetState = "present" | "stored" | "history" | "missing";

export interface AssetStatus extends AssetEntry {
  path: string;
  /** present: in the checkout and correct; stored: in the workspace store; history: only in git history; missing: nowhere this machine can reach. */
  state: AssetState;
}

function fromHistory(repoPath: string, entry: AssetEntry): Buffer | null {
  if (!entry.blob) return null;
  try {
    const bytes = execFileSync("git", ["cat-file", "blob", entry.blob], { cwd: repoPath, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
    return sha256Of(bytes) === entry.sha256 ? bytes : null;
  } catch {
    return null;
  }
}

function inStore(stateDir: string, entry: AssetEntry): string | null {
  const file = assetStorePath(stateDir, entry.sha256);
  return existsSync(file) && statSync(file).size === entry.bytes ? file : null;
}

export function listAssets(stateDir: string, repoPath: string): AssetStatus[] {
  const root = realpathSync(repoPath);
  return Object.entries(readAssetManifest(root).assets).map(([key, entry]) => {
    const local = path.join(root, key);
    let state: AssetState;
    if (existsSync(local) && statSync(local).size === entry.bytes && sha256Of(readFileSync(local)) === entry.sha256) state = "present";
    else if (inStore(stateDir, entry)) state = "stored";
    else if (entry.blob && git(root, ["cat-file", "-e", entry.blob]) !== null) state = "history";
    else state = "missing";
    return { path: key, ...entry, state };
  });
}

export interface FetchResult {
  restored: string[];
  /** Filled into the store from git history on the way. */
  stored: string[];
  missing: string[];
}

/**
 * Puts assets back in the checkout (all of them, or the paths given), and
 * fills the store from git history when it lacks them. A working copy that
 * already matches is left alone; one that differs is replaced.
 */
export function fetchAssets(stateDir: string, repoPath: string, only: string[] = [], options: { checkout?: boolean } = {}): FetchResult {
  const root = realpathSync(repoPath);
  const assets = readAssetManifest(root).assets;
  const wanted = only.length > 0 ? only.map((file) => assetKey(root, path.resolve(file))) : Object.keys(assets);
  const result: FetchResult = { restored: [], stored: [], missing: [] };
  for (const key of wanted) {
    const entry = assets[key];
    if (!entry) throw new Error(`${key} is not in ${ASSET_MANIFEST}.`);
    let source = inStore(stateDir, entry);
    if (source && sha256Of(readFileSync(source)) !== entry.sha256) source = null;
    if (!source) {
      const bytes = fromHistory(root, entry);
      if (!bytes) {
        result.missing.push(key);
        continue;
      }
      source = store(stateDir, entry.sha256, bytes);
      result.stored.push(key);
    }
    if (options.checkout === false) continue;
    const local = path.join(root, key);
    if (existsSync(local) && sha256Of(readFileSync(local)) === entry.sha256) continue;
    mkdirSync(path.dirname(local), { recursive: true });
    copyFileSync(source, local);
    result.restored.push(key);
  }
  exclude(root, result.restored);
  return result;
}

/** For the app: the stored file behind a manifest path, or null. Never reads a path the manifest doesn't name. */
export function assetFile(stateDir: string, repoPath: string, key: string): { path: string; type: string; bytes: number } | null {
  let assets: Record<string, AssetEntry>;
  try {
    assets = readAssetManifest(repoPath).assets;
  } catch {
    return null;
  }
  const entry = Object.hasOwn(assets, key) ? assets[key] : undefined;
  if (!entry) return null;
  const file = inStore(stateDir, entry);
  return file ? { path: file, type: assetType(key), bytes: entry.bytes } : null;
}
