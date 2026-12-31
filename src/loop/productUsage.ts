/**
 * Whether people find, use and buy each live product, from reports the host
 * already has. Arcadia reads files only: no analytics provider is queried, no
 * key is read and nothing is collected here.
 *
 * Two kinds of source, both named only in the host's own Project settings:
 * - "site-analytics": the daily `latest.json` written by the operator's
 *   private analytics package (format 1). A value it didn't get is null, a
 *   source that failed has `error`, one not configured has `skipped`.
 * - "saved-report": a Project's own saved weekly report, read through that
 *   Project's own reader module, run in a separate Node process.
 *
 * Unknown is never zero: a metric is measured (with its source and date),
 * not connected (with why, and the prepared step when there is one) or
 * unavailable (the report is old, failed or unreadable, said in words).
 */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { channelOf, type ReleaseWatch } from "./releases.js";
import type { CustomerPage } from "./customerPages.js";

const DAY = 86_400_000;
/** The daily job reports yesterday (UTC); a report two days older than that has stopped. */
const DAILY_STALE_DAYS = 2;
/** A weekly report is written once a week; give it a day's grace. */
const WEEKLY_STALE_DAYS = 8;
const RATING_WEEKS = 4;

/** One prepared operator step that connects a missing source. Workers never look for, create or test the key. */
export interface UsageSetup {
  /** The exact page where the operator makes the read-only key. */
  page: string;
  /** The access to choose there, read-only. */
  access: string;
  /** Where the key goes on this host. */
  keyPlace: string;
  /** About how long the step takes. */
  minutes: number;
  /** The one command the operator runs afterwards, if any. */
  command?: string;
}

export interface UsageSource {
  kind: "site-analytics" | "saved-report";
  /** Absolute path of the report file on this host. */
  report: string;
  /** site-analytics: the site's key in the report. */
  site?: string;
  /** site-analytics: event names that count as enquiries, and as sales. */
  enquiries?: string[];
  sales?: string[];
  /** saved-report: the Project's own reader module (absolute path) and the function it exports. */
  reader?: string;
  export?: string;
  /** How a missing report gets connected: one prepared operator step. */
  setup?: UsageSetup;
}

export interface UsageWeek {
  start: string; end: string; value: number | null; count?: number;
  /** The provider worked it out from a sample, so it can be far off. */
  estimate?: true;
}
export type UsageMetric =
  | { state: "measured"; source: string; asOf: string; weeks: UsageWeek[]; stale: string | null; note: string | null }
  | { state: "not-connected"; why: string; setup?: UsageSetup; sourceIndex?: number }
  | { state: "unavailable"; source: string; asOf: string | null; why: string; sourceIndex?: number };
export type UsageKey = "visitors" | "installs" | "enquiries" | "sales" | "ratings";
export interface UsageLine { key: UsageKey; label: string; metric: UsageMetric }
export interface ProductUsage {
  slug: string; title: string; live: boolean; lines: UsageLine[];
  changes?: string[];
  /** Absent on a product that isn't live. */
  counting?: CountingView;
  /** The site's own named events, from its daily report; null when no daily report is set up for it. */
  events?: UsageEvents | null;
  /** The latest full daily report this host keeps beside the data, and its day; null when there is none. */
  fullReport?: { day: string | null } | null;
}

/**
 * Whether a live product's visits are counted: the one choice its host
 * settings hold. Unset shows as needing a choice, never as counted.
 */
export type CountingChoice =
  | { choice: "counted" }
  | { choice: "counted-elsewhere"; where: string }
  | { choice: "not-counted"; reason: string };

/**
 * The choice, said in words, and for "counted" what the daily report shows:
 * confirmed (in the report with visits), absent (not in it, or it doesn't
 * count this site's visits), no-visits (in it, nothing counted yet) or
 * unknown (no report to check, or it can't be read). Unknown is never zero.
 */
export interface CountingView {
  choice: CountingChoice["choice"] | "needs-choice";
  /** The choice and its check, short: "Counted, checked", "Not counted", "Needs a choice". */
  label: string;
  /** What it rests on: where, why, or what the report shows. */
  words: string;
  check: "confirmed" | "absent" | "no-visits" | "unknown" | null;
  source: string | null;
  asOf: string | null;
}

