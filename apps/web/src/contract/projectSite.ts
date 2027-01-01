/**
 * A Project's own site in Operator (server/publishing/projectSite.ts, src/loop/sitePublish.ts): its settings,
 * the preview of merged main, built by itself in a clean copy after each merge, and Publish, which only the operator's press on that exact
 * preview starts. Shown in the Project's Site view and linked from its deploy step.
 */

import type { LabSiteView } from "./labSite.ts";

/** Project site settings, pieces, preview and publish. Mutations need the verified operator. */
export const PROJECT_SITE_PATH = "/project-site";
/** GET: the sites with a newer version to look at and publish (SiteWaiting[]). */
export const PROJECT_SITES_WAITING_PATH = "/project-site/waiting";
/** Where a preview is served, outside the API: /site-preview/<project>/<build>.<token>/ */
export const SITE_PREVIEW_PREFIX = "/site-preview/";

export interface ProjectSiteMust {
  label: string;
  file: string;
  text?: string;
}

/**
 * Whether the site's visits are counted: the Project's one counting choice, and for a counted site what Preview
 * and the daily report need. The token and the site tag are public; the operator copies them from one step.
 */
export interface ProjectSiteCounting {
  choice: "counted" | "counted-elsewhere" | "not-counted";
  /** counted-elsewhere: where. */
  where?: string;
  /** not-counted: why not. */
  reason?: string;
  /** counted: the site's key in the daily report (the project's name when absent). */
  key?: string;
  /** counted: Cloudflare's public beacon token, for the tag Preview adds when the build has none. */
  token?: string;
  /** counted: the Web Analytics site tag, for the daily report. */
  siteTag?: string;
  /** counted: the hosts whose visits are this site's (its address filter). */
  hosts?: string[];
  /** Folders left out of counting, like games. */
  skip?: string[];
  /** The daily report's config on this host. */
  config?: string;
}

export interface ProjectSiteSettings {
  build: string;
  out: string;
  address: string;
  worker?: string;
  must: ProjectSiteMust[];
  /** Asked for in setup; absent on a site set up before it was. */
  counting?: ProjectSiteCounting;
}

/** One prepared operator step: the exact page, what to do there, where its answer goes and how long it takes. */
export interface ProjectSiteStep {
  page: string;
  access: string;
  keyPlace: string;
  minutes: number;
  command?: string;
}

/** What the Site page says about counting. */
export interface ProjectSiteCountingView {
  /** The Project's choice; null until one is made. */
  choice: ProjectSiteCounting["choice"] | null;
  /** "Visits are counted", "Counted elsewhere", "Not counted", "Needs a choice". */
  label: string;
  /** What it rests on, in a line. */
  words: string;
  /** Where the daily report's config stands for this site; null when it isn't counted here or has no config. */
  report: { state: "written" | "hand-made" | "waiting" | "absent" | "removed" | "bad"; words: string } | null;
  /** The one prepared step for a new domain's Cloudflare tag, while the token or site tag is missing (and no other site on its domain gives them). */
  step: ProjectSiteStep | null;
  /** What the host could tell: the daily report's config, and a site tag another site on this domain already uses. */
  guess: { config: string | null; siteTag: string | null; token: string | null; hosts: string[] };
}

/** What the host could tell from the Project's checkout, to fill the guided setup in. */
export interface ProjectSiteGuess {
  build: string;
  out: string;
  worker: string;
  address: string;
  /** Why each guess was made, in a line each. */
  notes: string[];
}

export interface ProjectSiteChanges {
  /** Nothing was published from here before. */
  first: boolean;
  /** Commits since the live version, newest first: "<short> <subject>". */
  commits: string[];
  /** Commits beyond those listed. */
  more: number;
  added: string[];
  changed: string[];
  removed: string[];
  /** A version published another way is live and doesn't say which commit it is, so what changed can't be told. */
  unknown?: boolean;
}

