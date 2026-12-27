/**
 * Project backups to Google Drive (docs/project-backups.md).
 *
 * A Project says what to back up in its own repository (`.arcadia/backup.json`);
 * the workspace says where (`backup.googleDrive.folder` in `config/arcadia.json`).
 * A copy goes through the folder Google Drive for desktop already syncs, so
 * Arcadia holds no Google credential and never changes who can open a file.
 *
 * A copy is a new dated folder: nothing here overwrites or deletes an earlier one.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const DECLARATION_FILE = path.join(".arcadia", "backup.json");
export const DECLARATION_FORMAT = "arcadia-project-backup-v1";
export const MANIFEST_FILE = "backup-manifest.json";
const DEFAULT_FOLDER = "Arcadia Backups";
const PARTIAL_PREFIX = ".partial-";

export interface BackupSet { name: string; include: string[] }
export interface BackupFile { path: string; bytes: number; sha256: string }
interface Manifest { format: typeof DECLARATION_FORMAT; project: string; set: string; createdAt: string; files: BackupFile[] }

export interface SetBackup {
  set: string;
  /** `preview` and `unchanged` write nothing; `empty` matched no file. */
  status: "preview" | "copied" | "unchanged" | "empty";
  /** The dated folder: the new one, or for `unchanged` the one that already holds these bytes. */
  folder: string | null;
  files: BackupFile[];
  bytes: number;
  /** Include patterns that matched no file in this checkout. */
  unmatched: string[];
}

export interface SetLinks {
  set: string;
  /** The folder holding every dated copy. Sharing this one folder covers later copies too. */
  setLink: string | null;
  latest: string | null;
  latestLink: string | null;
  files: Array<{ path: string; link: string | null }>;
}

/** Reads the Drive item id Google Drive for desktop puts on a synced file, or null. */
export type ItemIdReader = (file: string) => string | null;

// ---- Where: the Google Drive folder -------------------------------------------------

function cloudStorage(home: string): string {
  return path.join(home, "Library", "CloudStorage");
}

/** Every "My Drive" that Google Drive for desktop has mounted for this user. */
export function googleDriveRoots(home = os.homedir()): string[] {
  const base = cloudStorage(home);
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .filter((name) => name.startsWith("GoogleDrive-"))
    .map((name) => path.join(base, name, "My Drive"))
    .filter((dir) => existsSync(dir));
}

