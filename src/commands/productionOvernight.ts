import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { validationError } from "../cli/errors.js";
import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { withReadOnlyDatabase } from "../db/connection.js";
import {
  NIGHT_SILENCE_HOURS_DEFAULT,
  decideNightSilence,
  ghPrReader,
  releaseClassifierLoader,
  renderOvernightReport,
  verifyMerge,
  type ClassifierLoader,
  type GithubPrFacts,
  type GithubPrReader,
  type MergedPr,
  type OvernightInput,
  type ParkRecord,
  type ReleaseClassifier,
  type VerifiedMerge
} from "../production/overnightVerify.js";
import type { BatchFileEntry } from "../decisions/batchMerge.js";
import { SETTLEMENT_RECORD_PATH } from "../production/candidateChangeGate.js";
import { readProductionPolicySafely } from "../production/policy.js";
import type { StandingRunCommand } from "../production/standingMerge.js";
import { OPERATOR_PING_MESSAGE_MAX } from "../ping/operatorPing.js";
import { runHostCommand } from "../qa/prReview.js";
import { readTransportHeartbeat } from "../sessions/transportHeartbeat.js";
import { dashboardLink, listProcesses, type LivenessPingInput, type ProcessRow } from "./productionLiveness.js";
import { runPingSendCommand } from "./ping.js";
import { readWorkerRecord } from "./worker.js";

/**
 * Plan nights-never-run-empty-20261126, Action wire-the-8am-overnight-report:
 * the caller `overnightVerify.ts` lacked. Three entry points:
 *
 * - `arcadia production overnight-report [--night <date>]`, read-only: prints
 *   one night's report (9 PM to 8 AM Pacific), each worker merge re-read from
 *   GitHub, with the night's worker-merge count and the empty nights among the
 *   last seven.
 * - The morning step of `production liveness-check`: once the night has ended,
 *   queues one summary ping through the existing outbox, at most once per
 *   morning (a state file, and the outbox's own episode key behind it).
 * - The night-silence step of the same timer: `decideNightSilence`, one page per
 *   night period while production is Active with no merge and no park.
 *
 * A worker merge is counted by its receipt, never by branch name: the worker's
 * own `production_worker_merges` row with outcome `merged` names the pull
 * request. Branch names are not read anywhere here; PR #3219 had a
 * worker-shaped branch and was merged by hand, so it has no receipt and is not
 * counted. GitHub's merger identity cannot tell them apart today (the worker's
 * `gh` runs as the operator's account, so #3060 to #3063 and #3219 all read
 * merged by the same login), so the receipt is the identity; GitHub supplies
 * each merge's time and every fact the report verifies.
 *
 * Nothing here restarts, merges or grants anything; it opens the database
 * read-only and writes only its own state file and, on the timer, outbox rows.
 */

export const OVERNIGHT_TIME_ZONE = "America/Los_Angeles";
const NIGHT_START_HOUR = 21;
const NIGHT_END_HOUR = 8;
const TALLY_NIGHTS = 7;
const STATE_FILE = "overnight-report.json";
const STATE_SCHEMA = "arcadia-overnight-report-v1";
const NIGHT = /^\d{4}-\d{2}-\d{2}$/;
const RELEASE_IN_COMMAND = /\/go-broker\/releases\/([0-9a-f]{40})\//;
const PULL_REQUEST_URL = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)$/;
export const OVERNIGHT_PING_AGENT = "Overnight report";
export const NIGHT_SILENCE_PING_AGENT = "Night silence";

// ---------------------------------------------------------------- Pacific nights

function zoneOffsetMs(at: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: OVERNIGHT_TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return wall - Math.floor(at / 1000) * 1000;
}

/** The instant a Pacific wall-clock hour on a date names (DST-correct). */
export function pacificInstant(date: string, hour: number): number {
  const [year, month, day] = date.split("-").map(Number);
  const wall = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour);
  return wall - zoneOffsetMs(wall - zoneOffsetMs(wall));
}

