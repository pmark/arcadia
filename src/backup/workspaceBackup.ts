/**
 * Backups of the Arcadia workspace itself (docs/workspace-backup.md): its
 * database, the loop's records, artifacts, assets and settings.
 *
 * A copy is a dated folder holding the database and one archive of small files.
 * Big files, which rarely change, are kept once in `large-files/` under their
 * SHA-256 and shared by every copy, so a daily copy adds little. Everything is
 * copied except what `excluded` and `secretName` name, so a new kind of record
 * is backed up without anyone adding it here.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createGunzip, createGzip } from "node:zlib";
import Database from "better-sqlite3";
import { releasePidLock, takePidLock } from "../git/quarantine.js";
import { checkDriveFolder, localDate, readDriveFolder, saveBackupConfig, SECRET_TEXT, within } from "./projectBackup.js";

const FORMAT = "arcadia-workspace-backup-v1";
const MANIFEST = "manifest.json";
const DATABASE = "database/arcadia.sqlite3";
const DATABASE_ARCHIVE = "database.sqlite3.gz";
const FILES_ARCHIVE = "files.tar.gz";
const LARGE = "large-files";
const PARTIAL = ".partial-";
const STATE_DIR = path.join(".arcadia", "workspace-backup");
const HOUR = 60 * 60_000;
/** Bigger files go to `large-files/`, except text: logs grow daily and compress well, so they stay in the archive. */
const LARGE_BYTES = 256 * 1024;
const TEXT = /\.(?:log|jsonl?|md|txt|ya?ml|csv|html|patch|diff)$/i;
const DAILY_COPIES = 7;
const WEEKLY_COPIES = 5;
/** A lock older than this belongs to a run that died with its PID since reused. */
const LOCK_STALE_MS = 6 * HOUR;
/** How often the big files already in a destination are read back in full, not just looked for. */
const RECHECK_MS = 7 * 24 * HOUR;

export interface Destination {
  name: string;
  folder: string;
  /** Why nothing can be copied there now, such as Google Drive not running. */
  problem?: string;
}
interface Entry { path: string; bytes: number; sha256: string; large?: true; mtimeMs?: number; database?: true }
interface Archive { bytes: number; sha256: string }
interface Skipped { path: string; reason: string }
export interface WorkspaceManifest {
  format: typeof FORMAT;
  createdAt: string;
  files: Entry[];
  archives: Record<string, Archive>;
  skipped: Skipped[];
}
export interface WorkspaceBackupState {
  lastAttemptAt?: string;
  /** When each destination last got a good copy, by its name. */
  succeeded?: Record<string, string>;
  /** When each destination's big files were last all read back. */
  checked?: Record<string, string>;
  /** When the daily backup was turned on: what "no copy for two days" counts from before the first one. */
  dailySince?: string;
  /** Why old copies couldn't be removed on the latest daily run. */
  removeError?: string;
  /** Why the latest attempt failed; absent after a success. */
  error?: string;
  /** When the operator was last told that backups stopped. */
  alertedAt?: string;
}
export interface CopyResult {
  destination: string;
  folder: string | null;
  bytesAdded: number;
  /** Old copies removed to save space. */
  removed: string[];
  /** Why there is no copy here. */
  error?: string;
  /** The copy is good, but old ones couldn't be removed. */
  removeError?: string;
}
export interface WorkspaceBackupResult { files: number; bytes: number; skipped: Skipped[]; copies: CopyResult[] }

// ---- What is copied -----------------------------------------------------------------

/** A key or sign-in file, by name. Its words count only where a name ends with them: "token-study.md" is a record. */
function secretName(name: string): boolean {
  return /^\.env|\.env$/i.test(name) || /^\.(?:netrc|npmrc|pypirc)$/i.test(name) || /^id_(?:rsa|dsa|ed25519|ecdsa)/i.test(name)
    || /\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision)$/i.test(name)
    || /(?:^|[-_.])(?:token|secret|credentials?|password|passphrase|nonce|capability)(?:\.(?:json|txt|ya?ml))?$/i.test(name);
}
const TOKEN_TEXT = /sk-ant-[A-Za-z0-9_-]{20}|gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30}|xox[abprs]-[0-9A-Za-z-]{20}|AKIA[0-9A-Z]{16}|[sr]k_live_[0-9A-Za-z]{20}|pdl_live_[0-9A-Za-z_]{20}|AIza[0-9A-Za-z_-]{35}/;

