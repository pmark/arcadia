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
 * - a website: its public https address, read with no sign-in, and a pattern
 *   the project gives that finds the version the page serves.
 *
 * Each project says how its releases are recognized (settings.releases). A
 * project without that is "not tracked", never zero. Reading is all this does:
 * it writes nothing in any project's repository, deploys nothing, signs in
 * nowhere and needs no key.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import { writeJsonAtomic } from "./store.js";

/** How one product's releases are recognized. */
export type ReleaseWatch =
  /** An App Store app, by its public bundle id. `country`: the store to read (two letters; unset: us). */
  | { kind: "app-store"; bundleId: string; country?: string }
  /** A website at its public https address. `version`: a regular expression whose first group is the version the page serves. */
  | { kind: "site"; url: string; version: string };

export const RELEASE_WATCHES_MAX = 10;

/**
 * One line of the record. "release": a version customers could use that this
 * channel never had before, counted once. "rollback": the channel went back to
 * a version it had before; never counted. "baseline": what a site already
 * served when tracking began; its first day is unknown, so it isn't counted.
 */
export interface ReleaseEntry {
  kind: "release" | "rollback" | "baseline";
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
   * rollback or baseline.
   */
  firstUsableAt: string | null;
  recordedAt: string;
  /** What was read, where and when. */
  evidence: { read: string; at: string; saw: string };
}

/** The last read of one channel, so a page that can't be reached shows as that, not as quiet. */
export interface ReleaseCheck {
  at: string;
  ok: boolean;
  /** Why it couldn't be read, or what it found ("not on the App Store"). */
  note: string | null;
  version: string | null;
}

export interface AppReading { version: string; releasedAt: string | null; notes: string | null; url: string | null }
/** Apple's public lookup for one bundle id. Null: the store has no such app now. Rejects when it can't be read. */
export type AppLookup = (bundleId: string, country: string) => Promise<AppReading | null>;
/** One public GET. Rejects when the address can't be reached. */
export type SiteReader = (url: string) => Promise<{ status: number; body: string }>;
export interface ReleaseReaders { app: AppLookup; site: SiteReader }

export type CheckOutcome = "release" | "rollback" | "baseline" | "same" | "not-live" | "unreadable";
export interface ReleaseCheckReport {
  checkedAt: string;
  results: { project: string; channel: string; outcome: CheckOutcome; version: string | null; note: string | null }[];
  /** Projects that say nothing about their releases. */
  notTracked: string[];
}

