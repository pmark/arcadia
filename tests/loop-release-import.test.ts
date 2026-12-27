/**
 * Past releases from public evidence (src/loop/releaseImport.ts): the App
 * Store's version history and production deploy checks on GitHub, read only,
 * appended to the release record, marked as added later, and never twice.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { parseVersionHistory, productionRun, visitorFile, type GithubGet } from "../src/loop/releaseImport.js";
import { readReleaseRecord, recordFile, type AppReading, type ReleaseReaders } from "../src/loop/releases.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const APP_PAGE = "https://apps.apple.com/us/app/midi-opener/id1029373282?uo=4";

/** As the store writes it: "Mon Dec 14 2026 20:30:52 GMT+0000 (Coordinated Universal Time)". */
function storeDate(iso: string): string {
  const [day, , month, year, time] = new Date(iso).toUTCString().replace(",", "").split(" ");
  const date = new Date(iso).getUTCDate().toString().padStart(2, "0");
  return `${day} ${month} ${date} ${year} ${time} GMT+0000 (Coordinated Universal Time)`;
}

/** The shape apps.apple.com embeds: a "Version History" shelf of TitledParagraph items. */
function appPage(versions: { version: string; date: string; text: string }[]): string {
  const data = { data: [{ data: { shelfMapping: { mostRecentVersion: { seeAllAction: { title: "Version History", pageData: { shelves: [{ $kind: "Shelf", items: versions.map((v) => ({
    $kind: "TitledParagraph", text: v.text, style: "detail", primarySubtitle: v.version, secondarySubtitle: storeDate(v.date)
  })) }] } } } } } }] };
  return `<html><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></html>`;
}

const HISTORY = [
  { version: "5.9", date: "2026-12-19T20:27:10Z", text: "Version 5.9: Export, Up Next and Mac fixes" },
  { version: "5.8", date: "2026-12-14T20:30:52Z", text: "Version 5.8: More faithful playback" },
  { version: "5.7", date: "2026-10-22T17:03:19Z", text: "Version 5.7: Upgrade fixes" }
];

const sha = (n: number) => n.toString(16).padStart(40, "0");
const run = (summary: string, completedAt: string, name = "Cloudflare Pages") => ({ name, status: "completed", conclusion: "success", completed_at: completedAt, details_url: "https://dash.cloudflare.com/x", output: { summary } });
const PRODUCTION = "<tr><td><strong>Preview URL:</strong></td><td><a href='https://1.pages.dev'>https://1.pages.dev</a></td></tr>";
const PREVIEW = `${PRODUCTION}<tr><td><strong>Branch Preview URL:</strong></td><td><a href='https://main.x.pages.dev'>x</a></td></tr>`;

/** A repository on GitHub, as `gh api` GETs see it. */
function fakeGithub() {
  const asked: string[] = [];
  // Oldest first: 1 a deploy before the window; 2 an intermediate commit (no check); 3 production, site changed;
  // 4 a preview deploy (Branch Preview URL); 5 production, docs only; 6 production, base can't be compared.
  const commits = [
    { sha: sha(1), message: "Before the window" }, { sha: sha(2), message: "Work in progress" }, { sha: sha(3), message: "New guide pages (#57)\n\nbody" },
    { sha: sha(4), message: "Preview only" }, { sha: sha(5), message: "Docs" }, { sha: sha(6), message: "Release 2026-12-26 (#163)" }
  ];
  const runs: Record<string, unknown[]> = {
    [sha(1)]: [run(PRODUCTION, "2026-11-20T10:00:00Z")],
    [sha(3)]: [run(PRODUCTION, "2026-12-09T23:17:00Z"), { ...run(PRODUCTION, "2026-12-09T23:00:00Z"), conclusion: "failure" }],
    [sha(4)]: [run(PREVIEW, "2026-12-12T10:00:00Z")],
    [sha(5)]: [run(PRODUCTION, "2026-12-16T10:00:00Z"), run(PRODUCTION, "2026-12-16T09:00:00Z", "Cloudflare Pages: other")],
    [sha(6)]: [run(PRODUCTION, "2026-12-26T17:21:22Z")]
  };
  const compares: Record<string, unknown> = {
    [`${sha(1)}...${sha(3)}`]: { status: "ahead", files: [{ filename: "site/guide/index.html" }, { filename: "docs/notes.md" }] },
    [`${sha(3)}...${sha(5)}`]: { status: "ahead", files: [{ filename: "docs/notes.md" }, { filename: ".github/workflows/ci.yml" }] },
    [`${sha(5)}...${sha(6)}`]: { status: "diverged", files: [{ filename: "site/app.js" }] }
  };
  const gh: GithubGet = async (apiPath) => {
    asked.push(apiPath);
    if (/^repos\/pmark\/trek\/commits\?sha=main&/.test(apiPath)) return commits.slice(0, 4).reverse().map((c) => ({ sha: c.sha, commit: { message: c.message } }));
    if (/^repos\/pmark\/trek\/commits\?sha=release&/.test(apiPath)) return commits.slice(2).reverse().map((c) => ({ sha: c.sha, commit: { message: c.message } }));
    const checks = /^repos\/pmark\/trek\/commits\/([0-9a-f]{40})\/check-runs\?check_name=Cloudflare%20Pages&/.exec(apiPath);
    if (checks) return { check_runs: (runs[checks[1]] ?? []).filter((r) => (r as { name: string }).name === "Cloudflare Pages") };
    const compare = /^repos\/pmark\/trek\/compare\/(.+)$/.exec(apiPath);
    if (compare && compares[compare[1]]) return compares[compare[1]];
    throw new Error(`HTTP 404: Not Found (${apiPath})`);
  };
  return { gh, asked };
}

