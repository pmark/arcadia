import { preservationProcessLimits, preservationTimeout } from "../sessions/preservationStages.js";
import { execFileSync, spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { validationError } from "../cli/errors.js";
import { isolatedGitEnvironment } from "./isolatedGitEnvironment.js";
import { PRESERVATION_REQUEST_FILE, withRegularFileStdin } from "../sessions/candidateSnapshot.js";
import { GO_REQUEST_FILE } from "../sessions/goRequestProtocol.js";

/**
 * Git primitives shared by every command that reasons about worktrees.
 *
 * These began as private helpers inside `arcadia go`. `arcadia tidy` needs the
 * same questions answered — is this clean, is this merged, what is the base
 * branch — and two implementations of "is it safe to delete this branch" is the
 * one duplication this repository cannot afford. Extracted verbatim rather than
 * reimplemented, so `go` and `tidy` cannot disagree about safety.
 */

export interface WorktreeRecord {
  path: string;
  head: string;
  /** Full ref, e.g. `refs/heads/main`, or null when detached. */
  branch: string | null;
  /** Set to the lock reason (or `""` when none was given) when `git worktree lock` has locked this worktree. Null, or omitted, when not locked. */
  locked?: string | null;
}

/**
 * Branches Arcadia may retire without asking.
 *
 * An agent-owned branch is disposable by construction: it was created by a
 * dispatched session, it carries a generated name, and its work belongs on the
 * base branch or nowhere. Anything else is presumed to be the operator's and is
 * only ever reported.
 */
export const SAFE_TASK_BRANCH_PREFIXES: readonly string[] = Object.freeze(["codex/", "claude/", "opencode/", "agent/", "worktree-"]);

/**
 * Derived from {@link SAFE_TASK_BRANCH_PREFIXES} so a refusal that reports the
 * accepted prefixes can never name a different set than the guard accepts
 * (Issue #459).
 */
export const SAFE_TASK_BRANCH = new RegExp(
  `^(${SAFE_TASK_BRANCH_PREFIXES.map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})`
);

export function shortBranch(branch: string | null): string | null {
  return branch === null ? null : branch.replace(/^refs\/heads\//, "");
}

export function existingDirectory(input: string, label: string): string {
  const resolved = path.resolve(input);
  if (!existsSync(resolved)) {
    throw validationError(`The ${label} path does not exist.`, { path: resolved });
  }
  return realpathSync(resolved);
}

/** Uncommitted work, excluding only the untracked reserved go and preservation requests and any
 * caller-named untracked paths (repo-relative, e.g. an Agent Ask file a
 * settlement is about to consume and archive in the same transaction). A
 * tracked file at one of those paths remains dirty and is still refused. */
export function uncommittedChanges(cwd: string, ignoreUntracked: string[] = [], readGit: typeof git = git): string[] {
  const ignored = new Set([GO_REQUEST_FILE, PRESERVATION_REQUEST_FILE, ...ignoreUntracked]);
  // A pure read: never take the optional index lock to refresh stat data.
  return readGit(cwd, ["--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"])
    .split("\n")
    .filter(line => Boolean(line) && !(line.startsWith("?? ") && ignored.has(line.slice(3))));
}

/** Repo-relative paths of Agent Ask drafts on disk. Pending drafts from other sessions are
 * bounded intake, not incidental dirt: pass these as `ignoreUntracked` so they never block a
 * clean check. A tracked file at one of these paths still counts as dirty. */
export function untrackedDraftAskPaths(repoRoot: string): string[] {
  const directory = path.join(repoRoot, ".arcadia", "asks");
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^agent-ask-[a-z0-9][a-z0-9-]*\.ya?ml$/.test(entry.name))
      .map((entry) => path.join(".arcadia", "asks", entry.name));
  } catch {
    return [];
  }
}

export function assertClean(cwd: string, label: string, ignoreUntracked: string[] = [], readGit: typeof git = git): void {
  const changes = uncommittedChanges(cwd, ignoreUntracked, readGit);
  if (changes.length > 0) {
    throw validationError(`The ${label} is not clean; Arcadia will not preserve or discard changes implicitly.`, {
      path: cwd,
      changes,
      remedy: "Review and commit the intended work, or preserve it on a recovery branch, before retrying."
    });
  }
}