export function within(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** The folder, resolved, when it really is inside a mounted Google Drive; otherwise says what is wrong. */
export function checkDriveFolder(folder: string, home = os.homedir()): string {
  if (!path.isAbsolute(folder)) throw new Error(`The Google Drive folder must be an absolute path, got ${folder}.`);
  if (!existsSync(folder)) throw new Error(`${folder} isn't there. Is Google Drive for desktop running and signed in?`);
  const actual = realpathSync(folder);
  if (!statSync(actual).isDirectory()) throw new Error(`${folder} isn't a folder.`);
  if (!googleDriveRoots(home).some((root) => within(realpathSync(root), actual))) {
    throw new Error(`${folder} isn't inside a Google Drive for desktop folder, so nothing copied there would be backed up.`);
  }
  return actual;
}

/** The folder `arcadia backup configure` uses when none is named: "Arcadia Backups" in the only mounted Drive. */
export function defaultDriveFolder(home = os.homedir()): string {
  const roots = googleDriveRoots(home);
  if (roots.length === 0) throw new Error("No Google Drive found. Install Google Drive for desktop, sign in, then run this again.");
  if (roots.length > 1) throw new Error(`More than one Google Drive is signed in. Name the folder to use:\n${roots.map((root) => `  ${path.join(root, DEFAULT_FOLDER)}`).join("\n")}`);
  return path.join(roots[0], DEFAULT_FOLDER);
}

/** Make the folder if its parent is a mounted Drive folder, and return it resolved. */
export function prepareDriveFolder(folder: string, home = os.homedir()): string {
  if (!existsSync(folder)) {
    checkDriveFolder(path.dirname(folder), home);
    mkdirSync(folder);
  }
  return checkDriveFolder(folder, home);
}

/**
 * The folder `configure` chose, or null. Only the `backup` block is read here, never by the shared
 * workspace loader, so a mistake in it can stop backups and nothing else.
 */
export function readDriveFolder(configFile: string): string | null {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as { backup?: { googleDrive?: { folder?: unknown } } } | null;
  const folder = config?.backup?.googleDrive?.folder;
  if (folder === undefined) return null;
  if (typeof folder !== "string" || !path.isAbsolute(folder)) throw new Error(`backup.googleDrive.folder in ${configFile} must be an absolute path. \`arcadia backup configure\` sets it again.`);
  return folder;
}

/** Record the folder in the workspace configuration, keeping every other setting as it is. */
export function saveDriveFolder(configFile: string, folder: string): void {
  saveBackupConfig(configFile, { googleDrive: { folder } });
}

/** Merge into the `backup` block of the workspace configuration. */
export function saveBackupConfig(configFile: string, change: Record<string, unknown>): void {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>;
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error(`${configFile} isn't a settings file: it must hold a JSON object.`);
  const backup = config.backup && typeof config.backup === "object" && !Array.isArray(config.backup) ? config.backup as Record<string, unknown> : {};
  const next = { ...config, backup: { ...backup, ...change } };
  const temporary = `${configFile}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx", mode: statSync(configFile).mode & 0o777 });
  renameSync(temporary, configFile);
}

// ---- What: the Project's declaration ------------------------------------------------

/** The sets a Project declares, checked. `root` is any checkout of it, a worktree included. */
export function readDeclaration(root: string): BackupSet[] {
  const file = path.join(root, DECLARATION_FILE);
  if (!existsSync(file)) throw new Error(`This Project doesn't say what to back up yet: add ${DECLARATION_FILE} (docs/project-backups.md shows one).`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${DECLARATION_FILE} isn't valid JSON: ${(error as Error).message}`, { cause: error });
  }
  const value = raw as { format?: unknown; sets?: unknown } | null;
  if (!value || value.format !== DECLARATION_FORMAT || !Array.isArray(value.sets) || value.sets.length === 0) {
    throw new Error(`${DECLARATION_FILE} needs "format": "${DECLARATION_FORMAT}" and at least one set.`);
  }
  const seen = new Set<string>();
  return value.sets.map((entry: unknown) => {
    const { name, include } = (entry ?? {}) as { name?: unknown; include?: unknown };
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/.test(name) || name.endsWith(" ")) {
      throw new Error(`${DECLARATION_FILE}: a set name must be letters, digits, spaces, - or _, got ${JSON.stringify(name)}.`);
    }
    if (seen.has(name.toLowerCase())) throw new Error(`${DECLARATION_FILE}: two sets are named "${name}".`);
    seen.add(name.toLowerCase());
    if (!Array.isArray(include) || include.length === 0 || !include.every((p): p is string => typeof p === "string")) {
      throw new Error(`${DECLARATION_FILE}: set "${name}" needs an "include" list of paths.`);
    }
    for (const pattern of include) {
      if (!pattern || path.isAbsolute(pattern) || pattern.includes("\\") || pattern.split("/").some((part) => part === "" || part === "." || part === "..")) {
        throw new Error(`${DECLARATION_FILE}: "${pattern}" must be a path inside the repository.`);
      }
      // Many wildcards in one pattern can make matching take minutes.
      if (pattern.replaceAll("**", "*").split("*").length > 9) throw new Error(`${DECLARATION_FILE}: "${pattern}" has too many wildcards.`);
    }
    return { name, include };
  });
}

/** `*` and `?` stay within one folder; `**` crosses folders. */
function patternToRegExp(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    if (pattern.startsWith("**/", i)) { out += "(?:[^/]+/)*"; i += 2; }
    else if (pattern.startsWith("**", i)) { out += ".*"; i += 1; }
    else if (pattern[i] === "*") out += "[^/]*";
    else if (pattern[i] === "?") out += "[^/]";
    else out += pattern[i].replace(/[.+^${}()|[\]]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

const MEDIA = /\.(?:png|jpe?g|gif|webp|heic|svg|tiff?|psd|ai|mp4|mov|m4v|webm|wav|mp3|m4a|aac|aiff?|flac|ogg|opus|mid|midi|pdf)$/i;
export const SECRET_TEXT = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|"(?:private_key|refresh_token|client_secret)"\s{0,20}:/;
const SECRET_WORDS = /secret|credential|password|(?<!design[-_. ]?)(?<![a-z])tokens?(?![a-z])|service.?account|(?:private|api|store|auth).?keys?(?![a-z])|[-_]key\.[a-z]+$/i;

/** Keys, sign-in files and the like never go to a folder that may be shared, whatever a declaration says. */
function looksSecret(root: string, relative: string): boolean {
  const parts = relative.split("/");
  if (parts.some((part) =>
    /^\.env|\.env(?:\.|$)/i.test(part) || /^\.(?:git|ssh|aws|gnupg|netrc|npmrc|pypirc)$/i.test(part) || /^id_(?:rsa|dsa|ed25519|ecdsa)/i.test(part)
    || /\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision)$/i.test(part))) return true;
  // A picture may well be called "forgot-password.png"; the words only count for other files.
  if (!MEDIA.test(relative) && parts.some((part) => SECRET_WORDS.test(part))) return true;
  return holdsSecretText(path.join(root, relative));
}

/** Read the whole file, media included: a key can sit in an SVG, or far into a long log. */
function holdsSecretText(target: string): boolean {
  const file = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let tail = "";
    for (let count = readSync(file, buffer); count > 0; count = readSync(file, buffer)) {
      const text = tail + buffer.toString("latin1", 0, count);
      if (SECRET_TEXT.test(text)) return true;
      tail = text.slice(-200); // so a match can't hide across two reads
    }
    return false;
  } finally { closeSync(file); }
}

/**
 * Repository-relative files a set names, sorted, and the patterns that matched none. Links are
 * skipped, so nothing outside the checkout is read; so are other checkouts nested inside this one.
 */
export function matchFiles(checkout: string, set: BackupSet): { files: string[]; unmatched: string[] } {
  const root = realpathSync(checkout);
  const found = new Set<string>();
  const unmatched: string[] = [];
  for (const pattern of set.include) {
    const parts = pattern.split("/");
    const firstWild = parts.findIndex((part) => /[*?]/.test(part));
    const fixed = firstWild === -1 ? parts : parts.slice(0, firstWild);
    // A linked folder, or another checkout, on the way to the first wildcard is out of bounds too.
    if (fixed.some((_, i) => {
      const step = path.join(root, ...fixed.slice(0, i + 1));
      return lstatSync(step, { throwIfNoEntry: false })?.isSymbolicLink() || existsSync(path.join(step, ".git"));
    })) { unmatched.push(pattern); continue; }
    let matched = false;
    const matcher = patternToRegExp(pattern);
    const visit = (relative: string): void => {
      const stat = lstatSync(path.join(root, relative), { throwIfNoEntry: false });
      if (stat?.isFile() && matcher.test(relative)) { found.add(relative); matched = true; }
      else if (stat?.isDirectory() && firstWild !== -1) {
        if (relative && existsSync(path.join(root, relative, ".git"))) return;
        for (const name of readdirSync(path.join(root, relative))) {
          if (name !== ".git" && name !== "node_modules") visit(relative ? `${relative}/${name}` : name);
        }
      }
    };
    visit(fixed.join("/"));
    if (!matched) unmatched.push(pattern);
  }
  const files = [...found].sort();
  const secret = files.filter((file) => looksSecret(root, file));
  if (secret.length) throw new Error(`Set "${set.name}" would copy files that look like keys or sign-ins, so nothing was copied: ${secret.join(", ")}. Narrow its include list.`);
  if (found.has(MANIFEST_FILE)) throw new Error(`Set "${set.name}" names ${MANIFEST_FILE}, which Arcadia writes into every copy. Rename that file or leave it out.`);
  return { files, unmatched };
}

// ---- Copying ------------------------------------------------------------------------

/** Stream a file through SHA-256, writing it to `target` as well when one is given. */
function digest(file: string, target?: string): { bytes: number; sha256: string } {
  const source = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(source).isFile()) throw new Error(`${file} isn't a plain file.`);
    const out = target === undefined ? null : openSync(target, "wx", 0o600);
    try {
      const hash = createHash("sha256");
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let bytes = 0;
      for (let count = readSync(source, buffer); count > 0; count = readSync(source, buffer)) {
        const chunk = buffer.subarray(0, count);
        hash.update(chunk);
        for (let offset = 0; out !== null && offset < count;) offset += writeSync(out, chunk, offset, count - offset);
        bytes += count;
      }
      return { bytes, sha256: hash.digest("hex") };
    } finally { if (out !== null) closeSync(out); }
  } finally { closeSync(source); }
}

