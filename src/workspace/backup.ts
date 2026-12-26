import { constants, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, fstatSync, writeSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openReadOnlyDatabase } from "../db/connection.js";

const folders = ["projects", "mission_logs", "artifacts", "skills", "prompts", "reports", "inbox"];
const rootFiles = ["OPERATOR_CONTEXT.md"];
const database = "database/arcadia.sqlite3";
const manifestName = "manifest.json";
interface Entry { path: string; bytes: number; sha256: string }
interface Manifest { format: "arcadia-workspace-v1"; createdAt: string; files: Entry[]; skipped: number }
export type Provider = "google" | "icloud";

function digest(file: string): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(128 * 1024);
    let count: number;
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
    return hash.digest("hex");
  } finally { closeSync(fd); }
}
function within(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}
function permitted(relative: string): boolean {
  const parts = relative.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || /(?:token|secret|credential|password|private.?key|\.pem$|\.key$|\.sqlite|\.db$)/i.test(p))) return false;
  return rootFiles.includes(relative) || (parts.length > 1 && folders.includes(parts[0]));
}
function inspectTree(root: string): { files: string[]; skipped: number } {
  const files: string[] = [];
  let skipped = 0;
  function visit(relative: string) {
    if (!permitted(relative) && !folders.includes(relative)) { skipped++; return; }
    const absolute = path.join(root, relative);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) { skipped++; return; }
    if (stat.isDirectory()) {
      for (const name of readdirSync(absolute).sort()) visit(relative + "/" + name);
    } else if (stat.isFile() && permitted(relative)) files.push(relative);
    else skipped++;
  }
  for (const name of [...folders, ...rootFiles]) if (existsSync(path.join(root, name))) visit(name);
  return { files, skipped };
}

export function providerRoot(provider: Provider, home = os.homedir()): string {
  if (process.platform !== "darwin") throw new Error("Cloud destination validation requires macOS.");
  if (provider === "icloud") return path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs");
  const base = path.join(home, "Library", "CloudStorage");
  const candidates = readdirSync(base).filter((n) => n.startsWith("GoogleDrive-"))
    .map((n) => path.join(base, n, "My Drive")).filter((p) => existsSync(p));
  if (candidates.length !== 1) throw new Error("Expected exactly one Google Drive Desktop My Drive mount.");
  return candidates[0];
}
export function validateDestination(destination: string, root: string): string {
  if (!path.isAbsolute(destination) || !path.isAbsolute(root)) throw new Error("Destination must be absolute.");
  const actual = realpathSync(destination);
  const actualRoot = realpathSync(root);
  if (!lstatSync(actual).isDirectory() || !within(actualRoot, actual)) throw new Error("Destination is outside the expected cloud mount.");
  return actual;
}
function copyRegular(source: string, destination: string) {
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    // Read from the opened descriptor so a replaced final symlink cannot redirect the copy.
    if (!fstatSync(fd).isFile()) throw new Error("Source is not a regular file.");
    mkdirSync(path.dirname(destination), { recursive: true });
    const out = openSync(destination, "wx", 0o600);
    try {
      const buffer = Buffer.allocUnsafe(128 * 1024);
      let count: number;
      while ((count = readSync(fd, buffer)) > 0) {
        let offset = 0;
        while (offset < count) offset += writeSync(out, buffer, offset, count - offset);
      }
    } finally { closeSync(out); }
  } finally { closeSync(fd); }
}
export function previewBackup(workspace: string) {
  const tree = inspectTree(workspace);
  return { format: "arcadia-workspace-v1", files: tree.files.length + 1, skipped: tree.skipped,
    includes: [...folders, ...rootFiles, database], excludes: ["config and credentials", "hidden files and sensitive filenames", "symlinks", "other workspace files and runtime state", "Operator app state and external repositories"] };
}
async function stageSnapshot(workspace: string, stage: string): Promise<Manifest> {
  const tree = inspectTree(workspace);
  mkdirSync(path.join(stage, "database"), { recursive: true });
  const dbDirectory = path.join(workspace, "database");
  const dbFile = path.join(workspace, database);
  if (!lstatSync(dbDirectory).isDirectory() || !lstatSync(dbFile).isFile() ||
      !within(realpathSync(workspace), realpathSync(dbFile)))
    throw new Error("Workspace database must be a regular file inside the workspace without symlinks.");
  const db = openReadOnlyDatabase(workspace);
  try { await db.backup(path.join(stage, database)); } finally { db.close(); }
  // The backup inherits the source journal mode. Make the isolated copy self-contained.
  const stagedDb = new Database(path.join(stage, database), { fileMustExist: true });
  try { stagedDb.pragma("journal_mode = DELETE"); } finally { stagedDb.close(); }
  for (const relative of tree.files) {
    const source = path.join(workspace, relative);
    if (!within(realpathSync(workspace), realpathSync(source))) throw new Error("Source escaped workspace.");
    copyRegular(source, path.join(stage, relative));
  }
  const files = [database, ...tree.files].sort().map((relative) => {
    const file = path.join(stage, relative);
    return { path: relative, bytes: lstatSync(file).size, sha256: digest(file) };
  });
  const manifest: Manifest = { format: "arcadia-workspace-v1", createdAt: new Date().toISOString(), files, skipped: tree.skipped };
  writeFileSync(path.join(stage, manifestName), JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
  verifySnapshot(stage);
  return manifest;
}
export function verifySnapshot(snapshot: string): Manifest {
  if (lstatSync(snapshot).isSymbolicLink()) throw new Error("Snapshot cannot be a symlink.");
  const manifestPath = path.join(snapshot, manifestName);
  if (!lstatSync(manifestPath).isFile() || lstatSync(manifestPath).isSymbolicLink()) throw new Error("Invalid manifest.");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  if (!manifest || manifest.format !== "arcadia-workspace-v1" || !Array.isArray(manifest.files) ||
      typeof manifest.createdAt !== "string" || !Number.isFinite(Date.parse(manifest.createdAt)) ||
      !Number.isSafeInteger(manifest.skipped) || manifest.skipped < 0)
    throw new Error("Invalid snapshot format.");
  const expected = new Set<string>([manifestName]);
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== "string" || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256) || (entry.path !== database && !permitted(entry.path)) || expected.has(entry.path)) throw new Error("Invalid snapshot path.");
    expected.add(entry.path);
  }
  if (!expected.has(database)) throw new Error("Snapshot database is missing.");
  function walk(dir: string, prefix = "") {
    for (const name of readdirSync(dir)) {
      const rel = prefix ? prefix + "/" + name : name;
      const file = path.join(dir, name);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) throw new Error("Snapshot contains a symlink.");
      if (stat.isDirectory()) {
        if (![...expected].some((p) => p.startsWith(rel + "/"))) throw new Error("Unexpected snapshot directory.");
        walk(file, rel);
      } else {
        if (!stat.isFile() || !expected.delete(rel)) throw new Error("Unexpected snapshot file.");
      }
    }
  }
  walk(snapshot);
  // walk consumes the expected set, so validate each entry separately.
  if (expected.size) throw new Error("Snapshot files are missing.");
  for (const entry of manifest.files) {
    const file = path.join(snapshot, entry.path);
    if (lstatSync(file).size !== entry.bytes || digest(file) !== entry.sha256) throw new Error("Snapshot checksum mismatch.");
  }
  const dbPath = path.join(snapshot, database);
  const fd = openSync(dbPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(20);
    if (readSync(fd, header) !== 20 || header.toString("ascii", 0, 16) !== "SQLite format 3\0" || header[18] !== 1 || header[19] !== 1)
      throw new Error("Snapshot database must be a self-contained SQLite file.");
  } finally { closeSync(fd); }
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma("quick_check", { simple: true }) !== "ok") throw new Error("Snapshot database failed integrity check.");
  } finally { db.close(); }
  return manifest;
}

