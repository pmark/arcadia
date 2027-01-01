/** GitHub reads through the gh CLI: the loop's merge check and the Focus Board's pull request reader. */
import { execFile } from "node:child_process";
import { parsePrUrl, unknownPr, type BoardPrState, type PrReader } from "./board.js";
import { parseMergeAfter } from "./mergeAfter.js";
import { addedOpenGaps, draftHold, NOT_BUILT_FILE, prHints } from "./notBuilt.js";
import type { MergeCheck, MergeState } from "./tick.js";
import type { OpenPr, PrFile } from "./prFlow.js";
import type { IssueTracker, TrackedIssue } from "./bug.js";
import type { FixPrReader } from "./prCustody.js";

/** Reads the current head and the checks for that same head, including closed PRs. */
export const githubFixPr: FixPrReader = async ({ repo, number }, options) => {
  if (!parsePrUrl(`https://github.com/${repo}/pull/${number}`)) return null;
  try {
    const pr = await ghJson(`repos/${repo}/pulls/${number}`) as {
      state?: string; merged?: boolean; draft?: boolean;
      head?: { sha?: string; ref?: string }; mergeable_state?: string;
    };
    if (!pr.head?.sha || !pr.head.ref || (pr.state !== "open" && pr.state !== "closed")) return null;
    const state = pr.merged ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
    let pushedAt: string | null | undefined;
    if (state === "open" && options?.activity) {
      const ref = encodeURIComponent(`refs/heads/${pr.head.ref}`);
      const activity = await ghJson(`repos/${repo}/activity?ref=${ref}&direction=desc&time_period=day&per_page=1`) as { after?: string; timestamp?: string }[];
      const latest = activity[0];
      // If the activity log and PR disagree about the head, wait before touching the branch.
      if (latest && (latest.after !== pr.head.sha || !latest.timestamp)) return null;
      pushedAt = latest?.timestamp ?? null;
    }
    return {
      state,
      head: pr.head.sha,
      headRef: pr.head.ref,
      pushedAt,
      mergeableState: pr.mergeable_state ?? "unknown",
      checks: state === "open" ? await headChecks(repo, pr.head.sha) : "none"
    };
  } catch {
    return null;
  }
};

export const githubMergeCheck: MergeCheck = (url, options) => {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)$/.exec(url);
  if (!match || match[1].startsWith(".") || match[2].startsWith(".")) return Promise.resolve<MergeState>("unknown");
  // Asynchronous, so a slow GitHub never stalls the operator app's server that also runs this.
  return new Promise<MergeState>((resolve) => {
    execFile("gh", ["api", `repos/${match[1]}/${match[2]}/pulls/${match[3]}`, "--jq", "[.merged, .state, .head.ref] | @tsv"], { encoding: "utf8", timeout: 30_000 }, (error, stdout) => {
      if (error) return resolve("unknown");
      const [merged, state, head] = stdout.trim().split("\t");
      // Asked about a particular branch's pull request: any other PR's state says nothing about it.
      if (options?.headPrefix !== undefined && !(head ?? "").startsWith(options.headPrefix)) return resolve("unknown");
      resolve(merged === "true" ? "merged" : state === "closed" ? "closed" : "open");
    });
  });
};

/** Runs `gh api <path>` (a GET: no method or fields are ever passed) and parses its JSON, or rejects with gh's own words. */
export function ghJson(apiPath: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile("gh", ["api", apiPath], { encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const said = `${stderr ?? ""}`.trim().split("\n").filter(Boolean).at(-1);
        const why = said || error.message;
        // gh's own words, kept short enough for one line on the board.
        return reject(new Error(why.length > 200 ? `${why.slice(0, 199)}…` : why));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error("gh returned something that isn't JSON."));
      }
    });
  });
}

type Run = { status?: string; conclusion?: string | null };

/** Folds check runs and commit statuses into one word. */
export function foldChecks(runs: Run[], statuses: { state?: string }[]): BoardPrState["checks"] {
  if (runs.length === 0 && statuses.length === 0) return "none";
  const bad = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "error"]);
  if (runs.some((run) => bad.has(run.conclusion ?? "")) || statuses.some((status) => status.state === "failure" || status.state === "error")) return "failing";
  if (runs.some((run) => run.status !== "completed") || statuses.some((status) => status.state === "pending")) return "pending";
  return "passing";
}

/** The commit status Arcadia's own review publishes: the PR flow tracks the review itself, so CI folding leaves it out. */
const REVIEW_STATUS_CONTEXT = "arcadia/independent-review";

/**
 * Every check on one head commit, folded into one word: all check runs (paged),
 * commit statuses other than Arcadia's own review, and the head's workflow runs,
 * so CI that has been queued but hasn't created its check runs yet still counts
 * as pending. Never throws: trouble comes back as "unknown", which is never "ready".
 */
