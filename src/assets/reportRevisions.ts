/**
 * Draft reports: a permitted local Markdown report (a draft Design, a draft
 * Plan, an investigation write-up) kept as project-scoped, content-verified
 * revisions in the workspace asset store, so it outlives the worktree that
 * wrote it. Nothing here commits, pushes or publishes: the store is the
 * operator's workspace, and the app's asset route never serves Markdown.
 *
 * Layout, beside the Project's other workspace assets (docs/assets.md):
 *
 *   <workspace>/assets/<project>/drafts/<name>/ledger.jsonl
 *   <workspace>/assets/<project>/drafts/<name>/<sha256>.md
 *
 * The ledger is append-only. Delivering writes a "pending" line, then the
 * bytes (to a .part file, fsynced and renamed), reads them back, and only when
 * their SHA-256 matches writes the "available" line that makes the revision
 * real. An upload cut off between the two stays pending; delivering again
 * completes it. The same bytes delivered twice are one revision. Different
 * bytes are a correction: a new revision that supersedes the last, with every
 * earlier one kept and still openable.
 *
 * A report's state is said only from evidence:
 *   local     the file is in a checkout and was never delivered
 *   pending   a delivery began and its bytes aren't verified yet
 *   available the latest revision's bytes are in the store and match their hash
 *   stale     the latest revision verifies, but the local file has changed since
 *   missing   the ledger names a revision whose bytes are gone or don't match
 * Only "available" (and "stale", for the delivered revision) means another
 * checkout or a worker can open it, and then only through the store, never a path.
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeSync
} from "node:fs";
import path from "node:path";
import { withFileLock } from "../loop/store.js";
import { assetsRoot, projectSlugFrom, safeProjectSlug } from "./workspaceAssets.js";

export const DRAFTS_FOLDER = "drafts";
export const REPORT_LEDGER = "ledger.jsonl";
export const MAX_REPORT_BYTES = 1024 * 1024;
/** The Docs view's path for a draft report: report:<name>, never a file path. */
export const REPORT_DOC_PREFIX = "report:";

const NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const SHA = /^[0-9a-f]{64}$/;
/** Never delivered, whatever the repository's own policy says. */
const ALWAYS_DENIED = [".git/", "node_modules/", ".env", ".env.*"];

export type ReportState = "local" | "pending" | "available" | "stale" | "missing";

export interface ReportRevision {
  /** 1, 2, 3… in delivery order. */
  number: number;
  /** The SHA-256 of the bytes, hex: the revision's identity. */
  sha256: string;
  bytes: number;
  /** The repo-relative path it was delivered from, for the record only; never read again. */
  source: string;
  deliveredAt: string;
  /** The revision this one corrected, if any. */
  supersedes: number | null;
}

type LedgerLine =
  | { event: "pending"; sha256: string; bytes: number; source: string; at: string }
  | { event: "available"; number: number; sha256: string; bytes: number; source: string; at: string; supersedes: number | null };

export interface ReportSummary {
  project: string;
  name: string;
  title: string;
  state: ReportState;
  /** The latest available revision, or null when none has been. */
  latest: ReportRevision | null;
  revisions: number;
  /** Why the state is what it is, in one plain line. */
  reason: string;
}

export interface OpenedReport {
  project: string;
  name: string;
  revision: ReportRevision;
  /** True when a later revision corrected this one. */
  superseded: boolean;
  bytes: Buffer;
  markdown: string;
}

export interface DeliveredReport extends OpenedReport {
  /** False when these exact bytes were already the latest revision (a retry). */
  created: boolean;
}

export class ReportError extends Error {
  constructor(readonly code: "refused" | "not_found" | "pending" | "missing", message: string) {
    super(message);
  }
}

/** A report name: lowercase letters, digits and dashes. */
export function safeReportName(name: unknown): string | null {
  return typeof name === "string" && NAME.test(name) ? name : null;
}

