/**
 * Releases that reached customers: the North Star's main measure
 * (NORTH_STAR.md, gate weekly-releases).
 *
 * One append-only record on the host, `<stateDir>/releases.jsonl`, one JSON
 * line per entry. Only two public reads feed it, never a merge, a build or a
 * deploy command's own word:
 *
 * - an app: Apple's public lookup (itunes.apple.com/lookup), which lists only
 *   the version anyone can download, so a version still in review never shows;
 * - a website: its public https address, read with no sign-in, and either a
 *   pattern the project gives that finds the version the page serves or, with
 *   no pattern, what the page serves itself, with the parts that change on
 *   every visit (tokens, nonces, times) left out (pageFingerprint).
 *
 * Each project says how its releases are recognized (settings.releases). A
 * project without that is "not tracked", never zero. Reading is all this does:
 * it writes nothing in any project's repository, deploys nothing, signs in
 * nowhere and needs no key.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import vm from "node:vm";
import { localDay } from "./rails.js";
import { zonedInstant } from "./planBurner.js";
import { withFileLock, writeJsonAtomic } from "./store.js";
import type { CustomerPage } from "./customerPages.js";
import type { RenewalReader } from "./productRenewal.js";

/** How one product's releases are recognized. */
export type ReleaseWatch =
  /** An App Store app, by its public bundle id. `country`: the store to read (two letters; unset: us). */
  | { kind: "app-store"; bundleId: string; country?: string }
  /**
   * A website at its public https address. `version`: a regular expression
   * whose first group is the version the page serves. Unset: the page itself
   * is compared, with what changes on every visit left out (pageFingerprint).
   */
  | { kind: "site"; url: string; version?: string };

export const RELEASE_WATCHES_MAX = 10;

/**
 * One line of the record. "release": a version customers could use that this
 * channel never had before, counted once. "rollback": the channel went back to
 * a version it had before; never counted. "baseline": what a site already
 * served when tracking began; its first day is unknown, so it isn't counted.
 * Only an import of past releases (releaseImport.ts) writes the other two:
 * "unchanged", a production deploy that changed nothing a visitor gets, and
 * "unknown", one that can't be judged; neither is counted.
 */
export interface ReleaseEntry {
  kind: "release" | "rollback" | "baseline" | "unchanged" | "unknown";
  project: string;
  /** The project's title when this was recorded. */
  product: string;
  /** "app-store:<bundle id>" or "site:<address>". */
  channel: string;
  version: string;
  /** The version live just before, when known. */
  previous: string | null;
  /** What changed: the App Store's release notes, or the version change a site shows. */
  changes: string | null;
  /**
   * When a customer could first use it: the App Store's own release date, or
   * for a site the read that first saw it (it was live by then). Null on a
   * rollback or baseline. On an imported "unchanged" or "unknown" deploy, when
   * that deploy went live.
   */
  firstUsableAt: string | null;
  recordedAt: string;
  /** What was read, where and when. */
  evidence: { read: string; at: string; saw: string };
  /** Where a customer finds it: the App Store page, or the site. Absent on lines written before links were kept (releaseLink reads them back). */
  link?: string | null;
  /** Added later, from public evidence of a release before the record saw it (releaseImport.ts), not by a read at the time. */
  addedLater?: true;
  /**
   * Written by the operator's Publish from Operator (sitePublish.ts), once the new build answered. A watch of
   * the same site reads that version in its own terms next, so its first differing reading is a baseline,
   * never a second release.
   */
  published?: true;
}

/** The last read of one channel, so a page that can't be reached shows as that, not as quiet. */
export interface ReleaseCheck {
  at: string;
  ok: boolean;
  /** Why it couldn't be read, or what it found ("not on the App Store"). */
  note: string | null;
  version: string | null;
  /**
   * A site with no pattern, as short hashes of its parts: those seen to change
   * between reads (left out of every later fingerprint), and those the last
   * good read kept. A check that can't read the page keeps both.
   */
  page?: { varying: string[]; stable: string[] };
}

export interface AppReading { version: string; releasedAt: string | null; notes: string | null; url: string | null;
  /** The listing's public average rating and how many ratings it has; absent when the store gives none. */
  rating?: { average: number; count: number } }
