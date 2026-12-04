import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { withDatabase, withReadOnlyDatabase } from "../db/connection.js";
import { OPERATOR_PING_MESSAGE_MAX, queueOperatorPing } from "../ping/operatorPing.js";
import { PANE_SIGNAL_CATALOG, scanPane } from "../production/sessionSignals.js";
import { systemTmux } from "../sessions/index.js";
import { redactSecrets, sanitizeOutput } from "../sessions/validationEvidence.js";
import { CLAIM_LAUNCHING_FRESH_MS, listGenerations, type GenerationRecord } from "./generations.js";
import { coordinatorPaths } from "./paths.js";
import { systemTmuxState, type TmuxState } from "./predecessorStop.js";

/**
 * Plan D Action `page-when-a-successor-is-unaccepted-or-waits-on-a-dialog` (#3237): the host liveness timer's
 * acceptance watchdog. On 2026-11-29 Signal g3 sat about 2 h at Claude Code's "Allow this read outside the working
 * directories?" dialog and nothing paged: no step compared a launch time with a deadline, and the pane catalog did not
 * know that dialog.
 *
 * Each timer run reads the coordinator generations table (read-only) and, for each `launching` or `custodian`
 * generation, may page the operator once per cause per generation (at most three pages per generation):
 *  1. `unaccepted`: a launching generation not accepted ACCEPTANCE_DEADLINE_MS after its launch, naming the step that is
 *     missing (verify not run; accept refused because the predecessor has not stood down; accept not run). It fires
 *     before renewCoordinator's own failure of a never-accepted launch at CLAIM_LAUNCHING_FRESH_MS (15 min), which this
 *     step neither triggers nor changes; a failed generation pages nothing more.
 *  2. `dialog`: its tmux pane shows a permission dialog (the pane catalog's `permission_prompt` class) on two timer runs
 *     at least DIALOG_CONFIRM_MS apart, quoting the dialog's title, path and option lines.
 *  3. `pane_unreadable`: past the deadline its pane cannot be read (tmux unknown, or present with no capture).
 *
 * Read-only plus a ping: on tmux it calls only `hasSession` (a settled has-session probe) and `capturePane`, never
 * send-keys, kill, launch or renew, and it reads no usage, sign-in or credential state. It never answers a dialog.
 * Its one write besides the outbox is the per-generation dialog sighting (`dialog-sighting-g<N>.json` beside the
 * generation's launch proof), because "seen on two consecutive runs" needs one remembered observation between two
 * timer processes. Each page carries an episode key, and the outbox reuses an earlier row with that key, so no later
 * run pages the same cause again.
 */

/** A launched generation not accepted this long after its launch is paged once. The default; the operator kept it (2026-11-29). */
export const ACCEPTANCE_DEADLINE_MS = 10 * 60 * 1000;
/** A dialog must be seen on two timer runs at least this far apart before it pages. */
export const DIALOG_CONFIRM_MS = 60 * 1000;
/** The dialog excerpt in a page: at most this many lines... */
export const DIALOG_EXCERPT_MAX_LINES = 12;
/** ...and at most this many characters (each line and the excerpt as a whole), inside the outbox's 500-character limit. */
export const DIALOG_EXCERPT_MAX_CHARS = 400;
/** Only the pane's last non-blank lines are read for a dialog: a dialog replaces the input box at the bottom. */
export const DIALOG_SCAN_LINES = 16;

export type AcceptanceWatchCause = "unaccepted" | "dialog" | "pane_unreadable";

/** The only tmux the watchdog has. Nothing else can be called through it. */
export interface AcceptanceWatchTmux {
  hasSession(name: string): TmuxState;
  capturePane(name: string): string | null;
}

export interface DialogSighting { fingerprint: string; firstSeenAt: string }

export interface DialogSightingStore {
  read(project: string, role: string, generation: number): DialogSighting | null;
  write(project: string, role: string, generation: number, sighting: DialogSighting | null): void;
}

export interface AcceptanceWatchDependencies {
  tmux?: AcceptanceWatchTmux;
  /** Queues one attention page; returns true when the outbox already held this episode (nothing new queued). */
  ping?: (message: string, episodeKey: string) => { deduplicated: boolean };
  sightings?: DialogSightingStore;
  /** Epoch milliseconds, as the liveness timer's other steps take it. */
  now?: () => number;
}

export interface AcceptanceWatchPage {
  project: string;
  role: string;
  generation: number;
  cause: AcceptanceWatchCause;
  /** True when this run queued a new outbox row; false when the outbox already held this episode. */
  queued: boolean;
  message: string;
  /** Set when the page could not be queued (the hourly cap, say); the next run retries it. */
  pingError: string | null;
}