export async function headChecks(repo: string, sha: string): Promise<BoardPrState["checks"]> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !/^[0-9a-f]{7,64}$/i.test(sha)) return "unknown";
  const base = `repos/${repo}`;
  try {
    const runs: Run[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const batch = (await ghJson(`${base}/commits/${sha}/check-runs?per_page=100&page=${page}`)) as { check_runs?: Run[]; total_count?: number };
      runs.push(...(batch.check_runs ?? []));
      if ((batch.check_runs ?? []).length < 100) break;
      if (page === 10) return "unknown";
    }
    const status = (await ghJson(`${base}/commits/${sha}/status?per_page=100`)) as { statuses?: { state?: string; context?: string }[] };
    const statuses = (status.statuses ?? []).filter((item) => item.context !== REVIEW_STATUS_CONTEXT);
    const workflows = (await ghJson(`${base}/actions/runs?head_sha=${sha}&per_page=100`)) as { workflow_runs?: (Run & { workflow_id?: number; event?: string; run_number?: number })[] };
    // Each workflow's newest run for this head counts: unfinished is CI still under way (even before its jobs show up
    // as check runs), and a finished one keeps its conclusion, so a run that failed to start can't pass as "no CI".
    // "waiting" is a deployment approval, not CI.
    const newest = new Map<string, Run & { run_number?: number }>();
    for (const run of workflows.workflow_runs ?? []) {
      const key = `${run.workflow_id ?? "?"}:${run.event ?? "?"}`;
      if ((newest.get(key)?.run_number ?? -1) < (run.run_number ?? 0)) newest.set(key, run);
    }
    const workflowRuns = [...newest.values()].filter((run) => run.status !== "waiting").map((run) => ({ status: run.status, conclusion: run.conclusion }));
    return foldChecks([...runs, ...workflowRuns], statuses);
  } catch {
    return "unknown";
  }
}

/** GitHub's own words on a job it never started because of the account's billing. */
const JOBS_REFUSED = /recent account payments have failed|spending limit needs to be increased/i;