function setUp(now = "2026-12-27T18:00:00.000Z") {
  const base = mkdtempSync(path.join(tmpdir(), "arcadia-release-import-"));
  dirs.push(base);
  const state = path.join(base, "state");
  let clock = new Date(now);
  const api = new LoopApi(state, {}, () => clock);
  for (const slug of ["midi", "trek"]) {
    mkdirSync(path.join(base, slug));
    api.registerProject({ slug, title: slug.toUpperCase(), repoPath: path.join(base, slug) });
  }
  api.updateSettings("midi", { releases: [{ kind: "app-store", bundleId: "com.example.midi" }] });
  api.updateSettings("trek", { releases: [{ kind: "site", url: "https://trek.example.com/" }] });
  let current: AppReading = { version: "5.9", releasedAt: "2026-12-19T20:27:10Z", notes: "Version 5.9", url: APP_PAGE };
  const pageAsked: string[] = [];
  const page = async (url: string) => {
    pageAsked.push(url);
    return { status: 200, body: appPage(HISTORY) };
  };
  const live: ReleaseReaders = { app: async () => current, site: async () => { throw new Error("not read in these tests"); } };
  const github = fakeGithub();
  const readers = { app: live.app, page, github: github.gh };
  return { api, state, readers, live, github, pageAsked, setApp: (reading: AppReading) => { current = reading; }, at: (iso: string) => { clock = new Date(iso); } };
}

const SINCE = new Date("2026-11-29T08:00:00Z");
const TREK = { repo: "pmark/trek", site: "https://trek.example.com/", branches: ["main", "release"], check: "Cloudflare Pages", paths: ["site/", "public/"] };
const raw = (state: string) => existsSync(recordFile(state)) ? readFileSync(recordFile(state), "utf8") : "";