/** A site's own named events over the report's last seven days: names and counts only, never their details. */
export type UsageEvents =
  | { state: "measured"; source: string; asOf: string; start: string; end: string; events: { name: string; value: number | null }[]; stale: string | null }
  | { state: "not-connected" | "unavailable"; why: string; sourceIndex?: number };

export interface UsageProject { slug: string; title: string; releases?: ReleaseWatch[]; customerPages?: CustomerPage[]; usage?: UsageSource[]; counting?: CountingChoice; siteAddress?: string }
export interface RatingSample { week: string; at: string; average: number; count: number }

const SETUP_KEYS = ["page", "access", "keyPlace", "minutes", "command"];
const text = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const names = (value: unknown) => value === undefined || (Array.isArray(value) && value.length <= 10 && value.every((name) => typeof name === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(name)));

export function usageSourcesProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > 4) return "Usage sources must be a list of at most four.";
  for (const source of value as UsageSource[]) {
    if (!source || (source.kind !== "site-analytics" && source.kind !== "saved-report")) return "Each usage source is site-analytics or saved-report.";
    if (!text(source.report, 500) || !path.isAbsolute(source.report)) return "Each usage source needs the report's absolute path on this host.";
    if (source.kind === "site-analytics") {
      if (!text(source.site, 80)) return "A site-analytics source needs the site's key in the report.";
      if (!names(source.enquiries) || !names(source.sales)) return "Enquiry and sale events are lists of lower snake case event names.";
    } else if (!text(source.reader, 500) || !path.isAbsolute(source.reader!) || !text(source.export, 80) || !/^[A-Za-z_$][\w$]*$/.test(source.export!)) {
      return "A saved-report source needs its reader module's absolute path and the function it exports.";
    }
    const setup = source.setup;
    if (setup !== undefined) {
      if (!setup || Object.keys(setup).some((key) => !SETUP_KEYS.includes(key))) return "A setup step has page, access, keyPlace, minutes and an optional command.";
      if (!text(setup.page, 300) || !/^https:\/\//.test(setup.page)) return "A setup step's page is an https address.";
      if (!text(setup.access, 200) || !text(setup.keyPlace, 200)) return "A setup step says which read-only access to choose and where the key goes.";
      if (!Number.isInteger(setup.minutes) || setup.minutes < 1 || setup.minutes > 60) return "A setup step takes 1 to 60 minutes.";
      if (setup.command !== undefined && !text(setup.command, 2000)) return "A setup command is 1 to 2,000 characters.";
    }
  }
  return null;
}