/** The name a file is delivered under by default: its stem, lowercased, with other characters as dashes. */
export function reportNameFrom(file: string): string | null {
  const stem = path.basename(file).replace(/\.md$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return safeReportName(stem.slice(0, 80));
}

function draftsRoot(workspacePath: string, project: string): string {
  if (!safeProjectSlug(project)) throw new ReportError("refused", `Not a Project slug: ${project}.`);
  return path.join(assetsRoot(workspacePath), project, DRAFTS_FOLDER);
}

function reportDir(workspacePath: string, project: string, name: string): string {
  if (!safeReportName(name)) throw new ReportError("refused", `Not a report name: ${name}. Use lowercase letters, digits and dashes.`);
  return path.join(draftsRoot(workspacePath, project), name);
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Strict UTF-8, BOM kept, so the text and the bytes are the same report. */
function decode(bytes: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function readLedger(dir: string): LedgerLine[] {
  const file = path.join(dir, REPORT_LEDGER);
  if (!existsSync(file)) return [];
  const lines: LedgerLine[] = [];
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    if (!raw.trim()) continue;
    try {
      const line = JSON.parse(raw) as LedgerLine;
      if ((line.event === "pending" || line.event === "available") && SHA.test(line.sha256)) lines.push(line);
    } catch {
      // A torn last line from a crash: the delivery it began stays unfinished.
    }
  }
  return lines;
}

function appendLedger(dir: string, line: LedgerLine): void {
  const file = path.join(dir, REPORT_LEDGER);
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  // A crash can leave a torn last line; start a fresh one so this line isn't glued onto it.
  const torn = existing.length > 0 && !existing.endsWith("\n");
  appendFileSync(file, `${torn ? "\n" : ""}${JSON.stringify(line)}\n`, "utf8");
}

function revisionsOf(lines: LedgerLine[]): ReportRevision[] {
  return lines
    .filter((line): line is Extract<LedgerLine, { event: "available" }> => line.event === "available")
    .map((line) => ({ number: line.number, sha256: line.sha256, bytes: line.bytes, source: line.source, deliveredAt: line.at, supersedes: line.supersedes }));
}

/** The delivery begun after the last available revision whose bytes were never verified, or null. */
function pendingOf(lines: LedgerLine[]): Extract<LedgerLine, { event: "pending" }> | null {
  const last = lines.at(-1);
  return last?.event === "pending" ? last : null;
}

/** A revision's bytes, verified against its hash; or why they can't be given. */
function readRevision(dir: string, revision: ReportRevision): Buffer | ReportError {
  const file = path.join(dir, `${revision.sha256}.md`);
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return new ReportError("missing", `Revision ${revision.number}'s bytes are missing from the store.`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_REPORT_BYTES) return new ReportError("missing", `Revision ${revision.number}'s stored file is not a plain report.`);
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const n = readSync(fd, bytes, read, stat.size - read, read);
      if (n === 0) break;
      read += n;
    }
    const out = bytes.subarray(0, read);
    if (sha256(out) !== revision.sha256) return new ReportError("missing", `Revision ${revision.number}'s stored bytes don't match its hash.`);
    return out;
  } finally {
    closeSync(fd);
  }
}

function titleOf(markdown: string, name: string): string {
  return /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? name;
}

function denies(pattern: string, rel: string): boolean {
  const parts = rel.split("/");
  const base = parts.at(-1) ?? "";
  if (pattern.endsWith("/")) {
    const dir = pattern.slice(0, -1);
    return dir.includes("/") ? `${rel}/`.startsWith(pattern) : parts.slice(0, -1).includes(dir);
  }
  const glob = new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);
  return pattern.includes("/") ? glob.test(rel) : glob.test(base);
}

/** The repository's denied context paths (.arcadia/context-policy.json) plus the ones that are never delivered. */
function deniedPatterns(repoRoot: string): string[] {
  try {
    const policy = JSON.parse(readFileSync(path.join(repoRoot, ".arcadia", "context-policy.json"), "utf8")) as { denied_context_paths?: unknown };
    const listed = Array.isArray(policy.denied_context_paths) ? policy.denied_context_paths.filter((p): p is string => typeof p === "string") : [];
    return [...ALWAYS_DENIED, ...listed];
  } catch {
    return ALWAYS_DENIED;
  }
}

export interface LocalReport {
  repoRoot: string;
  /** Repo-relative, with forward slashes. */
  rel: string;
  bytes: Buffer;
  markdown: string;
  sha256: string;
}

/**
 * Reads a local Markdown report if it may be delivered: a plain .md file inside
 * the checkout (no traversal, no link anywhere on its way out), not on the
 * repository's denied paths, valid UTF-8, within the size cap. Throws a
 * ReportError saying why not.
 */
