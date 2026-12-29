/**
 * Releases from before the record saw them (Issues 3842 and 3843): a one-time,
 * read-only import from public evidence, appended to the same record
 * (releases.ts) and marked as added later.
 *
 * Two kinds of evidence, each read only:
 *
 * - an app: the App Store's own version history on its public page
 *   (apps.apple.com), found from Apple's public lookup, each version dated
 *   by the store;
 * - a site: the production deploy checks GitHub keeps on the site's
 *   repository. A Cloudflare Pages check run on a commit that succeeded and
 *   names no "Branch Preview URL" is a production deploy. Each one is judged
 *   by the files it changed since the production deploy before it: a deploy
 *   that touched none of the paths a visitor gets is "unchanged" and isn't
 *   counted; one that can't be judged is "unknown", listed and not counted.
 *
 * Reading GitHub is `gh api` GETs only. Nothing is written anywhere but the
 * host's own record, and a version the record already has on that channel
 * (from a read at the time or an earlier import) is never added again, so
 * running the import twice adds nothing.
 */
import { appendReleaseEntry, channelOf, readReleaseRecord, recordFile, type AppLookup, type ReleaseEntry, type ReleaseProject, type ReleaseWatch, type SiteReader } from "./releases.js";
import { withFileLock } from "./store.js";

/** One version in the App Store's version history. */
export interface PastVersion { version: string; releasedAt: string; notes: string | null }

const NOTES_MAX = 4_000;

/**
 * The version history the App Store's public app page carries in its
 * embedded data (`serialized-server-data`): each entry names its version and
 * the store's release date. Throws when the page carries none.
 */
export function parseVersionHistory(html: string): PastVersion[] {
  const script = /<script\b[^>]*\bid="?serialized-server-data"?[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  if (!script) throw new Error("The App Store page carries no version history.");
  let data: unknown;
  try {
    data = JSON.parse(script);
  } catch {
    throw new Error("The App Store page's version history isn't readable.");
  }
  const found = new Map<string, PastVersion>();
  const walk = (value: unknown, depth: number) => {
    if (depth > 60 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const item = value as Record<string, unknown>;
    if (item.$kind === "TitledParagraph" && typeof item.primarySubtitle === "string" && /^\d+(\.\d+)*$/.test(item.primarySubtitle) && typeof item.secondarySubtitle === "string") {
      const released = Date.parse(item.secondarySubtitle.replace(/\s*\([^)]*\)\s*$/, ""));
      if (Number.isFinite(released) && !found.has(item.primarySubtitle)) {
        const notes = typeof item.text === "string" ? item.text.trim().slice(0, NOTES_MAX) || null : null;
        found.set(item.primarySubtitle, { version: item.primarySubtitle, releasedAt: new Date(released).toISOString(), notes });
      }
    }
    for (const child of Object.values(item)) walk(child, depth + 1);
  };
  walk(data, 0);
  if (found.size === 0) throw new Error("The App Store page carries no version history.");
  return [...found.values()].sort((a, b) => Date.parse(a.releasedAt) - Date.parse(b.releasedAt));
}

/** One past release, deploy or version, ready for the record. */
export interface PastLine {
  channel: string;
  version: string;
  kind: "release" | "unchanged" | "unknown";
  /** When it went live. */
  at: string;
  changes: string | null;
  read: string;
  saw: string;
  link: string | null;
}

/** An app's past versions from `since` to `until`, from the store's version history. Not on the App Store: none. */
export async function appStoreHistory(watch: Extract<ReleaseWatch, { kind: "app-store" }>, window: { since: Date; until: Date }, lookup: AppLookup, read: SiteReader): Promise<PastLine[]> {
  const found = await lookup(watch.bundleId, watch.country ?? "us");
  if (!found) return [];
  if (!found.url) throw new Error(`The App Store lookup for ${watch.bundleId} gave no page address.`);
  const page = await read(found.url);
  if (page.status !== 200) throw new Error(`${found.url} answered ${page.status}.`);
  return parseVersionHistory(page.body)
    .filter((past) => Date.parse(past.releasedAt) >= window.since.getTime() && Date.parse(past.releasedAt) <= window.until.getTime())
    .map((past) => ({
      channel: channelOf(watch), version: past.version, kind: "release", at: past.releasedAt, changes: past.notes,
      read: found.url!, saw: `version ${past.version}, released ${past.releasedAt}, in the App Store's version history (${found.url})`, link: found.url
    }));
}

/** One `gh api` GET, parsed. */
export type GithubGet = (apiPath: string) => Promise<unknown>;

/** Where a site's production deploys are recorded on GitHub. */
export interface DeploySource {
  /** owner/name */
  repo: string;
  /** Branches production deployed from in the window (a site may have moved from main to a release branch). */
  branches: string[];
  /** The deploy check run's exact name, like "Cloudflare Pages" or "Cloudflare Pages: ppn-marketing". */
  check: string;
  /** Path prefixes (or files) whose change is what a visitor gets, like site/ and public/. */
  paths: string[];
}

/** How far before the window the deploy before the first one is looked for, to judge it. */
export const DEPLOY_LOOKBACK_DAYS = 30;
const COMMIT_PAGES_MAX = 10;
/** GitHub lists at most this many files in a comparison. */
export const COMPARE_FILES_MAX = 300;
const READS_AT_ONCE = 6;

export const repoProblem = (repo: string) => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repo) ? null : `${repo} isn't a GitHub repository like owner/name.`;

