import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Issue #3373. The exact pull-request body the host handed to `gh` is kept as a content-addressed file in the
 * repository's shared git directory, keyed by branch, so the QA reviewer can be given the text GitHub holds
 * even though a gh READ rewrites JSON control escapes to caret notation. It is deliberately NOT part of the
 * preservation receipt JSON: that JSON is hashed (preservationSha256, supplement snapshots) and compared
 * with compare-and-swap writes, so any new field there would change identities. It is evidence only: a
 * record can never make a body match; the reviewer side compares it forward with what gh returns.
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
    if (!existsSync(file)) writeFileSync(file, input.body, { encoding: "utf8", flag: "wx" });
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