/**
 * The loop's settings file, the one place that can hold phone-push keys beside things worth keeping: an
 * older one holds them, and an ntfy topic works as a password. The copy has those fields emptied.
 */
const PUSH_SETTINGS = "loop/config.json";
/** Leftovers and hand-made copies of it, such as `config.json.bak`, are left out whole. */
const PUSH_SETTINGS_COPY = /^loop\/config\.json./;
/** What to say about it, or null when it held no keys. Unreadable settings are left out: `drop`. */
function emptyPushKeys(file: string): { drop: boolean; reason: string } | null {
  let config: { push?: Record<string, Record<string, unknown> | undefined> } | null;
  try {
    config = JSON.parse(readFileSync(file, "utf8")) as typeof config;
  } catch {
    return { drop: true, reason: "isn't valid JSON, so it can't be checked for phone-push keys" }; // the parser's own message can quote a key
  }
  let found = false;
  for (const [service, field] of [["ntfy", "topic"], ["ntfy", "token"], ["pushover", "user"], ["pushover", "token"]]) {
    const settings = config?.push?.[service];
    if (settings?.[field]) { settings[field] = null; found = true; }
  }
  if (found) writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return found ? { drop: false, reason: "copied without its phone-push keys" } : null;
}

/** A process's lock is tiny; a bigger `.lock` is a package manager's, and a record. */
const LOCK_BYTES = 1024;

/** Files that only mean something to a running process, and what SQLite copies itself: the main database, and the side files of any other. */
function excluded(relative: string, bytes: number): boolean {
  const name = path.posix.basename(relative);
  return relative === DATABASE || /\.(?:sqlite3?|db)-(?:wal|shm|journal)$/.test(name)
    || /\.(?:pid|sock|heartbeat)$|^pid$|^serve\.lock\.json$/.test(name) || (name.endsWith(".lock") && bytes < LOCK_BYTES);
}

interface Listed { path: string; bytes: number; mtimeMs: number }