/** Whether a changed file is under one of the paths a visitor gets. */
export function visitorFile(file: string, paths: readonly string[]): boolean {
  return paths.some((raw) => {
    const prefix = raw.replace(/^\.?\/+/, "");
    return prefix.endsWith("/") ? file.startsWith(prefix) : file === prefix || file.startsWith(`${prefix}/`);
  });
}

interface CheckRun { name?: string; status?: string; conclusion?: string | null; completed_at?: string | null; details_url?: string | null; output?: { summary?: string | null } | null }

/** The check run that shows this commit went to production: the named check, succeeded, with no branch preview. Null: it didn't. */
export function productionRun(runs: CheckRun[], check: string): CheckRun | null {
  const deployed = runs.filter((run) => run.name === check && run.status === "completed" && run.conclusion === "success" && typeof run.completed_at === "string"
    && !/Branch Preview URL/i.test(run.output?.summary ?? ""));
  return deployed.sort((a, b) => Date.parse(a.completed_at!) - Date.parse(b.completed_at!)).at(-1) ?? null;
}

async function inTurn<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

const short = (sha: string) => sha.slice(0, 7);

/**
 * A site's production deploys from `since` to `until`, each judged by what
 * it changed since the production deploy before it. Every read is a GET.
 */
export async function productionDeploys(source: DeploySource, site: string, window: { since: Date; until: Date }, gh: GithubGet): Promise<PastLine[]> {
  const from = new Date(window.since.getTime() - DEPLOY_LOOKBACK_DAYS * 86_400_000).toISOString();
  const commits = new Map<string, { sha: string; headline: string }>();
  for (const branch of source.branches) {
    for (let page = 1; page <= COMMIT_PAGES_MAX; page++) {
      const listed = await gh(`repos/${source.repo}/commits?sha=${encodeURIComponent(branch)}&since=${from}&until=${window.until.toISOString()}&per_page=100&page=${page}`) as { sha?: string; commit?: { message?: string } }[];
      if (!Array.isArray(listed)) throw new Error(`GitHub's commit list for ${source.repo} ${branch} isn't a list.`);
      for (const commit of listed) if (typeof commit.sha === "string" && !commits.has(commit.sha)) commits.set(commit.sha, { sha: commit.sha, headline: (commit.commit?.message ?? "").split("\n")[0].slice(0, 200) });
      if (listed.length < 100) break;
    }
  }
  const runs = await inTurn([...commits.values()], async (commit) => {
    const found = await gh(`repos/${source.repo}/commits/${commit.sha}/check-runs?check_name=${encodeURIComponent(source.check)}&per_page=100`) as { check_runs?: CheckRun[] };
    const run = productionRun(found.check_runs ?? [], source.check);
    return run ? { ...commit, run } : null;
  });
  const deploys = runs.filter((deploy) => deploy !== null).sort((a, b) => Date.parse(a.run.completed_at!) - Date.parse(b.run.completed_at!));
  const lines: PastLine[] = [];
  for (const [i, deploy] of deploys.entries()) {
    const at = deploy.run.completed_at!;
    if (Date.parse(at) < window.since.getTime() || Date.parse(at) > window.until.getTime()) continue;
    const base = deploys[i - 1];
    const judged = base ? await judgeDeploy(source, base.sha, deploy.sha, gh) : { kind: "unknown" as const, why: `no production deploy in the ${DEPLOY_LOOKBACK_DAYS} days before it to compare with` };
    lines.push({
      channel: `site:${site}`, version: deploy.sha, kind: judged.kind, at,
      changes: judged.kind === "release" ? `${deploy.headline || short(deploy.sha)} (${judged.why})` : null,
      read: `https://github.com/${source.repo}/commit/${deploy.sha}`,
      saw: `"${source.check}" check run on ${short(deploy.sha)} succeeded ${at} with no Branch Preview URL, a production deploy${deploy.run.details_url ? ` (${deploy.run.details_url})` : ""}; ${judged.why}`,
      link: site
    });
  }
  return lines;
}

