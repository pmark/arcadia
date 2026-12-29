/**
 * Contributing to a repository the operator can't push to. `gh repo fork
 * OWNER/REPO --clone` leaves two remotes: `origin`, the operator's fork, and
 * another (normally `upstream`) that gh marks as the repository pull requests
 * go to. That mark is git config Arcadia only reads. When it is there, a
 * worker starts from the upstream's newest code, pushes to the fork, and opens
 * its pull request upstream.
 */
import { execFileSync } from "node:child_process";
import { repoFromRemote } from "./bug.js";

export interface Contribution {
  /** The local name of the remote pull requests go to. */
  remote: string;
  /** owner/name of the repository being contributed to. */
  upstream: string;
  /** owner/name of the operator's fork: origin, the only remote a worker pushes to. */
  fork: string;
}

/** Where this checkout's pull requests go when that isn't its origin, or null for an ordinary project. */
export function contributionOf(repoPath: string): Contribution | null {
  const git = (...args: string[]): string => {
    try {
      return execFileSync("git", ["-C", repoPath, ...args], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  const marked = git("config", "--local", "--get-regexp", "^remote\\..*\\.gh-resolved$")
    .split("\n")
    .map((line) => /^remote\.(.+)\.gh-resolved base$/.exec(line)?.[1])
    .filter((name): name is string => !!name);
  // One mark, not on origin. gh keeps one; anything else is somebody's own arrangement.
  if (marked.length !== 1 || marked[0] === "origin" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(marked[0])) return null;
  const upstream = repoFromRemote(git("remote", "get-url", marked[0]));
  const fork = repoFromRemote(git("remote", "get-url", "origin"));
  if (!upstream || !fork || upstream.toLowerCase() === fork.toLowerCase()) return null;
  return { remote: marked[0], upstream, fork };
}

/** What a worker's brief says about it. */
export function contributionBrief(at: Contribution): string[] {
  const owner = at.fork.split("/")[0];
  return [
    "## You are contributing to someone else's repository",
    `This checkout's origin, ${at.fork}, is the operator's fork of ${at.upstream}. Your branch starts from ${at.upstream}'s newest code.`,
    `Push your branch to origin only. Open the pull request on ${at.upstream}: \`gh pr create --repo ${at.upstream} --head ${owner}:<your branch>\` with a title and a body.`,
    `Read its CONTRIBUTING file and pull request template first, and follow them. Its maintainers review and merge, not the operator.`,
    "The pull request is public and speaks for the operator: put nothing in it about their other projects, this computer or this brief. Keep it to what the task asks, with no Arcadia files or notes added."
  ];
}
