/**
 * A Project's own site in Operator (server/publishing/projectSite.ts, src/loop/sitePublish.ts): its settings,
 * the Preview of merged main built in a clean copy, and Publish, which only the operator's press on that exact
 * preview starts. Shown in the Project's Site view and linked from its deploy step.
 */

/** POST: { op: "open" | "save" | "preview" | "publish", project, ... }. Everything but "open" needs the verified operator. */
export const PROJECT_SITE_PATH = "/project-site";
/** Where a preview is served, outside the API: /site-preview/<project>/<build>.<token>/ */
export const SITE_PREVIEW_PREFIX = "/site-preview/";

export interface ProjectSiteMust {
  label: string;
  file: string;
  text?: string;
}

export interface ProjectSiteSettings {
  build: string;
  out: string;
  address: string;
  worker?: string;
  must: ProjectSiteMust[];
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
  /** A Publish is under way on this host. */
  sending: boolean;
}

export interface ProjectSitePublished {
  view: ProjectSiteView;
  /** What happened, a line each: live, the release, the deploy step. */
  said: string[];
}

export const shortSha = (sha: string) => sha.slice(0, 7);