/** Every file to copy, and what was left out on purpose. Folders that Git or a package manager can rebuild are not listed. */
export function listWorkspace(root: string): { files: Listed[]; skipped: Skipped[] } {
  const files: Listed[] = [];
  const skipped: Skipped[] = [];
  const visit = (folder: string): void => {
    let entries;
    try {
      entries = readdirSync(path.join(root, folder), { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!folder || (code !== "ENOENT" && code !== "EACCES" && code !== "EPERM")) throw error;
      if (code !== "ENOENT") skipped.push({ path: folder, reason: "couldn't be read" }); // else deleted since it was listed
      return;
    }
    // A linked Git worktree has a `.git` file; its commits live in the main repository.
    if (folder && entries.some((entry) => entry.name === ".git" && entry.isFile())) {
      skipped.push({ path: folder, reason: "a Git worktree" });
      return;
    }
    for (const entry of entries) {
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".pnpm-store" || relative === STATE_DIR.split(path.sep).join("/")) continue;
        visit(relative);
      } else if (entry.isSymbolicLink()) skipped.push({ path: relative, reason: "a link" });
      else if (!entry.isFile()) continue;
      else if (secretName(entry.name) || PUSH_SETTINGS_COPY.test(relative)) skipped.push({ path: relative, reason: "looks like a key or sign-in" });
      else {
        const stat = lstatSync(path.join(root, relative), { throwIfNoEntry: false });
        if (stat && !excluded(relative, stat.size)) files.push({ path: relative, bytes: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  };
  visit("");
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, skipped };
}

// ---- Reading and copying ------------------------------------------------------------

function digest(file: string, scan = false): Archive & { secret: boolean } {
  const source = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let bytes = 0;
    let tail = "";
    let secret = false;
    for (let count = readSync(source, buffer); count > 0; count = readSync(source, buffer)) {
      const chunk = buffer.subarray(0, count);
      hash.update(chunk);
      bytes += count;
      if (scan && !secret) {
        const text = tail + chunk.toString("latin1");
        secret = SECRET_TEXT.test(text) || TOKEN_TEXT.test(text);
        tail = text.slice(-200);
      }
    }
    return { bytes, sha256: hash.digest("hex"), secret };
  } finally { closeSync(source); }
}

function largeFile(root: string, sha256: string): string {
  return path.join(root, LARGE, sha256.slice(0, 2), sha256);
}

/** Copy under a temporary name, read it back, and only then give it its name. */
function placeVerified(source: string, target: string, sha256: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const partial = path.join(path.dirname(target), `${PARTIAL}${randomUUID()}`);
  try {
    copyFileSync(source, partial, constants.COPYFILE_EXCL);
    if (digest(partial).sha256 !== sha256) throw new Error(`The copy of ${path.basename(target)} doesn't match the original.`);
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

const execute = promisify(execFile);
async function tar(args: string[]): Promise<void> {
  // COPYFILE_DISABLE stops macOS tar from adding "._" files for extended attributes.
  await execute("tar", args, { env: { ...process.env, COPYFILE_DISABLE: "1" }, maxBuffer: 16 * 1024 * 1024 });
}

/** The database as SQLite sees it now, committed changes in the WAL included, as one file of its own. */
async function copyDatabase(file: string, target: string): Promise<void> {
  mkdirSync(path.dirname(target), { recursive: true });
  const source = new Database(file, { readonly: true, fileMustExist: true });
  try {
    source.pragma("busy_timeout = 15000");
    // All pages in one step. In smaller steps SQLite starts over whenever another process writes, and the
    // running services write all day, so a large database might never finish.
    await source.backup(target, { progress: () => 0x7fffffff });
  } finally { source.close(); }
  const copy = new Database(target, { fileMustExist: true });
  try {
    copy.pragma("journal_mode = DELETE");
    checkDatabase(copy);
  } finally { copy.close(); }
}

function isDatabase(file: string): boolean {
  if (!/\.(?:sqlite3?|db)$/.test(file)) return false;
  const source = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(16);
    return readSync(source, header) === 16 && header.toString("latin1") === "SQLite format 3\0";
  } finally { closeSync(source); }
}

function checkDatabase(db: Database.Database): void {
  if (db.pragma("quick_check", { simple: true }) !== "ok") throw new Error("The copy of the database failed SQLite's integrity check.");
}

interface Staged { manifest: WorkspaceManifest; work: string }

/** Gather one consistent copy on this disk. `known` holds big files that a destination already has. */
async function stage(workspace: string, work: string, now: Date, known: Map<string, Entry>): Promise<Staged> {
  const { files: listed, skipped } = listWorkspace(workspace);
  const small = path.join(work, "small");
  mkdirSync(small, { recursive: true });
  const files: Entry[] = [];
  for (const file of listed) {
    const large = file.bytes >= LARGE_BYTES && !TEXT.test(file.path);
    const original = path.join(workspace, file.path);
    const before = known.get(file.path);
    // Not for a database: its newest changes can be in its WAL, which leaves its own time and size as they were.
    if (large && !before?.database && before?.bytes === file.bytes && before.mtimeMs === file.mtimeMs) { files.push(before); continue; }
    let database = false;
    const held = path.join(large ? work : small, large ? "incoming" : file.path);
    try {
      mkdirSync(path.dirname(held), { recursive: true });
      database = isDatabase(original);
      // A clone on APFS, so it costs no space; what is hashed is what is stored, even if the original changes meanwhile.
      if (database) await copyDatabase(original, held);
      else copyFileSync(original, held, constants.COPYFILE_FICLONE);
    } catch (error) {
      rmSync(held, { force: true });
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") continue; // deleted since it was listed
      if (!database && code !== "EACCES" && code !== "EPERM") throw error;
      skipped.push({ path: file.path, reason: database ? "SQLite couldn't copy this database" : "couldn't be read" });
      continue;
    }
    const keys = file.path === PUSH_SETTINGS ? emptyPushKeys(held) : null;
    if (keys) skipped.push({ path: file.path, reason: keys.reason });
    if (keys?.drop) { rmSync(held); continue; }
    if (!large) utimesSync(held, new Date(), new Date(file.mtimeMs)); // the archive keeps it, and some records are read by age
    const { bytes, sha256, secret } = digest(held, true);
    if (secret) {
      rmSync(held, { force: true });
      skipped.push({ path: file.path, reason: "holds text that looks like a key" });
      continue;
    }
    if (large) {
      const target = largeFile(work, sha256);
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(held, target);
    }
    files.push({ path: file.path, bytes, sha256, ...(large ? { large: true as const, mtimeMs: file.mtimeMs } : {}), ...(database ? { database: true as const } : {}) });
  }

  const database = path.join(work, "database.sqlite3");
  await copyDatabase(path.join(workspace, DATABASE), database);
  const copied = digest(database);
  files.push({ path: DATABASE, bytes: copied.bytes, sha256: copied.sha256 });
  await pipeline(createReadStream(database), createGzip(), createWriteStream(path.join(work, DATABASE_ARCHIVE), { flags: "wx" }));
  rmSync(database);
  await tar(["-czf", path.join(work, FILES_ARCHIVE), "-C", small, "."]);

  const archives = Object.fromEntries([DATABASE_ARCHIVE, FILES_ARCHIVE].map((name) => {
    const { bytes, sha256 } = digest(path.join(work, name));
    return [name, { bytes, sha256 }];
  }));
  rmSync(small, { recursive: true, force: true });
  const manifest: WorkspaceManifest = { format: FORMAT, createdAt: now.toISOString(), files, archives, skipped };
  // Prove the archives open and hold every file before any copy counts as a backup.
  const proof = path.join(work, "proof");
  await unpack(manifest, work, proof);
  checkFiles(manifest.files.filter((file) => !file.large), proof);
  rmSync(proof, { recursive: true, force: true });
  return { manifest, work };
}

async function unpack(manifest: WorkspaceManifest, from: string, target: string): Promise<void> {
  mkdirSync(path.join(target, "database"), { recursive: true });
  await tar(["-xzf", path.join(from, FILES_ARCHIVE), "-C", target]);
  await pipeline(createReadStream(path.join(from, DATABASE_ARCHIVE)), createGunzip(), createWriteStream(path.join(target, DATABASE), { flags: "wx", mode: 0o600 }));
}

/** Every file, so one damaged file is named without hiding another. */
function checkFiles(files: Entry[], root: string): void {
  const bad = files.filter((file) => {
    const target = path.join(root, file.path);
    return !lstatSync(target, { throwIfNoEntry: false })?.isFile() || digest(target).sha256 !== file.sha256;
  });
  if (bad.length) throw new Error(`${bad.length} of ${files.length} files are missing from the backup or don't match it: ${bad.slice(0, 20).map((file) => file.path).join(", ")}${bad.length > 20 ? ", ..." : ""}.`);
}

// ---- Copies in a destination --------------------------------------------------------

/** A folder of its own beside the Projects' folders; a Project's folder is its slug, which holds no spaces. */
export function backupHome(destination: string, workspace: string): string {
  return path.join(destination, `Arcadia workspace ${path.basename(workspace)}`);
}

function readManifest(folder: string): WorkspaceManifest | null {
  try {
    const manifest = JSON.parse(readFileSync(path.join(folder, MANIFEST), "utf8")) as WorkspaceManifest;
    const safe = (file: Entry) => typeof file?.path === "string" && !path.isAbsolute(file.path) && file.path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
      && /^[a-f0-9]{64}$/.test(file.sha256);
    return manifest.format === FORMAT && Number.isFinite(Date.parse(manifest.createdAt)) && Array.isArray(manifest.files) && manifest.files.every(safe)
      && [DATABASE_ARCHIVE, FILES_ARCHIVE].every((name) => typeof manifest.archives?.[name]?.sha256 === "string") ? manifest : null;
  } catch { return null; }
}

interface Copy { folder: string; manifest: WorkspaceManifest }

/** Finished copies, newest first. `unreadable` names dated folders whose manifest can't be read now. */
function copiesIn(home: string): { copies: Copy[]; unreadable: string[] } {
  const copies: Copy[] = [];
  const unreadable: string[] = [];
  for (const entry of existsSync(home) ? readdirSync(home, { withFileTypes: true }) : []) {
    if (!entry.isDirectory() || entry.name === LARGE || entry.name.startsWith(".")) continue;
    const manifest = readManifest(path.join(home, entry.name));
    if (manifest) copies.push({ folder: path.join(home, entry.name), manifest });
    else unreadable.push(entry.name);
  }
  copies.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
  return { copies, unreadable };
}

/** The copies to keep: the newest 7, and the newest of each of the latest 5 weeks. */
export function copiesToKeep(createdAt: string[]): Set<string> {
  const newest = [...createdAt].sort().reverse();
  const keep = new Set(newest.slice(0, DAILY_COPIES));
  const weeks = new Set<number>();
  for (const at of newest) {
    const week = Math.floor((Date.parse(at) / (24 * HOUR) + 3) / 7); // weeks start on Monday
    if (weeks.has(week) || weeks.size === WEEKLY_COPIES) continue;
    weeks.add(week);
    keep.add(at);
  }
  return keep;
}

/** Remove copies past their keep-by, then big files no remaining copy uses. Leaves everything if any copy can't be read. */
function prune(home: string): string[] {
  const { copies, unreadable } = copiesIn(home);
  if (unreadable.length) throw new Error(`Nothing was removed, because these folders don't hold a readable copy: ${unreadable.join(", ")}. If Google Drive or iCloud is still syncing, wait; if one stays broken, delete it.`);
  const keep = copiesToKeep(copies.map((copy) => copy.manifest.createdAt));
  const old = copies.filter((copy) => !keep.has(copy.manifest.createdAt));
  if (!old.length) return [];
  for (const copy of old) {
    // Renamed first, so a run stopped here leaves a partial folder that the next one clears, not a broken copy.
    const going = path.join(home, `${PARTIAL}${randomUUID()}`);
    renameSync(copy.folder, going);
    rmSync(going, { recursive: true });
  }
  const used = new Set(copies.filter((copy) => !old.includes(copy)).flatMap((copy) => copy.manifest.files.filter((file) => file.large).map((file) => file.sha256)));
  for (const prefix of existsSync(path.join(home, LARGE)) ? readdirSync(path.join(home, LARGE)) : []) {
    if (!/^[a-f0-9]{2}$/.test(prefix)) continue;
    for (const name of readdirSync(path.join(home, LARGE, prefix))) {
      if (/^[a-f0-9]{64}$/.test(name) && !used.has(name)) rmSync(path.join(home, LARGE, prefix, name));
    }
  }
  return old.map((copy) => path.basename(copy.folder));
}

function clearPartials(folder: string): void {
  for (const name of readdirSync(folder)) if (name.startsWith(PARTIAL)) rmSync(path.join(folder, name), { recursive: true, force: true });
}

/** `recheck` reads every big file already here, so one that was damaged is replaced while the original still exists. */
function copyTo(destination: Destination, workspace: string, staged: Staged, recheck: boolean): { folder: string; bytesAdded: number } {
  const home = backupHome(destination.folder, workspace);
  mkdirSync(home, { recursive: true });
  // Left by a run that was killed; the lock means no other run is using them.
  clearPartials(home);
  for (const prefix of existsSync(path.join(home, LARGE)) ? readdirSync(path.join(home, LARGE), { withFileTypes: true }) : []) {
    if (prefix.isDirectory()) clearPartials(path.join(home, LARGE, prefix.name));
  }
  writeFileSync(path.join(home, "README.txt"), README);
  let bytesAdded = 0;
  for (const file of staged.manifest.files.filter((entry) => entry.large)) {
    const target = largeFile(home, file.sha256);
    if (lstatSync(target, { throwIfNoEntry: false })?.size === file.bytes && (!recheck || digest(target).sha256 === file.sha256)) continue;
    // Known to another destination but missing here: read the original again.
    const held = largeFile(staged.work, file.sha256);
    placeVerified(existsSync(held) ? held : path.join(workspace, file.path), target, file.sha256);
    bytesAdded += file.bytes;
  }
  const partial = path.join(home, `${PARTIAL}${randomUUID()}`);
  mkdirSync(partial);
  for (const [name, archive] of Object.entries(staged.manifest.archives)) {
    placeVerified(path.join(staged.work, name), path.join(partial, name), archive.sha256);
    bytesAdded += archive.bytes;
  }
  writeFileSync(path.join(partial, MANIFEST), JSON.stringify(staged.manifest), { flag: "wx" });
  const day = localDate(new Date(staged.manifest.createdAt));
  let folder = path.join(home, day);
  for (let n = 2; existsSync(folder); n++) folder = path.join(home, `${day} (${n})`);
  renameSync(partial, folder);
  return { folder, bytesAdded };
}

const README = `Backups of an Arcadia workspace. Don't rename or edit anything in this folder.

Each dated folder is one copy. To get it back with Arcadia installed:

  arcadia backup restore "<dated folder>" "<new folder>"

Without Arcadia: unpack files.tar.gz, then unpack database.sqlite3.gz as
database/arcadia.sqlite3 beside those files. manifest.json lists every file. One
marked "large" is large-files/<first 2 characters of its sha256>/<sha256>.

Files that look like keys or sign-ins were left out; manifest.json lists them
under "skipped". Keep this folder private all the same.
`;

// ---- Settings -----------------------------------------------------------------------

export interface WorkspaceBackupConfig { googleDriveFolder: string | null; icloudFolder: string | null; daily: boolean }

export function readWorkspaceBackupConfig(configFile: string): WorkspaceBackupConfig {
  const { backup } = JSON.parse(readFileSync(configFile, "utf8")) as { backup?: { icloud?: { folder?: unknown }; workspace?: { daily?: unknown } } };
  const icloud = backup?.icloud?.folder;
  if (icloud !== undefined && (typeof icloud !== "string" || !path.isAbsolute(icloud))) throw new Error(`backup.icloud.folder in ${configFile} must be an absolute path. \`arcadia backup configure --icloud\` sets it again.`);
  return { googleDriveFolder: readDriveFolder(configFile), icloudFolder: icloud ?? null, daily: backup?.workspace?.daily === true };
}

export function saveWorkspaceBackupConfig(configFile: string, change: { icloudFolder?: string; daily?: boolean }): void {
  saveBackupConfig(configFile, {
    ...(change.icloudFolder === undefined ? {} : { icloud: { folder: change.icloudFolder } }),
    ...(change.daily === undefined ? {} : { workspace: { daily: change.daily } })
  });
}

function iCloudRoot(home: string): string {
  return path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs");
}

function checkICloudFolder(folder: string, home: string): string {
  const root = iCloudRoot(home);
  if (!existsSync(root)) throw new Error("No iCloud Drive found. Turn on iCloud Drive in System Settings, then run this again.");
  if (!existsSync(folder)) throw new Error(`${folder} isn't there.`);
  const actual = realpathSync(folder);
  if (!statSync(actual).isDirectory() || !within(realpathSync(root), actual)) throw new Error(`${folder} isn't a folder in iCloud Drive, so nothing copied there would be backed up.`);
  return actual;
}

/** Make the folder if its parent is in iCloud Drive (default: "Arcadia Backups"), and return it resolved. */
export function prepareICloudFolder(folder: string | undefined, home = os.homedir()): string {
  const chosen = folder ?? path.join(iCloudRoot(home), "Arcadia Backups");
  if (!existsSync(chosen)) {
    checkICloudFolder(path.dirname(chosen), home);
    mkdirSync(chosen);
  }
  return checkICloudFolder(chosen, home);
}

/** The configured places. One that isn't really inside its synced folder now carries the `problem`, so the other still gets its copy. */
export function workspaceDestinations(configFile: string, home = os.homedir()): Destination[] {
  const { googleDriveFolder, icloudFolder } = readWorkspaceBackupConfig(configFile);
  const checked = (name: string, folder: string, check: (folder: string, home: string) => string): Destination => {
    try { return { name, folder: check(folder, home) }; } catch (error) { return { name, folder, problem: (error as Error).message }; }
  };
  return [
    ...(googleDriveFolder ? [checked("Google Drive", googleDriveFolder, checkDriveFolder)] : []),
    ...(icloudFolder ? [checked("iCloud Drive", icloudFolder, checkICloudFolder)] : [])
  ];
}

// ---- Running, state and schedule ----------------------------------------------------

const stateFile = (workspace: string) => path.join(workspace, STATE_DIR, "state.json");

export function readBackupState(workspace: string): WorkspaceBackupState {
  try { return JSON.parse(readFileSync(stateFile(workspace), "utf8")) as WorkspaceBackupState; } catch { return {}; }
}
export function writeBackupState(workspace: string, state: WorkspaceBackupState): void {
  const file = stateFile(workspace);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temporary, file);
}

/** Due a day after a destination's last good copy (an hour early, so the time of day doesn't drift later), and an hour after a failure. */
export function backupDue(state: WorkspaceBackupState, destination: string, now: Date): boolean {
  const since = (at: string | undefined) => {
    const age = at ? now.getTime() - Date.parse(at) : Number.POSITIVE_INFINITY;
    return age >= 0 ? age : Number.POSITIVE_INFINITY; // a time still to come is a clock mistake
  };
  return since(state.succeeded?.[destination]) >= 23 * HOUR && since(state.lastAttemptAt) >= HOUR;
}

/** With the daily backup on, how long without a good copy before the operator is told. */
export const BACKUP_STOPPED_AFTER_MS = 48 * HOUR;

/** The destinations with no good copy for two days, as one sentence, or null while all is well or the daily backup is off. */
export function backupStopped(workspace: string, config: WorkspaceBackupConfig, now: Date): string | null {
  if (!config.daily) return null;
  const state = readBackupState(workspace);
  const names = [...(config.googleDriveFolder ? ["Google Drive"] : []), ...(config.icloudFolder ? ["iCloud Drive"] : [])];
  // With no good copy ever, a failed try is enough to say so.
  if (!names.length) return "The daily workspace backup is on but has nowhere to go. Run: arcadia backup configure";
  const late = names.filter((name) => {
    const at = state.succeeded?.[name];
    if (!at && state.error) return true;
    const since = at ?? state.dailySince;
    return !since || now.getTime() - Date.parse(since) >= BACKUP_STOPPED_AFTER_MS;
  });
  if (!late.length) return null;
  const last = late.map((name) => state.succeeded?.[name]).filter((at) => at !== undefined).sort()[0];
  const since = last ? `since ${new Date(last).toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : "yet";
  return `Your Arcadia workspace hasn't been backed up to ${late.join(" or ")} ${since}.${state.error ? ` The last try said: ${state.error}` : ""}`;
}

export interface BackupHealth { name: string; level: "good" | "warning"; message: string }

/** The Health page's line for the workspace backup. */
export function backupHealth(workspace: string, configFile: string, now: Date): BackupHealth {
  const name = "Arcadia workspace backup";
  try {
    const config = readWorkspaceBackupConfig(configFile);
    const state = readBackupState(workspace);
    const last = Object.values(state.succeeded ?? {}).sort()[0];
    const when = last ? `Last good copy: ${new Date(last).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.` : "No copy has been made yet.";
    if (!config.daily) return { name, level: "warning", message: `The daily backup is off. ${when} Turn it on with: arcadia backup daily on` };
    const stopped = backupStopped(workspace, config, now);
    if (stopped) return { name, level: "warning", message: stopped };
    if (!last) return { name, level: "warning", message: "The daily backup is on. No copy has been made yet; the first is tried within the hour." };
    if (state.removeError) return { name, level: "warning", message: `Backed up daily. ${when} Old copies are piling up. ${state.removeError}` };
    return { name, level: "good", message: `Backed up daily. ${when}` };
  } catch (error) {
    return { name, level: "warning", message: `The backup settings can't be read. ${(error as Error).message}` };
  }
}

export interface WorkspaceBackupInput { workspace: string; destinations: Destination[]; prune?: boolean; now?: Date }

/** Make one copy in every destination. One that fails is reported without stopping the others. Null when another run holds the lock. */
export async function backUpWorkspace(input: WorkspaceBackupInput): Promise<WorkspaceBackupResult | null> {
  const workspace = realpathSync(input.workspace);
  if (!input.destinations.length) throw new Error("Backups have nowhere to go yet: run `arcadia backup configure` once to choose the Google Drive folder.");
  for (const { folder } of input.destinations) {
    if (within(workspace, folder) || within(folder, workspace)) throw new Error("The backup folder and the workspace can't be inside each other.");
  }
  const now = input.now ?? new Date();
  const lock = path.join(workspace, STATE_DIR, "run.lock");
  if (!takePidLock(lock, LOCK_STALE_MS)) return null;
  const work = path.join(workspace, STATE_DIR, "work");
  try {
    // The earlier error goes: if this run is killed, whoever started it records that instead.
    writeBackupState(workspace, { ...readBackupState(workspace), lastAttemptAt: now.toISOString(), error: undefined });
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true, mode: 0o700 });
    const known = new Map<string, Entry>();
    const ready = input.destinations.filter((destination) => !destination.problem);
    if (!ready.length) throw new Error(input.destinations.map((destination) => `${destination.name}: ${destination.problem}`).join(" "));
    for (const { folder } of ready) {
      const home = backupHome(folder, workspace);
      for (const file of copiesIn(home).copies[0]?.manifest.files ?? []) {
        if (file.large && lstatSync(largeFile(home, file.sha256), { throwIfNoEntry: false })?.size === file.bytes) known.set(file.path, file);
      }
    }
    const staged = await stage(workspace, work, now, known);
    const { checked } = readBackupState(workspace);
    const recheck = (name: string) => !checked?.[name] || now.getTime() - Date.parse(checked[name]) >= RECHECK_MS;
    const copies = input.destinations.map((destination): CopyResult => {
      let result: CopyResult;
      try {
        if (destination.problem) throw new Error(destination.problem);
        result = { destination: destination.name, ...copyTo(destination, workspace, staged, recheck(destination.name)), removed: [] };
      } catch (error) {
        return { destination: destination.name, folder: null, bytesAdded: 0, removed: [], error: (error as Error).message };
      }
      if (input.prune) {
        try { result.removed = prune(backupHome(destination.folder, workspace)); } catch (error) { result.removeError = (error as Error).message; }
      }
      return result;
    });
    const { error: _error, removeError: earlierRemoveError, alertedAt, ...state } = readBackupState(workspace);
    // Only a daily run removes copies, so only a daily run can say that it works again.
    const removeError = input.prune ? copies.map((copy) => copy.removeError).filter(Boolean).join(" ") : earlierRemoveError;
    const good = copies.filter((copy) => !copy.error).map((copy) => copy.destination);
    const failed = copies.filter((copy) => copy.error);
    writeBackupState(workspace, {
      ...state,
      succeeded: { ...state.succeeded, ...Object.fromEntries(good.map((name) => [name, now.toISOString()])) },
      checked: { ...checked, ...Object.fromEntries(good.filter(recheck).map((name) => [name, now.toISOString()])) },
      ...(removeError ? { removeError } : {}),
      ...(failed.length ? { alertedAt, error: failed.map((copy) => `${copy.destination}: ${copy.error}`).join(" ") } : {})
    });
    const { files, skipped } = staged.manifest;
    return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0), skipped, copies };
  } catch (error) {
    recordFailure(workspace, (error as Error).message);
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
    releasePidLock(lock);
  }
}