export function pacificDate(at: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: OVERNIGHT_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

/** The night of `date`: 9 PM Pacific that day to 8 AM Pacific the next. */
export function nightWindow(night: string): { start: number; end: number } {
  return { start: pacificInstant(night, NIGHT_START_HOUR), end: pacificInstant(addDays(night, 1), NIGHT_END_HOUR) };
}

/** The latest night that has ended by `now`. */
export function lastCompletedNight(now: number): string {
  const yesterday = addDays(pacificDate(now), -1);
  return now >= nightWindow(yesterday).end ? yesterday : addDays(yesterday, -1);
}

/** The night period `now` falls in for the silence page: 9 PM Pacific to the next 9 PM, named by its first date. */
export function silencePeriod(now: number): string {
  const today = pacificDate(now);
  return now >= pacificInstant(today, NIGHT_START_HOUR) ? today : addDays(today, -1);
}

export function parseNight(value: string | undefined, now: number): string {
  if (value === undefined) return lastCompletedNight(now);
  if (!NIGHT.test(value) || addDays(value, 0) !== value) throw validationError("--night must be a date, YYYY-MM-DD (the night starting 9 PM Pacific that day).", { night: value });
  return value;
}

// ---------------------------------------------------------------- worker merges, by receipt

export interface WorkerMergeReceipt {
  url: string;
  repo: string;
  number: number;
  head: string;
  actionKey: string;
  recordedAt: string;
}

function hasTable(db: Database.Database, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

/** The worker's own merge receipts recorded since `sinceIso`, one per pull request (its newest). Read-only. */
export function readWorkerMergeReceipts(db: Database.Database, sinceIso: string): WorkerMergeReceipt[] {
  if (!hasTable(db, "production_worker_merges")) return [];
  const rows = db.prepare(`SELECT action_key, pull_request_url, head, updated_at FROM production_worker_merges
    WHERE outcome = 'merged' AND pull_request_url IS NOT NULL AND updated_at >= ? ORDER BY updated_at DESC, rowid DESC`)
    .all(sinceIso) as Array<{ action_key: string; pull_request_url: string; head: string; updated_at: string }>;
  const byUrl = new Map<string, WorkerMergeReceipt>();
  for (const row of rows) {
    const match = PULL_REQUEST_URL.exec(row.pull_request_url);
    if (!match || byUrl.has(row.pull_request_url)) continue;
    byUrl.set(row.pull_request_url, { url: row.pull_request_url, repo: match[1] ?? "", number: Number(match[2]), head: row.head, actionKey: row.action_key, recordedAt: row.updated_at });
  }
  return [...byUrl.values()];
}

/** Parks recorded in [start, end), oldest first. Read-only. */
export function readNightParks(db: Database.Database, start: number, end: number): ParkRecord[] {
  if (!hasTable(db, "production_park_receipts")) return [];
  const rows = db.prepare("SELECT action_key, condition, cause, reason FROM production_park_receipts WHERE parked_at >= ? AND parked_at < ? ORDER BY parked_at, id")
    .all(start, end) as Array<{ action_key: string; condition: string; cause: string; reason: string | null }>;
  return rows.map((row) => ({ actionKey: row.action_key, reason: `${row.condition}: ${row.reason ?? row.cause}`, options: [] }));
}

/** Every PR GitHub lists merged since a UTC date, number to merge time; or why it could not be read. */
export type MergedAtReader = (repo: string, sinceDate: string) => Map<number, string> | { error: string };

export function ghMergedAtReader(run: StandingRunCommand, cwd: string): MergedAtReader {
  return (repo, sinceDate) => {
    const listed = run({ command: "gh", args: ["pr", "list", "--repo", repo, "--state", "merged", "--search", `merged:>=${sinceDate}`, "--json", "number,mergedAt", "--limit", "1000"], cwd, timeoutMs: 60_000 });
    if (listed.status !== 0) return { error: `gh pr list failed: ${listed.error ?? (listed.stderr.trim() || `exit ${String(listed.status)}`)}` };
    try {
      const rows = JSON.parse(listed.stdout) as Array<{ number?: unknown; mergedAt?: unknown }>;
      return new Map(rows.filter((row) => typeof row.number === "number" && typeof row.mergedAt === "string").map((row) => [row.number as number, row.mergedAt as string]));
    } catch {
      return { error: "gh pr list returned unusable JSON" };
    }
  };
}

interface TimedReceipt { receipt: WorkerMergeReceipt; at: number; mergedAt: string; githubListed: boolean }

/** Each receipt's merge time: GitHub's when it lists the PR merged, else the receipt's (noted). */
export function timeReceipts(receipts: WorkerMergeReceipt[], sinceDate: string, readMergedAt: MergedAtReader): { timed: TimedReceipt[]; notes: string[] } {
  const notes: string[] = [];
  const lists = new Map<string, Map<number, string> | { error: string }>();
  for (const repo of new Set(receipts.map((r) => r.repo))) {
    const listed = readMergedAt(repo, sinceDate);
    lists.set(repo, listed);
    if ("error" in listed) notes.push(`${repo}: merge times are the receipts' own, since GitHub could not be listed (${listed.error}).`);
  }
  const timed = receipts.map((receipt): TimedReceipt => {
    const listed = lists.get(receipt.repo);
    const mergedAt = listed && !("error" in listed) ? listed.get(receipt.number) : undefined;
    return mergedAt
      ? { receipt, at: Date.parse(mergedAt), mergedAt, githubListed: true }
      : { receipt, at: Date.parse(receipt.recordedAt), mergedAt: receipt.recordedAt, githubListed: !listed || "error" in listed };
  });
  return { timed, notes };
}

/** The worker-merge count of each of the seven nights ending with `night`, oldest first. */
export function tallyNights(timed: Array<{ at: number }>, night: string, count = TALLY_NIGHTS): Array<{ night: string; workerMerges: number }> {
  const nights: Array<{ night: string; workerMerges: number }> = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const name = addDays(night, -back);
    const { start, end } = nightWindow(name);
    nights.push({ night: name, workerMerges: timed.filter((t) => t.at >= start && t.at < end).length });
  }
  return nights;
}

// ---------------------------------------------------------------- the report

export interface OvernightReportDeps {
  now?: () => number;
  runCommand?: StandingRunCommand;
  reader?: GithubPrReader;
  readMergedAt?: MergedAtReader;
  loadClassifier?: ClassifierLoader;
  /** The running worker's release, when no `--release` is given; null when none can be read. */
  workerRelease?: (workspacePath: string) => string | null;
  heartbeatAt?: (workspacePath: string) => number | null;
}

export interface OvernightReportOptions {
  workspace?: string;
  night?: string;
  release?: string;
}

export interface OvernightReportData {
  night: string;
  window: { start: string; end: string };
  workerMerges: number;
  emptyNights: string[];
  nights: Array<{ night: string; workerMerges: number }>;
  merges: Array<{ number: number; url: string; verdict: VerifiedMerge["verdict"]; problems: string[]; gaps: KnownGap[] }>;
  parks: number;
  notes: string[];
  text: string;
}

export function workerReleaseFromProcesses(workspacePath: string, processes: () => ProcessRow[] = listProcesses): string | null {
  const record = readWorkerRecord(workspacePath);
  if (!record) return null;
  try {
    const row = processes().find((candidate) => candidate.pid === record.pid);
    return row ? RELEASE_IN_COMMAND.exec(row.command)?.[1] ?? null : null;
  } catch {
    return null;
  }
}

function readHeartbeatAt(workspacePath: string): number | null {
  try {
    const at = readTransportHeartbeat(workspacePath).at;
    return typeof at === "number" && Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** Builds one night's report for an already resolved workspace. Read-only apart from the injected GitHub reads. */
export async function collectOvernightReport(workspacePath: string, options: { night: string; release?: string }, deps: OvernightReportDeps = {}): Promise<OvernightReportData> {
  const now = (deps.now ?? Date.now)();
  const run = deps.runCommand ?? runHostCommand;
  const { night } = options;
  const window = nightWindow(night);
  const weekStart = nightWindow(addDays(night, 1 - TALLY_NIGHTS)).start;
  const { receipts, parks } = withReadOnlyDatabase(workspacePath, (db) => ({
    receipts: readWorkerMergeReceipts(db, new Date(weekStart).toISOString()),
    parks: readNightParks(db, window.start, window.end)
  }));
  const { timed, notes } = timeReceipts(receipts, new Date(weekStart).toISOString().slice(0, 10), deps.readMergedAt ?? ghMergedAtReader(run, workspacePath));
  const nights = tallyNights(timed, night);
  const tonight = timed.filter((t) => t.at >= window.start && t.at < window.end).sort((a, b) => a.at - b.at);
  const merges: MergedPr[] = tonight.map((t) => ({
    url: t.receipt.url,
    number: t.receipt.number,
    claimedHead: t.receipt.head,
    // The receipt records no classes. `[]` is that absence, never a claim: a class difference it yields is labelled a known gap below, not a mismatch.
    claimedClasses: [],
    mergedAt: t.mergedAt
  }));
  const release = options.release ?? (deps.workerRelease ?? ((p) => workerReleaseFromProcesses(p)))(workspacePath);
  const input: OvernightInput = {
    now,
    heartbeatAt: (deps.heartbeatAt ?? readHeartbeatAt)(workspacePath),
    firstAdmissionReleaseSha: release,
    ...(options.release ? {} : release ? { releaseNote: "read from the running worker; no admission record keeps the first-admission release" } : {}),
    merges,
    parks,
    idle: null,
    tokenBurn: null,
    window: { night, workerMerges: merges.length, nights }
  };
  const classify = release ? await (deps.loadClassifier ?? releaseClassifierLoader(path.join(homedir(), ".local", "share", "arcadia", "go-broker", "releases")))(release) : null;
  const reader = deps.reader ?? ghPrReader(run, workspacePath);
  const verified = tonight.map((t, index) => {
    const facts = reader(merges[index]);
    const merge = labelKnownGaps(verifyMerge(merges[index], facts, classify), { nonSettlementClasses: classesOutsideSettlementRecords(facts, classify) });
    // GitHub not listing a receipt's PR as merged is a mismatch, never a pass.
    if (t.githubListed) return merge;
    return { ...merge, problems: [...merge.problems, "GitHub does not list this pull request as merged; the time shown is the receipt's"], verdict: "mismatch" as const };
  });
  const report = renderOvernightReport(input, verified);
  return {
    night,
    window: { start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() },
    workerMerges: merges.length,
    emptyNights: nights.filter((n) => n.workerMerges === 0).map((n) => n.night),
    nights,
    merges: verified.map((m) => ({ number: m.pr.number, url: m.pr.url, verdict: m.verdict, problems: m.problems, gaps: m.gaps })),
    parks: parks.length,
    notes,
    text: notes.length ? `${report}\n\nNotes:\n${notes.map((n) => `- ${n}`).join("\n")}` : report
  };
}

/**
 * Two things an ordinary worker merge cannot show on GitHub are named as known
 * gaps, never as a pass:
 *
 * - No `Independent review, head` marker: a review cannot be confirmed from
 *   GitHub. This report reads no local review receipt, so a review the worker
 *   recorded locally and a skipped review look the same here.
 * - The merge receipt records no classes, so a class difference is a known gap
 *   only when every class comes from settlement records (`SETTLEMENT_RECORD_PATH`,
 *   the same paths the settlement exemption judges): the files outside them,
 *   re-classified by the same release classifier, must name no class. Any other
 *   class, such as a src/cli.ts change (operator_authority), stays `mismatch`.
 *
 * A comment read failure is a read failure. A merge whose only problems are
 * these is `unverifiable` with each reason named; any other problem (head
 * moved, a check not green, a marker that does not say "Loosens a gate: no")
 * keeps it `mismatch`. Labelling never makes a merge `verified`.
 */
export const KNOWN_GAPS = {
  review: "a review cannot be confirmed from GitHub",
  classes: "classes not in the receipt",
  unread: "PR comments unread"
} as const;
export type KnownGap = (typeof KNOWN_GAPS)[keyof typeof KNOWN_GAPS];

const fileName = (entry: BatchFileEntry): string => (typeof entry === "string" ? entry : entry.filename);

/** The classes of every changed file except settlement records; null when the files or the classifier are unreadable. */
export function classesOutsideSettlementRecords(facts: GithubPrFacts | { error: string }, classify: ReleaseClassifier | null): string[] | null {
  if (!classify || "error" in facts) return null;
  return classify(facts.files.filter((entry) => !SETTLEMENT_RECORD_PATH.test(fileName(entry))));
}

function knownGap(problem: string, nonSettlementClasses: string[] | null): { gap: KnownGap; text: string } | null {
  if (/^no "Independent review, head" comment names exactly /.test(problem)) {
    return { gap: KNOWN_GAPS.review, text: `Known gap (${KNOWN_GAPS.review}): GitHub has no review marker, and this report reads no local review receipt, so a local review and a skipped one look the same here; ${problem}` };
  }
  const classes = /^classes differ: receipt none, re-classified (.+)$/.exec(problem);
  if (classes) {
    if (nonSettlementClasses === null || nonSettlementClasses.length > 0) return null;
    return { gap: KNOWN_GAPS.classes, text: `Known gap (${KNOWN_GAPS.classes}): the merge receipt records no classes; ${classes[1]} come only from settlement records (PROJECT.md, MISSION_LOG.md, the Plan, archived Asks)` };
  }
  if (/^the PR comments (could not be read|were unreadable|were unusable JSON)/.test(problem)) return { gap: KNOWN_GAPS.unread, text: `Known gap (${KNOWN_GAPS.unread}): ${problem}` };
  return null;
}

export type LabelledMerge = VerifiedMerge & { gaps: KnownGap[] };

/** `nonSettlementClasses`: `classesOutsideSettlementRecords` for the same PR; null (unknown) never labels a class difference a gap. */
export function labelKnownGaps(merge: VerifiedMerge, context: { nonSettlementClasses: string[] | null }): LabelledMerge {
  const labelled = merge.problems.map((problem) => ({ problem, gap: knownGap(problem, context.nonSettlementClasses) }));
  const gaps = [...new Set(labelled.flatMap((entry) => (entry.gap ? [entry.gap.gap] : [])))];
  if (gaps.length === 0) return { ...merge, gaps };
  const onlyGaps = labelled.every((entry) => entry.gap !== null);
  return {
    ...merge,
    problems: labelled.map((entry) => entry.gap?.text ?? entry.problem),
    gaps,
    verdict: merge.verdict === "mismatch" && onlyGaps ? "unverifiable" : merge.verdict
  };
}

/** `arcadia production overnight-report`: read-only, prints one night's report. */
export async function runProductionOvernightReportCommand(options: OvernightReportOptions, deps: OvernightReportDeps = {}): Promise<CommandSuccess<OvernightReportData>> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const night = parseNight(options.night, (deps.now ?? Date.now)());
  if (options.release !== undefined && !/^[0-9a-f]{40}$/.test(options.release)) throw validationError("--release must be a 40-hex go-broker release revision.", { release: options.release });
  const data = await collectOvernightReport(workspacePath, { night, ...(options.release ? { release: options.release } : {}) }, deps);
  return createSuccess({ command: "production.overnight-report", workspace: workspacePath, data });
}

export function renderProductionOvernightReportSuccess(response: CommandSuccess<OvernightReportData>): string[] {
  return response.data.text.split("\n");
}

/** In the message itself, so the outbox recognises a second send for the same night. */
export function overnightEpisodeKey(night: string): string {
  return `Overnight report, night of ${night}`;
}

/** The morning ping: a summary under the outbox's 500 characters; the full report is one command away. */
export function overnightPingMessage(data: Pick<OvernightReportData, "night" | "workerMerges" | "emptyNights" | "nights" | "merges" | "parks" | "text">): string {
  const count = (verdict: VerifiedMerge["verdict"]) => data.merges.filter((m) => m.verdict === verdict).length;
  const heartbeat = (data.text.split("\n")[0] ?? "").replace(/ Host death is detected only at 8 AM, by this report\.$/, "");
  const gaps = [...new Set(data.merges.filter((m) => m.verdict === "unverifiable").flatMap((m) => m.gaps))];
  const message = [
    `${overnightEpisodeKey(data.night)} (9 PM to 8 AM Pacific): ${data.workerMerges} worker merge${data.workerMerges === 1 ? "" : "s"}`
      + ` (${count("verified")} verified, ${count("mismatch")} mismatch, ${count("unverifiable")} unverifiable${gaps.length ? `: ${gaps.join(", ")}` : ""}), ${data.parks} park${data.parks === 1 ? "" : "s"}.`,
    `Nights with no worker merge in the last ${data.nights.length}: ${data.emptyNights.length}.`,
    heartbeat,
    `Full report: arcadia production overnight-report --night ${data.night}`
  ].join(" ");
  return message.length > OPERATOR_PING_MESSAGE_MAX ? `${message.slice(0, OPERATOR_PING_MESSAGE_MAX - 1)}…` : message;
}

// ---------------------------------------------------------------- the timer steps

interface OvernightState {
  schema: typeof STATE_SCHEMA;
  /** The last night whose morning report was queued. */
  deliveredNight: string | null;
  /** The current silence period's record; the same period never pages twice. */
  silence: { period: string; activeSince: number; pagedAt: number | null } | null;
}

function statePath(workspacePath: string): string {
  return path.join(workspacePath, ".arcadia", STATE_FILE);
}

/** An unreadable state reads as empty: the outbox's episode key still stops a second send. */
export function readOvernightState(workspacePath: string): OvernightState {
  try {
    const value = JSON.parse(readFileSync(statePath(workspacePath), "utf8")) as Partial<OvernightState>;
    if (value.schema !== STATE_SCHEMA) throw new Error("unknown schema");
    const silence = value.silence && typeof value.silence.period === "string" && typeof value.silence.activeSince === "number"
      ? { period: value.silence.period, activeSince: value.silence.activeSince, pagedAt: typeof value.silence.pagedAt === "number" ? value.silence.pagedAt : null }
      : null;
    return { schema: STATE_SCHEMA, deliveredNight: typeof value.deliveredNight === "string" ? value.deliveredNight : null, silence };
  } catch {
    return { schema: STATE_SCHEMA, deliveredNight: null, silence: null };
  }
}

function writeOvernightState(workspacePath: string, state: OvernightState): void {
  const target = statePath(workspacePath);
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state)}\n`, "utf8");
  try { renameSync(temporary, target); } finally { try { unlinkSync(temporary); } catch { /* renamed */ } }
}

export interface NightSilenceFacts {
  active: boolean;
  /** When the policy last changed while Active (its updated_at); null when Off. */
  activeSince: number | null;
  lastMergeAt: number | null;
  lastParkAt: number | null;
}

/** Read-only: the policy, the newest worker merge receipt and the newest park. Throws when the policy cannot be read. */
export function readNightSilenceFacts(workspacePath: string): NightSilenceFacts {
  return withReadOnlyDatabase(workspacePath, (db) => {
    const read = readProductionPolicySafely(db);
    if (read.status !== "ok") throw new Error(`the production policy could not be read: ${read.reason}`);
    const active = read.policy.desiredState === "active";
    const merge = hasTable(db, "production_worker_merges")
      ? (db.prepare("SELECT MAX(updated_at) AS at FROM production_worker_merges WHERE outcome = 'merged'").get() as { at: string | null }).at
      : null;
    const park = hasTable(db, "production_park_receipts")
      ? (db.prepare("SELECT MAX(parked_at) AS at FROM production_park_receipts").get() as { at: number | null }).at
      : null;
    return { active, activeSince: active ? Date.parse(read.policy.updatedAt) : null, lastMergeAt: merge ? Date.parse(merge) : null, lastParkAt: park };
  });
}

export interface OvernightTimerDependencies {
  now?: () => number;
  readSilenceFacts?: (workspacePath: string) => NightSilenceFacts;
  buildReport?: (workspacePath: string, night: string) => Promise<OvernightReportData>;
  queuePing?: (input: LivenessPingInput) => { id: string; deduplicated?: boolean };
  silenceHours?: number;
}

export interface OvernightTimerData {
  morning: { night: string; outcome: "queued" | "already_sent"; pingId: string | null; message: string | null };
  silence: { period: string | null; outcome: "paged" | "quiet" | "inactive"; pingId: string | null; message: string | null };
  /** Failures of either step; the caller adds them to the timer's failures. Neither stops the other. */
  errors: string[];
}

function queueThroughPing(input: LivenessPingInput): { id: string; deduplicated: boolean } {
  const queued = runPingSendCommand(input).data;
  return { id: queued.ping.id, deduplicated: queued.deduplicated };
}

/**
 * One timer run of both steps, on `production liveness-check`. The morning
 * report for the last ended night is queued once: only when this state has not
 * recorded that night, and a queue failure leaves the state unchanged so the
 * next run retries, while the outbox's episode key stops a duplicate if only
 * the state write was lost. The silence page follows `decideNightSilence`.
 */
export async function runOvernightTimerStep(
  options: { workspace: string; dashboardUrl?: string },
  deps: OvernightTimerDependencies = {}
): Promise<OvernightTimerData> {
  const now = (deps.now ?? Date.now)();
  const workspacePath = options.workspace;
  const queue = deps.queuePing ?? queueThroughPing;
  const link = dashboardLink(options.dashboardUrl, "/production");
  const state = readOvernightState(workspacePath);
  const errors: string[] = [];
  let next: OvernightState = state;

  const night = lastCompletedNight(now);
  let morning: OvernightTimerData["morning"] = { night, outcome: "already_sent", pingId: null, message: null };
  if (state.deliveredNight === null || state.deliveredNight < night) {
    try {
      const data = await (deps.buildReport ?? ((workspace, n) => collectOvernightReport(workspace, { night: n }, { now: () => now })))(workspacePath, night);
      const message = overnightPingMessage(data);
      const queued = queue({ workspace: workspacePath, message, kind: "fyi", report: true, link, agent: OVERNIGHT_PING_AGENT, episodeKey: overnightEpisodeKey(night), now: new Date(now) });
      morning = { night, outcome: queued.deduplicated ? "already_sent" : "queued", pingId: queued.id, message: queued.deduplicated ? null : message };
      next = { ...next, deliveredNight: night };
    } catch (error) {
      errors.push(`the morning report for the night of ${night} was not queued and will be retried: ${errorText(error)}`);
    }
  }

  let silence: OvernightTimerData["silence"] = { period: null, outcome: "inactive", pingId: null, message: null };
  try {
    const facts = (deps.readSilenceFacts ?? readNightSilenceFacts)(workspacePath);
    if (facts.active && facts.activeSince !== null && Number.isFinite(facts.activeSince)) {
      const period = silencePeriod(now);
      const prior = state.silence;
      const pagedAt = prior && prior.period === period && prior.activeSince === facts.activeSince ? prior.pagedAt : null;
      const decision = decideNightSilence({ activeSince: facts.activeSince, lastMergeAt: facts.lastMergeAt, lastParkAt: facts.lastParkAt, pagedAt }, now, deps.silenceHours ?? NIGHT_SILENCE_HOURS_DEFAULT);
      silence = { period, outcome: "quiet", pingId: null, message: null };
      if (decision.page) {
        const message = `${decision.page} Night of ${period}.`;
        const queued = queue({ workspace: workspacePath, message, kind: "attention", link, agent: NIGHT_SILENCE_PING_AGENT, episodeKey: `Night of ${period}.`, now: new Date(now) });
        silence = { period, outcome: queued.deduplicated ? "quiet" : "paged", pingId: queued.id, message: queued.deduplicated ? null : message };
      }
      next = { ...next, silence: { period, activeSince: facts.activeSince, pagedAt: decision.pagedAt } };
    }
  } catch (error) {
    errors.push(`the night-silence check did not run: ${errorText(error)}`);
  }

  if (JSON.stringify(next) !== JSON.stringify(state)) {
    try { writeOvernightState(workspacePath, next); } catch (error) { errors.push(`the overnight state was not saved: ${errorText(error)}`); }
  }
  return { morning, silence, errors };
}

/** Quiet on a run with nothing to say: launchd keeps this output, once a minute. */
export function renderOvernightTimerLines(data: OvernightTimerData, stamp = new Date().toISOString()): string[] {
  const lines: string[] = [];
  if (data.morning.message !== null) lines.push(`${stamp} queued ping ${data.morning.pingId}: ${data.morning.message}`);
  if (data.silence.message !== null) lines.push(`${stamp} queued ping ${data.silence.pingId}: ${data.silence.message}`);
  return lines;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