const day = (value: string) => value.slice(0, 10);
const validDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(Date.parse(value.slice(0, 10)));
const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const shift = (value: string, days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const ageDays = (at: string, now: Date) => (now.getTime() - Date.parse(at)) / DAY;

type Found = Partial<Record<UsageKey, UsageMetric>>;

/** A whole report that is missing or failed speaks for every line it would have filled; its step shows once. */
function whole(source: UsageSource, metric: UsageMetric): Found {
  const keys: UsageKey[] = source.kind === "saved-report" ? ["visitors", "enquiries"]
    : ["visitors", ...(source.enquiries?.length ? ["enquiries" as const] : []), ...(source.sales?.length ? ["sales" as const] : [])];
  // Keep the shared object until measured lines from other sources have won.
  return Object.fromEntries(keys.map((key) => [key, metric]));
}

function readJson(file: string): { ok: true; data: unknown } | { ok: false; missing: boolean; why: string } {
  try {
    return { ok: true, data: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { ok: false, missing, why: missing ? "The report file isn't there yet." : "The report file can't be read." };
  }
}

const SITE_ANALYTICS = "Cloudflare Web Analytics, from the daily site-analytics report";
const dailyFailure = (error: unknown) => `The last daily run failed${typeof error === "string" ? `: ${error.slice(0, 200)}` : "."}`;

/** Each period's `sampleInterval` is how many visits one read visit stands for: 1 is a full count. Older reports lack it. */
interface HistoryRow { kind?: unknown; start?: unknown; end?: unknown; visits?: unknown; sampleInterval?: unknown }
interface SiteRow { key?: unknown; status?: unknown; traffic?: { value?: { history?: unknown; week?: { visits?: unknown } }; error?: unknown; skipped?: unknown }; events?: { value?: { rows?: unknown; datasetPending?: unknown } | null; error?: unknown; skipped?: unknown } }

/** The daily report as data. Totals only; the file holds no token, account or site tag. */
function siteAnalytics(source: UsageSource, now: Date): Found {
  const read = readJson(source.report);
  if (!read.ok) {
    return whole(source, read.missing
      ? { state: "not-connected", why: "The daily site-analytics job hasn't written its report on this Mac yet.", ...(source.setup ? { setup: source.setup } : {}) }
      : { state: "unavailable", source: SITE_ANALYTICS, asOf: null, why: read.why });
  }
  const report = read.data as { format?: unknown; reportDay?: unknown; status?: unknown; error?: unknown; sites?: unknown };
  const fail = (why: string, asOf: string | null = null): Found => whole(source, { state: "unavailable", source: SITE_ANALYTICS, asOf, why });
  if (report?.format !== 1) return fail("The report is in a format Arcadia doesn't know.");
  const asOf = validDay(report.reportDay) ? day(report.reportDay) : null;
  if (report.status === "Unavailable") return fail(dailyFailure(report.error), asOf);
  if (!asOf || !Array.isArray(report.sites)) return fail("The report has no report day or sites.");
  const site = (report.sites as SiteRow[]).find((row) => row?.key === source.site);
  if (!site) return fail("This site isn't in the daily report.", asOf);
  const yesterday = shift(now.toISOString().slice(0, 10), -1);
  const stale = asOf < shift(yesterday, -(DAILY_STALE_DAYS - 1))
    ? `Old: the latest report is for ${asOf}; the daily job hasn't updated it since.` : null;
  const note = site.status === "Collected" ? null : `The report marks this site ${String(site.status)}.`;
  const found: Found = {};

  const traffic = site.traffic;
  if (traffic?.skipped) found.visitors = { state: "not-connected", why: "The daily report doesn't count visits for this site." };
  else if (traffic?.error || !Array.isArray(traffic?.value?.history)) found.visitors = { state: "unavailable", source: SITE_ANALYTICS, asOf, why: "The report couldn't count visits for this site." };
  else {
    const summary = traffic.value.week;
    const lastEnd = shift(asOf, 1);
    const weeks: UsageWeek[] = (traffic.value.history as HistoryRow[])
      .filter((row) => row?.kind === "weekly" && validDay(row.start) && validDay(row.end))
      .map((row) => {
        const end = day(row.end as string), visits = count(row.visits);
        // The report also gives the last seven days on their own. When the two disagree, neither can be trusted.
        const value = summary && end === lastEnd && count(summary.visits) !== visits ? null : visits;
        return { start: day(row.start as string), end, value, ...(value !== null && Number(row.sampleInterval) > 1 ? { estimate: true as const } : {}) };
      });
    const estimates = weeks.some((week) => week.estimate) ? " \"About\" marks an estimate from a sample, which can be far off for a small site." : "";
    found.visitors = { state: "measured", source: SITE_ANALYTICS, asOf, weeks, stale, note: `${note ?? "Visits, not people."}${estimates}` };
  }

  const events = site.events;
  // The report counts events over the seven days up to and including its report day.
  const window = { start: shift(asOf, -6), end: shift(asOf, 1) };
  const eventMetric = (wanted: string[] | undefined, what: string): UsageMetric => {
    if (!wanted?.length) return { state: "not-connected", why: `No event in the daily report is counted as ${what} for this site.` };
    if (events?.skipped) return { state: "not-connected", why: "The daily report doesn't count events for this site." };
    if (events?.error) return { state: "unavailable", source: SITE_ANALYTICS, asOf, why: "The report couldn't count events for this site." };
    if (events?.value?.datasetPending) return { state: "unavailable", source: SITE_ANALYTICS, asOf, why: "The site's event store has no events yet." };
    if (!Array.isArray(events?.value?.rows)) return { state: "unavailable", source: SITE_ANALYTICS, asOf, why: "The report has no event counts for this site." };
    const rows = (events.value.rows as { event?: unknown; week?: unknown }[]).filter((row) => typeof row?.event === "string" && wanted.includes(row.event));
    const values = rows.map((row) => count(row.week));
    // No row at all can't tell "none happened" from "the site doesn't send that event": unknown, not zero.
    const value = !rows.length || values.includes(null) ? null : values.reduce<number>((sum, n) => sum + (n ?? 0), 0);
    return { state: "measured", source: "Events counted by the site, from the daily site-analytics report", asOf, weeks: [{ ...window, value }], stale,
      note: rows.length ? "Only the last seven days: the report keeps no older event weeks. Counts are a floor."
        : `The report has no ${wanted.join(" or ")} event in the last seven days: none happened, or the site doesn't send it.` };
  };
  found.enquiries = eventMetric(source.enquiries, "an enquiry");
  found.sales = eventMetric(source.sales, "a sale");
  return found;
}

type SiteReport =
  | { kind: "missing" }
  | { kind: "bad"; why: string; asOf: string | null; eventWhy?: string }
  | { kind: "ok"; asOf: string; site: SiteRow | null; stale: boolean };

/** The daily report's row for this source's site, for the counting check and the events list. */
function readSiteReport(source: UsageSource, now: Date): SiteReport {
  const read = readJson(source.report);
  if (!read.ok) return read.missing ? { kind: "missing" } : { kind: "bad", why: read.why, asOf: null };
  const report = read.data as { format?: unknown; reportDay?: unknown; status?: unknown; error?: unknown; sites?: unknown };
  if (report?.format !== 1) return { kind: "bad", why: "The report is in a format Arcadia doesn't know.", asOf: null };
  const asOf = validDay(report.reportDay) ? day(report.reportDay) : null;
  if (report.status === "Unavailable") return { kind: "bad", why: "The last daily run failed.", eventWhy: dailyFailure(report.error), asOf };
  if (!asOf || !Array.isArray(report.sites)) return { kind: "bad", why: "The report has no report day or sites.", asOf };
  const yesterday = shift(now.toISOString().slice(0, 10), -1);
  const site = (report.sites as SiteRow[]).find((row) => row?.key === source.site) ?? null;
  return { kind: "ok", asOf, site, stale: asOf < shift(yesterday, -(DAILY_STALE_DAYS - 1)) };
}

const EVENT_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/** Every named event the site sent in the report's last seven days, summed by name. A count the report didn't get stays unknown. */
function siteEvents(source: UsageSource, now: Date): UsageEvents {
  const found = readSiteReport(source, now);
  if (found.kind === "missing") return { state: "not-connected", why: "The daily site-analytics job hasn't written its report on this Mac yet." };
  if (found.kind === "bad") return { state: "unavailable", why: found.eventWhy ?? found.why };
  if (!found.site) return { state: "unavailable", why: "This site isn't in the daily report." };
  const events = found.site.events;
  if (events?.skipped) return { state: "not-connected", why: "The daily report doesn't count events for this site." };
  if (events?.error) return { state: "unavailable", why: "The report couldn't count events for this site." };
  if (events?.value?.datasetPending) return { state: "unavailable", why: "The site's event store has no events yet." };
  if (!Array.isArray(events?.value?.rows)) return { state: "unavailable", why: "The report has no event counts for this site." };
  const sums = new Map<string, number | null>();
  for (const row of events.value.rows as { event?: unknown; week?: unknown }[]) {
    if (typeof row?.event !== "string" || !EVENT_NAME.test(row.event)) continue;
    const value = count(row.week), before = sums.get(row.event);
    sums.set(row.event, before === undefined ? value : before === null || value === null ? null : before + value);
  }
  return {
    state: "measured", source: "Events counted by the site, from the daily site-analytics report", asOf: found.asOf,
    start: shift(found.asOf, -6), end: shift(found.asOf, 1),
    events: [...sums].map(([name, value]) => ({ name, value })).sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name)),
    stale: found.stale ? `Old: the latest report is for ${found.asOf}; the daily job hasn't updated it since.` : null
  };
}