/** True when every failed job of a commit was refused by GitHub before it started, so nothing in the code failed. */
export async function checksRefused(repo: string, sha: string, read: (apiPath: string) => Promise<unknown> = ghJson): Promise<boolean> {
  try {
    const list = (await read(`repos/${repo}/commits/${sha}/check-runs?per_page=100`)) as { check_runs?: { id: number; conclusion?: string | null; output?: { annotations_count?: number } }[] };
    const failed = (list.check_runs ?? []).filter((run) => ["failure", "timed_out", "startup_failure", "action_required"].includes(run.conclusion ?? ""));
    // One job that did run and fail is enough for this to be the code's.
    if (failed.length === 0 || failed.some((run) => !run.output?.annotations_count)) return false;
    for (const run of failed.slice(0, 5)) {
      const notes = (await read(`repos/${repo}/check-runs/${run.id}/annotations`)) as { message?: string }[];
      if (!notes.some((item) => JOBS_REFUSED.test(item.message ?? ""))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * The default pull request reader for Focus Board refreshes: state, draft,
 * merge time, mergeability and the head commit's checks, through the gh CLI.
 * Read-only. Never throws: trouble comes back as state "unknown" with why.
 */
export const githubPrReader: PrReader = async (url) => {
  const parsed = parsePrUrl(url);
  if (!parsed) return unknownPr(url, null, "not a GitHub pull request URL");
  const base = `repos/${parsed.repo}`;
  try {
    const pr = (await ghJson(`${base}/pulls/${parsed.number}`)) as {
      title?: string;
      state?: string;
      draft?: boolean;
      merged?: boolean;
      merged_at?: string | null;
      merge_commit_sha?: string | null;
      mergeable?: boolean | null;
      mergeable_state?: string;
      head?: { sha?: string };
    };
    const state: BoardPrState["state"] = pr.merged || pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
    const out: BoardPrState = {
      url,
      repo: parsed.repo,
      number: parsed.number,
      title: typeof pr.title === "string" ? pr.title.slice(0, 300) : null,
      state,
      checks: "unknown",
      mergeable: "unknown",
      mergedAt: pr.merged_at ?? null
    };
    if (state === "merged" && typeof pr.merge_commit_sha === "string" && /^[0-9a-f]{40}$/i.test(pr.merge_commit_sha)) out.mergeCommit = pr.merge_commit_sha.toLowerCase();
    if (state === "open" || state === "draft") {
      out.mergeable = pr.mergeable_state === "dirty" || pr.mergeable === false ? "conflicts" : pr.mergeable === true ? "clean" : "unknown";
      const sha = pr.head?.sha;
      if (sha && /^[0-9a-f]{7,64}$/i.test(sha)) {
        out.checks = await headChecks(parsed.repo, sha);
      }
    } else {
      out.checks = "none";
    }
    return out;
  } catch (error) {
    return unknownPr(url, parsed, error instanceof Error ? error.message : String(error));
  }
};

/**
 * Every open pull request of one repository (owner/name), with its checks and
 * mergeability, for the PR flow sweep. Read-only. Throws with gh's own words
 * when the list itself can't be read; a pull request whose details can't be
 * read comes back with checks and mergeability "unknown".
 */
export async function githubOpenPrs(repo: string): Promise<OpenPr[]> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.split("/").some((part) => part.startsWith("."))) throw new Error(`${repo} isn't owner/name.`);
  type Listed = {
    number: number;
    html_url: string;
    title: string;
    body?: string | null;
    draft?: boolean;
    user?: { login?: string } | null;
    head?: { sha?: string; ref?: string; repo?: { full_name?: string } | null };
    base?: { ref?: string; repo?: { full_name?: string } | null };
    created_at: string;
    updated_at: string;
    labels?: { name?: string }[];
  };
  const list: Listed[] = [];
  // Paged by hand (gh's --paginate can stop after one page); 500 open pull requests is plenty.
  for (let page = 1; page <= 5; page += 1) {
    const batch = (await ghJson(`repos/${repo}/pulls?state=open&per_page=100&page=${page}`)) as Listed[];
    list.push(...batch);
    if (batch.length < 100) break;
  }
  return mapLimited(
    list,
    4,
    async (item) => {
      const headRepo = item.head?.repo?.full_name?.toLowerCase() ?? null;
      // GitHub answers a renamed repository's old name with its new one: the same repository, not a fork.
      const own = headRepo !== null && headRepo === item.base?.repo?.full_name?.toLowerCase();
      const details = await githubPrReader(item.html_url);
      const partial = prHints(String(item.title ?? ""), String(item.body ?? ""));
      const hold = item.draft ? draftHold(String(item.title ?? ""), String(item.body ?? "")) : null;
      const mergeAfter = parseMergeAfter(repo, item.body);
      let mergeableState = "unknown";
      try {
        const pr = (await ghJson(`repos/${repo}/pulls/${item.number}`)) as { mergeable_state?: string };
        mergeableState = pr.mergeable_state ?? "unknown";
      } catch {
        // Unknown keeps it out of "ready"; the next sweep reads it again.
      }
      // Checks of the head this listing names, so checks and head can't come from two different pushes.
      const checks = item.head?.sha ? await headChecks(repo, item.head.sha) : details.checks;
      return {
        repo: repo.toLowerCase(),
        number: item.number,
        url: item.html_url,
        title: String(item.title ?? "").slice(0, 300),
        author: item.user?.login ?? null,
        draft: !!item.draft,
        headSha: item.head?.sha ?? "",
        headRef: item.head?.ref ?? "",
        headRepo: own ? repo.toLowerCase() : headRepo,
        baseRef: item.base?.ref ?? "",
        createdAt: item.created_at,
        updatedAt: item.updated_at,
        checks,
        ...(checks === "failing" && item.head?.sha && (await checksRefused(repo, item.head.sha)) ? { checksRefused: true } : {}),
        mergeableState,
        ...(partial.length > 0 ? { partial } : {}),
        ...(hold ? { hold } : {}),
        ...(mergeAfter ? { mergeAfter } : {}),
        labels: (item.labels ?? []).map((l) => String(l.name ?? "")).filter(Boolean)
      } satisfies OpenPr;
    }
  );
}

/**
 * Every file one pull request changes, for deciding who merges it. Read-only. Throws rather than
 * return part of a list (GitHub lists at most 3,000), so an unseen file can't let a merge through.
 */
export async function githubPrFiles(repo: string, number: number, read: (apiPath: string) => Promise<unknown> = ghJson): Promise<PrFile[]> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !Number.isInteger(number) || number < 1) throw new Error(`${repo}#${number} isn't a pull request.`);
  const out: PrFile[] = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = (await read(`repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`)) as { filename?: string; previous_filename?: string; additions?: number; deletions?: number; status?: string; sha?: string | null }[];
    out.push(
      ...batch.map((f) => ({
        filename: String(f.filename ?? ""),
        ...(typeof f.previous_filename === "string" ? { previousFilename: f.previous_filename } : {}),
        additions: Number(f.additions ?? 0),
        deletions: Number(f.deletions ?? 0),
        ...(typeof f.status === "string" ? { status: f.status } : {}),
        ...(typeof f.sha === "string" ? { sha: f.sha } : {})
      }))
    );
    if (batch.length < 100) {
      const list = out.find((f) => f.filename === NOT_BUILT_FILE && f.status === "modified" && f.sha);
      const added = list && (await listGaps(repo, number, list.sha!, read).catch(() => null));
      if (added) list.addsOpenGaps = added;
      return out;
    }
  }
  throw new Error(`${repo}#${number} changes more files than GitHub lists (3,000).`);
}

