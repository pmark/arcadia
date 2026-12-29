import { readFileSync } from "node:fs";
import path from "node:path";
import { raiseCard } from "./cards.js";
import { channelOf, findVersion, readReleaseChecks, readReleaseRecord, recordFile as releaseFile, type ReleaseEntry, type ReleaseProject, type ReleaseReaders, type ReleaseWatch } from "./releases.js";
import { type LoopStore, withFileLock, writeJsonAtomic } from "./store.js";

export const PRODUCT_HEALTH_INTERVAL_MS = 5 * 60_000;
const MIN_FAILURE_MS = 10 * 60_000;
const CONTROL_SITES = ["https://example.com/", "https://example.org/"];

export interface ProductProblem {
  project: string;
  channel: string;
  firstSeenAt: string;
  confirmedAt: string;
  endedAt: string | null;
  endedReason?: "watch-removed" | "never-live";
  reason: string;
}

export interface HealthRecord {
  checks: Record<string, { at: string; failure: { since: string; count: number } | null }>;
  problems: ProductProblem[];
  /** App Store channels a health check itself has found listed. */
  appsSeen?: string[];
  /** App Store channels a release check looked for and found no listing, so one later look-up that fails doesn't undo it. */
  appsAbsent?: string[];
}

const recordFile = (stateDir: string) => path.join(stateDir, "product-health.json");
const watchKey = (project: string, channel: string) => `${project} ${channel}`;
export const outageKey = (problem: ProductProblem) => `product-outage:${problem.project}:${problem.channel}:${problem.confirmedAt}`;

export function readProductHealth(stateDir: string): HealthRecord {
  try {
    return JSON.parse(readFileSync(recordFile(stateDir), "utf8")) as HealthRecord;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { checks: {}, problems: [] };
  }
}

// Hosts can return a branded outage or hosting placeholder with HTTP 200.
// Look at page headings, not incidental mentions in articles or scripts.
const ERROR_HEADING = /^(?:[45]\d{2}\b|(?:error|page not found|not found|site not found|bad gateway|service unavailable|internal server error|access denied|just a moment|under maintenance|site under maintenance|coming soon|default web site page)\b)/i;

const MISSING = "Missing from the App Store.";