export function readLocalReport(repoRoot: string, file: string): LocalReport {
  const root = realpathSync(path.resolve(repoRoot));
  const full = path.resolve(repoRoot, file);
  const rel = path.relative(path.resolve(repoRoot), full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new ReportError("refused", `${file} is outside the checkout ${repoRoot}.`);
  const relPosix = rel.split(path.sep).join("/");
  if (path.extname(full).toLowerCase() !== ".md") throw new ReportError("refused", `${relPosix} is not a Markdown (.md) report.`);
  const denied = deniedPatterns(root).find((pattern) => denies(pattern, relPosix));
  if (denied) throw new ReportError("refused", `${relPosix} is excluded by the repository's context policy (${denied}).`);
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (!stat) throw new ReportError("not_found", `${relPosix} doesn't exist.`);
  if (stat.isSymbolicLink()) throw new ReportError("refused", `${relPosix} is a link; deliver the file itself.`);
  if (!stat.isFile()) throw new ReportError("refused", `${relPosix} is not a plain file.`);
  // A linked folder on the way could lead out of the checkout.
  const real = realpathSync(full);
  const realRel = path.relative(root, real);
  if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) throw new ReportError("refused", `${relPosix} leads out of the checkout through a link.`);
  if (realRel.split(path.sep).join("/") !== relPosix) throw new ReportError("refused", `${relPosix} is reached through a link; deliver it from its own folder.`);
  let fd: number;
  try {
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new ReportError("refused", `${relPosix} can't be opened as a plain file.`);
  }
  let bytes: Buffer;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new ReportError("refused", `${relPosix} is not a plain file.`);
    if (opened.size > MAX_REPORT_BYTES) throw new ReportError("refused", `${relPosix} is over ${MAX_REPORT_BYTES / 1024} KiB.`);
    const buffer = Buffer.alloc(opened.size);
    let read = 0;
    while (read < opened.size) {
      const n = readSync(fd, buffer, read, opened.size - read, read);
      if (n === 0) break;
      read += n;
    }
    bytes = buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
  const markdown = decode(bytes);
  if (markdown === null) throw new ReportError("refused", `${relPosix} is not UTF-8 text.`);
  return { repoRoot: root, rel: relPosix, bytes, markdown, sha256: sha256(bytes) };
}

export interface DeliverInput {
  workspacePath: string;
  /** The Project it belongs to; it must be the checkout's own (PROJECT.md's slug). */
  project: string;
  /** The checkout the report is in. */
  repoRoot: string;
  /** The report, relative to repoRoot (or absolute, inside it). */
  file: string;
  /** Defaults to the file's stem. */
  name?: string;
  now?: Date;
  /** Tests only: runs after the pending line, before the bytes are written, to simulate a cut-off upload. */
  beforeWrite?: () => void;
}

/**
 * Delivers a local report into the store as a verified revision. The same
 * bytes as the latest revision create nothing; a cut-off delivery of the same
 * bytes is completed; different bytes supersede the latest.
 */
export function deliverReport(input: DeliverInput): DeliveredReport {
  const project = safeProjectSlug(input.project);
  if (!project) throw new ReportError("refused", `Not a Project slug: ${input.project}.`);
  const owner = projectSlugFrom(input.repoRoot);
  if (owner !== project) {
    throw new ReportError("refused", owner ? `This checkout belongs to ${owner}, not ${project}; a report is delivered only to its own Project.` : `This checkout has no PROJECT.md slug, so it can't deliver to ${project}.`);
  }
  const local = readLocalReport(input.repoRoot, input.file);
  const name = input.name !== undefined ? safeReportName(input.name) : reportNameFrom(local.rel);
  if (!name) throw new ReportError("refused", `Pick a report name with --name: lowercase letters, digits and dashes.`);
  const dir = reportDir(input.workspacePath, project, name);
  mkdirSync(dir, { recursive: true });
  const at = (input.now ?? new Date()).toISOString();
  return withFileLock(path.join(dir, REPORT_LEDGER), () => {
    const lines = readLedger(dir);
    const revisions = revisionsOf(lines);
    const latest = revisions.at(-1) ?? null;
    if (latest && latest.sha256 === local.sha256) {
      // A retry of the latest revision: nothing new. Its bytes are checked, and put back if they went missing.
      const stored = readRevision(dir, latest);
      if (!(stored instanceof ReportError)) return { project, name, revision: latest, superseded: false, bytes: stored, markdown: local.markdown, created: false };
      writeBlob(dir, local);
      return { project, name, revision: latest, superseded: false, bytes: local.bytes, markdown: local.markdown, created: false };
    }
    const pending = pendingOf(lines);
    if (!pending || pending.sha256 !== local.sha256) appendLedger(dir, { event: "pending", sha256: local.sha256, bytes: local.bytes.length, source: local.rel, at });
    input.beforeWrite?.();
    writeBlob(dir, local);
    const revision: ReportRevision = { number: (latest?.number ?? 0) + 1, sha256: local.sha256, bytes: local.bytes.length, source: local.rel, deliveredAt: at, supersedes: latest?.number ?? null };
    appendLedger(dir, { event: "available", number: revision.number, sha256: revision.sha256, bytes: revision.bytes, source: revision.source, at, supersedes: revision.supersedes });
    return { project, name, revision, superseded: false, bytes: local.bytes, markdown: local.markdown, created: true };
  });
}