export function resolveBaseBranch(cwd: string): string {
  const remoteHead = tryGit(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (remoteHead) return remoteHead.replace(/^origin\//, "");
  for (const candidate of ["main", "master"]) {
    if (tryGit(cwd, ["show-ref", "--verify", `refs/heads/${candidate}`]) !== null) return candidate;
  }
  throw validationError("Arcadia could not determine the local base branch.", {
    remedy: "Configure origin/HEAD or create a local main/master branch."
  });
}

export function countCommits(cwd: string, base: string, source: string): number {
  return Number.parseInt(git(cwd, ["rev-list", "--count", `${base}..${source}`]).trim(), 10);
}

export function isAncestor(cwd: string, ancestor: string, descendant: string): boolean {
  const args = ["merge-base", "--is-ancestor", ancestor, descendant];
  const result = spawnSync("git", args, { ...preservationProcessLimits("git", args), cwd });
  // A timeout is not an answer: "not an ancestor" would read as a rewritten base.
  const timeout = preservationTimeout(result.error, "git", args, cwd);
  if (timeout) throw timeout;
  return result.status === 0;
}

/**
 * Whether every commit on `branch` already exists on `base` as an equivalent
 * patch, even though none of them is literally an ancestor.
 *
 * `git cherry` compares patch content rather than commit identity, so it sees
 * through the three ways history gets rewritten between a branch and the base
 * it landed on: cherry-picks, rebases, and amended commits. It prefixes each
 * commit with `-` when an equivalent patch is already upstream and `+` when it
 * is genuinely absent, so a branch is fully applied exactly when no `+` line
 * appears.
 *
 * This is the offline half of merge detection. It needs no network, no `gh`,
 * and no authentication, which matters because the alternative — asking GitHub
 * which pull requests merged — is unavailable in exactly the situations where
 * someone is most likely to be cleaning up: a fresh clone, a container, a
 * machine with no credentials. It does not replace the pull-request check,
 * which still catches squash merges that combine or reword commits enough that
 * no individual patch matches.
 *
 * Returns false rather than throwing when git cannot answer, so an
 * indeterminate result never reads as "safe to delete". A call that hit its
 * bound is one such answer: false here means "not proven equivalent", which
 * every caller already treats as still needing integration, or a refusal, and
 * the next tick asks again. It must not throw into the tick (Issue #2084).
 */
export function isPatchEquivalent(cwd: string, base: string, branch: string): boolean {
  try {
    return patchEquivalenceProven(cwd, base, branch);
  } catch {
    return false;
  }
}

/**
 * The one step list of the patch-equivalence proof, shared by the synchronous
 * {@link isPatchEquivalent} and the asynchronous {@link provePatchEquivalentAsync}
 * so the two cannot drift (#3264).
 */
const PATCH_PROOF = {
  cherry: (base: string, branch: string): string[] => ["cherry", base, branch],
  /** True only when `git cherry` lists commits and every one has an equivalent patch upstream. */
  cherryAllApplied: (output: string): boolean => {
    const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
    // No commits at all means nothing to apply, which the ancestry check should
    // already have caught; treating it as equivalent here would let an empty or
    // failed comparison stand in for proof.
    return lines.length > 0 && lines.every((line) => line.startsWith("-"));
  },
  mergeBase: (base: string, branch: string): string[] => ["merge-base", base, branch],
  diff: (mergeBase: string, branch: string): string[] => ["diff", "--binary", `${mergeBase}..${branch}`],
  readTree: (base: string): string[] => ["read-tree", base],
  apply: ["apply", "--cached", "--reverse", "--check", "--whitespace=nowarn", "-"]
};

function patchEquivalenceProven(cwd: string, base: string, branch: string): boolean {
  const output = tryGit(cwd, PATCH_PROOF.cherry(base, branch));
  if (output === null) return false;
  if (!PATCH_PROOF.cherryAllApplied(output)) return false;
  return netDiffStillPresent(cwd, base, branch);
}

/**
 * Whether the branch's cumulative change since it left `base` is still present
 * on `base` now. Never proof by itself: it only confirms that content some
 * other proof (patch-id) says landed was not reverted since.
 */
function netDiffStillPresent(cwd: string, base: string, branch: string): boolean {
  // Patch-id alone remembers that an equivalent diff occurred somewhere in
  // base history. It does not prove that the diff is still present: apply,
  // then revert is the canonical false positive. Reversing the branch's
  // cumulative diff against a temporary index loaded from the current base
  // proves the net effect still exists without touching either worktree.
  const mergeBase = tryGit(cwd, PATCH_PROOF.mergeBase(base, branch));
  if (!mergeBase) return false;
  const diffArgs = PATCH_PROOF.diff(mergeBase.trim(), branch);
  const patch = spawnSync("git", diffArgs, {
    ...preservationProcessLimits("git", diffArgs),
    cwd,
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (patch.status !== 0 || !patch.stdout || patch.stdout.length === 0) return false;

  const scratch = mkdtempSync(path.join(tmpdir(), "arcadia-patch-proof-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, "index") };
    const readArgs = PATCH_PROOF.readTree(base);
    const loaded = spawnSync("git", readArgs, { ...preservationProcessLimits("git", readArgs), cwd, env, stdio: "ignore" });
    if (loaded.status !== 0) return false;
    // Regular-file stdin has no writer to withhold EOF; a killed call has a null status.
    const applyArgs = PATCH_PROOF.apply;
    return withRegularFileStdin(patch.stdout, scratch, stdin => spawnSync("git", applyArgs, {
      ...preservationProcessLimits("git", applyArgs),
      cwd,
      env,
      stdio: [stdin, "ignore", "ignore"]
    })).status === 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The patch-ids of the base branch's own recent commits, read once per tidy
 * run so every branch can be checked against them without its own walk.
 *
 * A GitHub squash merge folds a branch's commits into one new commit, so
 * neither ancestry nor `git cherry` (which compares commit by commit) can see
 * it. The squash commit's patch-id is the patch-id of the branch's whole diff
 * since it left the base, so one set lookup per branch finds it, offline.
 * Bounded by age and count; an older squash still needs the pull-request proof.
 * Null when git can't answer, which every caller reads as "no proof".
 */
export function baseSquashIndex(cwd: string, base: string, options: { sinceDays?: number; maxCommits?: number; verbatim?: boolean } = {}): Set<string> | null {
  const sinceDays = options.sinceDays ?? 120;
  const maxCommits = options.maxCommits ?? 4000;
  if (tryGit(cwd, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]) === null) return null;
  // Through a file, not a pipe: a pipeline's status is only its last command's, which would turn a failed log into "no squashes".
  const scratch = mkdtempSync(path.join(tmpdir(), "arcadia-squash-index-"));
  let result: SpawnSyncReturns<string>;
  try {
    const script = 'git log --no-merges --no-color --no-ext-diff -p -n "$2" --since="$3" "$1" -- > "$4" || exit 3; git patch-id $5 < "$4"';
    result = spawnSync("sh", ["-c", script, "sh", base, String(maxCommits), `${sinceDays} days ago`, path.join(scratch, "log"), patchIdMode(options.verbatim)], {
      cwd,
      encoding: "utf8",
      timeout: 10 * 60_000,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"]
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (result.status !== 0 || result.error) return null;
  const ids = new Set<string>();
  for (const line of result.stdout.split("\n")) {
    const id = line.trim().split(/\s+/)[0];
    if (id && /^[0-9a-f]{40,64}$/.test(id)) ids.add(id);
  }
  return ids;
}

/**
 * Whether `revision`'s whole change since it left `base` landed on `base` as
 * one squashed commit, and is still there. Both halves are required: the
 * patch-id match says the squash happened, the reverse-apply check says no
 * later commit took it back out.
 */
export function isSquashEquivalent(cwd: string, base: string, revision: string, index: Set<string> | null): boolean {
  try {
    const mergeBase = squashedInto(cwd, base, revision, index);
    return mergeBase !== null && netDiffStillPresent(cwd, base, revision) && modesStillPresent(cwd, base, mergeBase, revision);
  } catch {
    return false;
  }
}

/**
 * Whether `revision`'s whole change since it left `base` landed on `base` as one commit at some point,
 * by patch-id alone: later commits may have changed or even removed it since. Returns the merge base
 * when it did, null when it didn't or git couldn't say.
 */
export function squashedInto(cwd: string, base: string, revision: string, index: Set<string> | null, options: { verbatim?: boolean } = {}): string | null {
  if (!index || index.size === 0) return null;
  try {
    const mergeBase = tryGit(cwd, ["merge-base", base, revision])?.trim();
    if (!mergeBase) return null;
    const scratch = mkdtempSync(path.join(tmpdir(), "arcadia-squash-diff-"));
    let result: SpawnSyncReturns<string>;
    try {
      const script = 'git diff --no-color --no-ext-diff "$1" "$2" -- > "$3" || exit 3; git patch-id $4 < "$3"';
      result = spawnSync("sh", ["-c", script, "sh", mergeBase, revision, path.join(scratch, "diff"), patchIdMode(options.verbatim)], {
        cwd,
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"]
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    if (result.status !== 0 || result.error) return null;
    const id = result.stdout.trim().split(/\s+/)[0];
    return id && index.has(id) ? mergeBase : null;
  } catch {
    return null;
  }
}

/**
 * `--stable` alone ignores whitespace, which the squash proof can afford because a reverse-apply check
 * follows it. A patch-id that is the only proof keeps whitespace (`--verbatim`, git 2.39+; an older git
 * fails and that reads as no proof). `--verbatim` is stable already, and git refuses the two together.
 */
function patchIdMode(verbatim: boolean | undefined): string {
  return verbatim ? "--verbatim" : "--stable";
}

/**
 * Whether every file the branch left behind has the same mode on `base`. The
 * reverse-apply check only warns about a mode it can't match, so a later
 * commit that took back just an executable bit would otherwise go unseen.
 */
function modesStillPresent(cwd: string, base: string, mergeBase: string, revision: string): boolean {
  const raw = tryGit(cwd, ["diff", "--raw", "--no-renames", "-z", mergeBase, revision]);
  if (raw === null) return false;
  const fields = raw.split("\0").filter(Boolean);
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, newMode, , , status] = fields[i].replace(/^:/, "").split(/\s+/);
    if (status === "D") continue;
    const entry = tryGit(cwd, ["ls-tree", base, "--", fields[i + 1]]);
    if (!entry || entry.split(/\s+/)[0] !== newMode) return false;
  }
  return true;
}

/** Whether a ref exists at all, so a missing branch is never mistaken for an unmerged one. */
export function refExists(cwd: string, ref: string): boolean {
  return tryGit(cwd, ["show-ref", "--verify", ref]) !== null;
}

/**
 * Whether `branch` would still merge onto `newBase` without a textual
 * conflict, without touching either ref or the working tree.
 *
 * Used to decide whether a candidate is still preservable after its base
 * branch advanced during its session: a base that only moved forward, and
 * that the candidate still applies to cleanly, is not the stale-history case
 * preservation exists to refuse.
 *
 * `git merge-tree` exits 1 specifically for a textual conflict; any other
 * nonzero status is a real Git failure (a spawn error, an unsupported Git
 * version, a missing merge base) and must not be reported to the caller as
 * though the candidate itself conflicted.
 */
export function mergesCleanly(cwd: string, branch: string, newBase: string): boolean {
  const args = ["merge-tree", "--write-tree", "--name-only", branch, newBase];
  const result = spawnSync("git", args, {
    ...preservationProcessLimits("git", args), cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
  const timeout = preservationTimeout(result.error, "git", args, cwd);
  if (timeout) throw timeout;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw validationError("Git could not compute a merge-tree simulation for a preservation base-advance check.", {
    branch,
    newBase,
    status: result.status,
    cause: (result.stderr || result.error?.message || "").toString().trim()
  });
}

/**
 * Whether the branch has a remote copy: a configured upstream, or -- for a
 * branch pushed without `-u` -- a same-named `refs/remotes/origin/<branch>`
 * that already contains the local tip. A same-named origin ref that the local
 * branch has moved past is not a copy of the local work, so it does not count.
 */
export function hasUpstream(cwd: string, branch: string): boolean {
  if (tryGit(cwd, ["rev-parse", "--verify", `${branch}@{upstream}`]) !== null) return true;
  const name = branch.replace(/^refs\/heads\//, "");
  const remoteTip = tryGit(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}^{commit}`]);
  return remoteTip !== null && isAncestor(cwd, `refs/heads/${name}`, `refs/remotes/origin/${name}`);
}

/** The branch's upstream in `remote/branch` form, or null when none is configured. */
export function upstreamRef(cwd: string, branch: string): string | null {
  return tryGit(cwd, ["rev-parse", "--abbrev-ref", `${branch}@{upstream}`]);
}

/** A read-only `git status` must never take the optional index lock to refresh stat data: that write can
 * collide with, or be blocked by, a stale `index.lock` in a candidate worktree. Other calls keep their env. */
function readOnlyStatusEnv(args: readonly string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  let subcommand: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "-c" || args[index] === "-C") index += 1;
    else if (!args[index].startsWith("-")) { subcommand = args[index]; break; }
  }
  return subcommand === "status" ? { ...env, GIT_OPTIONAL_LOCKS: "0" } : env;
}

export function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { ...preservationProcessLimits("git", args), cwd, env: readOnlyStatusEnv(args), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    throw preservationTimeout(error, "git", args, cwd) ?? validationError(`Git command failed: git ${args.join(" ")}`, {
      cwd,
      cause: gitFailureCause(error)
    });
  }
}

/** A killed or spawn-failed call has empty stderr; fall back to its message. */
function gitFailureCause(error: unknown): string {
  const detail = error as { stderr?: Buffer | string; message?: string };
  return (String(detail.stderr ?? "").trim() || String(detail.message ?? error)).trim();
}

/**
 * Like `tryGit`, but keeps a bounded, single-line copy of git's stderr on a
 * non-zero exit so a caller can say why. `clean` (e.g. a secret redactor) runs
 * before the collapse and truncation so a cut cannot leave half a secret. A timeout still throws its typed error.
 */
export function tryGitWithStderr(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env, maxChars = 500, clean: (text: string) => string = (text) => text): { stdout: string | null; stderr: string } {
  const result = spawnSync("git", args, { ...preservationProcessLimits("git", args), cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const timeout = preservationTimeout(result.error, "git", args, cwd);
  if (timeout) throw timeout;
  if (result.status === 0) return { stdout: result.stdout.trim(), stderr: "" };
  const line = clean(String(result.stderr ?? "")).replace(/\s+/g, " ").trim();
  return { stdout: null, stderr: line.length > maxChars ? `${line.slice(0, maxChars)}...` : line };
}

/** Like {@link tryGit} but returns stdout exactly as Git wrote it (no trimming), for NUL-delimited path listings whose first name may begin with whitespace. */
export function tryGitUntrimmed(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): string | null {
  const result = spawnSync("git", args, { ...preservationProcessLimits("git", args), cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const timeout = preservationTimeout(result.error, "git", args, cwd);
  if (timeout) throw timeout;
  return result.status === 0 ? result.stdout : null;
}

/** Null only for a genuine non-zero exit; a timeout throws its typed error. */
export function tryGit(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): string | null {
  const result = spawnSync("git", args, { ...preservationProcessLimits("git", args), cwd, env: readOnlyStatusEnv(args, env), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const timeout = preservationTimeout(result.error, "git", args, cwd);
  if (timeout) throw timeout;
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * Stage and commit exactly the named repository-relative paths on whatever
 * branch `repoRoot` is on, and never push: landing a governed record locally is
 * Arcadia's job, publishing it is the operator's.
 *
 * Returns null on success, or a human-readable message on failure after
 * restoring the index to HEAD, so a failed commit leaves the written files as a
 * plain working-tree change rather than a confusingly half-staged index.
 * Callers must surface the returned message: silently reporting success while
 * the tree stays dirty is the false-success mode GitHub Issue #283 exists to
 * remove, and swallowing it here hides the same failure one level down.
 */
export function commitOnlyPaths(repoRoot: string, relativePaths: string[], message: string): string | null {
  try {
    git(repoRoot, ["add", "--", ...relativePaths]);
    git(repoRoot, ["commit", "-m", message, "--", ...relativePaths]);
    return null;
  } catch (error) {
    try { git(repoRoot, ["reset", "-q", "HEAD", "--", ...relativePaths]); } catch { /* best effort */ }
    const failure = error as { message?: string; details?: { cause?: unknown } };
    const cause = failure.details?.cause;
    const headline = failure.message ?? String(error);
    return cause ? `${headline}: ${String(cause).trim()}` : headline;
  }
}

/** Run a read-only Git query against exactly the repository at `cwd`, never one an inherited variable redirects it to. */
function tryGitAt(cwd: string, args: string[]): string | null {
  const env = isolatedGitEnvironment();
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * Whether `candidate` and `repository` are the same Git repository — the same
 * checkout, or a worktree registered to it.
 *
 * A prepared worktree's path is never equal to the registered main-checkout
 * `repo_path`, so comparing paths alone rejects the one place an Arcadia Go
 * session runs its preflight from. Ownership needs both halves of the identity:
 * the candidate must share the repository's Git common directory, and its
 * top-level must be a worktree the repository itself registers. The common
 * directory alone can be pointed at an owned Project from an unrelated path
 * (an inherited `GIT_DIR`, or a crafted `.git` gitfile); the registered path
 * alone can be a replaced directory that is now an independent repository.
 * Either would leak another Project's paths past the protected broker's scope
 * boundary (#470), while the prepared worktree the broker runs from (#478)
 * satisfies both.
 */
export function sharesRepository(candidate: string, repository: string): boolean {
  if (samePath(candidate, repository)) return true;
  const candidateCommon = tryGitAt(candidate, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const repositoryCommon = tryGitAt(repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!candidateCommon || !repositoryCommon || !samePath(candidateCommon, repositoryCommon)) return false;
  const candidateTop = tryGitAt(candidate, ["rev-parse", "--show-toplevel"]);
  if (!candidateTop) return false;
  const registered = tryGitAt(repository, ["worktree", "list", "--porcelain"]);
  if (!registered) return false;
  return parseWorktrees(registered).some((worktree) => samePath(worktree.path, candidateTop));
}

/**
 * The checkout a command run from `cwd` should write a Project's documents to.
 *
 * A Project records one `repo_path`, normally the main checkout. When the
 * command runs inside another worktree of that same repository — a candidate
 * worktree an `arcadia go` session is working in — that worktree is the answer,
 * so its writes land on the candidate branch and ship in its pull request
 * instead of as loose commits on the base branch. Anything else, including a
 * `cwd` in an unrelated repository, resolves to `repoPath` unchanged.
 */
export function projectCheckoutFor(repoPath: string, cwd: string): string {
  const cwdTop = tryGitAt(cwd, ["rev-parse", "--show-toplevel"]);
  if (!sharesRepository(cwd, repoPath) || !cwdTop) return repoPath;
  return samePath(cwdTop, repoPath) ? repoPath : cwdTop;
}

export function parseWorktrees(output: string): WorktreeRecord[] {
  return output
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((block) => {
      const fields = new Map(block.split("\n").map((line) => {
        const separator = line.indexOf(" ");
        return separator < 0 ? [line, ""] : [line.slice(0, separator), line.slice(separator + 1)];
      }));
      const declared = fields.get("worktree") ?? "";
      return {
        // A worktree whose directory was deleted by hand is still registered.
        // Resolving it must not throw, because tidying that is the whole point.
        path: existsSync(declared) ? realpathSync(declared) : path.resolve(declared),
        head: fields.get("HEAD") ?? "",
        branch: fields.get("branch") ?? null,
        locked: fields.has("locked") ? (fields.get("locked") ?? "") : null
      };
    });
}

export function listWorktrees(repo: string): WorktreeRecord[] {
  return parseWorktrees(git(repo, ["worktree", "list", "--porcelain"]));
}

export function samePath(left: string, right: string): boolean {
  return resolvePath(left) === resolvePath(right);
}

export function isInside(candidate: string, parent: string): boolean {
  const relative = path.relative(parent, candidate);
  // A literal child directory named e.g. `..cache` also produces a relative
  // path starting with the two characters "..", so testing for that prefix
  // directly would wrongly exclude it. Only an actual up-traversal component
  // -- exactly ".." or ".." followed by a separator -- means "outside".
  const escapesUpward = relative === ".." || relative.startsWith(`..${path.sep}`);
  return relative === "" || (!escapesUpward && !path.isAbsolute(relative));
}

/**
 * The freshest known state of a branch, and how it was obtained.
 *
 * A worktree's local `main` reflects whatever the last person to `git pull`
 * there happened to fetch. Every worktree in a repository shares one set of
 * refs, so one stale worktree makes every ancestry check in every other
 * worktree stale too, silently — a merged branch reads as unmerged, which
 * looks safe but is not the truth being reported. Found in practice: this
 * repository's own `main` was two merged pull requests behind `origin/main`
 * with no error, no warning, and no worktree flagged as out of date.
 */
/**
 * A cheap, local-only count of what has accumulated, for nudging rather than
 * deciding.
 *
 * Deliberately does no fetch and no GitHub call: this runs at session
 * boundaries where latency is felt, and its only job is to notice that clutter
 * exists. `arcadia tidy` does the accurate work when asked. Undercounting is
 * fine and expected here — a squash-merged branch will look unmerged to this
 * check — because the nudge points at the tool that gets it right.
 *
 * This exists because the accumulation that prompted `tidy` went unnoticed for
 * weeks. Nothing surfaced it; there was no moment at which the state was put
 * in front of anyone.
 */
export interface ClutterSummary {
  extraWorktrees: number;
  branches: number;
  /** Branches whose commits are already on the base branch by plain ancestry — a floor, not a total. */
  obviouslyMerged: number;
}

export function summarizeClutter(
  repo: string,
  baseBranch: string,
  /**
   * Worktrees `tidy` would refuse to retire. Excluded from both counts, because
   * a nudge that points at a remedy which will correctly decline is noise --
   * and `go` prepares a handoff worktree on its way to printing this, so
   * without the exemption every run reports its own fresh handoff as clutter.
   */
  protectedWorktrees: Iterable<string> = []
): ClutterSummary | null {
  const worktrees = tryGit(repo, ["worktree", "list", "--porcelain"]);
  const refs = tryGit(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  if (worktrees === null || refs === null) return null;

  const records = parseWorktrees(worktrees);
  const shielded = new Set(Array.from(protectedWorktrees, resolvePath));
  const shieldedBranches = new Set(
    records
      .filter((record) => shielded.has(resolvePath(record.path)))
      .map((record) => shortBranch(record.branch))
      .filter((branch): branch is string => branch !== null)
  );

  const branches = refs.split("\n").map((line) => line.trim()).filter(Boolean);
  const obviouslyMerged = branches.filter(
    (branch) => branch !== baseBranch && !shieldedBranches.has(branch) && isAncestor(repo, branch, baseBranch)
  ).length;

  // The first record is the primary worktree, which is never clutter.
  const extraWorktrees = records.slice(1).filter((record) => !shielded.has(resolvePath(record.path))).length;

  return { extraWorktrees, branches: branches.length, obviouslyMerged };
}

function resolvePath(value: string): string {
  return existsSync(value) ? realpathSync(value) : path.resolve(value);
}

export interface ComparisonBase {
  /** The ref to compare ancestry against — `origin/<base>` when fetch succeeded, else local `<base>`. */
  ref: string;
  fetched: boolean;
  /** Set when fetch was attempted and failed, so the caller can say why local data was used. */
  fetchError: string | null;
}

/**
 * Resolve the freshest available state of the base branch, fetching from
 * `origin` first. Never throws — a failed fetch (offline, no `origin`, no
 * network) falls back to whatever is already local, because reporting a
 * possibly-stale answer is better than refusing to report anything.
 */
export function resolveComparisonBase(repo: string, baseBranch: string): ComparisonBase {
  const hasOrigin = tryGit(repo, ["remote", "get-url", "origin"]) !== null;
  if (!hasOrigin) {
    return { ref: baseBranch, fetched: false, fetchError: "No `origin` remote is configured." };
  }

  const result = spawnSync("git", ["fetch", "--quiet", "origin", baseBranch], {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });

  if (result.status !== 0) {
    return {
      ref: baseBranch,
      fetched: false,
      fetchError: (result.stderr || "git fetch failed").trim().split("\n")[0]
    };
  }

  const remoteRef = `origin/${baseBranch}`;
  return refExists(repo, `refs/remotes/${remoteRef}`)
    ? { ref: remoteRef, fetched: true, fetchError: null }
    : { ref: baseBranch, fetched: false, fetchError: `origin/${baseBranch} does not exist after fetching.` };
}

export interface MergedPullRequest {
  headBranch: string;
  /** What actually landed on the base branch — the squash commit, the merge commit, or the branch tip for a fast-forward. Ancestry of *this*, not the branch tip, is what proves the content is on base. */
  mergeCommitSha: string;
  /**
   * The exact commit GitHub recorded as this pull request's head at the moment
   * it merged. A local branch is only covered by this proof when its own
   * current tip is an ancestor of (or equal to) this commit — otherwise a
   * branch pushed to again after its PR merged, or an unrelated local branch
   * that merely reuses the same name later, would wrongly inherit a proof that
   * never covered its actual content.
   */
  headRefOid: string;
  number: number;
}

/**
 * Every merged pull request GitHub knows about for this repository, or null
 * when that cannot be determined.
 *
 * This is what makes a squash- or rebase-merged branch verifiable: after such
 * a merge the branch's own commits are never ancestors of the base branch —
 * only the rewritten commit GitHub actually landed is. Checking `mergeCommit`
 * ancestry rather than the branch tip is what makes this correct regardless
 * of merge strategy.
 *
 * Returns null — never throws — when the `gh` CLI is missing, unauthenticated,
 * or the repository has no GitHub remote. A degraded answer (ancestry only) is
 * always available; this is a refinement of it, not a dependency of it.
 */
export function mergedPullRequests(repo: string): MergedPullRequest[] | null {
  const remoteUrl = tryGit(repo, ["remote", "get-url", "origin"]);
  const slug = remoteUrl ? parseGithubSlug(remoteUrl) : null;
  if (!slug) return null;

  const result = spawnSync(
    "gh",
    ["pr", "list", "--repo", slug, "--state", "merged", "--limit", "1000", "--json", "number,headRefName,mergeCommit,headRefOid,isCrossRepository"],
    { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  if (result.status !== 0 || !result.stdout) return null;

  try {
    const parsed = JSON.parse(result.stdout) as Array<{
      number: number;
      headRefName: string;
      mergeCommit: { oid: string } | null;
      headRefOid: string | null;
      isCrossRepository: boolean;
    }>;
    return parsed
      // A cross-repository (fork) pull request's `headRefName` carries no
      // owner, so its branch name can collide with an unrelated local branch —
      // only a same-repository PR can ever vouch for a local branch at all.
      .filter((entry) => !entry.isCrossRepository && entry.mergeCommit?.oid && entry.headRefOid)
      .map((entry) => ({
        headBranch: entry.headRefName,
        mergeCommitSha: entry.mergeCommit!.oid,
        headRefOid: entry.headRefOid!,
        number: entry.number
      }));
  } catch {
    return null;
  }
}

/**
 * How recently `branch`'s own ref has moved, read from its reflog rather than
 * any commit's committer date — a checkout that does not move the tip still
 * writes a reflog entry, but leaves every reachable commit's own date
 * unchanged.
 *
 * `moved` is false when the reflog holds nothing past the entry `git worktree
 * add -b` (or a plain `git branch`) itself writes on creation: that is the
 * one signal that survives an agent Arcadia never launched and therefore has
 * no Session or handoff row for at all. `lastActivityAt` is null exactly when
 * the reflog cannot be read (pruned, disabled, or the branch is gone) or its
 * timestamp cannot be parsed — callers must fail closed on null exactly as on
 * `moved: false`, never treat an unreadable clock as evidence of safety.
 */
export interface BranchReflogActivity {
  moved: boolean;
  lastActivityAt: Date | null;
}

export function branchReflogActivity(cwd: string, branch: string): BranchReflogActivity {
  const output = tryGit(cwd, ["reflog", "show", "--date=iso-strict", "--format=%gd", branch]);
  if (output === null) return { moved: false, lastActivityAt: null };

  const entries = output.split("\n").map((line) => line.trim()).filter(Boolean);
  if (entries.length === 0) return { moved: false, lastActivityAt: null };

  // Newest first, so the leading entry is the most recent activity.
  const match = entries[0].match(/@\{(.+)\}$/);
  const parsed = match ? new Date(match[1]) : null;
  const lastActivityAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  return { moved: entries.length > 1, lastActivityAt };
}

/**
 * The current working directory of every process `lsof` can see, or null when
 * `lsof` is unavailable, fails outright, or does not answer within the
 * timeout.
 *
 * Callers must fail *open* on null — treat it as "no live process found" —
 * because a missing or hung `lsof` must not itself protect every worktree
 * forever, and must not stall a whole `tidy` run waiting for it. Status 1 is
 * `lsof`'s ordinary "some processes could not be inspected" (permissions)
 * exit and still carries a usable partial list; only a genuinely different
 * failure (a missing binary, a timeout, a signal) returns null. Deliberately
 * no `-b`: it skips `lsof`'s kernel calls and can omit exactly the cwd
 * records this exists to find.
 */
export function liveProcessCwds(): Set<string> | null {
  const result = spawnSync("lsof", ["-d", "cwd", "-Fn"], { encoding: "utf8", timeout: 2000 });
  if (result.error || result.stdout === undefined || (result.status !== 0 && result.status !== 1)) return null;

  const cwds = new Set<string>();
  for (const line of result.stdout.split("\n")) {
    if (!line.startsWith("n")) continue;
    const candidate = line.slice(1).trim();
    if (candidate) cwds.add(resolvePath(candidate));
  }
  return cwds;
}

export function parseGithubSlug(remoteUrl: string): string | null {
  const match = remoteUrl.match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

/**
 * Every local branch tip in one Git call (`refs/heads/<name>` -> sha). Null when
 * Git cannot answer; callers treat that as "not provable this tick" (#3264).
 */
export function localBranchHeads(cwd: string): Map<string, string> | null {
  const out = tryGit(cwd, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
  if (out === null) return null;
  const heads = new Map<string, string>();
  for (const line of out.split("\n")) {
    const space = line.indexOf(" ");
    if (space > 0) heads.set(line.slice(space + 1), line.slice(0, space));
  }
  return heads;
}

/**
 * The local branches whose tip is an ancestor of `base`, in one Git call: the set
 * form of {@link isAncestor} for a whole list of branches (`refs/heads/<name>`).
 * Null when Git cannot answer.
 */
export function localBranchesMergedInto(cwd: string, base: string): Set<string> | null {
  const out = tryGit(cwd, ["for-each-ref", "--merged", base, "--format=%(refname)", "refs/heads"]);
  return out === null ? null : new Set(out.split("\n").filter(Boolean));
}

/** The answer of an asynchronous patch-equivalence proof; `unknown` (a timeout or a failed call) is never a verdict. */
export type PatchProofResult = "equivalent" | "not_equivalent" | "unknown";

/** One asynchronous Git step: resolves its exit status and stdout, or `null` when killed, timed out or unspawnable. */
function runGitStep(cwd: string, args: string[], options: { timeoutMs: number; env?: NodeJS.ProcessEnv; stdin?: number }): Promise<{ status: number; stdout: Buffer } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { status: number; stdout: Buffer } | null) => { if (!settled) { settled = true; resolve(value); } };
    try {
      const child = spawn("git", args, { cwd, env: options.env ?? process.env, stdio: [options.stdin ?? "ignore", "pipe", "ignore"] });
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } finish(null); }, options.timeoutMs);
      child.stdout?.on("data", (chunk: Buffer) => { chunks.push(chunk); });
      child.on("error", () => { clearTimeout(timer); finish(null); });
      child.on("close", (code) => { clearTimeout(timer); finish(code === null ? null : { status: code, stdout: Buffer.concat(chunks) }); });
    } catch { finish(null); }
  });
}

/**
 * The asynchronous form of {@link isPatchEquivalent}: the same step list, one
 * spawned child at a time, each killed after `stepTimeoutMs`. It never throws
 * and never blocks the caller; a killed or failed step answers `unknown`, which
 * callers must treat as "not proven either way" (#3264).
 */
export async function provePatchEquivalentAsync(cwd: string, base: string, branch: string, stepTimeoutMs = 120_000): Promise<PatchProofResult> {
  let scratch: string | null = null;
  try {
    const cherry = await runGitStep(cwd, PATCH_PROOF.cherry(base, branch), { timeoutMs: stepTimeoutMs });
    if (!cherry || cherry.status !== 0) return "unknown";
    if (!PATCH_PROOF.cherryAllApplied(cherry.stdout.toString("utf8"))) return "not_equivalent";
    const mergeBase = await runGitStep(cwd, PATCH_PROOF.mergeBase(base, branch), { timeoutMs: stepTimeoutMs });
    if (!mergeBase) return "unknown";
    const mergeBaseSha = mergeBase.stdout.toString("utf8").trim();
    if (mergeBase.status !== 0 || !mergeBaseSha) return "not_equivalent";
    const patch = await runGitStep(cwd, PATCH_PROOF.diff(mergeBaseSha, branch), { timeoutMs: stepTimeoutMs });
    if (!patch) return "unknown";
    if (patch.status !== 0 || patch.stdout.length === 0) return "not_equivalent";
    scratch = mkdtempSync(path.join(tmpdir(), "arcadia-patch-proof-"));
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, "index") };
    const loaded = await runGitStep(cwd, PATCH_PROOF.readTree(base), { timeoutMs: stepTimeoutMs, env });
    if (!loaded) return "unknown";
    if (loaded.status !== 0) return "not_equivalent";
    const applied = await withRegularFileStdin(patch.stdout, scratch, (stdin) => runGitStep(cwd, PATCH_PROOF.apply, { timeoutMs: stepTimeoutMs, env, stdin }));
    if (!applied) return "unknown";
    return applied.status === 0 ? "equivalent" : "not_equivalent";
  } catch {
    return "unknown";
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}
