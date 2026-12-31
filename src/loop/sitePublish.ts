/**
 * Publishing a Project's own site from Operator (docs/loop.md, "A project's site"): the host's settings for
 * each site (how it is built, which folder holds the result, its address and what must appear in it), the
 * record of what each site last published, the release line a confirmed publish adds, and which waiting
 * deploy notes a publish ships. Nothing here builds or sends anything: apps/web/server/publishing/projectSite.ts
 * does that, and only on the operator's own press.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appendReleaseEntry, channelHistory, readReleaseRecord, type ReleaseEntry } from "./releases.js";
import { countDetailsProblem, type SiteCountDetails } from "./siteCounting.js";

/** Something the built site must hold, or Publish is refused: a file, and words in it when given. */
export interface SiteMust {
  /** What it is, in the operator's words: "visitor counting", "the feed". */
  label: string;
  /** A file in the built folder, like index.html or feed.xml. */
  file: string;
  /** Words that file must contain, like the counting script's address. Absent: the file must only be there. */
  text?: string;
}

/** One Project's site, as the host's settings hold it. */
export interface SiteSettings {
  /** The shell command that builds the site in a clean copy of merged main; empty when the folder is already the site. */
  build: string;
  /** The folder the build leaves the site in, inside the repository (".", "dist", "public"). */
  out: string;
  /** The site's public https address. */
  address: string;
  /** The Cloudflare Worker's name; absent, it comes from the site's own Cloudflare config or the project's slug. */
  worker?: string;
  must: SiteMust[];
  /** How its visits are counted (siteCounting.ts); the choice itself is the Project's own `counting` setting. */
  counting?: SiteCountDetails;
}

/** What a site last published, once its new version answered at its address. */
export interface SitePublish {
  /** The merged main commit it was built from. */
  sha: string;
  buildId: string;
  address: string;
  worker: string;
  at: string;
  /** Each file's sha256, so the next preview says what changed. */
  hashes: Record<string, string>;
  /** The piece settings included in this build, if it was a site made of pieces. */
  pieces?: Record<string, unknown>;
  piecePlays?: boolean;
}

export const SITES_FILE = "sites.json";
const PUBLISHES_FILE = "site-publishes.json";
const FIRST_FILE = "site-first.json";
export const MUST_MAX = 12;

const readObject = (file: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

function writeObject(file: string, value: Record<string, unknown>): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/** A folder inside the repository, written with forward slashes and no way out of it. */
export function outProblem(out: string): string | null {
  if (out === ".") return null;
  if (!out || out.length > 200 || out.startsWith("/") || out.includes("\\") || out.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith(".git"))) {
    return "The folder holding the built site is a folder inside the repository, like dist or public.";
  }
  return null;
}

/** Why `value` isn't a site's settings, or null. The address is checked again, more strictly, when it is used. */
export function siteSettingsProblem(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "A site's settings are an object.";
  const raw = value as Record<string, unknown>;
  const known = new Set(["build", "out", "address", "worker", "must", "counting"]);
  const extra = Object.keys(raw).filter((key) => !known.has(key));
  if (extra.length) return `Not a site setting: ${extra.join(", ")}.`;
  if (typeof raw.build !== "string" || raw.build.length > 500 || /[\r\n\0]/.test(raw.build)) return "How the site is built is one command line, at most 500 characters, or empty when the folder is already the site.";
  if (typeof raw.out !== "string") return "Say which folder holds the built site.";
  const out = outProblem(raw.out);
  if (out) return out;
  if (typeof raw.address !== "string" || !/^https:\/\/[a-z0-9.-]+\/?$/i.test(raw.address.trim())) return "The site's address is its https address, like https://example.com/.";
  if (raw.worker !== undefined && (typeof raw.worker !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(raw.worker))) return "A Worker's name is lowercase letters, digits and dashes.";
  if (!Array.isArray(raw.must) || raw.must.length > MUST_MAX) return `What must appear is a list of at most ${MUST_MAX} things.`;
  for (const must of raw.must as unknown[]) {
    const m = must as Record<string, unknown> | null;
    if (!m || typeof m !== "object" || typeof m.label !== "string" || !m.label.trim() || m.label.length > 80) return "Each thing that must appear has a short name, like visitor counting.";
    if (typeof m.file !== "string" || outProblem(m.file) || m.file === ".") return `Say which file holds ${m.label}, like index.html.`;
    if (m.text !== undefined && (typeof m.text !== "string" || !m.text || m.text.length > 300)) return `The words ${m.label} needs are at most 300 characters.`;
    if (Object.keys(m).some((key) => !["label", "file", "text"].includes(key))) return `${m.label} has a setting that isn't label, file or text.`;
  }
  if (raw.counting !== undefined) return countDetailsProblem(raw.counting);
  return null;
}

/** Every Project's site settings, from the host's settings. A broken entry is left out, never fatal. */
export function readSiteSettings(stateDir: string): Record<string, SiteSettings> {
  const all = readObject(path.join(stateDir, SITES_FILE));
  return Object.fromEntries(Object.entries(all).filter(([, value]) => siteSettingsProblem(value) === null)) as Record<string, SiteSettings>;
}

export function siteSettingsFor(stateDir: string, slug: string): SiteSettings | null {
  return readSiteSettings(stateDir)[slug] ?? null;
}