export interface ReleaseProject { slug: string; title: string; releases?: ReleaseWatch[] }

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
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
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
      if (typeof watch.version !== "string" || watch.version.length === 0 || watch.version.length > 200) return "A site needs a version pattern of at most 200 characters.";
      try {
        if (new RegExp(`${watch.version}|`).exec("")!.length < 2) return "A site's version pattern needs a (group) around the version.";
      } catch {
        return "A site's version pattern isn't a valid regular expression.";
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
function append(stateDir: string, entry: ReleaseEntry): void {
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

/** What one read means against what the channel had. Pure, so the record's rules are tested on their own. */
export function judge(history: ReleaseEntry[], seen: { version: string; firstUsableAt: string | null; changes: string | null }, kind: ReleaseWatch["kind"]): { kind: ReleaseEntry["kind"]; previous: string | null } | null {
  const latest = history.at(-1);
  if (latest?.version === seen.version) return null;
  if (history.some((entry) => entry.version === seen.version)) return { kind: "rollback", previous: latest!.version };
  // A site's first read can't say when that version went up; the App Store says so for an app.
  if (!latest && kind === "site") return { kind: "baseline", previous: null };
  return { kind: "release", previous: latest?.version ?? null };
}

/**
 * Reads each tracked project's App Store listing and sites once, and appends
 * what is new. A place that can't be read adds nothing and is noted as such.
 */
export async function checkReleases(stateDir: string, projects: ReleaseProject[], readers: ReleaseReaders, now: Date): Promise<ReleaseCheckReport> {
  const at = now.toISOString();
  const report: ReleaseCheckReport = { checkedAt: at, results: [], notTracked: projects.filter((project) => !project.releases?.length).map((project) => project.slug) };
  const checks = readReleaseChecks(stateDir);
  for (const project of projects) {
    for (const watch of project.releases ?? []) {
      const channel = channelOf(watch);
      const note = (outcome: CheckOutcome, version: string | null, text: string | null) => {
        report.results.push({ project: project.slug, channel, outcome, version, note: text });
        checks[key(project.slug, channel)] = { at, ok: outcome !== "unreadable", note: text, version };
      };
      let seen: { version: string; firstUsableAt: string | null; changes: string | null; read: string; saw: string } | null;
      try {
        seen = watch.kind === "app-store" ? await readApp(watch, readers.app) : await readSite(watch, readers.site, at);
      } catch (error) {
        note("unreadable", null, error instanceof Error ? error.message : String(error));
        continue;
      }
      if (!seen) {
        note("not-live", null, "Not on the App Store.");
        continue;
      }
      // Re-read the record for each place, so a second check running meanwhile can't make a twin.
      const history = readReleaseRecord(stateDir).filter((entry) => entry.project === project.slug && entry.channel === channel);
      const verdict = judge(history, seen, watch.kind);
      if (!verdict) {
        note("same", seen.version, null);
        continue;
      }
      const counted = verdict.kind === "release";
      append(stateDir, {
        kind: verdict.kind, project: project.slug, product: project.title, channel, version: seen.version, previous: verdict.previous,
        changes: counted ? seen.changes ?? (verdict.previous ? `${verdict.previous} → ${seen.version}` : null) : null,
        firstUsableAt: counted ? seen.firstUsableAt ?? at : null,
        recordedAt: at,
        evidence: { read: seen.read, at, saw: seen.saw }
      });
      note(verdict.kind, seen.version, null);
    }
  }
  writeJsonAtomic(checksFile(stateDir), checks);
  return report;
}

async function readApp(watch: Extract<ReleaseWatch, { kind: "app-store" }>, lookup: AppLookup) {
  const country = watch.country ?? "us";
  const found = await lookup(watch.bundleId, country);
  if (!found) return null;
  return {
    version: found.version, firstUsableAt: found.releasedAt, changes: found.notes?.trim() || null,
    read: lookupUrl(watch.bundleId, country),
    saw: `version ${found.version}${found.releasedAt ? `, released ${found.releasedAt}` : ""}${found.url ? ` (${found.url})` : ""}`
  };
}

async function readSite(watch: Extract<ReleaseWatch, { kind: "site" }>, read: SiteReader, at: string) {
  const page = await read(watch.url);
  if (page.status !== 200) throw new Error(`${watch.url} answered ${page.status}.`);
  const version = new RegExp(watch.version).exec(page.body)?.[1]?.trim();
  if (!version) throw new Error(`${watch.url} answered, but its version pattern found nothing.`);
  return { version, firstUsableAt: at, changes: null, read: watch.url, saw: `version ${version.slice(0, 120)} at ${watch.url}` };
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
  return { version: found.version, releasedAt: text(found.currentVersionReleaseDate), notes: text(found.releaseNotes), url: text(found.trackViewUrl) };
};

/** One public GET with no cookies or keys, following at most four redirects, each to a public https address. */
export const publicSiteReader: SiteReader = async (address) => {
  let url = address;
  for (let hop = 0; hop <= 4; hop++) {
    const problem = publicSiteProblem(url);
    if (problem) throw new Error(problem);
    let response: Response;
    try {
      response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), credentials: "omit", headers: { "user-agent": "ArcadiaReleases/1" } });
    } catch (error) {
      throw new Error(`${address} couldn't be reached (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
    }
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url).href;
      continue;
    }
    const body = (await response.text()).slice(0, 1_000_000);
    return { status: response.status, body };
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