/** What a pull request's new entries on docs/not-built.json asked for, or null when it changes the list any other way (addedOpenGaps). */
async function listGaps(repo: string, number: number, blob: string, read: (apiPath: string) => Promise<unknown>): Promise<string[] | null> {
  const text = (file: unknown) => Buffer.from((file as { content?: string }).content ?? "", "base64").toString("utf8");
  const pr = (await read(`repos/${repo}/pulls/${number}`)) as { base?: { sha?: string }; head?: { sha?: string } };
  if (!pr.base?.sha || !pr.head?.sha) return null;
  // Against where the branch left its base, so an entry merged there since doesn't read as removed here.
  const from = ((await read(`repos/${repo}/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`)) as { merge_base_commit?: { sha?: string } }).merge_base_commit?.sha;
  if (!from) return null;
  const [before, after] = await Promise.all([read(`repos/${repo}/contents/${NOT_BUILT_FILE}?ref=${from}`), read(`repos/${repo}/git/blobs/${blob}`)]);
  return addedOpenGaps(text(before), text(after));
}

/**
 * Every file on a branch as it is now, path to content id, for telling whether it already has a pull request's changes
 * (prFlow.ts archiveCase). Read-only. Throws rather than return part of a tree, so a file it didn't see can't count as gone.
 */
export async function githubBranchFiles(repo: string, branch: string, read: (apiPath: string) => Promise<unknown> = ghJson): Promise<Map<string, string>> {
  const tree = (await read(`repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`)) as { truncated?: boolean; tree?: { path?: string; sha?: string; type?: string }[] };
  if (tree.truncated !== false || !Array.isArray(tree.tree)) throw new Error(`GitHub couldn't list all of ${repo}'s ${branch}.`);
  return new Map(tree.tree.flatMap((item) => (item.type !== "tree" && item.path && item.sha ? [[item.path, item.sha] as const] : [])));
}

/** Maps with at most `limit` running at once, in order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The `arcadia bug` intake's issue tracker, through the gh CLI. Searches see open
 * and closed Issues (never pull requests). Writes are only Issue creation and
 * comments, and are refused under a test runner so no test can post to GitHub.
 */
export function githubIssueTracker(env: NodeJS.ProcessEnv = process.env): IssueTracker {
  const refuseUnderTest = () => {
    if (env.VITEST || env.NODE_ENV === "test") throw new Error("arcadia bug won't write to GitHub Issues under a test runner.");
  };
  const toIssue = (item: { number: number; html_url: string; title?: string; state?: string; body?: string | null }): TrackedIssue => ({
    number: item.number,
    url: item.html_url,
    title: item.title ?? "",
    state: item.state === "closed" ? "closed" : "open",
    body: item.body ?? ""
  });
  const search = async (repo: string, terms: string): Promise<TrackedIssue[]> => {
    const q = encodeURIComponent(`repo:${repo} is:issue ${terms}`);
    const found = (await ghJson(`search/issues?q=${q}&per_page=50`)) as { items?: Parameters<typeof toIssue>[0][] };
    return (found.items ?? []).map(toIssue);
  };
  const post = (apiPath: string, body: Record<string, string>): Promise<{ number?: number; html_url: string }> => {
    refuseUnderTest();
    const fields = Object.entries(body).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
    return new Promise((resolve, reject) => {
      execFile("gh", ["api", "-X", "POST", apiPath, ...fields], { encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) => {
        if (error) return reject(new Error(`${stderr ?? ""}`.trim().split("\n").filter(Boolean).at(-1) || error.message));
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error("gh returned something that isn't JSON."));
        }
      });
    });
  };
  return {
    searchPhrase: (repo, phrase) => search(repo, `"${phrase.replace(/"/g, "")}"`),
    searchWords: (repo, words) => search(repo, words.map((word) => word.replace(/[^a-z0-9]/gi, "")).filter(Boolean).join(" OR ")),
    comments: async (repo, issue) => {
      const bodies: string[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const batch = (await ghJson(`repos/${repo}/issues/${issue}/comments?per_page=100&page=${page}`)) as { body?: string }[];
        bodies.push(...batch.map((comment) => comment.body ?? ""));
        if (batch.length < 100) break;
      }
      return bodies;
    },
    createIssue: async (repo, title, body) => {
      const made = await post(`repos/${repo}/issues`, { title, body });
      return { number: made.number ?? 0, url: made.html_url };
    },
    comment: async (repo, issue, body) => {
      const made = await post(`repos/${repo}/issues/${issue}/comments`, { body });
      return { url: made.html_url };
    }
  };
}