function readManifest(folder: string): Manifest | null {
  try {
    const manifest = JSON.parse(readFileSync(path.join(folder, MANIFEST_FILE), "utf8")) as Manifest;
    return manifest.format === DECLARATION_FORMAT && typeof manifest.createdAt === "string" && Array.isArray(manifest.files)
      && manifest.files.every((file) => typeof file?.path === "string") ? manifest : null;
  } catch { return null; }
}

/** The newest finished copy of a set: the one whose manifest says it was made last. A date still to come is a mistake, not the newest. */
function latestCopy(setFolder: string, now = new Date()): { folder: string; manifest: Manifest } | null {
  if (!existsSync(setFolder)) return null;
  return readdirSync(setFolder)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => {
      const folder = path.join(setFolder, name);
      if (!lstatSync(folder).isDirectory()) return []; // a link would stand in for bytes that aren't in Drive
      const manifest = readManifest(folder);
      return manifest && Date.parse(manifest.createdAt) <= now.getTime() + 24 * 3600 * 1000 ? [{ folder, manifest }] : [];
    })
    .sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt))
    .at(-1) ?? null;
}

/**
 * The earlier copy still holds exactly these bytes, so it can stand in for a new one. Every file is
 * read (Drive may have to download it): someone with edit access, or a fault, can change one in place.
 */
