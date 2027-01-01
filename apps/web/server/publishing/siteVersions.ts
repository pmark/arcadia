/**
 * Which merged commit a site's live version is, told by its files. A version published another way carries no
 * mark of Operator's, but building a commit again gives the same files, so the commit whose files are all at
 * the address is the one that is live. Pure: the caller builds, keeps and fetches.
 */

/** One commit's build: its files' hashes before Operator adds anything of its own, or none when it didn't build. */
export interface SitePrint {
  sha: string;
  how: string;
  files: Record<string, string> | null;
  /** Paths the site's own Worker answers itself, so their files say nothing. */
  worker?: string[];
}

/** Files of one site read at most; a larger site isn't named rather than half checked. */
const MAX_FILES = 3000;
const AT_ONCE = 8;
/** Prints kept for a site, newest last. */
export const PRINTS_KEPT = 40;

/** Where a visitor gets a file, or null for one the host keeps, or answers somewhere else. */
export function servedAt(file: string): string | null {
  if (/(^|\/)[._]/.test(file)) return null;
  const path = file.replace(/(^|\/)index\.html$/, "$1");
  return /\.html?$/i.test(path) ? null : path.split("/").map(encodeURIComponent).join("/");
}

/** The paths a Wrangler config gives its Worker before the files (`run_worker_first`); none when it lists none. */
export function workerPaths(config: string | null): string[] {
  const list = /["']?run_worker_first["']?\s*[:=]\s*\[([^\]]*)\]/.exec(config ?? "")?.[1] ?? "";
  return [...list.matchAll(/["'](\/[^"']*)["']/g)].map(([, path]) => path);
}
const byWorker = (file: string, paths: readonly string[] = []) => paths.some((path) => (path.endsWith("*") ? `/${file}`.startsWith(path.slice(0, -1)) : `/${file}` === path));

/** What the address has for a file: its hash, null for no such file, undefined when its answer says nothing (a redirect, a sign-in). */
export type Served = string | null | undefined;

export type LiveVersion =
  /** The live version is this commit, or an earlier one with the same files. Null: none of these. */
  | { settled: true; sha: string | null }
  /** This commit has to be built first. */
  | { settled: false; build: string };

/**
 * `commits` are the merged commits it may be, newest first; only the first `mayBuild` of them are worth building.
 * `read` throws when the address didn't answer. Every file of a commit has to be at the address before it is named;
 * `checked` is one that was, whose files are then read only where commits differ. Of commits with the same files the
 * newest is given: what sets them apart is something files don't show, which the caller has to allow for.
 */
export async function liveVersion(commits: readonly string[], prints: ReadonlyMap<string, SitePrint>, front: string, read: (path: string) => Promise<Served>, mayBuild: number, checked: string | null = null): Promise<LiveVersion> {
  const built = commits.flatMap((sha) => prints.get(sha) ?? []).filter((print) => print.files);
  const first = new Map<string, string | undefined>();
  const varying = new Set<string>();
  for (const [at, { files }] of built.entries()) {
    for (const file of new Set([...Object.keys(files!), ...first.keys()])) {
      if (at === 0) first.set(file, files![file]);
      else if (!first.has(file) || first.get(file) !== files![file]) {
        first.set(file, first.get(file));
        varying.add(file);
      }
    }
  }
  const answers = new Map<string, Promise<Served>>();
  const fits = async (print: SitePrint, file: string): Promise<boolean> => {
    const path = servedAt(file);
    if (file === "index.html" || path === null || byWorker(file, print.worker)) return true;
    if (!answers.has(file)) answers.set(file, read(path));
    const answer = await answers.get(file)!;
    // A host that answers every unknown address with the front page has no such file.
    return answer === undefined || (answer === front && print.files![file] !== front ? null : answer) === (print.files![file] ?? null);
  };
  const all = async (print: SitePrint, files: readonly string[]): Promise<boolean> => {
    for (let at = 0; at < files.length; at += AT_ONCE) {
      if ((await Promise.all(files.slice(at, at + AT_ONCE).map((file) => fits(print, file)))).includes(false)) return false;
    }
    return true;
  };
  const isLive = async (print: SitePrint): Promise<boolean> => {
    if (print.files!["index.html"] !== front || !(await all(print, [...varying]))) return false;
    const files = Object.keys(print.files!);
    return print.sha === checked || (files.length <= MAX_FILES && await all(print, files));
  };
  for (const [at, sha] of commits.entries()) {
    const print = prints.get(sha);
    if (!print && at < mayBuild) return { settled: false, build: sha };
    if (print?.files && await isLive(print)) return { settled: true, sha };
  }
  return { settled: true, sha: null };
}
