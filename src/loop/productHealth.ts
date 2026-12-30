import { readFileSync } from "node:fs";
import path from "node:path";
import { raiseCard } from "./cards.js";
import { customerPageProblem, type CustomerPage } from "./customerPages.js";
import { localDay, loopGate, projectCap } from "./rails.js";
import { channelOf, findVersion, readReleaseChecks, readReleaseRecord, recordFile as releaseFile, type AppReading, type ReleaseEntry, type ReleaseProject, type ReleaseReaders, type ReleaseWatch } from "./releases.js";
import { addRatingSample, type RatingSample } from "./productUsage.js";
import { type LoopStore, withFileLock, writeJsonAtomic } from "./store.js";
import type { LoopProject, OutageInvestigation } from "./types.js";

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
  lastHealthyAt?: string;
}

export interface HealthRecord {
  checks: Record<string, { at: string; failure: { since: string; count: number } | null; lastHealthyAt?: string; page?: { expectation: string; problem: string | null } }>;
  problems: ProductProblem[];
  /** App Store channels a health check itself has found listed. */
  appsSeen?: string[];
  /** App Store channels a release check looked for and found no listing, so one later look-up that fails doesn't undo it. */
  appsAbsent?: string[];
  /** Each listed app's public rating, the latest of each week, four weeks (productUsage.ts). */
  ratings?: Record<string, RatingSample[]>;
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
/** Apple's look-up service didn't answer: that says nothing about the listing, which customers reach another way. */
const NO_ANSWER = "The App Store listing could not be reached.";

type HealthWatch = ReleaseWatch | (CustomerPage & { kind: "page" });
const healthChannel = (watch: HealthWatch) => watch.kind === "page" ? `page:${watch.url}` : channelOf(watch);
const expectationOf = ({ text, link }: CustomerPage) => JSON.stringify([text ?? null, link ?? null]);
const healthWatches = (project: ReleaseProject): HealthWatch[] => [
  ...project.releases ?? [], ...project.customerPages?.map((page) => ({ ...page, kind: "page" as const })) ?? []
];

async function problemWith(watch: HealthWatch, readers: ReleaseReaders, seen?: (reading: AppReading) => void): Promise<string | null> {
  try {
    if (watch.kind === "app-store") {
      const reading = await readers.app(watch.bundleId, watch.country ?? "us");
      if (reading) seen?.(reading);
      return reading ? null : MISSING;
    }
    const response = await readers.site(watch.url);
    const { status, body } = response;
    if (status !== 200) return `HTTP ${status}.`;
    const headings = [...body.matchAll(/<(title|h1)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
      .map((match) => match[2].replace(/<[^>]*>/g, "").trim());
    if (headings.some((heading) => ERROR_HEADING.test(heading))) return "Served an error or placeholder page.";
    if (watch.kind === "page") return customerPageProblem(watch, response);
    if (watch.version !== undefined) {
      return findVersion(watch.version, body) ? null : "The expected page marker is missing.";
    }
    return headings.some(Boolean) ? null : "The page has no title or main heading.";
  } catch {
    return watch.kind === "app-store" ? NO_ANSWER : "The site did not answer.";
  }
}

export async function releaseHealthFailures(project: ReleaseProject, channel: string, readers: ReleaseReaders) {
  const watches = healthWatches(project).filter((watch) => watch.kind === "page" || channelOf(watch) === channel);
  const results = await Promise.all(watches.map(async (watch) => ({
    label: watch.kind === "page" ? `${watch.label} (${watch.url})` : healthChannel(watch),
    reason: await problemWith(watch, readers)
  })));
  return results.flatMap(({ label, reason }) => reason === null ? [] : [{ label, reason }]);
}

export function customerPageViews(stateDir: string, projects: ReleaseProject[]) {
  const checks = readProductHealth(stateDir).checks;
  return projects.flatMap(({ slug, title, customerPages }) => customerPages?.length ? [{
    slug, title, pages: customerPages.map((page) => {
      const check = checks[watchKey(slug, `page:${page.url}`)];
      return { label: page.label, url: page.url, text: page.text, link: page.link,
        last: check?.page?.expectation === expectationOf(page) ? { at: check.at, problem: check.page.problem } : null };
    })
  }] : []);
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
export async function checkProductHealth(store: LoopStore, projects: ReleaseProject[], readers: ReleaseReaders, now: Date, env: NodeJS.ProcessEnv): Promise<HealthRecord> {
  const { stateDir } = store;
  const watches = projects.flatMap((project) => healthWatches(project).map((watch) => ({ project: project.slug, watch })));
  const samples = await Promise.all(watches.map(async ({ project, watch }) => {
    let rating: AppReading["rating"];
    const found = await problemWith(watch, readers, (reading) => { rating = reading.rating; });
    const control = CONTROL_SITES.find((url) => watch.kind === "app-store" || new URL(watch.url).hostname.replace(/\.+$/, "") !== new URL(url).hostname)!;
    const page = watch.kind === "page" ? { expectation: expectationOf(watch), problem: found } : undefined;
    return { project, channel: healthChannel(watch), page, app: watch.kind === "app-store", found, control, rating };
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
    for (const { channel, rating } of samples) {
      if (!rating) continue;
      record.ratings = { ...record.ratings, [channel]: addRatingSample(record.ratings?.[channel], now, rating) };
      changed = true;
    }
    for (const [key, check] of Object.entries(record.checks)) {
      if ((check.failure || check.page) && check.at < at && titles.has(key.split(" ", 1)[0]) && !sampled.has(key)) {
        record.checks[key] = { ...check, at, failure: null, page: undefined };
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
    for (const { project, channel, app, page, found, control } of samples) {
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
      const comparable = previous?.page?.expectation === page?.expectation ? previous : undefined;
      const streak = reason !== null && reason !== NO_ANSWER && controls.get(control)
        ? { since: comparable?.failure?.since ?? at, count: (comparable?.failure?.count ?? 0) + 1 }
        : null;
      const lastHealthyAt = found === null ? at : comparable?.lastHealthyAt;
      record.checks[key] = { at, failure: streak, ...(lastHealthyAt ? { lastHealthyAt } : {}), ...(page ? { page } : {}) };
      changed = true;
      // A lookup that failed says nothing about the listing, so it closes nothing.
      if (active && reason === null && !(neverLive && found !== MISSING)) {
        active.endedAt = at;
        if (neverLive) active.endedReason = "never-live";
      }
      if (!active && reason !== null && streak && streak.count >= 3 && now.getTime() - Date.parse(streak.since) >= MIN_FAILURE_MS) {
        record.problems.push({ project, channel, firstSeenAt: streak.since, confirmedAt: at, endedAt: null, reason,
          ...(lastHealthyAt ? { lastHealthyAt } : {}) });
      }
    }
    if (changed) writeJsonAtomic(file, record, 0o600);
    syncOutageCards(store, titles, record, now, env);
    return record;
  });
}

export function readOutageReleases(stateDir: string): ReleaseEntry[] | null {
  try {
    return readReleaseRecord(stateDir);
  } catch {
    // A release record read failure must never suppress a confirmed alarm.
    return null;
  }
}

function latestChange(problem: ProductProblem, releases: ReleaseEntry[]): { entry: ReleaseEntry; time: number } | null {
  const firstFailure = Date.parse(problem.firstSeenAt);
  let latest: ReleaseEntry | undefined;
  let latestAt = -Infinity;
  for (const entry of releases) {
    if (entry.project !== problem.project || (!problem.channel.startsWith("page:") && entry.channel !== problem.channel)) continue;
    if (entry.kind !== "release" && entry.kind !== "rollback") continue;
    const date = entry.firstUsableAt ?? entry.recordedAt;
    if (typeof date !== "string") continue;
    const time = Date.parse(date);
    if (time >= latestAt && time <= firstFailure) {
      latest = entry;
      latestAt = time;
    }
  }
  return latest ? { entry: latest, time: latestAt } : null;
}

const utc = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function lastChange(releases: ReleaseEntry[] | null, change: ReturnType<typeof latestChange>): string {
  if (!releases) return "The release record could not be read.";
  if (!change) return "The release record has no known change for this product before the outage.";

  const { entry: latest, time } = change;
  const previous = typeof latest.previous === "string" ? latest.previous : null;
  const description = latest.kind === "rollback"
    ? `a rollback to version ${latest.version}${previous ? ` from ${previous}` : ""}`
    : `version ${latest.version}${previous ? ` replacing ${previous}` : ""}`;
  const notes = typeof latest.changes === "string" ? latest.changes.replace(/\s+/g, " ").trim() : "";
  const detail = notes && notes !== `${previous} → ${latest.version}`
    ? ` (${notes.length > 240 ? `${notes.slice(0, 239)}…` : notes})` : "";
  return `The last recorded change before the outage was ${description}${detail} at ${utc(time)}.`;
}

const nextCheck = (problem: ProductProblem) => problem.channel.startsWith("app-store:")
  ? "Check the app's public listing for an availability change."
  : "Check the service's error logs around the first failed check.";

/** Compare saved observations only. This never calls a product, a model or a worker. */
function investigate(problem: ProductProblem, releases: ReleaseEntry[] | null, change: ReturnType<typeof latestChange>, now: Date): OutageInvestigation {
  const startedAt = now.toISOString();
  const healthy = Date.parse(problem.lastHealthyAt ?? "");
  const first = Date.parse(problem.firstSeenAt);
  if (healthy < first) {
    const window = `${utc(healthy)} and ${utc(first)}`;
    const clue = change ? change.time > healthy
      ? " The last recorded change falls inside that window."
      : " The product passed its check at or after the last recorded change."
      : releases ? " The release record has no earlier change for this product." : " The release record could not be read.";
    return { startedAt, finding: `Investigation found that the public check went from passing to failing between ${window}.${clue} The cause is still unknown.`,
      next: nextCheck(problem) };
  }
  if (change) {
    const minutes = Math.round((first - change.time) / 60_000);
    return { startedAt, finding: `Investigation found that the first failed check was ${minutes} minutes after the last recorded change. The cause is still unknown.`,
      next: nextCheck(problem) };
  }
  return { startedAt, finding: `The investigation found no clue. Arcadia has no saved passing check for this outage. ${lastChange(releases, change)}`,
    next: nextCheck(problem) };
}

function investigationHeld(store: LoopStore, project: LoopProject, now: Date, env: NodeJS.ProcessEnv): string | null {
  const gate = loopGate(store, env);
  if (gate.state === "disabled") return "Automatic work is turned off.";
  if (gate.state === "killed") return "The loop's OFF switch is set.";
  const cap = projectCap(project, now);
  return cap.ok ? null : `The Project cannot start more work right now (${cap.reason}).`;
}

function outageInvestigation(store: LoopStore, problem: ProductProblem, releases: ReleaseEntry[] | null,
  change: ReturnType<typeof latestChange>, now: Date, env: NodeJS.ProcessEnv): OutageInvestigation | null {
  const key = outageKey(problem);
  const waiting = (why: string): OutageInvestigation => ({ startedAt: null, finding: `The investigation could not start. ${why}`, next: nextCheck(problem) });
  try {
    const project = store.requireProject(problem.project);
    const saved = project.outageInvestigations?.[key];
    if (saved || problem.endedAt) return saved ?? null;
    const held = investigationHeld(store, project, now, env);
    if (held) return waiting(held);
    // A tick may be between its cap check and its worker claim. Wait for its next gap.
    const release = store.acquireTickLock();
    if (!release) return waiting("The loop is busy. Arcadia will check again at the next health sample.");
    try {
      // Save the result and daily start together so a restart can repair the card.
      return store.updateProject(problem.project, (fresh) => {
        const held = investigationHeld(store, fresh, now, env);
        if (held) return waiting(held);
        const result = investigate(problem, releases, change, now);
        (fresh.outageInvestigations ??= {})[key] = result;
        const day = localDay(now, fresh.settings.timeZone);
        fresh.startsByDay = { [day]: (fresh.startsByDay[day] ?? 0) + 1 };
        return result;
      }, now);
    } finally {
      release();
    }
  } catch {
    return problem.endedAt ? null : waiting("Arcadia could not open the Project's saved state or record an investigation result.");
  }
}

function outageBody(problem: ProductProblem, change: string, result: OutageInvestigation): string {
  const page = problem.channel.startsWith("page:");
  const website = page || problem.channel.startsWith("site:");
  const endpoint = problem.channel.slice(problem.channel.indexOf(":") + 1);
  return `Customers are affected. ${page ? `${endpoint}. ` : ""}${problem.reason} ${website ? "" : `App ID: ${endpoint}. `}First seen ${utc(Date.parse(problem.firstSeenAt))}. ${change} ${result.finding} ${result.next} Any deploy or rollback requires your approval.`;
}

/** Project the saved episodes into the existing request journal under the health lock. */
function syncOutageCards(store: LoopStore, titles: Map<string, string>, record: HealthRecord, now: Date, env: NodeJS.ProcessEnv): void {
  const at = now.toISOString();
  const cards = store.readCards().cards.filter((card) => card.kind === "product-outage");
  if (!record.problems.length && !cards.some((card) => !card.answer)) return;
  const cardByKey = new Map(cards.map((card) => [card.questionKey, card]));
  const releases = readOutageReleases(store.stateDir);
  const investigations = new Map<string, { result: OutageInvestigation; body: string }>();
  for (const problem of record.problems) {
    const key = outageKey(problem);
    const card = cardByKey.get(key);
    if (!titles.has(problem.project) || card?.answer || (problem.endedAt && (!card || card.outageInvestigation?.startedAt))) continue;
    const change = latestChange(problem, releases ?? []);
    const result = outageInvestigation(store, problem, releases, change, now, env);
    if (result) investigations.set(key, { result, body: outageBody(problem, lastChange(releases, change), result) });
  }
  store.updateCards((file) => {
    const existing = new Map(file.cards.filter((card) => card.kind === "product-outage").map((card) => [card.questionKey, card]));
    for (const problem of record.problems) {
      const questionKey = outageKey(problem);
      const card = existing.get(questionKey);
      existing.delete(questionKey);
      const investigation = investigations.get(questionKey);
      if (card && !card.answer && investigation) {
        card.body = investigation.body;
        card.outageInvestigation = investigation.result;
      }
      if (problem.endedAt) {
        const note = problem.endedReason === "watch-removed" ? "This product watch was removed."
          : problem.endedReason === "never-live" ? "Arcadia has never seen this app on the App Store, so this isn't an outage."
          : "The product passed its health check again.";
        if (card && !card.answer) card.answer = { optionId: null, note, by: "arcadia", answeredAt: problem.endedAt };
        continue;
      }
      if (card || !investigation) continue;
      const product = titles.get(problem.project);
      const page = problem.channel.startsWith("page:");
      const website = page || problem.channel.startsWith("site:");
      const endpoint = problem.channel.slice(problem.channel.indexOf(":") + 1);
      // An app has no link, so its ID keeps two apps of one Project apart, in pings too.
      const raised = raiseCard(file, {
        kind: "product-outage", project: problem.project, taskId: null, questionKey,
        title: `${product} ${page ? "customer page" : website ? "website" : "App Store listing"} is having a problem`,
        body: investigation.body,
        links: website ? [endpoint] : [],
        outageSince: problem.firstSeenAt
      }, new Date(problem.confirmedAt));
      if (raised.kind === "raised") raised.card.outageInvestigation = investigation.result;
    }
    for (const card of existing.values()) {
      if (!card.answer && card.createdAt <= at) {
        card.answer = { optionId: null, note: "The health record for this outage is missing.", by: "arcadia", answeredAt: at };
      }
    }
  });
}