/** The full daily report written beside its data (latest.json → latest.html), when this host has one. */
export function fullReportFile(source: UsageSource): string | null {
  if (source.kind !== "site-analytics" || path.extname(source.report) !== ".json") return null;
  const file = source.report.slice(0, -".json".length) + ".html";
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

const COUNTING_KEYS: Record<CountingChoice["choice"], string[]> = { counted: ["choice"], "counted-elsewhere": ["choice", "where"], "not-counted": ["choice", "reason"] };

export function countingProblem(value: unknown): string | null {
  const choice = (value as { choice?: unknown } | null)?.choice;
  if (!value || typeof value !== "object" || typeof choice !== "string" || !(choice in COUNTING_KEYS)) {
    return "Counting is counted, counted-elsewhere (with where) or not-counted (with a reason).";
  }
  const keys = COUNTING_KEYS[choice as CountingChoice["choice"]];
  if (Object.keys(value).some((key) => !keys.includes(key))) return `A ${choice} choice has only ${keys.join(" and ")}.`;
  const record = value as Record<string, unknown>;
  if (choice === "counted-elsewhere" && !text(record.where, 200)) return "Say where it is counted, in 1 to 200 characters.";
  if (choice === "not-counted" && !text(record.reason, 300)) return "Give the reason it isn't counted, in 1 to 300 characters.";
  return null;
}

const endSentence = (value: string) => /[.!?]$/.test(value.trim()) ? value.trim() : `${value.trim()}.`;
const NEEDS_CHOICE = "Choose one: counted, counted elsewhere, or not counted with a reason.";
const CHECK_LABEL = { confirmed: "checked", absent: "not in the daily report", "no-visits": "no visits yet", unknown: "can't be checked" } as const;

/** Days count too: a site counted since yesterday may have no weekly total yet. */
const hasVisits = (site: SiteRow | null) => Array.isArray(site?.traffic?.value?.history)
  && (site.traffic.value.history as HistoryRow[]).some((row) => (count(row?.visits) ?? 0) > 0);

/** The product's counting choice, and for "counted" what the daily report says about it. */
export function countingView(project: UsageProject, now: Date): CountingView {
  const counting = project.counting;
  const none = { check: null, source: null, asOf: null };
  if (!counting || countingProblem(counting)) {
    const seen = (project.usage ?? []).filter((source) => source.kind === "site-analytics")
      .map((source) => readSiteReport(source, now)).find((found) => found.kind === "ok" && hasVisits(found.site));
    // The choice stays the operator's, but the question is a different one when the visits are already there.
    return seen?.kind === "ok"
      ? { choice: "needs-choice", label: "Counted already, to confirm", words: `Its visits are in the daily report for ${seen.asOf}. Choose counted to confirm it.`, check: null, source: SITE_ANALYTICS, asOf: seen.asOf }
      : { choice: "needs-choice", label: "Needs a choice", words: NEEDS_CHOICE, ...none };
  }
  if (counting.choice === "counted-elsewhere") return { choice: counting.choice, label: "Counted elsewhere", words: endSentence(counting.where), ...none };
  if (counting.choice === "not-counted") return { choice: counting.choice, label: "Not counted", words: endSentence(counting.reason), ...none };
  const sources = (project.usage ?? []).filter((source) => source.kind === "site-analytics");
  const said = (check: NonNullable<CountingView["check"]>, words: string, asOf: string | null = null): CountingView =>
    ({ choice: "counted", label: `Counted, ${CHECK_LABEL[check]}`, words, check, source: sources.length ? SITE_ANALYTICS : null, asOf });
  if (!sources.length) return said("unknown", "No daily report is set up for it on this host, so the claim can't be checked.");
  // Any one site of the product in the report with visits confirms it; otherwise the first source's words stand.
  let first: CountingView | null = null;
  for (const source of sources) {
    const found = readSiteReport(source, now);
    let view: CountingView;
    if (found.kind === "missing") view = said("unknown", "The daily report isn't on this Mac yet, so the claim can't be checked.");
    else if (found.kind === "bad") view = said("unknown", `The daily report can't be read for this: ${found.why}`, found.asOf);
    else {
      const old = found.stale ? " The report is old: the daily job hasn't updated it since." : "";
      const traffic = found.site?.traffic;
      if (!found.site) view = said("absent", `This site isn't in the daily report for ${found.asOf}.${old}`, found.asOf);
      else if (traffic?.skipped) view = said("absent", `The daily report for ${found.asOf} doesn't count this site's visits.${old}`, found.asOf);
      else if (traffic?.error || !Array.isArray(traffic?.value?.history)) view = said("unknown", `The daily report for ${found.asOf} couldn't count this site's visits.${old}`, found.asOf);
      else if (hasVisits(found.site)) view = said("confirmed", `Visits are in the daily report for ${found.asOf}.${old}`, found.asOf);
      // The daily job writes null when Cloudflare has no page loads for a period: none recorded yet, which is not a count of zero.
      else view = said("no-visits", `It is in the daily report for ${found.asOf}, with no visits recorded yet.${old}`, found.asOf);
    }
    if (view.check === "confirmed") return view;
    first ??= view;
  }
  return first!;
}

/** Counting for live products and explicitly counted sites, in the one list across Projects. */
export function siteCounting(projects: UsageProject[], now: Date) {
  return projects.filter((project) => isLive(project) || (project.counting?.choice === "counted" && project.siteAddress)).map((project) => ({
    slug: project.slug, title: project.title, counting: countingView(project, now),
    pages: [...new Set([
      ...(project.siteAddress ? [project.siteAddress] : []),
      ...(project.releases ?? []).flatMap((watch) => watch.kind === "site" ? [watch.url] : []),
      ...(project.customerPages ?? []).map((page) => page.url)
    ])]
  }));
}

const hasSite = (project: UsageProject) => (project.releases ?? []).some((watch) => watch.kind !== "app-store") || !!project.customerPages?.length || !!project.usage?.length;
const isLive = (project: UsageProject) => hasSite(project) || (project.releases ?? []).some((watch) => watch.kind === "app-store");

/** What the child process prints: the reader's totals only, never its saved text. */
interface ReaderOutput {
  generatedAt?: unknown;
  refresh?: unknown;
  weekly?: { start?: unknown; end?: unknown; value?: unknown; status?: unknown }[];
  requests?: { label?: unknown; value?: unknown; status?: unknown }[];
  paid?: { value?: unknown; status?: unknown } | null;
  period?: { start?: unknown; end?: unknown } | null;
}

// Runs in its own Node process with no secrets in its environment, so the reader can't block or crash the app.
const READER_SCRIPT = `
const [module, name, file] = process.argv.slice(1);
const { pathToFileURL } = await import("node:url");
const { readFileSync } = await import("node:fs");
const read = (await import(pathToFileURL(module).href))[name];
const report = read(readFileSync(file, "utf8"));
process.stdout.write(JSON.stringify({ generatedAt: report?.generatedAt ?? null, refresh: report?.refresh ?? null,
  period: report?.period ? { start: report.period.start, end: report.period.end } : null,
  weekly: report?.visits?.weekly ?? null, requests: report?.acceptedRequests?.items ?? null, paid: report?.paidPage ?? null }));
`;

export type ReaderRun = (reader: string, name: string, report: string) => { ok: true; output: string } | { ok: false; why: string };

export const runReader: ReaderRun = (reader, name, report) => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", READER_SCRIPT, reader, name, report], {
    encoding: "utf8", timeout: 10_000, maxBuffer: 1 << 20, env: { PATH: process.env.PATH ?? "" }, stdio: ["ignore", "pipe", "pipe"]
  });
  if (result.error || result.status !== 0) return { ok: false, why: "The Project's own reader couldn't read its saved report." };
  return { ok: true, output: result.stdout };
};