export interface AcceptanceWatchData {
  /** Generations looked at this run. */
  watched: number;
  pages: AcceptanceWatchPage[];
  /** One entry per generation whose check threw; that generation is retried next run. */
  errors: string[];
}

const SAFE_TMUX_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PERMISSION_PATTERNS = PANE_SIGNAL_CATALOG.filter((entry) => entry.class === "permission_prompt").map((entry) => entry.pattern);
/** Box-drawing borders and padding around a TUI dialog line. */
const BORDER = /^[\s│┃|╭╮╰╯┌┐└┘─━]+|[\s│┃|╭╮╰╯┌┐└┘─━]+$/g;

export function acceptanceEpisodeKey(cause: AcceptanceWatchCause, project: string, role: string, generation: number): string {
  const name = cause === "unaccepted" ? "coordinator-unaccepted" : cause === "dialog" ? "coordinator-dialog" : "coordinator-pane-unreadable";
  return `[${name} ${project}/${role}/g${generation}]`;
}

/**
 * The permission dialog at the bottom of a pane. `excerpt` is at most DIALOG_EXCERPT_MAX_LINES cleaned lines: up to two
 * lines above the dialog's first matching line (the tool header and file path) through the end of the scanned tail.
 * `identity` is the dialog itself, from that first kept line through its last matching line, so two different
 * commands never share one, and a status line below the options that changes from run to run does not make the same
 * dialog look new. The dialog is found and selected on the pane with terminal escapes stripped but nothing redacted
 * (a multi-line redaction rule could otherwise swallow the dialog below an unrelated match); each kept line is then
 * redacted on its own, so a token on a dialog's command line never reaches a page or the fingerprint. A secret
 * wrapped across two pane rows is not recognised (known residual). Null when the pane's last DIALOG_SCAN_LINES
 * non-blank lines hold no `permission_prompt` text.
 */
export function permissionDialog(paneText: string): { excerpt: string[]; identity: string[] } | null {
  const raw = sanitizeOutput(paneText).split("\n").filter((line) => line.trim() !== "").slice(-DIALOG_SCAN_LINES);
  if (!scanPane(raw.join("\n")).classes.includes("permission_prompt")) return null;
  const lines = raw.map((line) => line.replace(BORDER, "").replace(/^[❯›]\s*/, "").replace(/\s+/g, " ")).filter((line) => line !== "");
  const matches = lines.map((line, index) => (PERMISSION_PATTERNS.some((pattern) => pattern.test(line)) ? index : -1)).filter((index) => index >= 0);
  const redact = (kept: string[]) => kept.map((line) => redactSecrets(line));
  if (matches.length === 0) { const excerpt = redact(lines.slice(-DIALOG_EXCERPT_MAX_LINES)); return { excerpt, identity: excerpt }; }
  const last = matches[matches.length - 1];
  const first = matches.find((index) => last - index <= 6) ?? last;
  const start = Math.max(0, first - 2);
  return { excerpt: redact(lines.slice(start, start + DIALOG_EXCERPT_MAX_LINES)), identity: redact(lines.slice(start, last + 1)) };
}

/** The page excerpt of {@link permissionDialog}, or null when the pane shows no dialog. */
export function extractPermissionDialog(paneText: string): string[] | null {
  return permissionDialog(paneText)?.excerpt ?? null;
}

/** `line` cut to `keep` characters from its middle, so a path keeps its start and its file name. */
function middleCut(line: string, keep: number): string {
  if (line.length <= keep) return line;
  const head = Math.ceil((keep - 1) / 2);
  return `${line.slice(0, head)}…${line.slice(line.length - (keep - 1 - head))}`;
}

/** Fits the excerpt to `budget` characters joined by " | ": the longest line is shortened first, so short option lines survive. */
export function fitExcerpt(lines: readonly string[], budget: number): string {
  const fitted = lines.map((line) => middleCut(line, DIALOG_EXCERPT_MAX_CHARS));
  const total = () => fitted.reduce((sum, line) => sum + line.length, 0) + Math.max(0, fitted.length - 1) * 3;
  while (fitted.length > 0 && total() > Math.max(0, budget)) {
    let longest = 0;
    for (let index = 1; index < fitted.length; index += 1) if (fitted[index].length > fitted[longest].length) longest = index;
    const keep = Math.max(24, fitted[longest].length - (total() - budget));
    if (keep >= fitted[longest].length) { fitted.splice(fitted.length - 1, 1); continue; }
    fitted[longest] = middleCut(fitted[longest], keep);
  }
  return fitted.join(" | ");
}

function fingerprint(lines: readonly string[]): string {
  return createHash("sha256").update(lines.map((line) => line.replace(/[❯›]/g, "").trim()).join("\n")).digest("hex").slice(0, 16);
}

function hasGenerationsTable(db: Database.Database): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'coordinator_generations'").get() !== undefined;
}

