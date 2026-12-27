/**
 * The release record (src/loop/releases.ts): one append-only file on the
 * host, fed only by the App Store's public lookup and sites' public
 * addresses, counting each release once, by product.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { findVersion, privateAddress, publicSiteProblem, readReleaseRecord, recordFile, refusePrivateName, releaseWatchesProblem, type AppReading, type ReleaseReaders } from "../src/loop/releases.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setUp(start = "2026-12-21T18:00:00.000Z") {
  const base = mkdtempSync(path.join(tmpdir(), "arcadia-releases-"));
  dirs.push(base);
  const state = path.join(base, "state");
  let now = new Date(start);
  const api = new LoopApi(state, {}, () => now);
  for (const slug of ["trek", "ppn", "midi"]) {
    const repo = path.join(base, slug);
    mkdirSync(repo);
    api.registerProject({ slug, title: slug.toUpperCase(), repoPath: repo });
  }
  api.updateSettings("trek", { releases: [{ kind: "app-store", bundleId: "com.example.trek" }] });
  api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/", version: "<meta name=\"build\" content=\"([^\"]+)\"" }] });
  // midi says nothing about its releases.
  const store: { app: AppReading | null | Error; site: { status: number; body: string } | Error } = {
    app: { version: "1.0", releasedAt: "2026-12-21T08:00:00Z", notes: "First release.", url: "https://apps.apple.com/app/id1" },
    site: { status: 200, body: "<meta name=\"build\" content=\"a1\">" }
  };
  const asked: string[] = [];
  const readers: ReleaseReaders = {
    app: async (bundleId) => {
      asked.push(bundleId);
      if (store.app instanceof Error) throw store.app;
      return store.app;
    },
    site: async (url) => {
      asked.push(url);
      if (store.site instanceof Error) throw store.site;
      return store.site;
    }
  };
  return { api, state, store, readers, asked, at: (iso: string) => { now = new Date(iso); } };
}

type Report = Awaited<ReturnType<LoopApi["checkReleases"]>>;
const app = (report: Report) => report.results.find((result) => result.project === "trek");
const site = (report: Report) => report.results.find((result) => result.project === "ppn");
const page = (build: string) => ({ status: 200, body: `<html><meta name="build" content="${build}"></html>` });

describe("the release record", () => {
  it("records an App Store release with its product, what changed, when it was usable and the evidence; a site's first read is its baseline", async () => {
    const { api, state, readers } = setUp();
    const report = await api.checkReleases(readers);
    expect(report.results.map((result) => [result.project, result.outcome, result.version])).toEqual([["ppn", "baseline", "a1"], ["trek", "release", "1.0"]]);
    expect(report.notTracked).toEqual(["midi"]);
    const [baseline, release] = readReleaseRecord(state);
    expect(release).toMatchObject({
      kind: "release", project: "trek", product: "TREK", channel: "app-store:com.example.trek", version: "1.0", previous: null,
      changes: "First release.", firstUsableAt: "2026-12-21T08:00:00Z",
      evidence: { read: "https://itunes.apple.com/lookup?bundleId=com.example.trek&country=us", at: "2026-12-21T18:00:00.000Z" }
    });
    expect(release.evidence.saw).toContain("version 1.0");
    // When the site's version first went up is unknown, so it isn't counted.
    expect(baseline).toMatchObject({ kind: "baseline", version: "a1", firstUsableAt: null });
  });

  it("records a repeat read once", async () => {
    const { api, state, readers, at } = setUp();
    await api.checkReleases(readers);
    at("2026-12-22T18:00:00.000Z");
    const again = await api.checkReleases(readers);
    expect(again.results.map((result) => result.outcome)).toEqual(["same", "same"]);
    expect(readReleaseRecord(state)).toHaveLength(2);
    expect(api.releases().count).toBe(1);
  });

  it("never counts a version still in review: the public lookup still shows the live one", async () => {
    const { api, state, store, readers, at } = setUp();
    await api.checkReleases(readers);
    // 1.1 is submitted and in review; Apple's public lookup lists only what anyone can download.
    at("2026-12-23T18:00:00.000Z");
    expect(app(await api.checkReleases(readers))).toMatchObject({ outcome: "same", version: "1.0" });
    // An app that was never released isn't on the store at all.
    store.app = null;
    expect(app(await api.checkReleases(readers))).toMatchObject({ outcome: "not-live", version: null });
    expect(readReleaseRecord(state).filter((entry) => entry.channel.startsWith("app-store"))).toHaveLength(1);
    // Once Apple releases it, it counts, dated by the store's own release date.
    store.app = { version: "1.1", releasedAt: "2026-12-24T07:00:00Z", notes: "Faster maps.", url: null };
    at("2026-12-24T09:00:00.000Z");
    expect(app(await api.checkReleases(readers))).toMatchObject({ outcome: "release", version: "1.1" });
    expect(readReleaseRecord(state).at(-1)).toMatchObject({ version: "1.1", previous: "1.0", firstUsableAt: "2026-12-24T07:00:00Z", changes: "Faster maps." });
  });

  it("records a rollback without counting it, and a return to the rolled-back version isn't a second release", async () => {
    const { api, state, store, readers, at } = setUp();
    await api.checkReleases(readers);
    // A site's new version is recorded once a second read in a row shows it, dated by the first.
    const twice = async (build: string, first: string, second: string) => {
      store.site = page(build);
      at(first);
      expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unconfirmed", version: build });
      at(second);
      return site(await api.checkReleases(readers));
    };
    expect(await twice("b2", "2026-12-22T10:00:00.000Z", "2026-12-22T10:30:00.000Z")).toMatchObject({ outcome: "release", version: "b2" });
    expect(await twice("a1", "2026-12-22T11:00:00.000Z", "2026-12-22T11:30:00.000Z")).toMatchObject({ outcome: "rollback", version: "a1" });
    expect(await twice("b2", "2026-12-22T12:00:00.000Z", "2026-12-22T12:30:00.000Z")).toMatchObject({ outcome: "rollback", version: "b2" });
    const ppnRecord = readReleaseRecord(state).filter((entry) => entry.project === "ppn");
    expect(ppnRecord.map((entry) => [entry.kind, entry.version, entry.previous])).toEqual([["baseline", "a1", null], ["release", "b2", "a1"], ["rollback", "a1", "b2"], ["rollback", "b2", "a1"]]);
    expect(ppnRecord[1]).toMatchObject({ firstUsableAt: "2026-12-22T10:00:00.000Z", changes: "a1 → b2", link: "https://ppn.example.com/", evidence: { read: "https://ppn.example.com/", at: "2026-12-22T10:30:00.000Z" } });
    const ppn = api.releases().projects.find((project) => project.slug === "ppn");
    expect(ppn).toMatchObject({ tracked: true });
    expect(ppn?.tracked && ppn.releases.map((entry) => entry.version)).toEqual(["b2"]);
  });

  it("never counts a pattern that catches something new on every read", async () => {
    const { api, state, store, readers, at } = setUp();
    await api.checkReleases(readers);
    for (let i = 0; i < 5; i++) {
      at(`2026-12-22T1${i}:00:00.000Z`);
      store.site = page(`nonce-${i}`);
      expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unconfirmed" });
    }
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn").map((entry) => entry.kind)).toEqual(["baseline"]);
  });

  it("stops a version pattern that backtracks without end, and reads the place as unreadable", async () => {
    expect(() => findVersion("(a+)+$", `${"a".repeat(40)}!`, 50)).toThrow(/longer than/);
    expect(findVersion("v=(\\d+)", "x v=12 y")).toBe("12");
    const { api, state, store, readers } = setUp();
    api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/", version: "(a+)+$" }] });
    store.site = { status: 200, body: `${"a".repeat(32)}!` };
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: expect.stringContaining("longer than") });
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn")).toEqual([]);
  }, 20_000);

  it("keeps every place's last read when two checks run at once", async () => {
    const { api, state, readers } = setUp();
    await Promise.all([api.checkReleases(readers), api.checkReleases(readers)]);
    const checks = JSON.parse(readFileSync(path.join(state, "release-checks.json"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(checks).sort()).toEqual(["ppn site:https://ppn.example.com/", "trek app-store:com.example.trek"]);
    expect(readReleaseRecord(state)).toHaveLength(2);
  });

  it("adds nothing when a site can't be reached, and shows that it couldn't be read", async () => {
    const { api, state, store, readers, at } = setUp();
    await api.checkReleases(readers);
    const before = readFileSync(recordFile(state), "utf8");
    at("2026-12-22T10:00:00.000Z");
    store.site = new Error("https://ppn.example.com/ couldn't be reached (getaddrinfo ENOTFOUND).");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", version: null, note: expect.stringContaining("couldn't be reached") });
    store.site = { status: 503, body: "" };
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: "https://ppn.example.com/ answered 503." });
    store.site = { status: 200, body: "<html>maintenance</html>" };
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: expect.stringContaining("found nothing") });
    // The record is untouched: only additions, and none for a read that failed.
    expect(readFileSync(recordFile(state), "utf8")).toBe(before);
    const ppn = api.releases().projects.find((project) => project.slug === "ppn");
    expect(ppn?.tracked && ppn.places[0].last).toMatchObject({ ok: false, at: "2026-12-22T10:00:00.000Z" });
    // When it answers again with the same build, nothing is new.
    store.site = page("a1");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "same" });
  });

  it("shows a project that says nothing about its releases as not tracked, never as zero", async () => {
    const { api, readers } = setUp();
    await api.checkReleases(readers);
    const summary = api.releases();
    expect(summary.projects.find((project) => project.slug === "midi")).toEqual({ slug: "midi", title: "MIDI", tracked: false });
    expect(summary.projects.find((project) => project.slug === "midi")).not.toHaveProperty("releases");
    api.updateSettings("trek", { releases: [] });
    expect(api.releases().projects.find((project) => project.slug === "trek")).toMatchObject({ tracked: false });
  });

  it("counts a release in the week a customer could first use it, once even if a line was written twice", async () => {
    const { api, state, readers, at } = setUp();
    await api.checkReleases(readers);
    const line = readFileSync(recordFile(state), "utf8").split("\n").find((text) => text.includes("\"kind\":\"release\""));
    // A second host process that raced this one could append the same line.
    appendFileSync(recordFile(state), `${line}\n`);
    expect(api.releases().count).toBe(1);
    at("2027-01-05T00:00:00.000Z");
    expect(api.releases().count).toBe(0);
    expect(api.releases({ since: new Date("2026-12-20T00:00:00Z") }).count).toBe(1);
  });

  it("reads only the places a project names: no repository is opened and nothing is sent but the public lookups", async () => {
    const { api, readers, asked } = setUp();
    await api.checkReleases(readers);
    expect(asked.sort()).toEqual(["com.example.trek", "https://ppn.example.com/"]);
  });
});

describe("how a project says its releases are recognized", () => {
  it("refuses an internal or non-public address, a bad bundle id and a pattern with no group", () => {
    expect(releaseWatchesProblem([{ kind: "site", url: "http://ppn.example.com/", version: "(x)" }])).toMatch(/https/);
    expect(releaseWatchesProblem([{ kind: "site", url: "https://localhost/", version: "(x)" }])).toMatch(/public name/);
    expect(releaseWatchesProblem([{ kind: "site", url: "https://staging.internal/", version: "(x)" }])).toMatch(/public name/);
    expect(releaseWatchesProblem([{ kind: "site", url: "https://10.0.0.4/", version: "(x)" }])).toMatch(/not a number/);
    expect(releaseWatchesProblem([{ kind: "site", url: "https://ppn.example.com/", version: "build-\\d+" }])).toMatch(/group/);
    expect(releaseWatchesProblem([{ kind: "site", url: "https://ppn.example.com/", version: "(" }])).toMatch(/valid/);
    expect(releaseWatchesProblem([{ kind: "app-store", bundleId: "trek" }])).toMatch(/bundle id/);
    expect(releaseWatchesProblem([{ kind: "app-store", bundleId: "com.a.b" }, { kind: "app-store", bundleId: "com.a.b" }])).toMatch(/twice/);
    expect(releaseWatchesProblem([{ kind: "app-store", bundleId: "com.a.b", country: "gb" }, { kind: "site", url: "https://a.example.com/x", version: "v(\\d+)" }])).toBeNull();
  });

  it("refuses a trailing-dot local name, and a public-looking name that points at a private address", async () => {
    expect(publicSiteProblem("https://localhost./")).toMatch(/public name/);
    expect(publicSiteProblem("https://router.home../")).toMatch(/public name/);
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.100.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "2606:2800:220:1::1", "172.32.0.1"]) expect(privateAddress(ip), ip).toBe(false);
    await expect(refusePrivateName("https://sneaky.example.com/", async () => ["93.184.216.34", "10.0.0.5"])).rejects.toThrow(/private or local/);
    await expect(refusePrivateName("https://ppn.example.com/", async () => ["93.184.216.34"])).resolves.toBeUndefined();
    await expect(refusePrivateName("https://gone.example.com/", async () => { throw new Error("ENOTFOUND"); })).rejects.toThrow(/couldn't be reached/);
  });

  it("is checked when a project's settings are saved", () => {
    const { api } = setUp();
    expect(() => api.updateSettings("midi", { releases: [{ kind: "site", url: "https://localhost/", version: "(x)" }] })).toThrow(/public name/);
    expect(api.getProject("midi").settings.releases).toBeUndefined();
  });
});