describe("the App Store's version history", () => {
  it("is read from the store's public app page: each version with the store's release date and its notes", () => {
    expect(parseVersionHistory(appPage(HISTORY))).toEqual([
      { version: "5.7", releasedAt: "2026-10-22T17:03:19.000Z", notes: "Version 5.7: Upgrade fixes" },
      { version: "5.8", releasedAt: "2026-12-14T20:30:52.000Z", notes: "Version 5.8: More faithful playback" },
      { version: "5.9", releasedAt: "2026-12-19T20:27:10.000Z", notes: "Version 5.9: Export, Up Next and Mac fixes" }
    ]);
    expect(() => parseVersionHistory("<html>nothing here</html>")).toThrow(/no version history/);
  });

  it("adds the window's versions as releases, each with its evidence and marked as added later; running it twice adds nothing", async () => {
    const { api, state, readers, pageAsked } = setUp();
    const first = await api.importPastReleases("midi", { since: SINCE }, readers);
    expect(first.lines.map((line) => [line.version, line.kind, line.outcome])).toEqual([["5.8", "release", "added"], ["5.9", "release", "added"]]);
    expect(pageAsked).toEqual([APP_PAGE]);
    const record = readReleaseRecord(state);
    expect(record).toHaveLength(2);
    expect(record[0]).toMatchObject({
      kind: "release", project: "midi", product: "MIDI", channel: "app-store:com.example.midi", version: "5.8", previous: null,
      changes: "Version 5.8: More faithful playback", firstUsableAt: "2026-12-14T20:30:52.000Z", recordedAt: "2026-12-27T18:00:00.000Z",
      addedLater: true, link: APP_PAGE,
      evidence: { read: APP_PAGE, at: "2026-12-27T18:00:00.000Z", saw: expect.stringContaining("version 5.8, released 2026-12-14T20:30:52.000Z, in the App Store's version history") }
    });
    expect(record[1]).toMatchObject({ version: "5.9", previous: "5.8", addedLater: true });

    const before = raw(state);
    const again = await api.importPastReleases("midi", { since: SINCE }, readers);
    expect(again.lines.map((line) => line.outcome)).toEqual(["already", "already"]);
    expect(raw(state)).toBe(before);

    const weeks = api.releaseWeeks();
    const lines = weeks.weeks.flatMap((week) => week.products.filter((p) => p.slug === "midi").flatMap((p) => p.releases));
    expect(lines.map((line) => [line.version, line.addedLater])).toEqual([["5.9", true], ["5.8", true]]);
  });

  it("never adds a version the record already read at the time, and the next read still sees the newest version, not a rollback", async () => {
    const { api, state, readers, live } = setUp();
    expect((await api.checkReleases(live)).results.find((r) => r.project === "midi")?.outcome).toBe("release");
    const imported = await api.importPastReleases("midi", { since: SINCE }, readers);
    expect(imported.lines.map((line) => [line.version, line.outcome])).toEqual([["5.8", "added"], ["5.9", "already"]]);
    // 5.8 was appended after the live 5.9 line; the channel's history still ends at 5.9.
    expect((await api.checkReleases(live)).results.find((r) => r.project === "midi")?.outcome).toBe("same");
    expect(readReleaseRecord(state).map((entry) => [entry.version, entry.addedLater ?? false])).toEqual([["5.9", false], ["5.8", true]]);
    expect(api.releases({ since: SINCE }).count).toBe(2);
  });

  it("an import before the first read means the read finds the version already there", async () => {
    const { api, readers, live, setApp } = setUp();
    await api.importPastReleases("midi", { since: SINCE }, readers);
    expect((await api.checkReleases(live)).results.find((r) => r.project === "midi")?.outcome).toBe("same");
    setApp({ version: "6.0", releasedAt: "2026-12-28T01:00:00Z", notes: null, url: APP_PAGE });
    expect((await api.checkReleases(live)).results.find((r) => r.project === "midi")?.outcome).toBe("release");
  });

  it("a dry run says what it would add and writes nothing", async () => {
    const { api, state, readers } = setUp();
    const report = await api.importPastReleases("midi", { since: SINCE, dryRun: true }, readers);
    expect(report.dryRun).toBe(true);
    expect(report.lines.map((line) => line.outcome)).toEqual(["added", "added"]);
    expect(raw(state)).toBe("");
  });
});

