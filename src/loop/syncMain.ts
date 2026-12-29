/**
 * Keep a local checkout's default branch at the latest merged code.
 *
 * Only ever a fast-forward: it never merges, rebases, resets, stashes or
 * touches a branch other than the default one. When the default branch is
 * checked out it moves only with a clean working tree; when another branch is
 * checked out it moves the default branch's ref alone (git refuses unless it
 * is a fast-forward). Anything else is left as it is and said why, so the
 * operator can decide.
 */
import { contributionOf } from "./contribution.js";
import { execFile } from "node:child_process";

export type SyncResult =
  | { state: "updated"; branch: string; from: string; to: string }
  | { state: "current"; branch: string; at: string }
  | { state: "skipped"; branch: string | null; why: string };

export type GitRunner = (args: string[], cwd: string) => Promise<{ ok: boolean; out: string; err: string }>;

/** Runs git without blocking the host's event loop (a fetch can take seconds). */
export const runGit: GitRunner = (args, cwd) =>
  new Promise((resolve) =>
    execFile("git", args, { cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout ?? "").trim(), err: String(stderr || error?.message || "").trim() })
    )
  );

/**
 * Brings a remote's (origin's) default branch into refs/remotes/<remote>/<branch>. The app,
 * a tick and a worker may fetch the same checkout at the same moment, and git
 * then refuses the loser's ref update ("cannot lock ref"). That isn't trouble
 * when the winner brought in what origin has now, so it is checked, and tried
 * once more, before it is reported.
 */
export async function fetchDefaultBranch(repoPath: string, git: GitRunner = runGit, remote = "origin"): Promise<{ ok: true; branch: string; tip: string } | { ok: false; branch: string | null; why: string }> {
  // Ask origin which branch is its default now (a fetch never refreshes origin/HEAD); fall back to origin/HEAD.
  const live = await git(["ls-remote", "--symref", remote, "HEAD"], repoPath);
  const named = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(live.ok ? live.out : "");
  const head = named ? null : await git(["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`], repoPath);
  const branch = named ? named[1] : head?.ok && head.out.startsWith(`${remote}/`) ? head.out.slice(remote.length + 1) : null;
  if (!branch) return { ok: false, branch: null, why: `couldn't tell ${remote}'s default branch${live.ok ? "" : `: ${lastLine(live.err)}`}` };
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(branch) || branch.includes("..")) return { ok: false, branch: null, why: `${remote}'s default branch (${branch}) isn't a plain name` };
  const wanted = /^([0-9a-f]{40,64})\tHEAD$/m.exec(live.ok ? live.out : "")?.[1] ?? null;
  const tip = async () => {
    const at = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${branch}`], repoPath);
    return at.ok ? at.out : null;
  };
  let why = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const fetched = await git(["fetch", "--quiet", remote, `refs/heads/${branch}:refs/remotes/${remote}/${branch}`], repoPath);
    const at = await tip();
    if (at && (fetched.ok || at === wanted)) return { ok: true, branch, tip: at };
    why = `git fetch failed: ${lastLine(fetched.err)}`;
    if (!/cannot lock ref|unable to (?:create|update)|index\.lock|\.lock/i.test(fetched.err)) break;
  }
  return { ok: false, branch, why };
}

/**
 * The commit a fresh worker starts from: the newest merged code. The local
 * default branch when it already contains origin's tip (it may carry commits
 * not pushed yet), otherwise origin's tip. A repository with no origin starts
 * from its HEAD. A fork used to contribute upstream (contribution.ts) starts
 * from the upstream's tip: the fork's own branch is only as new as its last
 * sync, and may carry commits that aren't the upstream's. Throws, in words, when origin can't be read: a worker on old
 * code wastes its whole run, and Arcadia tries the start again by itself.
 */
export async function freshBase(repoPath: string, git: GitRunner = runGit): Promise<{ commit: string; name: string }> {
  if (!(await git(["remote", "get-url", "origin"], repoPath)).ok) {
    const head = await git(["rev-parse", "--verify", "HEAD"], repoPath);
    if (!head.ok) throw new Error(`couldn't read this repository's current commit: ${lastLine(head.err)}`);
    return { commit: head.out, name: "HEAD" };
  }
  const contribution = contributionOf(repoPath);
  const found = await fetchDefaultBranch(repoPath, git, contribution?.remote);
  if (!found.ok) throw new Error(`couldn't get the latest merged code from GitHub: ${found.why}`);
  if (contribution) return { commit: found.tip, name: `${contribution.remote}/${found.branch}` };
  const local = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${found.branch}`], repoPath);
  const ahead = local.ok && (await git(["merge-base", "--is-ancestor", found.tip, local.out], repoPath)).ok;
  return ahead ? { commit: local.out, name: found.branch } : { commit: found.tip, name: `origin/${found.branch}` };
}

/** Fast-forwards the checkout's default branch to origin's, when that is safe. */
export async function syncDefaultBranch(repoPath: string, git: GitRunner = runGit): Promise<SyncResult> {
  const found = await fetchDefaultBranch(repoPath, git);
  if (!found.ok) return { state: "skipped", branch: found.branch, why: found.why };
  const { branch } = found;
  const local = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], repoPath);
  const remote = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], repoPath);
  if (!local.ok || !remote.ok) return { state: "skipped", branch, why: `no local ${branch} branch to keep current` };
  if (local.out === remote.out) return { state: "current", branch, at: local.out };
  if (!(await git(["merge-base", "--is-ancestor", local.out, remote.out], repoPath)).ok) {
    return { state: "skipped", branch, why: `local ${branch} has commits that aren't on origin, so it can't simply move forward` };
  }
  // A worktree elsewhere with this branch checked out would be left behind its own branch: leave it to its owner.
  const trees = await git(["worktree", "list", "--porcelain"], repoPath);
  const top = await git(["rev-parse", "--show-toplevel"], repoPath);
  const elsewhere = trees.out
    .split("\n\n")
    .some((block) => block.split("\n").includes(`branch refs/heads/${branch}`) && !block.startsWith(`worktree ${top.out}\n`));
  if (elsewhere) return { state: "skipped", branch, why: `${branch} is checked out in another worktree` };
  const current = await git(["symbolic-ref", "--quiet", "--short", "HEAD"], repoPath);
  if (current.ok && current.out === branch) {
    const dirty = await git(["status", "--porcelain", "--untracked-files=no"], repoPath);
    if (!dirty.ok) return { state: "skipped", branch, why: `git status failed: ${lastLine(dirty.err)}` };
    if (dirty.out) return { state: "skipped", branch, why: `${branch} is checked out with uncommitted changes` };
    const ff = await git(["merge", "--ff-only", "--quiet", remote.out], repoPath);
    if (!ff.ok) return { state: "skipped", branch, why: `fast-forward failed: ${lastLine(ff.err)}` };
  } else {
    // Another branch (or a detached head) is checked out: move only the default branch's ref, compare-and-swap on its old value.
    const moved = await git(["update-ref", `refs/heads/${branch}`, remote.out, local.out], repoPath);
    if (!moved.ok) return { state: "skipped", branch, why: `couldn't move ${branch}: ${lastLine(moved.err)}` };
  }
  return { state: "updated", branch, from: local.out, to: remote.out };
}

const lastLine = (text: string) => text.split("\n").filter(Boolean).at(-1) ?? "no output";