export function recordFailure(workspace: string, error: string, now = new Date()): void {
  writeBackupState(workspace, { lastAttemptAt: now.toISOString(), ...readBackupState(workspace), error });
}

// ---- Getting a copy back ------------------------------------------------------------

/** Rebuild a copy in a new folder and check every file against its manifest. */
export async function restoreWorkspace(snapshot: string, target: string): Promise<{ files: number; createdAt: string; skipped: Skipped[] }> {
  const folder = realpathSync(snapshot);
  const manifest = readManifest(folder);
  if (!manifest) throw new Error(`${snapshot} isn't a workspace backup: name one of its dated folders.`);
  if (existsSync(target)) throw new Error(`${target} already exists. Name a new folder.`);
  const home = path.dirname(folder);
  if (within(home, path.join(realpathSync(path.dirname(target)), path.basename(target)))) throw new Error("Restore outside the backup folder.");
  mkdirSync(target, { mode: 0o700 });
  await unpack(manifest, folder, target);
  for (const file of manifest.files.filter((entry) => entry.large)) {
    const to = path.join(target, file.path);
    mkdirSync(path.dirname(to), { recursive: true });
    try { copyFileSync(largeFile(home, file.sha256), to, constants.COPYFILE_EXCL); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      continue; // checkFiles names it, after the rest is restored
    }
    if (file.mtimeMs !== undefined) utimesSync(to, new Date(), new Date(file.mtimeMs));
  }
  checkFiles(manifest.files, target);
  const db = new Database(path.join(target, DATABASE), { readonly: true, fileMustExist: true });
  try { checkDatabase(db); } finally { db.close(); }
  return { files: manifest.files.length, createdAt: manifest.createdAt, skipped: manifest.skipped };
}

/** What a run would copy, without reading file contents or writing anything. */
export function previewWorkspace(workspace: string): { files: number; bytes: number; skipped: Skipped[]; largest: Array<{ path: string; bytes: number }> } {
  const root = realpathSync(workspace);
  const { files, skipped } = listWorkspace(root);
  const all = [...files, { path: DATABASE, bytes: statSync(path.join(root, DATABASE)).size }];
  const folders = new Map<string, number>();
  for (const file of all) {
    const top = file.path.includes("/") ? file.path.split("/")[0] : "(top folder)";
    folders.set(top, (folders.get(top) ?? 0) + file.bytes);
  }
  const largest = [...folders].map(([name, bytes]) => ({ path: name, bytes })).sort((a, b) => b.bytes - a.bytes);
  return { files: all.length, bytes: all.reduce((sum, file) => sum + file.bytes, 0), skipped, largest };
}
