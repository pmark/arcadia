import { readFileSync } from "node:fs";
import path from "node:path";
import { channelOf, findVersion, type ReleaseProject, type ReleaseReaders, type ReleaseWatch } from "./releases.js";
import { withFileLock, writeJsonAtomic } from "./store.js";

export const PRODUCT_HEALTH_INTERVAL_MS = 5 * 60_000;
const MIN_FAILURE_MS = 10 * 60_000;
const CONTROL_SITES = ["https://example.com/", "https://example.org/"];

interface ProductProblem {
  project: string;
  channel: string;
  firstSeenAt: string;
  confirmedAt: string;
  endedAt: string | null;
  reason: string;
}

export interface HealthRecord {
  checks: Record<string, { at: string; failure: { since: string; count: number } | null }>;
  problems: ProductProblem[];
}

const recordFile = (stateDir: string) => path.join(stateDir, "product-health.json");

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

async function problemWith(watch: ReleaseWatch, readers: ReleaseReaders): Promise<string | null> {
  try {
    if (watch.kind === "app-store") {
      return await readers.app(watch.bundleId, watch.country ?? "us") ? null : "Missing from the App Store.";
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
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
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
export async function checkProductHealth(stateDir: string, projects: ReleaseProject[], readers: ReleaseReaders, now: Date): Promise<HealthRecord> {
  const watches = projects.flatMap((project) => (project.releases ?? []).map((watch) => ({ project: project.slug, watch })));
  if (!watches.length) return readProductHealth(stateDir);
  const samples = await Promise.all(watches.map(async ({ project, watch }) => {
    const reason = await problemWith(watch, readers);
    const control = CONTROL_SITES.find((url) => watch.kind !== "site" || new URL(watch.url).hostname !== new URL(url).hostname)!;
    return { project, channel: channelOf(watch), reason, control };
  }));
  const needed = new Set(samples.filter((sample) => sample.reason !== null).map((sample) => sample.control));
  const controls = new Map(await Promise.all([...needed].map(async (url) => [url, await connected(url, readers.site)] as const)));
  const at = now.toISOString();
  const file = recordFile(stateDir);
  return withFileLock(file, () => {
    const record = readProductHealth(stateDir);
    for (const { project, channel, reason, control } of samples) {
      const key = `${project} ${channel}`;
      const previous = record.checks[key];
      // Concurrent runs can finish out of order. Ignore replays and older samples.
      if (previous && previous.at >= at) continue;
      const active = record.problems.find((entry) => entry.project === project && entry.channel === channel && entry.endedAt === null);
      const streak = reason !== null && controls.get(control)
        ? { since: previous?.failure?.since ?? at, count: (previous?.failure?.count ?? 0) + 1 }
        : null;
      record.checks[key] = { at, failure: streak };
      if (active && reason === null) active.endedAt = at;
      if (!active && reason !== null && streak && streak.count >= 3 && now.getTime() - Date.parse(streak.since) >= MIN_FAILURE_MS) {
        record.problems.push({ project, channel, firstSeenAt: streak.since, confirmedAt: at, endedAt: null, reason });
      }
    }
    writeJsonAtomic(file, record, 0o600);
    return record;
  });
}