describe("production deploy checks on GitHub", () => {
  it("knows a production deploy by its succeeded check with no Branch Preview URL, and what a visitor gets by its paths", () => {
    expect(productionRun([run(PREVIEW, "2026-12-01T00:00:00Z")], "Cloudflare Pages")).toBeNull();
    expect(productionRun([{ ...run(PRODUCTION, "2026-12-01T00:00:00Z"), conclusion: "failure" }], "Cloudflare Pages")).toBeNull();
    expect(productionRun([run(PRODUCTION, "2026-12-01T00:00:00Z", "Cloudflare Pages: other")], "Cloudflare Pages")).toBeNull();
    expect(productionRun([run(PRODUCTION, "2026-12-01T00:00:00Z")], "Cloudflare Pages")?.completed_at).toBe("2026-12-01T00:00:00Z");
    expect(visitorFile("site/index.html", ["site/"])).toBe(true);
    expect(visitorFile("site/index.html", ["./site"])).toBe(true);
    expect(visitorFile("siteplan.md", ["site"])).toBe(false);
    expect(visitorFile("docs/site/x.md", ["site/"])).toBe(false);
  });

  it("counts a deploy that changed what visitors get, keeps one that didn't as not counted and one that can't be judged as unknown, each with its evidence", async () => {
    const { api, state, readers, github } = setUp();
    const report = await api.importPastReleases("trek", { since: SINCE, deploys: TREK }, readers);
    // The deploy before the window is only the base; the preview and the commit with no check aren't deploys.
    expect(report.lines.map((line) => [line.version, line.kind, line.outcome])).toEqual([[sha(3), "release", "added"], [sha(5), "unchanged", "added"], [sha(6), "unknown", "added"]]);
    const record = readReleaseRecord(state);
    expect(record.every((entry) => entry.addedLater === true && entry.channel === "site:https://trek.example.com/")).toBe(true);
    expect(record[0]).toMatchObject({
      kind: "release", version: sha(3), previous: null, firstUsableAt: "2026-12-09T23:17:00Z", link: "https://trek.example.com/",
      changes: expect.stringMatching(/^New guide pages \(#57\) \(1 of 2 files changed since 0000000 are what visitors get, like site\/guide\/index\.html\)$/),
      evidence: { read: `https://github.com/pmark/trek/commit/${sha(3)}`, saw: expect.stringContaining('"Cloudflare Pages" check run on 0000000 succeeded 2026-12-09T23:17:00Z with no Branch Preview URL, a production deploy') }
    });
    expect(record[1]).toMatchObject({ kind: "unchanged", changes: null, previous: sha(3), evidence: { saw: expect.stringContaining("none of its 2 files changed since 0000000 is under site/, public/") } });
    expect(record[2]).toMatchObject({ kind: "unknown", changes: null, evidence: { saw: expect.stringContaining("so what changed can't be told") } });
    // Read only: commit lists, check runs and comparisons, never anything that writes.
    expect(github.asked.every((asked) => /^repos\/pmark\/trek\/(commits\?|commits\/[0-9a-f]{40}\/check-runs\?|compare\/)/.test(asked))).toBe(true);

    // Only the release is counted; the unknown one is listed in its week.
    expect(api.releases({ since: SINCE }).count).toBe(1);
    const weeks = api.releaseWeeks().weeks;
    const trek = (i: number) => weeks[i].products.find((product) => product.slug === "trek")!;
    expect(trek(0).unknown.map((line) => line.version)).toEqual([sha(6)]);
    expect(trek(0).releases).toEqual([]);
    expect(trek(2).releases.map((line) => [line.version, line.addedLater])).toEqual([[sha(3), true]]);
    expect(weeks.flatMap((week) => week.products.flatMap((product) => product.releases)).map((line) => line.version)).not.toContain(sha(5));

    const before = raw(state);
    const again = await api.importPastReleases("trek", { since: SINCE, deploys: TREK }, readers);
    expect(again.lines.every((line) => line.outcome === "already")).toBe(true);
    expect(raw(state)).toBe(before);
  });

  it.each(["build1", sha(6)])("starts a version-pattern site at a live baseline for %s after importing deploy SHAs", async (initialVersion) => {
    const { api, state, readers, live, at } = setUp();
    api.updateSettings("midi", { releases: [] });
    api.updateSettings("trek", { releases: [{ kind: "site", url: TREK.site, version: "build: ([a-z0-9]+)" }] });
    await api.importPastReleases("trek", { since: SINCE, deploys: TREK }, readers);
    let version = initialVersion;
    const siteReaders = { ...live, site: async () => ({ status: 200, body: `build: ${version}` }) };
    const check = async () => (await api.checkReleases(siteReaders)).results[0].outcome;

    expect(await check()).toBe("baseline");
    expect(readReleaseRecord(state).at(-1)).toMatchObject({ kind: "baseline", version: initialVersion, previous: null, firstUsableAt: null });
    expect(await check()).toBe("same");
    expect(api.releases({ since: SINCE }).count).toBe(1);

    version = "build2";
    at("2026-12-27T18:01:00.000Z");
    expect(await check()).toBe("unconfirmed");
    at("2026-12-27T18:02:00.000Z");
    expect(await check()).toBe("release");
    expect(readReleaseRecord(state).at(-1)).toMatchObject({
      kind: "release", version: "build2", previous: initialVersion, firstUsableAt: "2026-12-27T18:01:00.000Z"
    });
    expect(api.releases({ since: SINCE }).count).toBe(2);
  });

  it("a first deploy with nothing before it to compare with is unknown, and one whose comparison can't be read is too", async () => {
    const { api, state, readers } = setUp();
    const gh: GithubGet = async (apiPath) => {
      if (apiPath.includes("/check-runs?")) return { check_runs: [run(PRODUCTION, apiPath.includes(sha(7)) ? "2026-12-02T00:00:00Z" : "2026-12-03T00:00:00Z")] };
      if (apiPath.includes("/commits?")) return [{ sha: sha(8), commit: { message: "b" } }, { sha: sha(7), commit: { message: "a" } }];
      throw new Error("HTTP 502");
    };
    await api.importPastReleases("trek", { since: SINCE, deploys: TREK }, { ...readers, github: gh });
    expect(readReleaseRecord(state).map((entry) => [entry.version, entry.kind, entry.evidence.saw.split("; ")[1]])).toEqual([
      [sha(7), "unknown", "no production deploy in the 30 days before it to compare with"],
      [sha(8), "unknown", `what it changed since ${sha(7).slice(0, 7)} couldn't be read (HTTP 502)`]
    ]);
  });

  it("refuses a site the project doesn't watch, so imported lines always show where they count", async () => {
    const { api, readers } = setUp();
    await expect(api.importPastReleases("trek", { since: SINCE, deploys: { ...TREK, site: "https://other.example.com/" } }, readers)).rejects.toThrow(/doesn't watch https:\/\/other\.example\.com\//);
    await expect(api.importPastReleases("trek", { since: SINCE, deploys: { ...TREK, repo: "not a repo" } }, readers)).rejects.toThrow(/isn't a GitHub repository/);
    await expect(api.importPastReleases("trek", { since: SINCE }, readers)).rejects.toThrow(/nothing to import without --deploys/);
  });
});