/** Apple's public lookup for one bundle id. Null: the store has no such app now. Rejects when it can't be read. */
export type AppLookup = (bundleId: string, country: string) => Promise<AppReading | null>;
/** One public GET. Rejects when the address can't be reached. */
export type SiteReader = (url: string) => Promise<{ status: number; body: string; url?: string }>;
export interface ReleaseReaders { app: AppLookup; site: SiteReader; renewal?: RenewalReader }

export interface ReleaseHealth {
  at: string;
  failures: { label: string; reason: string }[];
}

/**
 * "unconfirmed": a site showed a version it never had, once. It is recorded
 * only when the next read shows it too, so a pattern that catches something
 * that changes on every load (a nonce, a time) never counts as releases.
 */
export type CheckOutcome = "release" | "rollback" | "baseline" | "same" | "unconfirmed" | "not-live" | "unreadable";
export interface ReleaseCheckReport {
  checkedAt: string;
  results: { project: string; channel: string; outcome: CheckOutcome; version: string | null; note: string | null }[];
  /** Projects that say nothing about their releases. */
  notTracked: string[];
}

export interface ReleaseProject { slug: string; title: string; releases?: ReleaseWatch[]; customerPages?: CustomerPage[] }

export const recordFile = (stateDir: string) => path.join(stateDir, "releases.jsonl");
const checksFile = (stateDir: string) => path.join(stateDir, "release-checks.json");

export const channelOf = (watch: ReleaseWatch) => watch.kind === "app-store" ? `app-store:${watch.bundleId}` : `site:${watch.url}`;

/** A public https address the host may read: no name and password, no port, no private or local name. */
export function publicSiteProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${value} isn't a web address.`;
  }
  if (url.protocol !== "https:") return "A site's address must start with https://.";
  if (url.username || url.password || url.port) return "A site's address has no name, password or port in it.";
  // "localhost." is localhost: a name's trailing dots say nothing.
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (isIP(host)) return "A site's address is its public name, not a number.";
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|arpa|test|invalid)$/.test(host)) return `${host} isn't a public name, so it isn't a release customers see.`;
  return null;
}

/** Null when a project's release watches are usable; otherwise why not. */
export function releaseWatchesProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return "releases must be a list.";
  if (value.length > RELEASE_WATCHES_MAX) return `A project watches at most ${RELEASE_WATCHES_MAX} places for releases.`;
  const seen = new Set<string>();
  for (const watch of value as ReleaseWatch[]) {
    if (!watch || typeof watch !== "object") return "Each release watch is an app or a site.";
    if (watch.kind === "app-store") {
      if (typeof watch.bundleId !== "string" || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(watch.bundleId)) return "An app is named by its bundle id, like com.example.app.";
      if (watch.country !== undefined && !/^[a-z]{2}$/.test(watch.country)) return "An App Store country is two lowercase letters, like us.";
    } else if (watch.kind === "site") {
      if (typeof watch.url !== "string") return "A site needs its public address.";
      const problem = publicSiteProblem(watch.url);
      if (problem) return problem;
      if (watch.version !== undefined) {
        if (typeof watch.version !== "string" || watch.version.length === 0 || watch.version.length > 200) return "A site's version pattern is at most 200 characters; leave it out to compare the page itself.";
        try {
          if (new RegExp(`${watch.version}|`).exec("")!.length < 2) return "A site's version pattern needs a (group) around the version.";
        } catch {
          return "A site's version pattern isn't a valid regular expression.";
        }
      }
    } else return "Each release watch is an app (app-store) or a site.";
    const channel = channelOf(watch);
    if (seen.has(channel)) return `${channel} is listed twice.`;
    seen.add(channel);
  }
  return null;
}