function readScopes(db: Database.Database): GenerationRecord[][] {
  if (!hasGenerationsTable(db)) return [];
  const scopes = db.prepare("SELECT DISTINCT project, role FROM coordinator_generations ORDER BY project, role").all() as Array<{ project: string; role: string }>;
  return scopes.map(({ project, role }) => listGenerations(db, project, role));
}

function missingStep(generation: GenerationRecord, rows: readonly GenerationRecord[]): string {
  const verified = generation.verifiedAt !== null && generation.verifiedSha !== null && generation.verifiedSha === generation.snapshotSha;
  if (!verified) return "verify not run (no passing verify on its snapshot)";
  const custodian = rows.find((row) => row.status === "custodian");
  if (custodian && custodian.stoodDownFor !== generation.generation) {
    return `accept refused because the predecessor (generation ${custodian.generation}) has not recorded its stand-down for generation ${generation.generation}`;
  }
  return "verify passed but accept not run";
}

/** The default sighting store: one small JSON file per generation in the coordinator's directory. */
export function fileDialogSightings(workspacePath: string): DialogSightingStore {
  const file = (project: string, role: string, generation: number) => path.join(coordinatorPaths(workspacePath, project, role).root, `dialog-sighting-g${generation}.json`);
  return {
    read(project, role, generation) {
      try {
        const value = JSON.parse(readFileSync(file(project, role, generation), "utf8")) as Partial<DialogSighting>;
        // A corrupt file, including a first-seen time that is not a date, counts as no sighting: a page only comes late.
        return typeof value.fingerprint === "string" && typeof value.firstSeenAt === "string" && Number.isFinite(Date.parse(value.firstSeenAt))
          ? { fingerprint: value.fingerprint, firstSeenAt: value.firstSeenAt } : null;
      } catch {
        return null;
      }
    },
    write(project, role, generation, sighting) {
      const target = file(project, role, generation);
      if (sighting === null) { rmSync(target, { force: true }); return; }
      mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const temporary = `${target}.${process.pid}.tmp`;
      writeFileSync(temporary, `${JSON.stringify(sighting)}\n`, { mode: 0o600 });
      renameSync(temporary, target);
    }
  };
}

/** Live tmux, narrowed to the two read calls the watchdog may make. */
export function systemAcceptanceWatchTmux(): AcceptanceWatchTmux {
  return {
    hasSession: (name) => systemTmuxState(name),
    capturePane: (name) => systemTmux.capturePane?.(name) ?? null
  };
}

function outboxPing(workspacePath: string): NonNullable<AcceptanceWatchDependencies["ping"]> {
  return (message, episodeKey) => withDatabase(workspacePath, (db) => ({
    deduplicated: queueOperatorPing(db, { message, kind: "attention", agent: "coordinator-relay", episodeKey }).deduplicated
  }));
}