async function judgeDeploy(source: DeploySource, base: string, head: string, gh: GithubGet): Promise<{ kind: PastLine["kind"]; why: string }> {
  let compared: { status?: string; files?: { filename?: string }[] };
  try {
    compared = await gh(`repos/${source.repo}/compare/${base}...${head}`) as typeof compared;
  } catch (error) {
    return { kind: "unknown", why: `what it changed since ${short(base)} couldn't be read (${error instanceof Error ? error.message : String(error)})` };
  }
  if (compared.status === "identical") return { kind: "unchanged", why: `the same files as the deploy before it (${short(base)})` };
  if (compared.status !== "ahead" || !Array.isArray(compared.files)) return { kind: "unknown", why: `it isn't simply ahead of the deploy before it (${short(base)}, ${compared.status ?? "no status"}), so what changed can't be told` };
  const files = compared.files.flatMap((file) => typeof file.filename === "string" ? [file.filename] : []);
  const visitor = files.filter((file) => visitorFile(file, source.paths));
  if (visitor.length > 0) return { kind: "release", why: `${visitor.length} of ${files.length} files changed since ${short(base)} are what visitors get, like ${visitor.slice(0, 3).join(", ")}` };
  if (files.length >= COMPARE_FILES_MAX) return { kind: "unknown", why: `GitHub lists only the first ${COMPARE_FILES_MAX} files changed since ${short(base)}, and none of those is what visitors get` };
  return { kind: "unchanged", why: `none of its ${files.length} files changed since ${short(base)} is under ${source.paths.join(", ")}` };
}

export interface ImportReport {
  project: string;
  since: string;
  until: string;
  dryRun: boolean;
  /** Each past line found, and whether it was added now or the record already had it. */
  lines: (PastLine & { outcome: "added" | "already" })[];
}

/**
 * Appends each past line the record doesn't have yet on that channel, marked
 * as added later, under the record's lock. A version the channel already has
 * (read at the time, or imported before) is left as it is.
 */
export function recordPastLines(stateDir: string, project: Pick<ReleaseProject, "slug" | "title">, lines: PastLine[], now: Date, dryRun = false): ImportReport["lines"] {
  const at = now.toISOString();
  const ordered = [...lines].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const write = () => {
    const had = new Set(readReleaseRecord(stateDir).filter((entry) => entry.project === project.slug).map((entry) => `${entry.channel} ${entry.version}`));
    const previous = new Map<string, string>();
    return ordered.map((line) => {
      const id = `${line.channel} ${line.version}`;
      const before = previous.get(line.channel) ?? null;
      previous.set(line.channel, line.version);
      if (had.has(id)) return { ...line, outcome: "already" as const };
      had.add(id);
      const entry: ReleaseEntry = {
        kind: line.kind, project: project.slug, product: project.title, channel: line.channel, version: line.version, previous: before,
        changes: line.kind === "release" ? line.changes : null, firstUsableAt: line.at, recordedAt: at,
        evidence: { read: line.read, at, saw: line.saw }, link: line.link, addedLater: true
      };
      if (!dryRun) appendReleaseEntry(stateDir, entry);
      return { ...line, outcome: "added" as const };
    });
  };
  return dryRun ? write() : withFileLock(recordFile(stateDir), write);
}
