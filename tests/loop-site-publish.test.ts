/**
 * A Project's site published from Operator (src/loop/sitePublish.ts): the host's settings, the release a
 * confirmed publish records, and the waiting deploy step that closes once the published version holds its
 * change. Nothing here builds or sends a site (apps/web/server/publishing/projectSite.test.ts does, with
 * stand-ins).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { BOARD_SCHEMA, boardFile, readBoard, type BoardFile, type BoardPrState, type BoardStep } from "../src/loop/board.js";
import { closeLiveDeploys, deployWords, type LiveDeployFacts } from "../src/loop/deployStep.js";
import { channelHistory, judge, readReleaseRecord } from "../src/loop/releases.js";
import { commitIn, readSiteSettings, recordSitePublish, recordSiteRelease, saveSiteSettings, siteSettingsProblem, siteShips } from "../src/loop/sitePublish.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-site-publish-"));
  temporary.push(dir);
  return dir;
}

const SETTINGS = { build: "npm ci && npm run build", out: "dist", address: "https://martianrover.example/", must: [{ label: "Visitor counting", file: "index.html", text: "count.js" }] };

describe("a site's settings in the host's settings", () => {
  it("keeps valid settings, owner-only, and refuses folders outside the repository and other mistakes", () => {
    const state = tempDir();
    saveSiteSettings(state, "rover", SETTINGS);
    expect(readSiteSettings(state)).toEqual({ rover: SETTINGS });
    expect(siteSettingsProblem({ ...SETTINGS, out: "/etc" })).toMatch(/inside the repository/);
    expect(siteSettingsProblem({ ...SETTINGS, out: "a/../../b" })).toMatch(/inside the repository/);
    expect(siteSettingsProblem({ ...SETTINGS, build: "one\ntwo" })).toMatch(/one command line/);
    expect(siteSettingsProblem({ ...SETTINGS, extra: 1 })).toMatch(/Not a site setting: extra/);
    expect(siteSettingsProblem({ ...SETTINGS, must: [{ label: "Feed", file: "../feed.xml" }] })).toMatch(/which file holds Feed/);
  });
});

describe("the release a publish records", () => {
  it("is a release the first time, nothing for the same version, and a return for an earlier one", () => {
    const state = tempDir();
    const base = { project: "rover", product: "Rover", address: "https://martianrover.example/", buildId: "abcdef012345", changes: null, now: new Date("2026-12-30T10:00:00Z") };
    const one = recordSiteRelease(state, { ...base, sha: "a".repeat(40) });
    expect(one).toMatchObject({ kind: "release", version: "aaaaaaaaaaaa", previous: null, channel: "site:https://martianrover.example/", firstUsableAt: "2026-12-30T10:00:00.000Z" });
    expect(recordSiteRelease(state, { ...base, sha: "a".repeat(40) })).toBeNull();
    expect(recordSiteRelease(state, { ...base, sha: "b".repeat(40) })?.kind).toBe("release");
    expect(recordSiteRelease(state, { ...base, sha: "a".repeat(40) })).toMatchObject({ kind: "rollback", previous: "bbbbbbbbbbbb", firstUsableAt: null });
    expect(readReleaseRecord(state).map((entry) => entry.kind)).toEqual(["release", "release", "rollback"]);
  });

  it("isn't counted twice by a release watch of the same site", () => {
    const state = tempDir();
    recordSiteRelease(state, { project: "rover", product: "Rover", address: "https://martianrover.example/", buildId: "abcdef012345", changes: null, now: new Date("2026-12-30T10:00:00Z"), sha: "c".repeat(40) });
    const history = channelHistory(readReleaseRecord(state), "rover", "site:https://martianrover.example/");
    // The watch's pattern reads the same build as "v2.0": a baseline after the publish, not a release.
    expect(judge(history, { version: "v2.0", firstUsableAt: null, changes: null }, "site")).toEqual({ kind: "baseline", previous: "cccccccccccc" });
  });
});

describe("which deploy notes a site publish ships", () => {
  it("knows the site's own words, and leaves services, apps and APIs alone", () => {
    for (const ship of ["Publish the site", "npx wrangler deploy from the site folder", "Deploy the website to Cloudflare", "redeploy martianrover.example"]) {
      expect(siteShips(ship, "https://martianrover.example/"), ship).toBe(true);
    }
    for (const ship of ["wrangler deploy the API worker", "Run the D1 migration, then publish the site", "Restart the operator app", "Submit to the App Store", ""]) {
      expect(siteShips(ship, "https://martianrover.example/"), ship).toBe(false);
    }
  });
});

const U = (n: number) => `https://github.com/acme/rover/pull/${n}`;
function merged(n: number, commit: string): BoardPrState {
  return { url: U(n), repo: "acme/rover", number: n, title: `PR ${n}`, state: "merged", checks: "none", mergeable: "unknown", mergedAt: "2026-12-29T10:00:00Z", mergeCommit: commit };
}
function step(code: string, changes: { n: number; ship: string }[]): BoardStep {
  const deploys = changes.map((change, i) => ({ taskId: `task_${code}_${i}`, title: `Change ${change.n}`, ship: change.ship, prs: [U(change.n)] }));
  return { code, project: "rover", group: "Deploys waiting", kind: "agent", ...deployWords(deploys), persona: "ellis", taskId: null, deploys };
}
const board = (steps: BoardStep[]): BoardFile => ({ schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [{ slug: "rover", title: "Rover", goal: "", stand: [] }], steps, updatedAt: "2026-12-29T00:00:00Z" });

describe("the waiting deploy step closes by itself once its site change is published", () => {
  it("closes a step whose site changes the published version holds, and keeps the rest", () => {
    const c1 = "1".repeat(40);
    const c2 = "2".repeat(40);
    const file = board([step("DEPLOY-ONE", [{ n: 1, ship: "Publish the site" }]), step("DEPLOY-TWO", [{ n: 2, ship: "Publish the site" }]), step("DEPLOY-API", [{ n: 1, ship: "wrangler deploy the API worker" }])]);
    const facts: LiveDeployFacts = {
      taskOf: () => undefined,
      isSelf: () => false,
      prs: new Map([[U(1), merged(1, c1)], [U(2), merged(2, c2)]]),
      running: new Set(),
      sites: new Map([["rover", { address: "https://martianrover.example/", contains: new Set([c1]) }]]),
      env: {}
    };
    const report = closeLiveDeploys(file, facts, new Date("2026-12-30T10:00:00Z"));
    expect(report.closed).toEqual(["DEPLOY-ONE"]);
    expect(file.steps.find((s) => s.code === "DEPLOY-ONE")).toMatchObject({ doneAt: "2026-12-30T10:00:00.000Z", doneBy: "deployed" });
    expect(file.steps.find((s) => s.code === "DEPLOY-TWO")?.doneAt).toBeUndefined();
    expect(file.steps.find((s) => s.code === "DEPLOY-API")?.doneAt).toBeUndefined();
  });

  it("reads whether a merge is in the published commit from the project's own repository", async () => {
    const repo = tempDir();
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@test.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "a"), "1");
    git("add", "-A");
    git("commit", "-q", "-m", "one");
    const first = git("rev-parse", "HEAD");
    writeFileSync(path.join(repo, "a"), "2");
    git("commit", "-q", "-am", "two");
    const second = git("rev-parse", "HEAD");
    expect(await commitIn(repo, first, second)).toBe(true);
    expect(await commitIn(repo, second, first)).toBe(false);
    expect(await commitIn(repo, "not-a-sha", second)).toBe(false);
  });
});

describe("a board refresh after a publish", () => {
  it("closes the waiting deploy step whose change the published commit holds, reading the project's repository", async () => {
    const repo = tempDir();
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@test.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "index.html"), "<p>one</p>");
    git("add", "-A");
    git("commit", "-q", "-m", "Site change");
    const change = git("rev-parse", "HEAD");
    writeFileSync(path.join(repo, "index.html"), "<p>two</p>");
    git("commit", "-q", "-am", "Later change");
    const later = git("rev-parse", "HEAD");
    const state = tempDir();
    const api = new LoopApi(state, {}, () => new Date("2026-12-30T10:00:00Z"));
    api.registerProject({ slug: "rover", title: "Rover", repoPath: repo });
    // The project's one waiting deploy step, carrying two site changes.
    writeFileSync(boardFile(state), JSON.stringify(board([step("DEPLOY-SITE", [{ n: 1, ship: "Publish the site" }, { n: 2, ship: "Publish the site" }])])));
    const reader = async (url: string) => (url === U(1) ? merged(1, change) : merged(2, later));
    // Before any publish from Operator, nothing closes.
    expect((await api.refreshBoard(reader)).deployed).toEqual([]);
    // A publish of the first change's commit: the step keeps only the change still waiting.
    recordSitePublish(state, "rover", { sha: change, buildId: "abcdef012345", address: "https://martianrover.example/", worker: "rover", at: "2026-12-30T09:59:00Z", hashes: {} });
    const first = await api.refreshBoard(reader);
    expect(first.deployed).toEqual([]);
    expect(first.trimmed).toEqual([{ code: "DEPLOY-SITE", live: 1 }]);
    expect(readBoard(state)!.steps[0].deploys!.map((d) => d.prs[0])).toEqual([U(2)]);
    // A publish of the later commit holds both: the step closes by itself.
    recordSitePublish(state, "rover", { sha: later, buildId: "abcdef012346", address: "https://martianrover.example/", worker: "rover", at: "2026-12-30T10:00:00Z", hashes: {} });
    expect((await api.refreshBoard(reader)).deployed).toEqual(["DEPLOY-SITE"]);
    expect(readBoard(state)!.steps[0]).toMatchObject({ doneBy: "deployed" });
  });
});