/** Writes the bytes under their hash (temp file, fsync, rename) and reads them back to verify. */
function writeBlob(dir: string, local: LocalReport): void {
  const target = path.join(dir, `${local.sha256}.md`);
  const part = `${target}.${process.pid}.part`;
  const fd = openSync(part, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try {
    let written = 0;
    while (written < local.bytes.length) written += writeSync(fd, local.bytes, written, local.bytes.length - written, written);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(part, target);
  const check = readRevision(dir, { number: 0, sha256: local.sha256, bytes: local.bytes.length, source: local.rel, deliveredAt: "", supersedes: null });
  if (check instanceof ReportError) throw new ReportError("missing", `The delivered bytes didn't verify; the delivery stays pending. Deliver again.`);
}

/** Every revision of a report, oldest first. */
export function reportHistory(workspacePath: string, project: string, name: string): ReportRevision[] {
  return revisionsOf(readLedger(reportDir(workspacePath, project, name)));
}

/**
 * Opens a report's latest revision (or the numbered one) from the store, its
 * bytes verified against their hash. Never reads a checkout.
 */
export function openReport(workspacePath: string, project: string, name: string, revisionNumber?: number): OpenedReport {
  const dir = reportDir(workspacePath, project, name);
  const lines = readLedger(dir);
  const revisions = revisionsOf(lines);
  if (revisions.length === 0) {
    if (pendingOf(lines)) throw new ReportError("pending", `${name} is pending: its delivery began but its bytes were never verified. Deliver it again from its checkout.`);
    throw new ReportError("not_found", `No report ${name} in ${project}.`);
  }
  const revision = revisionNumber === undefined ? revisions.at(-1)! : revisions.find((r) => r.number === revisionNumber);
  if (!revision) throw new ReportError("not_found", `${name} has no revision ${revisionNumber}; it has 1 to ${revisions.length}.`);
  const bytes = readRevision(dir, revision);
  if (bytes instanceof ReportError) throw bytes;
  return { project, name, revision, superseded: revision.number !== revisions.at(-1)!.number, bytes, markdown: decode(bytes) ?? "" };
}

/**
 * A report's state from the store's evidence, and, given the local file it
 * came from, whether that file has moved on. Without a store entry, a local
 * file is "local"; without either, it is not found.
 */
export function reportState(workspacePath: string, project: string, name: string, local?: LocalReport | null): ReportSummary {
  const dir = reportDir(workspacePath, project, name);
  const lines = readLedger(dir);
  const revisions = revisionsOf(lines);
  const latest = revisions.at(-1) ?? null;
  const base = { project, name, latest, revisions: revisions.length };
  const pending = pendingOf(lines);
  if (pending && (!local || pending.sha256 === local.sha256 || !latest)) {
    return { ...base, title: local ? titleOf(local.markdown, name) : name, state: "pending", reason: `A delivery began at ${pending.at} and its bytes aren't verified yet; no checkout or worker can open it.` };
  }
  if (!latest) {
    if (!local) throw new ReportError("not_found", `No report ${name} in ${project}.`);
    return { ...base, title: titleOf(local.markdown, name), state: "local", reason: `Only in the checkout at ${local.rel}; not delivered, so no other checkout or worker can open it.` };
  }
  const bytes = readRevision(dir, latest);
  if (bytes instanceof ReportError) return { ...base, title: name, state: "missing", reason: bytes.message };
  const title = titleOf(decode(bytes) ?? "", name);
  if (local && local.sha256 !== latest.sha256) {
    return { ...base, title, state: "stale", reason: `Revision ${latest.number} is available, but ${local.rel} has changed since; deliver it again to share the change.` };
  }
  return { ...base, title, state: "available", reason: `Revision ${latest.number} is in the store and its bytes match sha256:${latest.sha256.slice(0, 12)}.` };
}

/** Every report a Project has in the store, by name. */
export function listReports(workspacePath: string, project: string): ReportSummary[] {
  const root = draftsRoot(workspacePath, project);
  let names: string[];
  try {
    names = readdirSync(root).sort();
  } catch {
    return [];
  }
  const out: ReportSummary[] = [];
  for (const name of names) {
    if (!safeReportName(name)) continue;
    const stat = lstatSync(path.join(root, name), { throwIfNoEntry: false });
    if (!stat?.isDirectory()) continue;
    try {
      out.push(reportState(workspacePath, project, name));
    } catch {
      // A folder with no ledger lines is nothing yet.
    }
  }
  return out;
}