export function runAcceptanceWatch(workspacePath: string, deps: AcceptanceWatchDependencies = {}): AcceptanceWatchData {
  const now = new Date((deps.now ?? Date.now)());
  const tmux = deps.tmux ?? systemAcceptanceWatchTmux();
  const ping = deps.ping ?? outboxPing(workspacePath);
  const sightings = deps.sightings ?? fileDialogSightings(workspacePath);
  const scopes = withReadOnlyDatabase(workspacePath, readScopes);
  const data: AcceptanceWatchData = { watched: 0, pages: [], errors: [] };

  const page = (generation: GenerationRecord, cause: AcceptanceWatchCause, body: string): void => {
    const key = acceptanceEpisodeKey(cause, generation.project, generation.role, generation.generation);
    const message = `${key} ${body}`.replace(/\s+/g, " ").slice(0, OPERATOR_PING_MESSAGE_MAX);
    try {
      const result = ping(message, key);
      data.pages.push({ project: generation.project, role: generation.role, generation: generation.generation, cause, queued: !result.deduplicated, message, pingError: null });
    } catch (error) {
      data.pages.push({ project: generation.project, role: generation.role, generation: generation.generation, cause, queued: false, message, pingError: errorText(error) });
    }
  };

  for (const rows of scopes) {
    for (const generation of rows) {
      // A launching generation with any later generation recorded was superseded: it pages nothing.
      const superseded = generation.status === "launching" && rows.some((row) => row.generation > generation.generation);
      if ((generation.status !== "launching" && generation.status !== "custodian") || superseded) {
        // No longer watched (failed, handed off or superseded): a sighting left from a dialog it showed is removed,
        // a corrupt one too (it reads as null, so the removal does not depend on reading it; removing none is a no-op).
        try {
          sightings.write(generation.project, generation.role, generation.generation, null);
        } catch (error) {
          data.errors.push(`${generation.role} generation ${generation.generation} (${generation.project}): ${errorText(error)}`);
        }
        continue;
      }
      data.watched += 1;
      try {
        watchGeneration(generation, rows);
      } catch (error) {
        data.errors.push(`${generation.role} generation ${generation.generation} (${generation.project}): ${errorText(error)}`);
      }
    }
  }
  return data;

  function watchGeneration(generation: GenerationRecord, rows: readonly GenerationRecord[]): void {
    const { project, role } = generation;
    const label = `${role} generation ${generation.generation} (${project})`;
    const launchedMs = Date.parse(generation.createdAt);
    const waitedMs = now.getTime() - launchedMs;
    // An unreadable launch time is treated as past the deadline (fail toward a page, never silence).
    const pastDeadline = !Number.isFinite(waitedMs) || waitedMs >= ACCEPTANCE_DEADLINE_MS;
    const waited = Number.isFinite(waitedMs) ? `${Math.floor(waitedMs / 60_000)} min` : "an unknown time (its launch time cannot be read)";
    const tmuxName = generation.tmuxName !== null && SAFE_TMUX_NAME.test(generation.tmuxName) ? generation.tmuxName : null;
    const where = tmuxName ? `tmux ${tmuxName}` : "no recorded tmux session";

    if (generation.status === "launching" && pastDeadline) {
      page(generation, "unaccepted", `🚨 Coordinator ${label}, ${where}, is not accepted ${waited} after its launch (limit ${ACCEPTANCE_DEADLINE_MS / 60_000} min): ${missingStep(generation, rows)}. The predecessor keeps custody; the relay fails this launch at ${CLAIM_LAUNCHING_FRESH_MS / 60_000} min on its next renew. Look at the pane; nothing answers it.`);
    }
    if (tmuxName === null) return;

    const state = tmux.hasSession(tmuxName);
    // Removal never depends on reading the file back, so a corrupt sighting is removed too (removing none is a no-op).
    if (state === "absent") {
      sightings.write(project, role, generation.generation, null);
      return;
    }
    const text = state === "present" ? tmux.capturePane(tmuxName) : null;
    if (text === null) {
      if (pastDeadline) {
        const why = state === "unknown" ? "tmux could not say whether the session exists" : "the session exists but its pane capture failed";
        page(generation, "pane_unreadable", `🚨 Coordinator ${label}: its pane ${tmuxName} could not be read (${why}), ${waited} after its launch, so a waiting dialog cannot be ruled out. Look at the pane; nothing answers it.`);
      }
      return;
    }
    const found = permissionDialog(text);
    if (found === null) {
      sightings.write(project, role, generation.generation, null);
      return;
    }
    const seen = sightings.read(project, role, generation.generation);
    const dialog = found.excerpt;
    const print = fingerprint(found.identity);
    // A first-seen time later than now (hand-edited, or the clock stepped back) counts as a first sighting, like a corrupt file.
    if (seen === null || seen.fingerprint !== print || Date.parse(seen.firstSeenAt) > now.getTime()) {
      sightings.write(project, role, generation.generation, { fingerprint: print, firstSeenAt: now.toISOString() });
      return;
    }
    const heldMs = now.getTime() - Date.parse(seen.firstSeenAt);
    if (!(heldMs >= DIALOG_CONFIRM_MS)) return;
    const head = `🚨 Coordinator ${label} waits on a dialog in tmux ${tmuxName} (two runs ${Math.floor(heldMs / 1000)} s apart); nothing answers it: `;
    const room = OPERATOR_PING_MESSAGE_MAX - acceptanceEpisodeKey("dialog", project, role, generation.generation).length - 1 - head.length;
    page(generation, "dialog", `${head}${fitExcerpt(dialog, Math.min(DIALOG_EXCERPT_MAX_CHARS, room))}`);
  }
}

/** The liveness timer's step: resolves the workspace as the timer's other checks do. */
export function runAcceptanceWatchStep(options: { workspace?: string }, deps: AcceptanceWatchDependencies = {}): AcceptanceWatchData {
  return runAcceptanceWatch(resolveReadyWorkspace(options.workspace).workspacePath, deps);
}

/** Errors and pages that could not be queued: the timer adds these to its failures list. */
export function acceptanceWatchFailures(data: AcceptanceWatchData): string[] {
  return [...data.errors, ...data.pages.filter((entry) => entry.pingError !== null).map((entry) => `${entry.role} generation ${entry.generation} (${entry.project}) ${entry.cause} page not queued: ${entry.pingError}`)];
}

/** One line per page this run newly queued; quiet otherwise (launchd keeps this output once a minute). */
export function renderAcceptanceWatchLines(data: AcceptanceWatchData, stamp = new Date().toISOString()): string[] {
  return data.pages.filter((entry) => entry.queued).map((entry) => `${stamp} coordinator watchdog ${entry.cause}: ${entry.message}`);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
}