/** Saves one Project's site settings in the host's settings, owner-only. Throws with the reason when they aren't valid. */
export function saveSiteSettings(stateDir: string, slug: string, settings: SiteSettings): SiteSettings {
  const problem = siteSettingsProblem(settings);
  if (problem) throw new Error(problem);
  const clean: SiteSettings = {
    build: settings.build.trim(),
    out: settings.out,
    address: settings.address.trim(),
    ...(settings.worker ? { worker: settings.worker } : {}),
    must: settings.must.map((m) => ({ label: m.label.trim(), file: m.file, ...(m.text ? { text: m.text } : {}) })),
    ...(settings.counting && Object.keys(settings.counting).length ? { counting: settings.counting } : {})
  };
  const file = path.join(stateDir, SITES_FILE);
  writeObject(file, { ...readObject(file), [slug]: clean });
  return clean;
}

export function readSitePublish(stateDir: string, slug: string): SitePublish | null {
  const value = readObject(path.join(stateDir, PUBLISHES_FILE))[slug] as SitePublish | undefined;
  return value && typeof value.sha === "string" && typeof value.address === "string" && typeof value.buildId === "string" ? value : null;
}

export function readSitePublishes(stateDir: string): Record<string, SitePublish> {
  const all = readObject(path.join(stateDir, PUBLISHES_FILE));
  return Object.fromEntries(Object.keys(all).flatMap((slug) => {
    const one = readSitePublish(stateDir, slug);
    return one ? [[slug, one]] : [];
  }));
}

export function recordSitePublish(stateDir: string, slug: string, publish: SitePublish): void {
  const file = path.join(stateDir, PUBLISHES_FILE);
  writeObject(file, { ...readObject(file), [slug]: publish });
}

/** Where a site's first send went, before it was confirmed, so a first Publish that couldn't be confirmed can be tried again there. */
export function firstSent(stateDir: string, slug: string): { worker: string; address: string } | null {
  const value = readObject(path.join(stateDir, FIRST_FILE))[slug] as { worker?: unknown; address?: unknown } | undefined;
  return value && typeof value.worker === "string" && typeof value.address === "string" ? { worker: value.worker, address: value.address } : null;
}

export function recordFirstSent(stateDir: string, slug: string, worker: string, address: string): void {
  const file = path.join(stateDir, FIRST_FILE);
  writeObject(file, { ...readObject(file), [slug]: { worker, address } });
}

/** The release record's version for a published commit. */
export const siteVersion = (sha: string) => sha.slice(0, 12);

/**
 * Adds the publish to the release record (releases.ts) once its new version answered: a release when the
 * site never had this commit, a rollback when it had it before, nothing when it already serves it.
 */
export function recordSiteRelease(stateDir: string, input: { project: string; product: string; address: string; sha: string; buildId: string; changes: string | null; now: Date; pieceRevision?: string }): ReleaseEntry | null {
  const channel = `site:${input.address}`;
  const version = siteVersion(input.sha) + (input.pieceRevision ? `-${input.pieceRevision.slice(0, 12)}` : "");
  const history = channelHistory(readReleaseRecord(stateDir), input.project, channel);
  const latest = history.at(-1);
  if (latest?.version === version) return null;
  const at = input.now.toISOString();
  const rollback = history.some((entry) => entry.version === version);
  const entry: ReleaseEntry = {
    kind: rollback ? "rollback" : "release",
    project: input.project,
    product: input.product,
    channel,
    version,
    previous: latest?.version ?? null,
    changes: input.changes,
    firstUsableAt: rollback ? null : at,
    recordedAt: at,
    evidence: { read: `${input.address}?build=${input.buildId}`, at, saw: `Operator's Publish: the address answered with build ${input.buildId} of ${version}` },
    link: input.address,
    published: true
  };
  appendReleaseEntry(stateDir, entry);
  return entry;
}

const SITE_WORDS = /\b(?:web ?site|site|publish(?:es|ed|ing)?)\b|\bwrangler (?:pages )?deploy\b/i;
const NOT_SITE = /app store|testflight|fastlane|go-broker|services\.sh|restart-arcadia-services|promote-beta|install\.sh|migrat|litellm|discord|\bapi\b|backend|database|\bd1\b|\bkv\b|durable|cron|another (?:mac|machine|host)|operator (?:web )?app|arcadia-web|apps\/web|loop serve/i;

/**
 * Whether a deploy note is shipped by publishing the Project's site: it speaks of the site or of publishing
 * it, and of nothing a site publish doesn't do (an app store, a service, an API, a database, the operator
 * app). Narrow on purpose: a change it doesn't recognise keeps its deploy step.
 */
export function siteShips(ship: string, address?: string): boolean {
  if (!ship.trim() || ship.length >= 500 || NOT_SITE.test(ship)) return false;
  if (SITE_WORDS.test(ship)) return true;
  if (!address) return false;
  try {
    return ship.toLowerCase().includes(new URL(address).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Whether `commit` is in the published `sha`, in the Project's own repository. False when that can't be told. */
export function commitIn(repoPath: string, commit: string, sha: string): Promise<boolean> {
  if (!/^[0-9a-f]{7,40}$/i.test(commit) || !/^[0-9a-f]{40}$/i.test(sha) || !existsSync(repoPath)) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile("git", ["-C", repoPath, "merge-base", "--is-ancestor", commit, sha], { timeout: 15_000 }, (error) => resolve(!error));
  });
}
