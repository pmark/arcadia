import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contributionBrief, contributionOf } from "../src/loop/contribution.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { freshBase } from "../src/loop/syncMain.js";
import { recoverDeliveredWork } from "../src/loop/workers.js";
import { runWayPropagation } from "../src/projects/wayPropagate.js";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

/** What `gh repo fork them/plans --clone` leaves, with GitHub's addresses served from local folders. */
function forked() {
  const root = mkdtempSync(path.join(tmpdir(), "contribution-"));
  temporary.push(root);
  const upstream = path.join(root, "them", "plans.git");
  const fork = path.join(root, "me", "plans.git");
  const work = path.join(root, "work");
  mkdirSync(upstream, { recursive: true });
  git(upstream, "init", "-q", "-b", "main");
  const land = (text: string) => {
    writeFileSync(path.join(upstream, "a.txt"), text);
    git(upstream, "add", ".");
    git(upstream, "commit", "-qm", text);
    return git(upstream, "rev-parse", "HEAD");
  };
  land("one");
  execFileSync("git", ["clone", "-q", "--bare", upstream, fork], { env });
  execFileSync("git", ["clone", "-q", fork, work], { env });
  git(work, "config", `url.${root}/.insteadOf`, "https://github.com/");
  git(work, "remote", "set-url", "origin", "https://github.com/me/plans.git");
  git(work, "remote", "add", "upstream", "https://github.com/them/plans.git");
  git(work, "config", "remote.upstream.gh-resolved", "base");
  // `git remote get-url` applies insteadOf, so the address is read back as GitHub's only without it.
  const asGithub = () => git(work, "config", "--unset", `url.${root}/.insteadOf`);
  return { root, work, land, asGithub };
}

describe("contributing from a fork", () => {
  it("is known by gh's own mark on another remote, and by nothing less", () => {
    const { work, asGithub } = forked();
    asGithub();
    expect(contributionOf(work)).toEqual({ remote: "upstream", upstream: "them/plans", fork: "me/plans" });
    git(work, "config", "--unset", "remote.upstream.gh-resolved");
    expect(contributionOf(work)).toBeNull();
    git(work, "config", "remote.origin.gh-resolved", "base");
    expect(contributionOf(work)).toBeNull();
  });

  it("tells the worker where to push, where to open it, and what to keep out", () => {
    const text = contributionBrief({ remote: "upstream", upstream: "them/plans", fork: "me/plans" }).join("\n");
    expect(text).toContain("gh pr create --repo them/plans --head me:<your branch>");
    expect(text).toContain("Push your branch to origin only");
    expect(text).toContain("is public");
  });

  it("asks for none of Arcadia's own records in someone else's repository, and still does in the operator's", () => {
    const { work, asGithub } = forked();
    asGithub();
    const brief = () => buildPersonaBrief({
      project: { slug: "plans", title: "Plans", repoPath: work, memoryIndex: "docs/INDEX.md", modules: [], plans: [], tasks: [] },
      plan: { id: "p", title: "Evidence", outcome: "Evidence is there.", acceptance: [] },
      task: { id: "t", title: "Add evidence", persona: "ellis", acceptance: ["It is there"], attempts: [] },
      attemptId: "a", skills: []
    } as unknown as Parameters<typeof buildPersonaBrief>[0]);
    const records = [/not-built\.json/, /\.agents\/skills\/<name>\/SKILL\.md with front matter/, /Commit it in your pull request/, /create it and add one line per note/, /"skills":\[\]/];
    const there = brief();
    expect(there).toContain("You are contributing to someone else's repository");
    for (const line of records) expect(there).not.toMatch(line);
    git(work, "config", "--unset", "remote.upstream.gh-resolved");
    for (const line of records) expect(brief()).toMatch(line);
  });

  it("starts from the upstream's newest code, not the fork's old copy or its own commits", async () => {
    const { root, work, land } = forked();
    // Served from the folder names github.com/them/plans.git and github.com/me/plans.git.
    git(work, "config", "--unset", `url.${root}/.insteadOf`);
    git(work, "remote", "set-url", "origin", path.join(root, "github.com/me/plans.git"));
    git(work, "remote", "set-url", "upstream", path.join(root, "github.com/them/plans.git"));
    mkdirSync(path.join(root, "github.com"));
    execFileSync("ln", ["-s", path.join(root, "me"), path.join(root, "github.com/me")]);
    execFileSync("ln", ["-s", path.join(root, "them"), path.join(root, "github.com/them")]);
    writeFileSync(path.join(work, "mine.txt"), "mine\n");
    git(work, "add", ".");
    git(work, "commit", "-qm", "only on the fork");
    const tip = land("two");
    expect(await freshBase(work)).toEqual({ commit: tip, name: "upstream/main" });
  });

  it("counts a delivered pull request upstream as done, only from this fork", async () => {
    const { root, work, asGithub } = forked();
    asGithub();
    git(work, "checkout", "-qb", "loop/t1-a1");
    const commit = git(work, "rev-parse", "HEAD");
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    const answer = (login: string) => {
      writeFileSync(path.join(bin, "gh"), `#!/bin/sh
case "$*" in *"--repo them/plans"*) ;; *) echo '[]'; exit 0 ;; esac
echo '${JSON.stringify([{ headRefOid: commit, headRepositoryOwner: { login }, isCrossRepository: true, isDraft: false, state: "OPEN", title: "Add evidence", url: "https://github.com/them/plans/pull/7" }])}'
`);
      chmodSync(path.join(bin, "gh"), 0o755);
    };
    const run = () => recoverDeliveredWork(work, { ...process.env, PATH: `${bin}:${process.env.PATH}` });
    answer("Me");
    expect(await run()).toMatchObject({ kind: "done", links: ["https://github.com/them/plans/pull/7"] });
    answer("somebody-else");
    expect(await run()).toMatchObject({ kind: "failed" });
  });

  it("never gets an Arcadia Way update", () => {
    const { root, work, asGithub } = forked();
    asGithub();
    const workspace = path.join(root, "workspace");
    initWorkspace(workspace);
    withDatabase(workspace, (db) => {
      const row = upsertProject(db, { name: "Plans", mission: "Help.", status: "active" });
      upsertProjectMetadata(db, { projectId: row.id, aliases: [], repoPath: work, statusSummary: null, validationCommands: [] });
      const { results } = runWayPropagation({ db, dryRun: true });
      expect(results[0]).toMatchObject({ status: "declined", detail: expect.stringContaining("contribute to them/plans") });
    });
  });
});