async function problemWith(watch: ReleaseWatch, readers: ReleaseReaders): Promise<string | null> {
  try {
    if (watch.kind === "app-store") {
      return await readers.app(watch.bundleId, watch.country ?? "us") ? null : MISSING;
    }
    const { status, body } = await readers.site(watch.url);
    if (status !== 200) return `HTTP ${status}.`;
    const headings = [...body.matchAll(/<(title|h1)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
      .map((match) => match[2].replace(/<[^>]*>/g, "").trim());
    if (headings.some((heading) => ERROR_HEADING.test(heading))) return "Served an error or placeholder page.";
    if (watch.version !== undefined) {
      return findVersion(watch.version, body) ? null : "The expected page marker is missing.";
    }
    return headings.some(Boolean) ? null : "The page has no title or main heading.";
  } catch {
    return watch.kind === "site" ? "The site did not answer." : "The App Store listing could not be reached.";
  }
}

/**
 * App Store channels the release record has seen live, for any Project: a
 * bundle id that shipped once has customers. Null when there is no record, or
 * a line of it can't be read: that is not proof that an app never launched.
 */
function releasedApps(stateDir: string): Set<string> | null {
  try {
    const record = readReleaseRecord(stateDir);
    const lines = readFileSync(releaseFile(stateDir), "utf8").split("\n").filter((line) => line.trim());
    return record.length && record.length === lines.length ? new Set(record.map((entry) => entry.channel)) : null;
  } catch {
    return null;
  }
}

async function connected(url: string, read: ReleaseReaders["site"]): Promise<boolean> {
  try {
    const { status, body } = await read(url);
    return status === 200 && /<title>Example Domain<\/title>/i.test(body);
  } catch {
    return false;
  }
}

/** One sample per watch. The host record is updated atomically after the public reads. */
export async function checkProductHealth(store: LoopStore, projects: ReleaseProject[], readers: ReleaseReaders, now: Date): Promise<HealthRecord> {
  const { stateDir } = store;
  const watches = projects.flatMap((project) => (project.releases ?? []).map((watch) => ({ project: project.slug, watch })));
  const samples = await Promise.all(watches.map(async ({ project, watch }) => {
    const found = await problemWith(watch, readers);
    const control = CONTROL_SITES.find((url) => watch.kind !== "site" || new URL(watch.url).hostname !== new URL(url).hostname)!;
    return { project, channel: channelOf(watch), app: watch.kind === "app-store", found, control };
  }));
  const needed = new Set(samples.filter((sample) => sample.found !== null).map((sample) => sample.control));
  const controls = new Map(await Promise.all([...needed].map(async (url) => [url, await connected(url, readers.site)] as const)));
  const at = now.toISOString();
  const file = recordFile(stateDir);
  const sampled = new Set(samples.map(({ project, channel }) => watchKey(project, channel)));
  const titles = new Map(projects.map(({ slug, title }) => [slug, title]));
  return withFileLock(file, () => {
    const record = readProductHealth(stateDir);
    let changed = false;
    // Read after the slow public reads, so a release recorded meanwhile counts.
    const released = releasedApps(stateDir);
    const releaseChecks = readReleaseChecks(stateDir);
    // Every listing found this round counts before any missing one is judged.
    const listed = samples.filter(({ app, found }) => app && found === null).map(({ channel }) => channel);
    // A record from before appsSeen kept only "no failure" for an app it had found listed.
    const legacy = record.appsSeen ? [] : samples.filter(({ project, channel, app }) => app
      && record.checks[watchKey(project, channel)]?.failure === null
      && !record.problems.some((entry) => entry.channel === channel && !entry.endedAt)).map(({ channel }) => channel);
    const appsSeen = [...new Set([...(record.appsSeen ?? []), ...listed, ...legacy])];
    if (!record.appsSeen || appsSeen.length !== record.appsSeen.length) {
      record.appsSeen = appsSeen;
      changed = true;
    }
    for (const [key, check] of Object.entries(record.checks)) {
      if (check.failure && check.at < at && titles.has(key.split(" ", 1)[0]) && !sampled.has(key)) {
        record.checks[key] = { at, failure: null };
        changed = true;
      }
    }
    for (const problem of record.problems) {
      const key = watchKey(problem.project, problem.channel);
      if (!problem.endedAt && problem.confirmedAt < at && titles.has(problem.project) && !sampled.has(key) && (record.checks[key]?.at ?? at) <= at) {
        problem.endedAt = at;
        problem.endedReason = "watch-removed";
        changed = true;
      }
    }
    for (const { project, channel, app, found, control } of samples) {
      // An app that never launched has nothing to break and no customer to affect. That needs proof: the release
      // check looked and found no listing, a readable record without the app, and no health check that found it.
      // A problem that ended by recovery is a check that found the app listed.
      const seen = appsSeen.includes(channel) || record.problems.some((entry) => entry.channel === channel && entry.endedAt && !entry.endedReason);
      const key = watchKey(project, channel);
      const looked = releaseChecks[key];
      const absent = looked?.ok === true ? looked.version === null : looked?.ok === false && (record.appsAbsent ?? []).includes(channel);
      const neverLive = app && found !== null && !seen && released !== null && !released.has(channel) && absent;
      if (neverLive && !record.appsAbsent?.includes(channel)) {
        record.appsAbsent = [...(record.appsAbsent ?? []), channel];
        changed = true;
      }
      const reason = neverLive ? null : found;
      const previous = record.checks[key];
      // Concurrent runs can finish out of order. Ignore replays and older samples.
      if (previous && previous.at >= at) continue;
      const active = record.problems.find((entry) => entry.project === project && entry.channel === channel && entry.endedAt === null);
      const streak = reason !== null && controls.get(control)
        ? { since: previous?.failure?.since ?? at, count: (previous?.failure?.count ?? 0) + 1 }
        : null;
      record.checks[key] = { at, failure: streak };
      changed = true;
      // A lookup that failed says nothing about the listing, so it closes nothing.
      if (active && reason === null && !(neverLive && found !== MISSING)) {
        active.endedAt = at;
        if (neverLive) active.endedReason = "never-live";
      }
      if (!active && reason !== null && streak && streak.count >= 3 && now.getTime() - Date.parse(streak.since) >= MIN_FAILURE_MS) {
        record.problems.push({ project, channel, firstSeenAt: streak.since, confirmedAt: at, endedAt: null, reason });
      }
    }
    if (changed) writeJsonAtomic(file, record, 0o600);
    syncOutageCards(store, titles, record, at);
    return record;
  });
}

function readOutageReleases(stateDir: string): ReleaseEntry[] | null {
  try {
    return readReleaseRecord(stateDir);
  } catch {
    // A release record read failure must never suppress a confirmed alarm.
    return null;
  }
}

function lastChange(problem: ProductProblem, releases: ReleaseEntry[] | null): string {
  if (!releases) return "The release record could not be read.";
  const firstFailure = Date.parse(problem.firstSeenAt);
  let latest: ReleaseEntry | undefined;
  let latestAt = -Infinity;
  for (const entry of releases) {
    if (entry.project !== problem.project || entry.channel !== problem.channel) continue;
    if (entry.kind !== "release" && entry.kind !== "rollback") continue;
    const date = entry.firstUsableAt ?? entry.recordedAt;
    if (typeof date !== "string") continue;
    const time = Date.parse(date);
    if (time >= latestAt && time <= firstFailure) {
      latest = entry;
      latestAt = time;
    }
  }
  if (!latest) return "The release record has no known change for this product before the outage.";

  const when = new Date(latestAt).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const previous = typeof latest.previous === "string" ? latest.previous : null;
  const change = latest.kind === "rollback"
    ? `a rollback to version ${latest.version}${previous ? ` from ${previous}` : ""}`
    : `version ${latest.version}${previous ? ` replacing ${previous}` : ""}`;
  const notes = typeof latest.changes === "string" ? latest.changes.replace(/\s+/g, " ").trim() : "";
  const detail = notes && notes !== `${previous} → ${latest.version}`
    ? ` (${notes.length > 240 ? `${notes.slice(0, 239)}…` : notes})` : "";
  return `The last recorded change before the outage was ${change}${detail} at ${when}.`;
}

/** Project the saved episodes into the existing request journal under the health lock. */
function syncOutageCards(store: LoopStore, titles: Map<string, string>, record: HealthRecord, at: string): void {
  if (!record.problems.length && !store.readCards().cards.some((card) => card.kind === "product-outage" && !card.answer)) return;
  const releases = record.problems.some((problem) => !problem.endedAt && titles.has(problem.project)) ? readOutageReleases(store.stateDir) : [];
  store.updateCards((file) => {
    const existing = new Map(file.cards.filter((card) => card.kind === "product-outage").map((card) => [card.questionKey, card]));
    for (const problem of record.problems) {
      const questionKey = outageKey(problem);
      const card = existing.get(questionKey);
      existing.delete(questionKey);
      if (problem.endedAt) {
        const note = problem.endedReason === "watch-removed" ? "This product watch was removed."
          : problem.endedReason === "never-live" ? "Arcadia has never seen this app on the App Store, so this isn't an outage."
          : "The product passed its health check again.";
        if (card && !card.answer) card.answer = { optionId: null, note, by: "arcadia", answeredAt: problem.endedAt };
        continue;
      }
      const product = titles.get(problem.project);
      if (!product) continue;
      const since = `${problem.firstSeenAt.slice(0, 10)} ${problem.firstSeenAt.slice(11, 16)} UTC`;
      const website = problem.channel.startsWith("site:");
      const endpoint = problem.channel.slice(problem.channel.indexOf(":") + 1);
      // An app has no link, so its ID keeps two apps of one Project apart, in pings too.
      const body = `Customers are affected. ${problem.reason} ${website ? "" : `App ID: ${endpoint}. `}First seen ${since}. ${lastChange(problem, releases)} The cause is unknown. Investigate now. Any deploy or rollback requires your approval.`;
      if (card) {
        if (!card.answer) card.body = body;
        continue;
      }
      raiseCard(file, {
        kind: "product-outage", project: problem.project, taskId: null, questionKey,
        title: `${product} ${website ? "website" : "App Store listing"} is having a problem`,
        body,
        links: website ? [endpoint] : [],
        outageSince: problem.firstSeenAt
      }, new Date(problem.confirmedAt));
    }
    for (const card of existing.values()) {
      if (!card.answer && card.createdAt <= at) {
        card.answer = { optionId: null, note: "The health record for this outage is missing.", by: "arcadia", answeredAt: at };
      }
    }
  });
}
