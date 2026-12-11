import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { syncDefaultBranch } from "../src/loop/syncMain.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

/** An origin with one commit, a clone of it, and a helper that lands a new commit on origin's main. */
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "sync-main-"));
  temporary.push(root);
  const origin = path.join(root, "origin");
  const work = path.join(root, "work");
  execFileSync("git", ["init", "-q", "-b", "main", origin], { env });
  writeFileSync(path.join(origin, "a.txt"), "1\n");
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "one");
  execFileSync("git", ["clone", "-q", origin, work], { env });
  const land = (text: string) => {
    writeFileSync(path.join(origin, "a.txt"), text);
    git(origin, "commit", "-qam", text.trim());
    return git(origin, "rev-parse", "HEAD");
  };
  return { origin, work, land };
}

describe("keeping local main at the latest merged code", () => {
  it("fast-forwards a clean, checked-out main, and says when it is current", async () => {
    const { work, land } = setup();
    const to = land("2\n");
    expect(await syncDefaultBranch(work)).toMatchObject({ state: "updated", branch: "main", to });
    expect(git(work, "rev-parse", "HEAD")).toBe(to);
    expect(await syncDefaultBranch(work)).toMatchObject({ state: "current", at: to });
  });

  it("never touches uncommitted changes", async () => {
    const { work, land } = setup();
    land("2\n");
    writeFileSync(path.join(work, "a.txt"), "mine\n");
    expect(await syncDefaultBranch(work)).toMatchObject({ state: "skipped", why: "main is checked out with uncommitted changes" });
  });

  it("moves only main's ref while another branch is checked out", async () => {
    const { work, land } = setup();
    git(work, "checkout", "-qb", "feature");
    const to = land("2\n");
    expect(await syncDefaultBranch(work)).toMatchObject({ state: "updated", to });
    expect(git(work, "rev-parse", "main")).toBe(to);
    expect(git(work, "symbolic-ref", "--short", "HEAD")).toBe("feature");
  });

  it("leaves a main with its own commits alone", async () => {
    const { work, land } = setup();
    writeFileSync(path.join(work, "b.txt"), "local\n");
    git(work, "add", ".");
    git(work, "commit", "-qm", "local only");
    land("2\n");
    expect(await syncDefaultBranch(work)).toMatchObject({ state: "skipped", why: expect.stringMatching(/commits that aren't on origin/) });
  });
});