/**
 * Where a site stands against its newest merge:
 * - "checking": not read yet; "building": its preview is being built; "behind": a build is due (the host starts it);
 * - "ready": look at it and publish it; "refused": built, but something stops Publish; "failed": it didn't build;
 * - "same": nothing a visitor gets has changed since the live version; "live": the newest merge is live.
 */
export type ProjectSiteState = "checking" | "building" | "behind" | "ready" | "refused" | "failed" | "same" | "live";

export interface ProjectSiteLatest {
  state: ProjectSiteState;
  /** Merged main's newest commit, when it was merged and when the host last looked. */
  sha: string | null;
  at: string | null;
  checkedAt: string | null;
  /** The live version's commit, as its address says; null when it can't be told or nothing is live from here. */
  liveSha: string | null;
  /** The address serves a version Operator didn't publish. */
  liveElsewhere: boolean;
  /** Its commit is still being worked out from its files. */
  liveNaming?: boolean;
  /** Merged commits the live version lacks; null when that can't be told. */
  liveBehind: number | null;
  /** Merged commits the preview lacks; null without one. */
  previewBehind: number | null;
  /** Why the newest merge didn't build. */
  why: string | null;
  /** The last look didn't get through; what is shown is from the one before. */
  problem: string | null;
}

/** A site with something for the operator, for the home screens: one tap opens its Site page. */
export interface SiteWaiting {
  project: string;
  state: "ready" | "refused" | "failed";
  title: string;
  /** The newest merge it is about. */
  sha: string;
  /** Merged changes the live site lacks; null for a first publish or when it can't be told. */
  changes: number | null;
  /** Waiting deploy steps publishing this site covers, so they aren't asked twice. */
  steps: string[];
}

export function siteWaitingTitle(name: string, site: Pick<SiteWaiting, "state" | "changes">): string {
  if (site.state === "failed") return `${name}'s newest version didn't build.`;
  if (site.state === "refused") return `${name}'s newest version can't be published yet.`;
  if (!site.changes) return `${name}'s newest version is ready to look at and publish.`;
  return site.changes === 1 ? `${name} has 1 new change ready to look at and publish.` : `${name} has ${site.changes} new changes ready to look at and publish.`;
}

export interface ProjectSitePreview {
  id: string;
  /** The merged main commit it was built from. */
  sha: string;
  builtAt: string;
  /** Opens the exact build, sandboxed. */
  href: string;
  files: number;
  changes: ProjectSiteChanges;
  /** What must appear and doesn't; Publish is refused while any is listed. */
  missing: string[];
  /** Why counting refuses Publish (no tag on a counted site, a policy that blocks it, a tag on an uncounted one). */
  refused: string[];
  /** What Preview did about Cloudflare's tag; null when the site isn't counted here. */
  tag: { added: number; own: boolean; uncounted?: number; skip: string[] } | null;
  /** One press of Publish for this build. Null once used or while something is missing. */
  press: string | null;
}

export interface ProjectSiteLive {
  sha: string;
  address: string;
  at: string;
  buildId: string;
}

export interface ProjectSiteView {
  project: string;
  title: string;
  settings: ProjectSiteSettings | null;
  guess: ProjectSiteGuess;
  /** The site's own Cloudflare config at the top of its repository, kept and used as it is. */
  ownConfig: string | null;
  live: ProjectSiteLive | null;
  preview: ProjectSitePreview | null;
  counting: ProjectSiteCountingView;
  /** Where the site stands against its newest merge; null while it isn't set up, or the host doesn't watch for merges. */
  latest?: ProjectSiteLatest | null;
  /** The project has a piece manifest that can be opened in Your site. */
  pieces?: boolean;
  /** The Lab keeps its existing address and publishing controls. */
  lab?: boolean;
  /** A Publish is under way on this host. */
  sending: boolean;
}

export const PROJECT_SITE_COVER_PREFIX = "/project-site/cover/";
export interface ProjectPiecesView extends LabSiteView {
  draft: boolean;
}

export interface ProjectSitePublished {
  view: ProjectSiteView;
  /** What happened, a line each: live, the release, the deploy step. */
  said: string[];
}

export const shortSha = (sha: string) => sha.slice(0, 7);
