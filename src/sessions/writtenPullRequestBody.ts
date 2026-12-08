import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Issue #3373. The exact pull-request body the host handed to `gh` is kept as a content-addressed file in the
 * repository's shared git directory, keyed by branch, so the QA reviewer can be given the host's own text when it is consistent with the gh text
 * even though a gh READ rewrites JSON control escapes to caret notation. It is deliberately NOT part of the
 * preservation receipt JSON: that JSON is hashed (preservationSha256, supplement snapshots) and compared
 * with compare-and-swap writes, so any new field there would change identities. It is evidence only: the
 * reviewer side compares a record forward with what gh returns, and a match proves consistency with the gh
 * text, not what GitHub holds (gh's mapping is not injective, so a read-then-write round trip, an edit that
 * swaps escape text for a backslash plus a real ESC, or a planted record can yield a stored body whose mapping
 * equals the gh text while GitHub holds a different original). Accepted, low-impact residual.
 *
 * Growth: records are never pruned; only the newest 32 per branch are read (about 15 KB each).
 * Only `upsertDraftPullRequest` records; other `gh pr create` writers (src/projects/wayPropagate.ts) do not, and
 * their PRs fall back to the gh text, which is harmless.
 */

const STORE_DIRECTORY = "arcadia-pr-bodies";
const MAX_RECORDS_READ = 32;

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function storeRoot(repositoryPath: string): string | null {
  const result = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: repositoryPath, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
  if (result.error || result.status !== 0) return null;
  const common = result.stdout.trim();
  if (!common) return null;
  return path.join(path.resolve(repositoryPath, common), STORE_DIRECTORY);
}

function branchDirectory(root: string, branch: string): string {
  return path.join(root, sha256(branch).slice(0, 32));
}

/** Best effort and silent: a failure to record must never stop the pull-request write. */
export function recordWrittenPullRequestBody(input: { repositoryPath: string; branch: string; body: string }): boolean {
  try {
    const root = storeRoot(input.repositoryPath);
    if (!root) return false;
    const directory = branchDirectory(root, input.branch);
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `${sha256(input.body)}.md`);
    // A crash mid-write must not leave a truncated file under its hash name: write a unique temp file, then rename.
    // An existing file whose content does not hash to its name (an earlier truncation) is replaced.
    if (existsSync(file) && sha256(readFileSync(file, "utf8")) === sha256(input.body)) return true;
    const temporary = path.join(directory, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    try {
      writeFileSync(temporary, input.body, { encoding: "utf8", flag: "wx" });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    return true;
  } catch {
    return false;
  }
}

/** The recorded bodies for a branch, newest first, each verified against the hash in its file name. */
export function readWrittenPullRequestBodies(input: { repositoryPath: string; branch: string }): string[] {
  try {
    const root = storeRoot(input.repositoryPath);
    if (!root) return [];
    const directory = branchDirectory(root, input.branch);
    if (!existsSync(directory)) return [];
    return readdirSync(directory)
      .filter((name) => /^[0-9a-f]{64}\.md$/.test(name))
      .map((name) => ({ name, modified: statSync(path.join(directory, name)).mtimeMs }))
      .sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name))
      .slice(0, MAX_RECORDS_READ)
      .flatMap(({ name }) => {
        const text = readFileSync(path.join(directory, name), "utf8");
        return sha256(text) === name.slice(0, 64) ? [text] : [];
      });
  } catch {
    return [];
  }
}