function intact(folder: string, files: BackupFile[]): boolean {
  return files.every((file) => {
    const copy = path.join(folder, file.path);
    if (lstatSync(copy, { throwIfNoEntry: false })?.size !== file.bytes) return false;
    try { return digest(copy).sha256 === file.sha256; } catch { return false; }
  });
}

/** Where a set's copies live. A link on the way would put them outside Google Drive while reporting them backed up. */
function setFolderOf(driveFolder: string, project: string, set: string): string {
  const folder = path.join(driveFolder, project, set);
  for (const step of [path.dirname(folder), folder]) {
    if (lstatSync(step, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${step} is a link, so copies there may not reach Google Drive. Replace it with a real folder.`);
  }
  return folder;
}

export function localDate(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function pickSets(root: string, only: string | undefined): BackupSet[] {
  const sets = readDeclaration(root);
  if (only === undefined) return sets;
  const picked = sets.filter((set) => set.name.toLowerCase() === only.trim().toLowerCase());
  if (picked.length === 0) throw new Error(`No set named "${only}". ${DECLARATION_FILE} has: ${sets.map((set) => set.name).join(", ")}.`);
  return picked;
}

export interface BackupInput {
  /** The checkout whose files are copied. */
  root: string;
  project: string;
  driveFolder: string;
  set?: string;
  apply?: boolean;
  now?: Date;
}

export function backUpProject(input: BackupInput): SetBackup[] {
  const root = realpathSync(input.root);
  if (within(root, input.driveFolder) || within(input.driveFolder, root)) throw new Error("The Google Drive backup folder and the repository can't be inside each other.");
  // Every set's files are chosen and checked for keys before the first byte is copied.
  const plans = pickSets(input.root, input.set).map((set) => ({ set, ...matchFiles(input.root, set) }));
  return plans.map(({ set, files: paths, unmatched }) => {
    const files = paths.map((relative) => ({ path: relative, ...digest(path.join(input.root, relative)) }));
    const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
    if (files.length === 0) return { set: set.name, status: "empty", folder: null, files, bytes, unmatched };
    const setFolder = setFolderOf(input.driveFolder, input.project, set.name);
    const latest = latestCopy(setFolder, input.now);
    if (latest && JSON.stringify(latest.manifest.files) === JSON.stringify(files) && intact(latest.folder, files)) {
      return { set: set.name, status: "unchanged", folder: latest.folder, files, bytes, unmatched };
    }
    if (!input.apply) return { set: set.name, status: "preview", folder: null, files, bytes, unmatched };
    return { set: set.name, status: "copied", folder: copySet(input, set.name, setFolder, files), files, bytes, unmatched };
  });
}

/** Copy into a hidden folder, read every byte back, and only then give it its dated name. */
function copySet(input: BackupInput, set: string, setFolder: string, files: BackupFile[]): string {
  const now = input.now ?? new Date();
  mkdirSync(setFolder, { recursive: true });
  const partial = path.join(setFolder, `${PARTIAL_PREFIX}${randomUUID()}`);
  mkdirSync(partial);
  try {
    for (const file of files) {
      const target = path.join(partial, file.path);
      mkdirSync(path.dirname(target), { recursive: true });
      if (digest(path.join(input.root, file.path), target).sha256 !== file.sha256) throw new Error(`${file.path} changed while it was being copied. Run the backup again once it's finished.`);
      if (digest(target).sha256 !== file.sha256) throw new Error(`The copy of ${file.path} doesn't match the original.`);
    }
    const manifest: Manifest = { format: DECLARATION_FORMAT, project: input.project, set, createdAt: now.toISOString(), files };
    writeFileSync(path.join(partial, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
    const day = localDate(now);
    let folder = path.join(setFolder, day);
    for (let n = 2; existsSync(folder); n++) folder = path.join(setFolder, `${day} (${n})`);
    renameSync(partial, folder);
    return folder;
  } catch (error) {
    // Only this run's own unfinished folder; a dated copy is never removed.
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}

// ---- Links --------------------------------------------------------------------------

/** Drive for desktop keeps the item id in an extended attribute; a `local-` id means it hasn't reached Drive yet. */
export const readDriveItemId: ItemIdReader = (file) => {
  try {
    const id = execFileSync("/usr/bin/xattr", ["-p", "com.google.drivefs.item-id#S", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[A-Za-z0-9_-]{15,}$/.test(id) && !id.startsWith("local-") ? id : null;
  } catch { return null; }
};

export function driveLinks(input: { root: string; project: string; driveFolder: string; set?: string; readId?: ItemIdReader }): SetLinks[] {
  const readId = input.readId ?? readDriveItemId;
  const link = (kind: "folder" | "file", target: string): string | null => {
    const id = readId(target);
    if (!id) return null;
    return kind === "folder" ? `https://drive.google.com/drive/folders/${id}` : `https://drive.google.com/file/d/${id}/view`;
  };
  return pickSets(input.root, input.set).map((set) => {
    const setFolder = setFolderOf(input.driveFolder, input.project, set.name);
    const latest = latestCopy(setFolder);
    return {
      set: set.name,
      setLink: latest ? link("folder", setFolder) : null,
      latest: latest?.folder ?? null,
      latestLink: latest ? link("folder", latest.folder) : null,
      files: latest ? latest.manifest.files.map((file) => ({ path: file.path, link: link("file", path.join(latest.folder, file.path)) })) : []
    };
  });
}