/** Every entry, oldest first. A torn or foreign line is skipped, never fatal. */
export function readReleaseRecord(stateDir: string): ReleaseEntry[] {
  const file = recordFile(stateDir);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      const entry = JSON.parse(line) as ReleaseEntry;
      return entry && typeof entry.channel === "string" && typeof entry.version === "string" && typeof entry.project === "string" ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** Adds one line; nothing already written is ever changed. */
export function appendReleaseEntry(stateDir: string, entry: ReleaseEntry): void {
  mkdirSync(stateDir, { recursive: true });
  appendFileSync(recordFile(stateDir), `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function readReleaseChecks(stateDir: string): Record<string, ReleaseCheck> {
  try {
    const value = JSON.parse(readFileSync(checksFile(stateDir), "utf8")) as unknown;
    return value && typeof value === "object" ? value as Record<string, ReleaseCheck> : {};
  } catch {
    return {};
  }
}

const key = (project: string, channel: string) => `${project} ${channel}`;

/**
 * Versions comparable to a live read, in order: imported App Store versions
 * by release date, then live reads as recorded. Imported site deploys use
 * commit SHAs and only contribute to the historical release record.
 */
export function channelHistory(record: ReleaseEntry[], project: string, channel: string): ReleaseEntry[] {
  const lines = record.filter((entry) => entry.project === project && entry.channel === channel
    && !(entry.addedLater && channel.startsWith("site:")));
  const later = lines.filter((entry) => entry.addedLater).sort((a, b) => Date.parse(a.firstUsableAt ?? a.recordedAt) - Date.parse(b.firstUsableAt ?? b.recordedAt));
  return [...later, ...lines.filter((entry) => !entry.addedLater)];
}

/** What one read means against what the channel had. Pure, so the record's rules are tested on their own. */
export function judge(history: ReleaseEntry[], seen: { version: string; firstUsableAt: string | null; changes: string | null }, kind: ReleaseWatch["kind"]): { kind: "release" | "rollback" | "baseline"; previous: string | null } | null {
  const latest = history.at(-1);
  if (latest?.version === seen.version) return null;
  if (latest?.published && kind === "site") return { kind: "baseline", previous: latest.version };
  // A site switched between a version pattern and comparing the page: the new reading starts a new baseline, never a release.
  if (latest && kind === "site" && isPageVersion(latest.version) !== isPageVersion(seen.version)) return { kind: "baseline", previous: latest.version };
  if (history.some((entry) => entry.version === seen.version)) return { kind: "rollback", previous: latest!.version };
  // A site's first read can't say when that version went up; the App Store says so for an app.
  if (!latest && kind === "site") return { kind: "baseline", previous: null };
  return { kind: "release", previous: latest?.version ?? null };
}

/**
 * Reads each tracked project's App Store listing and sites once, and appends
 * what is new. A place that can't be read adds nothing and is noted as such.
 * Each place's line and its last read are written as soon as it is read, each
 * under its file's lock, so two checks at once never make a twin or lose the
 * other's reads, and a failure part way keeps what was read before it.
 */
export async function checkReleases(stateDir: string, projects: ReleaseProject[], readers: ReleaseReaders, now: Date,
  afterRelease?: (project: ReleaseProject, entry: ReleaseEntry) => Promise<void>): Promise<ReleaseCheckReport> {
  const at = now.toISOString();
  const report: ReleaseCheckReport = { checkedAt: at, results: [], notTracked: projects.filter((project) => !project.releases?.length).map((project) => project.slug) };
  for (const project of projects) {
    for (const watch of project.releases ?? []) {
      const channel = channelOf(watch);
      const last = readReleaseChecks(stateDir)[key(project.slug, channel)];
      let page = last?.page;
      const note = (outcome: CheckOutcome, version: string | null, text: string | null) => {
        report.results.push({ project: project.slug, channel, outcome, version, note: text });
        withFileLock(checksFile(stateDir), () => {
          const checks = readReleaseChecks(stateDir);
          checks[key(project.slug, channel)] = { at, ok: outcome !== "unreadable", note: text, version, ...(page ? { page } : {}) };
          writeJsonAtomic(checksFile(stateDir), checks);
        });
      };
      let seen: { version: string; firstUsableAt: string | null; changes: string | null; read: string; saw: string; link: string | null; page?: { kept: string[]; learned: string[]; shifted: boolean } } | null;
      try {
        const recorded = channelHistory(readReleaseRecord(stateDir), project.slug, channel).at(-1)?.version ?? null;
        seen = watch.kind === "app-store" ? await readApp(watch, readers.app) : await readSite(watch, readers.site, at, { recorded, memory: { varying: new Set(page?.varying), stable: new Set(page?.stable) } });
      } catch (error) {
        note("unreadable", null, error instanceof Error ? error.message : String(error));
        continue;
      }
      if (!seen) {
        note("not-live", null, "Not on the App Store.");
        continue;
      }
      const found = seen;
      if (found.page) page = { varying: [...(page?.varying ?? []), ...found.page.learned].slice(-PAGE_VARYING_MAX), stable: found.page.kept };
      // Re-read the record under its lock for each place, so a second check running meanwhile can't make a twin.
      const outcome = withFileLock(recordFile(stateDir), (): { kind: CheckOutcome; text: string | null; entry?: ReleaseEntry } => {
        const history = channelHistory(readReleaseRecord(stateDir), project.slug, channel);
        const judged = judge(history, found, watch.kind);
        if (!judged) return { kind: "same", text: null };
        // A part the last read kept is now seen to change and is left out from now on, so the fingerprint moved for that alone: a new baseline, never a release.
        const relearned = found.page?.shifted === true && judged.kind !== "baseline";
        const verdict = relearned ? { kind: "baseline" as const, previous: judged.previous } : judged;
        // A site's new version counts once a second read in a row shows it; it was usable from the first.
        const firstSeen = last?.ok && last.version === found.version ? last.at : null;
        if (watch.kind === "site" && verdict.kind !== "baseline" && !firstSeen) return { kind: "unconfirmed", text: "Seen once; it is recorded when the next read shows it too." };
        const counted = verdict.kind === "release";
        const entry: ReleaseEntry = {
          kind: verdict.kind, project: project.slug, product: project.title, channel, version: found.version, previous: verdict.previous,
          changes: counted ? found.changes ?? (verdict.previous ? `${verdict.previous} → ${found.version}` : null) : null,
          firstUsableAt: counted ? (watch.kind === "site" ? firstSeen : found.firstUsableAt) ?? at : null,
          recordedAt: at,
          evidence: { read: found.read, at, saw: firstSeen && watch.kind === "site" ? `${found.saw}, first seen ${firstSeen}` : found.saw },
          link: found.link
        };
        appendReleaseEntry(stateDir, entry);
        return { kind: verdict.kind, entry, text: relearned ? "Parts of the page that had stayed the same were seen to change between reads; they are left out from now on, so this read is a new baseline." : null };
      });
      note(outcome.kind, found.version, outcome.text);
      if (outcome.entry && (outcome.kind === "release" || outcome.kind === "rollback")) await afterRelease?.(project, outcome.entry);
    }
  }
  return report;
}

async function readApp(watch: Extract<ReleaseWatch, { kind: "app-store" }>, lookup: AppLookup) {
  const country = watch.country ?? "us";
  const found = await lookup(watch.bundleId, country);
  if (!found) return null;
  return {
    version: found.version, firstUsableAt: found.releasedAt, changes: found.notes?.trim() || null,
    read: lookupUrl(watch.bundleId, country),
    saw: `version ${found.version}${found.releasedAt ? `, released ${found.releasedAt}` : ""}${found.url ? ` (${found.url})` : ""}`,
    link: found.url
  };
}

/** How long a project's version pattern may run over one page before the read counts as unreadable. */
export const VERSION_PATTERN_MS = 1_000;

/**
 * The first group of a project's version pattern in a page, or null. The
 * pattern is the operator's, run over a page from the internet: it runs with
 * a time limit, so one that backtracks without end can't stall the host.
 */
export function findVersion(pattern: string, body: string, limitMs = VERSION_PATTERN_MS): string | null {
  try {
    const found = vm.runInNewContext("(() => { const m = new RegExp(pattern).exec(body); return m && m[1] != null ? String(m[1]) : null; })()", { pattern, body }, { timeout: limitMs }) as string | null;
    return found?.trim() || null;
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new Error(`The version pattern took longer than ${limitMs / 1000} s on the page, so it wasn't read. Make the pattern simpler.`, { cause: error });
    throw error;
  }
}

/**
 * Parts of a page that change on every visit and never mean a release: a
 * nonce, a sign-in or form token, a time, Cloudflare's per-visit beacon and
 * e-mail obfuscation. Each is replaced by a fixed marker, so the page around
 * it still counts.
 */
const PER_VISIT: [RegExp, string][] = [
  [/\bnonce=("[^"]*"|'[^']*'|[^\s>]+)/gi, "nonce=_"],
  // A tag that names a token (csrf, xsrf, authenticity_token, __RequestVerificationToken, nonce) loses its value.
  [/<(?:meta|input)\b[^>]{0,500}?(?:csrf|xsrf|token|nonce)[^>]{0,500}>/gi, "<token>"],
  [/("(?:csrf|xsrf|_?token|nonce|requestId|request_id|traceId|timestamp|time|now|date|generatedAt|renderedAt|buildTime)"\s*:\s*)("[^"]*"|\d+)/gi, "$1_"],
  [/__CF\$cv\$params=\{[^}]*\}/g, "__CF$cv$params={}"],
  [/data-cf-beacon=("[^"]*"|'[^']*')/gi, "data-cf-beacon=_"],
  [/\/cdn-cgi\/l\/email-protection#[0-9a-f]+/gi, "/cdn-cgi/l/email-protection#_"],
  [/data-cfemail="[0-9a-f]+"/gi, "data-cfemail=_"],
  [/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, "<time>"],
  [/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UTC|[+-]\d{4})/g, "<time>"],
  [/\b\d{1,2}:\d{2}:\d{2}\b/g, "<time>"],
  // A Unix time in seconds or milliseconds from 2020 to 2033, standing alone.
  [/(?<![\w.-])1[6-9]\d{8}(?:\d{3})?(?![\w.-])/g, "<time>"]
];

/** The page cut into its tags and text, with each per-visit part replaced by a marker. */
export function pageParts(body: string): string[] {
  let text = body;
  for (const [pattern, marker] of PER_VISIT) text = text.replace(pattern, marker);
  return text.split(/>|\n/).map((part) => part.trim()).filter((part) => part.length > 0);
}

/** Past this share of a page's parts differing between two reads in a row, the page can't say when a release happened. */
export const PAGE_NOISE_MAX = 0.5;

/** A page is read twice per check; one whose fingerprint differs from the last recorded one is read this many times in all. */
export const PAGE_READS_ON_CHANGE = 6;
/** How many varying parts a site remembers, newest kept. */
export const PAGE_VARYING_MAX = 2_000;

const partHash = (part: string) => createHash("sha256").update(part).digest("hex").slice(0, 16);
/** A version found by comparing the page, not by a pattern. */
export const isPageVersion = (version: string) => /^page-[0-9a-f]{12}$/.test(version);

/**
 * The watch `releases watch --site` puts for an address. Naming a site
 * already watched keeps its version pattern unless a new one replaces it
 * (`pattern`) or `--no-pattern` drops it (false), so re-running the command
 * never silently switches how its releases are read. With no pattern at all
 * the page itself is compared.
 */
export function siteWatch(watches: readonly ReleaseWatch[], url: string, pattern: string | false | undefined): Extract<ReleaseWatch, { kind: "site" }> {
  const channel = channelOf({ kind: "site", url });
  const had = watches.find((watch): watch is Extract<ReleaseWatch, { kind: "site" }> => watch.kind === "site" && channelOf(watch) === channel);
  const version = pattern === false ? undefined : pattern ?? had?.version;
  return { kind: "site", url, ...(version !== undefined ? { version } : {}) };
}

/** What a page's earlier checks learned: parts seen to change (left out), and the parts the last good read kept. */
export interface PageMemory { varying: ReadonlySet<string>; stable: ReadonlySet<string> }
const noMemory: PageMemory = { varying: new Set(), stable: new Set() };

/**
 * What a page serves, as one short fingerprint, from reads in a row.
 * Known per-visit parts are replaced first (PER_VISIT); then any part that
 * isn't in every read changed between visits, not releases, so it is left
 * out, and so is any part an earlier check saw change (`memory.varying`).
 *
 * A page that rotates variants (a random quote, an A/B test) can serve the
 * same variant to every read of one check and another to the next. So a
 * part that isn't in every read is remembered (`learned`) when it is a
 * variant: in two reads or more, or kept by the last good read
 * (`memory.stable`). A part in one read only (a request id) is never kept
 * and never remembered. `shifted`: a part the last read kept is now seen to
 * change, so the fingerprint moved for that alone. A release changes what
 * stays: the page's text, or the address of a script or stylesheet a new
 * build names.
 */
export function pageFingerprint(reads: string[], memory: PageMemory = noMemory): { version: string; parts: number; leftOut: number; kept: string[]; learned: string[]; shifted: boolean } {
  if (reads.length < 2) throw new Error("A page is compared from at least two reads.");
  const all = reads.map(pageParts);
  let common = all[0];
  for (const other of all.slice(1)) {
    const counts = new Map<string, number>();
    for (const part of other) counts.set(part, (counts.get(part) ?? 0) + 1);
    common = common.filter((part) => {
      const left = counts.get(part) ?? 0;
      if (left === 0) return false;
      counts.set(part, left - 1);
      return true;
    });
  }
  const inAll = new Set(common);
  const readsWith = new Map<string, number>();
  for (const parts of all) for (const part of new Set(parts)) if (!inAll.has(part)) readsWith.set(part, (readsWith.get(part) ?? 0) + 1);
  const learned = [...readsWith].map(([part, count]) => ({ hash: partHash(part), count }))
    .filter(({ hash, count }) => !memory.varying.has(hash) && (count >= 2 || memory.stable.has(hash))).map(({ hash }) => hash);
  const kept = common.filter((part) => !memory.varying.has(partHash(part)));
  const leftOut = all[0].length - kept.length;
  if (kept.length === 0) throw new Error("The page served nothing to compare.");
  if (leftOut > all[0].length * PAGE_NOISE_MAX) throw new Error(`${leftOut} of ${all[0].length} parts of the page changed between reads in a row, so it can't say when a release happened. Give a version pattern instead.`);
  return {
    version: `page-${createHash("sha256").update(kept.join("\n")).digest("hex").slice(0, 12)}`, parts: kept.length, leftOut,
    kept: [...new Set(kept.map(partHash))], learned: [...new Set(learned)], shifted: learned.some((hash) => memory.stable.has(hash))
  };
}

async function readSite(watch: Extract<ReleaseWatch, { kind: "site" }>, read: SiteReader, at: string, page: { recorded: string | null; memory: PageMemory }) {
  const answered = async () => {
    const page = await read(watch.url);
    if (page.status !== 200) throw new Error(`${watch.url} answered ${page.status}.`);
    return page.body;
  };
  const body = await answered();
  const base = { firstUsableAt: at, changes: null, read: watch.url, link: watch.url };
  if (watch.version === undefined) {
    const reads = [body, await answered()];
    let found = pageFingerprint(reads, page.memory);
    // A fingerprint that differs from the record is read again before it is believed, so a variant served twice by chance shows itself.
    if (found.version !== page.recorded) {
      while (reads.length < PAGE_READS_ON_CHANGE) reads.push(await answered());
      found = pageFingerprint(reads, page.memory);
    }
    const noise = found.leftOut > 0 ? `, ${found.leftOut} that changed between reads left out` : "";
    return { ...base, version: found.version, page: { kept: found.kept, learned: found.learned, shifted: found.shifted }, saw: `page ${found.version} (${found.parts} parts compared over ${reads.length} reads${noise}) at ${watch.url}` };
  }
  const version = findVersion(watch.version, body);
  if (!version) throw new Error(`${watch.url} answered, but its version pattern found nothing.`);
  return { ...base, version, saw: `version ${version.slice(0, 120)} at ${watch.url}` };
}

const lookupUrl = (bundleId: string, country: string) => `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(bundleId)}&country=${country}`;

/** Apple's public lookup: no sign-in, and it sends only the app's public bundle id. */
export const appStoreLookup: AppLookup = async (bundleId, country) => {
  let response: Response;
  try {
    response = await fetch(lookupUrl(bundleId, country), { signal: AbortSignal.timeout(15_000), credentials: "omit" });
  } catch (error) {
    throw new Error(`The App Store couldn't be reached (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
  }
  if (!response.ok) throw new Error(`The App Store answered ${response.status}.`);
  const found = ((await response.json()) as { results?: Record<string, unknown>[] }).results?.find((item) => item.bundleId === bundleId);
  if (typeof found?.version !== "string") return null;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const average = found.averageUserRating, count = found.userRatingCount;
  const rating = typeof average === "number" && average >= 0 && average <= 5 && typeof count === "number" && Number.isSafeInteger(count) && count > 0
    ? { rating: { average, count } } : {};
  return { version: found.version, releasedAt: text(found.currentVersionReleaseDate), notes: text(found.releaseNotes), url: text(found.trackViewUrl), ...rating };
};

/** Whether an address is the host's own, a private network's, link-local, shared, multicast or reserved: never a public site. */
export function privateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return privateAddress(mapped);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (isIP(ip) === 6) {
    const v6 = ip.toLowerCase();
    return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
  }
  return true;
}

export type NameResolver = (host: string) => Promise<string[]>;
const systemResolver: NameResolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((found) => found.address);

/** Refuses a public-looking name that resolves to a private or local address, so a site watch can't reach the host's own network. */
export async function refusePrivateName(address: string, resolve: NameResolver = systemResolver): Promise<void> {
  const host = new URL(address).hostname.replace(/\.+$/, "");
  let found: string[];
  try {
    found = await resolve(host);
  } catch (error) {
    throw new Error(`${address} couldn't be reached (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
  }
  if (found.length === 0 || found.some(privateAddress)) throw new Error(`${host} points at a private or local address, so it isn't a release customers see.`);
}

/** One public GET with no cookies or keys, following at most four redirects, each to a public https address. */
export const publicSiteReader: SiteReader = async (address) => {
  let url = address;
  for (let hop = 0; hop <= 4; hop++) {
    const problem = publicSiteProblem(url);
    if (problem) throw new Error(problem);
    await refusePrivateName(url);
    let response: Response;
    try {
      response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(15_000), credentials: "omit", headers: { "user-agent": "ArcadiaReleases/1" } });
    } catch (error) {
      throw new Error(`${address} couldn't be reached (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
    }
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url).href;
      continue;
    }
    const body = (await response.text()).slice(0, 1_000_000);
    return { status: response.status, body, url };
  }
  throw new Error(`${address} redirected too many times.`);
};

/** One tracked or untracked project's releases in a window. */
export type ProjectReleases =
  | { slug: string; title: string; tracked: false }
  | { slug: string; title: string; tracked: true; releases: ReleaseEntry[]; places: { channel: string; last: ReleaseCheck | null }[] };

export interface ReleaseSummary {
  since: string;
  until: string;
  /** Releases in the window across tracked projects; untracked projects add nothing and are listed as such. */
  count: number;
  projects: ProjectReleases[];
}

/** Which releases reached customers from `since` to `until` (both included), by product. Reads only the record; no network. */
export function releaseSummary(stateDir: string, projects: ReleaseProject[], since: Date, until: Date): ReleaseSummary {
  const record = readReleaseRecord(stateDir);
  const checks = readReleaseChecks(stateDir);
  const rows = projects.map((project): ProjectReleases => {
    if (!project.releases?.length) return { slug: project.slug, title: project.title, tracked: false };
    const channels = new Set(project.releases.map(channelOf));
    const once = new Set<string>();
    const releases = record.filter((entry) => {
      if (entry.kind !== "release" || entry.project !== project.slug || !channels.has(entry.channel)) return false;
      // Each release counts once, even if a line was ever written twice.
      const id = `${entry.channel} ${entry.version}`;
      if (once.has(id)) return false;
      once.add(id);
      const first = Date.parse(entry.firstUsableAt ?? "");
      return first >= since.getTime() && first <= until.getTime();
    });
    return { slug: project.slug, title: project.title, tracked: true, releases, places: [...channels].map((channel) => ({ channel, last: checks[key(project.slug, channel)] ?? null })) };
  });
  return { since: since.toISOString(), until: until.toISOString(), count: rows.reduce((sum, row) => sum + (row.tracked ? row.releases.length : 0), 0), projects: rows };
}

/** Where a customer finds a release: its own link, else the site it was read on, else the App Store page its evidence names, else the lookup read. */
export function releaseLink(entry: ReleaseEntry): string {
  if (entry.link) return entry.link;
  if (entry.channel.startsWith("site:")) return entry.channel.slice("site:".length);
  return /\((https:\/\/apps\.apple\.com\/[^\s)]+)\)/.exec(entry.evidence?.saw ?? "")?.[1] ?? entry.evidence?.read ?? "";
}

/** How many weeks the view shows: this week and the four before it. */
export const RELEASE_WEEKS = 5;

/** One release as a view shows it. */
export interface ReleaseLine {
  version: string;
  channel: string;
  link: string;
  firstUsableAt: string;
  changes: string | null;
  health?: ReleaseHealth;
  /** Added later from public evidence (releaseImport.ts), not read at the time. */
  addedLater?: true;
}

const releaseHealthFile = (stateDir: string) => path.join(stateDir, "release-health.json");
const releaseHealthKey = (entry: ReleaseEntry) => JSON.stringify([entry.project, entry.channel, entry.version, entry.recordedAt]);

function readReleaseHealth(stateDir: string): Record<string, ReleaseHealth> {
  try {
    return JSON.parse(readFileSync(releaseHealthFile(stateDir), "utf8")) as Record<string, ReleaseHealth>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {};
  }
}

export function recordReleaseHealth(stateDir: string, entry: ReleaseEntry, health: ReleaseHealth): void {
  const file = releaseHealthFile(stateDir);
  withFileLock(file, () => writeJsonAtomic(file, { ...readReleaseHealth(stateDir), [releaseHealthKey(entry)]: health }, 0o600));
}

/** One week: seven calendar days in the operator's time zone, `from` and `to` included. */
export interface ReleaseWeek {
  /** YYYY-MM-DD */
  from: string;
  to: string;
  count: number;
  /** Every tracked product, with the releases that reached customers that week (none is a fact too). */
  products: { slug: string; title: string; releases: ReleaseLine[]; unknown: ReleaseLine[] }[];
}

export interface ReleaseWeeks {
  timeZone: string;
  /** This week first (the last seven days, today included), then the four before it. */
  weeks: ReleaseWeek[];
  /** Products that say nothing about their releases: not counted, never zero. */
  notTracked: { slug: string; title: string }[];
  /** Tracked products with a place whose last read failed (or that was never read), so a week may be missing some. */
  unread: { slug: string; title: string; channels: string[] }[];
}

function dayShift(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * This week's releases by product and the four weeks before, from the record
 * alone. A week is seven calendar days in `timeZone`; this week ends today.
 * It states what happened and nothing else: no streak, score or target.
 */
export function releaseWeeks(stateDir: string, projects: ReleaseProject[], now: Date, timeZone: string): ReleaseWeeks {
  const today = localDay(now, timeZone);
  const startOf = (day: string) => zonedInstant(day, timeZone) ?? new Date(`${day}T00:00:00Z`);
  const record = readReleaseRecord(stateDir);
  const health = readReleaseHealth(stateDir);
  const line = (entry: ReleaseEntry): ReleaseLine => ({
    version: entry.version, channel: entry.channel, link: releaseLink(entry), firstUsableAt: entry.firstUsableAt ?? entry.recordedAt, changes: entry.changes,
    ...(entry.addedLater ? { addedLater: true as const } : {}),
    ...(health[releaseHealthKey(entry)] ? { health: health[releaseHealthKey(entry)] } : {})
  });
  const weeks = Array.from({ length: RELEASE_WEEKS }, (_, i): ReleaseWeek => {
    const to = dayShift(today, -7 * i);
    const from = dayShift(to, -6);
    const [weekStart, weekEnd] = [startOf(from).getTime(), startOf(dayShift(to, 1)).getTime() - 1];
    const summary = releaseSummary(stateDir, projects, new Date(weekStart), new Date(weekEnd));
    const newestFirst = (a: ReleaseLine, b: ReleaseLine) => Date.parse(b.firstUsableAt) - Date.parse(a.firstUsableAt);
    const products = summary.projects.flatMap((project) => {
      if (!project.tracked) return [];
      const channels = new Set(project.places.map((place) => place.channel));
      // An imported deploy that can't be judged is listed as unknown, never counted.
      const unknown = record.filter((entry) => {
        const live = Date.parse(entry.firstUsableAt ?? "");
        return entry.kind === "unknown" && entry.project === project.slug && channels.has(entry.channel) && live >= weekStart && live <= weekEnd;
      });
      return [{ slug: project.slug, title: project.title, releases: project.releases.map(line).sort(newestFirst), unknown: unknown.map(line).sort(newestFirst) }];
    });
    return { from, to, count: summary.count, products };
  });
  const now0 = releaseSummary(stateDir, projects, now, now);
  return {
    timeZone,
    weeks,
    notTracked: now0.projects.flatMap((project) => project.tracked ? [] : [{ slug: project.slug, title: project.title }]),
    unread: now0.projects.flatMap((project) => {
      if (!project.tracked) return [];
      const channels = project.places.filter((place) => !place.last?.ok).map((place) => place.channel);
      return channels.length > 0 ? [{ slug: project.slug, title: project.title, channels }] : [];
    })
  };
}