export async function createBackup(workspace: string, destinations: Record<Provider, string>, roots: Record<Provider, string>) {
  const google = validateDestination(destinations.google, roots.google);
  const icloud = validateDestination(destinations.icloud, roots.icloud);
  const source = realpathSync(workspace);
  if (within(google, icloud) || within(icloud, google) || within(source, google) || within(source, icloud) || within(google, source) || within(icloud, source))
    throw new Error("Workspace and destinations must be separate.");
  const scratch = mkdtempSync(path.join(os.tmpdir(), "arcadia-backup-"));
  const stage = path.join(scratch, "snapshot");
  mkdirSync(stage, { mode: 0o700 });
  try {
    const manifest = await stageSnapshot(source, stage);
    const name = "arcadia-" + manifest.createdAt.replace(/[:.]/g, "-") + "-" + randomUUID();
    const receipts: { provider: Provider; localCopy: "verified" | "failed"; path?: string; error?: string }[] = [];
    for (const [provider, destination] of [["google", google], ["icloud", icloud]] as const) {
      const partial = path.join(destination, "." + name + ".partial");
      try {
        mkdirSync(partial, { mode: 0o700 });
        for (const relative of [database, ...manifest.files.map((e) => e.path).filter((p) => p !== database), manifestName]) {
          const target = path.join(partial, relative);
          mkdirSync(path.dirname(target), { recursive: true });
          copyFileSync(path.join(stage, relative), target, constants.COPYFILE_EXCL);
        }
        verifySnapshot(partial);
        const final = path.join(destination, name);
        if (existsSync(final)) throw new Error("Snapshot name already exists.");
        renameSync(partial, final);
        receipts.push({ provider, localCopy: "verified", path: final });
      } catch {
        receipts.push({ provider, localCopy: "failed", error: "Local copy could not be verified. Any partial directory is retained." });
      }
    }
    return { name, receipts, cloudUpload: "unverified" as const };
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

export function restoreSnapshot(snapshot: string, target: string) {
  if (!path.isAbsolute(target) || existsSync(target)) throw new Error("Restore target must be an absolute, nonexistent directory.");
  const manifest = verifySnapshot(snapshot);
  const parent = realpathSync(path.dirname(target));
  if (within(realpathSync(snapshot), parent)) throw new Error("Restore target must be outside the snapshot.");
  mkdirSync(target, { mode: 0o700 });
  for (const entry of manifest.files) copyRegular(path.join(snapshot, entry.path), path.join(target, entry.path));
  writeFileSync(path.join(target, manifestName), JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
  verifySnapshot(target);
  return { restoredTo: target, files: manifest.files.length };
}