const READER_RETRY_MS = 60_000;
const readerCache = new Map<string, { result: ReturnType<ReaderRun>; retryAt: number }>();
const stamp = (file: string) => {
  try {
    const { mtimeMs, size } = statSync(file);
    return `${mtimeMs}:${size}`;
  } catch {
    return null;
  }
};

const SAVED_REPORT = "The Project's own saved weekly report";

function savedReport(source: UsageSource, now: Date, run: ReaderRun): Found {
  const reportStamp = stamp(source.report);
  const fail = (why: string, asOf: string | null = null): Found => whole(source, { state: "unavailable", source: SAVED_REPORT, asOf, why });
  if (!reportStamp) return source.setup
    ? whole(source, { state: "not-connected", why: "The weekly report hasn't been written on this Mac yet.", setup: source.setup })
    : fail("The saved weekly report isn't there.");
  const readerStamp = stamp(source.reader!);
  if (!readerStamp) return fail("The Project's own reader isn't there.");
  // Retry once on the next read, then at most once a minute while failing.
  // Never loop on the synchronous child process or expire a successful read.
  const key = [source.reader, source.export, source.report, reportStamp, readerStamp].join("\n");
  let cached = readerCache.get(key);
  if (!cached || (!cached.result.ok && now.getTime() >= cached.retryAt)) {
    const result = run(source.reader!, source.export!, source.report);
    cached = { result, retryAt: cached ? now.getTime() + READER_RETRY_MS : now.getTime() };
    if (readerCache.size > 50) readerCache.clear();
    readerCache.set(key, cached);
  }
  const { result } = cached;
  if (!result.ok) return fail(result.why);
  let data: ReaderOutput;
  try {
    data = JSON.parse(result.output) as ReaderOutput;
  } catch {
    return fail("The Project's own reader answered with something Arcadia can't read.");
  }
  const generatedAt = typeof data.generatedAt === "string" && Number.isFinite(Date.parse(data.generatedAt)) ? data.generatedAt : null;
  if (!generatedAt) return fail("The saved report has no date, so its numbers can't be trusted.");
  const asOf = day(generatedAt);
  if (data.refresh === "unavailable") return fail("The last weekly run failed to collect.", asOf);
  const stale = ageDays(generatedAt, now) > WEEKLY_STALE_DAYS ? `Old: the latest report was written on ${asOf}; the weekly job hasn't updated it since.` : null;
  const note = data.refresh === "collected" ? null : "The report says it is partial.";
  const found: Found = {};
  const weeks = Array.isArray(data.weekly) ? data.weekly.filter((row) => validDay(row?.start) && validDay(row?.end))
    .map((row) => ({ start: day(row.start as string), end: day(row.end as string), value: row.status === "measured" ? count(row.value) : null })) : [];
  found.visitors = weeks.length
    ? { state: "measured", source: SAVED_REPORT, asOf, weeks, stale, note: note ?? "Visits, not people." }
    : { state: "unavailable", source: SAVED_REPORT, asOf, why: "The saved report has no weekly visits." };
  const period = validDay(data.period?.start) && validDay(data.period?.end) ? { start: day(data.period.start), end: day(data.period.end) } : null;
  if (Array.isArray(data.requests) && data.requests.length && period) {
    const values = data.requests.map((row) => row?.status === "measured" ? count(row.value) : null);
    const value = values.includes(null) ? null : values.reduce<number>((sum, n) => sum + (n ?? 0), 0);
    found.enquiries = { state: "measured", source: SAVED_REPORT, asOf, weeks: [{ ...period, value }], stale,
      note: value === null ? "Part of the requests couldn't be counted this week." : "Requests the site accepted this week; not every one is a client." };
  } else found.enquiries = { state: "unavailable", source: SAVED_REPORT, asOf, why: "The saved report has no request counts for its week." };
  if (data.paid && period) {
    const value = data.paid.status === "measured" ? count(data.paid.value) : null;
    found.sales = { state: "measured", source: SAVED_REPORT, asOf, weeks: [{ ...period, value }], stale, note: "Visits to the payment success page this week." };
  }
  return found;
}

