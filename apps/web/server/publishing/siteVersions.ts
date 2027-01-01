/**
 * Which merged commit a site's live version is, told by its files. A version published another way carries no
 * mark of Operator's, but building a commit again gives the same files, so the commit whose build matches what
 * the address serves is the one that is live. Pure: the caller builds, keeps and fetches.
 */

/** One commit's build: its files' hashes before Operator adds anything of its own, or none when it didn't build. */
export interface SitePrint { sha: string; how: string; files: Record<string, string> | null }

/** Files read from the address at most, to tell builds with the same front page apart. */
const MAX_READS = 12;
/** Prints kept for a site, newest last. */
export const PRINTS_KEPT = 40;

/** Where a visitor gets a file, or null for one the host keeps, or answers somewhere else. */
export function servedAt(file: string): string | null {
  if (/(^|\/)[._]/.test(file)) return null;
  const path = file.replace(/(^|\/)index\.html$/, "$1");
  return /\.html?$/i.test(path) ? null : path.split("/").map(encodeURIComponent).join("/");
}

export type LiveVersion =
  /** The live version is this commit, or one after it that a visitor can't tell from it. Null: none of these. */
  | { settled: true; sha: string | null }
  /** This commit has to be built first. */
  | { settled: false; build: string };

/**
 * `commits` are the merged commits it may be, newest first; only the first `mayBuild` of them are worth building.
 * `read` gives a served file's hash, null when the address has no such file, and throws when it didn't answer.
 * Commits whose files are all the same can't be told apart: the oldest is given, so a change is never said to be live when it may not be.
 */
export async function liveVersion(commits: readonly string[], prints: ReadonlyMap<string, SitePrint>, front: string, read: (path: string) => Promise<string | null>, mayBuild: number): Promise<LiveVersion> {
  const alike = commits.flatMap((sha) => prints.get(sha) ?? []).filter((print) => print.files?.["index.html"] === front);
  const answers = new Map<string, Promise<string | null>>();
  const isLive = async (print: SitePrint): Promise<boolean> => {
    for (const other of alike) {
      const apart = [...new Set([...Object.keys(print.files!), ...Object.keys(other.files!)])]
        .filter((file) => print.files![file] !== other.files![file] && servedAt(file) !== null)
        // One already read costs nothing more.
        .sort((a, b) => Number(answers.has(b)) - Number(answers.has(a)) || a.localeCompare(b))[0];
      if (apart === undefined) continue;
      if (!answers.has(apart)) {
        // Too many to tell apart is not knowing, never a guess.
        if (answers.size >= MAX_READS) return false;
        answers.set(apart, read(servedAt(apart)!));
      }
      if ((await answers.get(apart)!) !== (print.files![apart] ?? null)) return false;
    }
    return true;
  };
  let found: string | null = null;
  for (const [at, sha] of commits.entries()) {
    const print = prints.get(sha);
    if (!print) {
      if (at < mayBuild) return { settled: false, build: sha };
      if (found) break;
      continue;
    }
    if (!print.files) continue;
    if (print.files["index.html"] === front && await isLive(print)) found = sha;
    else if (found) break;
  }
  return { settled: true, sha: found };
}
