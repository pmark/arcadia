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
  /** A hash of the Worker's own code and config, which no address shows. */
  code?: string;
}

/** Files of one site read at most; a larger site isn't named rather than half checked. */
const MAX_FILES = 3000;
const AT_ONCE = 8;
/** Prints kept for a site, newest last. */
export const PRINTS_KEPT = 40;

/** Where a visitor gets a file, or null for one the host keeps to itself. */
export function servedAt(file: string): string | null {
  if (/(^|\/)[._]/.test(file)) return null;
  return file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "").split("/").map(encodeURIComponent).join("/");
}

/** The paths a Wrangler config gives its Worker before the files (`run_worker_first`), exceptions included; none when it lists none. */
export function workerPaths(config: string | null): string[] {
  const list = /["']?run_worker_first["']?\s*[:=]\s*\[([^\]]*)\]/.exec(config ?? "")?.[1] ?? "";
  return [...list.matchAll(/["'](!?\/[^"']*)["']/g)].map(([, path]) => path);
}
/** Wrangler's rules: `*` is anything, and an exception wins. */
function byWorker(path: string, rules: readonly string[] = []): boolean {
  const hit = (rule: string) => new RegExp(`^${rule.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(`/${path}`);
  return rules.some((rule) => !rule.startsWith("!") && hit(rule)) && !rules.some((rule) => rule.startsWith("!") && hit(rule.slice(1)));
}

/** What the address has for a file: its hash, null for no such file, undefined when its answer says nothing (a redirect, a sign-in). */
export type Served = string | null | undefined;

export type LiveVersion =
  /** The live version is this commit, or has the same files and code. Null: none of these, or it can't be told. */
  | { settled: true; sha: string | null }
  /** This commit has to be built first. */
  | { settled: false; build: string };

const alike = (a: SitePrint, b: SitePrint): boolean => {
  const files = Object.keys(a.files!);
  return a.code === b.code && files.length === Object.keys(b.files!).length && files.every((file) => a.files![file] === b.files![file]);
};

/**
 * `commits` are the merged commits it may be, newest first; only the first `mayBuild` of them are worth building.
 * `read` throws when the address didn't answer, and is told whether commits are known to differ in that file.
 *
 * Every file of a commit has to be at the address before it is named. Some files can't be judged from there, so when
 * the merge before it fits too, and isn't the very same, the older one is named: a change is never called live
 * without having been seen. That needs the merge before it to be known; where it isn't, none is named.
 */
export async function liveVersion(commits: readonly string[], prints: ReadonlyMap<string, SitePrint>, front: string, read: (path: string, varies: boolean) => Promise<Served>, mayBuild: number): Promise<LiveVersion> {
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
  /** Whether the address has this commit's file, or lacks one it lacks; undefined when that can't be judged. */
  const fits = async (print: SitePrint, file: string): Promise<boolean | undefined> => {
    const path = servedAt(file);
    if (path === null || byWorker(file, print.worker) || byWorker(decodeURIComponent(path), print.worker)) return undefined;
    if (!answers.has(file)) answers.set(file, read(path, varying.has(file)));
    let answer = await answers.get(file)!;
    // A host that answers every unknown address with the front page has no such file.
    if (answer === front && print.files![file] !== front) answer = null;
    // Hosts differ in where a page other than an index is.
    if (answer === undefined || (answer === null && file.endsWith(".html") && !path.endsWith("/"))) return undefined;
    return answer === (print.files![file] ?? null);
  };
  const isLive = async (print: SitePrint): Promise<boolean> => {
    const own = Object.keys(print.files!).filter((file) => file !== "index.html");
    if (print.files!["index.html"] !== front || own.length > MAX_FILES) return false;
    // Where commits are known to differ first: most are ruled out there.
    const files = [...new Set([...varying, ...own])].filter((file) => file !== "index.html");
    let judged = own.every((file) => servedAt(file) === null);
    for (let at = 0; at < files.length; at += AT_ONCE) {
      const all = await Promise.all(files.slice(at, at + AT_ONCE).map((file) => fits(print, file)));
      if (all.includes(false)) return false;
      judged ||= all.includes(true);
    }
    return judged;
  };
  let found: SitePrint | null = null;
  for (const [at, sha] of commits.entries()) {
    const print = prints.get(sha);
    if (!print && at < mayBuild) return { settled: false, build: sha };
    if (!print?.files) {
      if (found) return { settled: true, sha: null };
      continue;
    }
    if (!(await isLive(print))) {
      if (found) break;
    } else if (!found || !alike(found, print)) found = print;
  }
  return { settled: true, sha: found?.sha ?? null };
}