/** The ISO week's Monday (UTC) that holds this time. */
export function ratingWeek(at: Date): string {
  const dayOfWeek = (at.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() - dayOfWeek)).toISOString().slice(0, 10);
}

/** Keep the latest public rating of each week, the last four weeks. */
export function addRatingSample(samples: RatingSample[] | undefined, at: Date, rating: { average: number; count: number }): RatingSample[] {
  const week = ratingWeek(at);
  // Concurrent checks can finish out of order: an older reading never replaces a newer one.
  if ((samples ?? []).some((sample) => sample.week === week && sample.at >= at.toISOString())) return samples!;
  const rest = (samples ?? []).filter((sample) => sample.week !== week);
  return [...rest, { week, at: at.toISOString(), ...rating }].sort((a, b) => a.week.localeCompare(b.week)).slice(-RATING_WEEKS);
}

function ratingsMetric(samples: RatingSample[] | undefined, now: Date): UsageMetric {
  if (!samples?.length) return { state: "not-connected", why: "No public rating saved yet: the App Store listing shows none for this app, or the health check hasn't read it since this was set up." };
  const last = samples.at(-1)!;
  return {
    state: "measured", source: "The App Store's public listing", asOf: day(last.at),
    weeks: samples.map((sample) => ({ start: sample.week, end: shift(sample.week, 7), value: sample.average, count: sample.count })),
    stale: ageDays(last.at, now) > 2 ? `Old: last read on ${day(last.at)}.` : null,
    note: "The average of all ratings, with how many there are. Weeks start when Arcadia first read it."
  };
}

const NO_STORE_READER = "Arcadia can't read App Store Connect yet, so no key is asked for. Installs and sales stay unknown until that reader is built.";

/** Each Project's lines. Reads files only and reuses successful reads until a file changes. */
export function productUsage(projects: UsageProject[], ratings: Record<string, RatingSample[]>, now: Date, run: ReaderRun = runReader): ProductUsage[] {
  return projects.map((project) => {
    const apps = (project.releases ?? []).filter((watch) => watch.kind === "app-store");
    const site = hasSite(project);
    const live = isLive(project);
    if (!live) return { slug: project.slug, title: project.title, live, lines: [] };
    const found: Found = {};
    const sources = project.usage ?? [];
    for (const [index, source] of sources.entries()) {
      const read = source.kind === "site-analytics" ? siteAnalytics(source, now) : savedReport(source, now, run);
      for (const [key, metric] of Object.entries(read) as [UsageKey, UsageMetric][]) {
        // Distinguish identical errors from different reports without sending host paths.
        if (sources.length > 1 && metric.state !== "measured") metric.sourceIndex = index;
        // A measured line wins; otherwise the first source's words stand.
        if (!found[key] || (found[key].state !== "measured" && metric.state === "measured")) found[key] = metric;
      }
    }
    const none = (what: string): UsageMetric => ({ state: "not-connected", why: project.usage?.length ? `None of this product's reports counts ${what}.` : "No report is set up for this product on this host." });
    const lines: UsageLine[] = [];
    if (site) {
      lines.push({ key: "visitors", label: "Visitors", metric: found.visitors ?? none("visitors") });
      lines.push({ key: "enquiries", label: "Enquiries", metric: found.enquiries ?? none("enquiries") });
    }
    if (apps.length) lines.push({ key: "installs", label: "Installs", metric: { state: "not-connected", why: NO_STORE_READER } });
    lines.push({ key: "sales", label: "Sales", metric: found.sales ?? (apps.length && !site ? { state: "not-connected", why: NO_STORE_READER } : none("sales")) });
    for (const app of apps) {
      const channel = channelOf(app);
      lines.push({ key: "ratings", label: apps.length > 1 ? `App Store ratings (${channel.slice("app-store:".length)})` : "App Store ratings", metric: ratingsMetric(ratings[channel], now) });
    }
    // The first remaining line for each missing report owns its prepared step.
    const shown = new Set<UsageMetric>();
    for (const line of lines) {
      const { metric } = line;
      if (metric.state !== "not-connected" || !metric.setup) continue;
      if (shown.has(metric)) {
        line.metric = { ...metric };
        delete line.metric.setup;
      } else shown.add(metric);
    }
    const daily = sources.filter((source) => source.kind === "site-analytics");
    const events = daily.length ? daily.map((source) => siteEvents(source, now)).find((read) => read.state === "measured") ?? siteEvents(daily[0], now) : null;
    if (sources.length > 1 && events && events.state !== "measured") events.sourceIndex = sources.indexOf(daily[0]);
    const withFull = daily.find((source) => fullReportFile(source) !== null);
    const fullRead = withFull ? readSiteReport(withFull, now) : null;
    const fullReport = fullRead ? { day: fullRead.kind === "missing" ? null : fullRead.asOf } : null;
    return { slug: project.slug, title: project.title, live, lines, counting: countingView(project, now), events, fullReport };
  });
}
