/**
 * The release record (src/loop/releases.ts): one append-only file on the
 * host, fed only by the App Store's public lookup and sites' public
 * addresses, counting each release once, by product.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopSource } from "../apps/web/server/loopSource.js";
import { LoopApi } from "../src/loop/api.js";
import { batchPending, raiseCard } from "../src/loop/cards.js";
import { digestPing, loopDigestNotifier } from "../src/loop/notify.js";
import { quietNow } from "../src/loop/quietNights.js";
import { appendReleaseEntry, findVersion, pageFingerprint, siteWatch, privateAddress, publicSiteProblem, readReleaseRecord, recordFile, refusePrivateName, releaseWatchesProblem, type AppReading, type ReleaseEntry, type ReleaseReaders } from "../src/loop/releases.js";
import { notifyProductOutages } from "../src/loop/tick.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setUp(start = "2026-12-21T18:00:00.000Z", env: NodeJS.ProcessEnv = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "arcadia-releases-"));
  dirs.push(base);
  const state = path.join(base, "state");
  let now = new Date(start);
  const restart = () => new LoopApi(state, env, () => now);
  const api = restart();
  for (const slug of ["trek", "ppn", "midi"]) {
    const repo = path.join(base, slug);
    mkdirSync(repo);
    api.registerProject({ slug, title: slug.toUpperCase(), repoPath: repo });
  }
  api.updateSettings("trek", { releases: [{ kind: "app-store", bundleId: "com.example.trek" }] });
  api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/", version: "<meta name=\"build\" content=\"([^\"]+)\"" }] });
  // midi says nothing about its releases.
  const store: { app: AppReading | null | Error; site: { status: number; body: string } | Error | (() => { status: number; body: string }) } = {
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
      return typeof store.site === "function" ? store.site() : store.site;
    }
  };
  return { api, restart, state, store, readers, asked, at: (iso: string) => { now = new Date(iso); } };
}

type Report = Awaited<ReturnType<LoopApi["checkReleases"]>>;
const app = (report: Report) => report.results.find((result) => result.project === "trek");
const site = (report: Report) => report.results.find((result) => result.project === "ppn");
const page = (build: string) => ({ status: 200, body: `<html><meta name="build" content="${build}"></html>` });

describe("live product health using release watches", () => {
  function healthFixture(env?: NodeJS.ProcessEnv) {
    const { api, restart, state, readers, store, at, asked } = setUp(undefined, env);
    let online = true;
    const healthReaders: ReleaseReaders = {
      app: readers.app,
      site: async (url) => {
        if (url === "https://example.com/") {
          asked.push(url);
          if (!online) throw new Error("Network unavailable.");
          return { status: 200, body: "<title>Example Domain</title>" };
        }
        return readers.site(url);
      }
    };
    async function sample(minute: number, instance = api) {
      at(new Date(Date.UTC(2026, 11, 21, 18, minute)).toISOString());
      return instance.checkProductHealth(healthReaders);
    }
    /** What the release check keeps: a line for an app seen live, and its note that Trek's app has no listing. */
    const notListed = () => writeFileSync(path.join(state, "release-checks.json"), JSON.stringify({
      "trek app-store:com.example.trek": { at: "2026-12-21T17:00:00Z", ok: true, note: "Not on the App Store.", version: null }
    }));
    const recorded = (project: string, bundleId: string) => (notListed(), appendFileSync(recordFile(state), `${JSON.stringify({
      kind: "baseline", project, product: project, channel: `app-store:${bundleId}`, version: "1.0", previous: null, changes: null,
      firstUsableAt: null, recordedAt: "2026-12-21T08:00:00Z", evidence: { read: "test", at: "2026-12-21T08:00:00Z", saw: "1.0" }
    })}\n`));
    return { api, restart, state, store, sample, asked, recorded, offline: () => { online = false; } };
  }

  it("uses only configured public site and App Store watches and records no releases", async () => {
    const { api, state, store, sample, asked } = healthFixture();
    api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/" }] });
    store.site = { status: 200, body: "<title>Private Practice Now</title>" };
    const { checks } = await sample(0);
    expect(asked).toEqual(["https://ppn.example.com/", "com.example.trek"]);
    expect(checks["trek app-store:com.example.trek"].failure).toBeNull();
    expect(checks["ppn site:https://ppn.example.com/"].failure).toBeNull();
    expect(readReleaseRecord(state)).toEqual([]);
  });

  it("ignores a blip and starts a fresh streak after the site answers", async () => {
    const { api, store, sample } = healthFixture({ ARCADIA_LOOP: "1" });
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    store.site = { status: 503, body: "" };
    await sample(0);
    store.site = page("a1");
    await sample(5);
    expect(api.listCards({ open: true })).toEqual([]);
    expect(api.store.requireProject("ppn").startsByDay).toEqual({});
    store.site = { status: 503, body: "" };
    await sample(10);
    expect((await sample(15)).problems).toEqual([]);
    expect((await sample(20)).problems[0].firstSeenAt).toBe("2026-12-21T18:10:00.000Z");
  });

  it("investigates once per confirmed outage across concurrent samples and a restart, using saved evidence only", async () => {
    const { api, restart, state, store, sample, asked } = healthFixture({ ARCADIA_LOOP: "1" });
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    await sample(0);
    appendReleaseEntry(state, {
      kind: "release", project: "ppn", product: "PPN", channel: "site:https://ppn.example.com/",
      version: "a2", previous: "a1", changes: null, firstUsableAt: "2026-12-21T18:03:00Z", recordedAt: "2026-12-21T18:03:00Z",
      evidence: { read: "test", at: "2026-12-21T18:03:00Z", saw: "a2" }
    });
    const recorded = readReleaseRecord(state);
    const original = api.store.requireProject("ppn");
    store.site = { status: 503, body: "" };
    await sample(5);
    await sample(10);
    expect(api.store.requireProject("ppn")).toEqual(original);
    asked.length = 0;
    await Promise.all([sample(15), sample(15, restart())]);
    expect(asked.sort()).toEqual(["com.example.trek", "https://example.com/", "https://ppn.example.com/"].flatMap((url) => [url, url]));
    const restarted = restart();
    const [card] = restarted.listCards();
    const result = card.outageInvestigation!;
    expect(result).toMatchObject({ startedAt: "2026-12-21T18:15:00.000Z", finding: expect.stringContaining("The last recorded change falls inside that window.") });
    expect(card.body).toContain(`${result.finding} ${result.next}`);
    expect(card).toMatchObject({ batchId: null, options: [], taskId: null });
    expect(restarted.productRecoveries("ppn")).toEqual([expect.objectContaining({ investigation: result.finding, next: expect.objectContaining({ investigation: result.next }) })]);
    await sample(20, restarted);
    expect(restarted.listCards()).toEqual([card]);
    expect(restarted.store.requireProject("ppn")).toEqual({ ...original, updatedAt: result.startedAt,
      startsByDay: { "2026-12-21": 1 }, outageInvestigations: { [card.questionKey]: result } });
    expect(readReleaseRecord(state)).toEqual(recorded);
    store.site = page("a2");
    await sample(25, restarted);
    store.site = { status: 503, body: "" };
    for (const minute of [30, 35, 40]) await sample(minute, restarted);
    expect(restarted.listCards()).toHaveLength(2);
    expect(restarted.store.requireProject("ppn").startsByDay).toEqual({ "2026-12-21": 2 });
  });

  it("waits for both loop switches, a project pause and both project caps before investigating", async () => {
    const env: NodeJS.ProcessEnv = {};
    const { api, store, sample } = healthFixture(env);
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    const [card] = api.listCards();
    const blocked = (why: string) => {
      const [current] = api.listCards();
      expect(current.id).toBe(card.id);
      expect(current.outageInvestigation?.startedAt).toBeNull();
      expect(current.body).toContain(why);
      expect(api.store.requireProject("ppn").outageInvestigations).toBeUndefined();
    };
    blocked("Automatic work is turned off.");
    env.ARCADIA_LOOP = "1";
    await sample(15);
    blocked("Automatic work is turned off.");
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    api.store.kill("Test stop switch");
    await sample(20);
    blocked("OFF switch is set");
    api.store.unkill();
    api.updateSettings("ppn", { paused: true });
    await sample(25);
    blocked("project is paused");
    api.updateSettings("ppn", { paused: false, maxStartsPerDay: 1 });
    const plan = api.addPlan("ppn", { title: "Routine work", outcome: "Finish routine work." });
    const task = api.addTask("ppn", { planId: plan.id, title: "Routine task", acceptance: ["Done"] });
    api.store.updateProject("ppn", (project) => { project.tasks.find(({ id }) => id === task.id)!.status = "running"; });
    await sample(30);
    blocked("1 of 1 workers running");
    api.store.updateProject("ppn", (project) => {
      project.tasks.find(({ id }) => id === task.id)!.status = "done";
      project.startsByDay = { "2026-12-21": 1 };
    });
    await sample(35);
    blocked("daily cap reached");
    const releaseTick = api.store.acquireTickLock()!;
    try {
      await sample(24 * 60);
      blocked("The loop is busy.");
    } finally {
      releaseTick();
    }
    await sample(24 * 60 + 5);
    const [started] = api.listCards();
    expect(started.id).toBe(card.id);
    expect(started.body).toContain("The investigation found no clue.");
    expect(started.outageInvestigation?.startedAt).toBe("2026-12-22T18:05:00.000Z");
  });

  it("does not start a previously blocked investigation after the outage closes, even after a restart", async () => {
    const { api, restart, store, sample } = healthFixture({ ARCADIA_LOOP: "1" });
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    store.site = page("a1");
    await sample(15);
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    await sample(20, restart());
    expect(api.listCards()).toEqual([expect.objectContaining({ answer: expect.objectContaining({ by: "arcadia" }),
      outageInvestigation: expect.objectContaining({ startedAt: null }) })]);
    expect(api.store.requireProject("ppn").startsByDay).toEqual({});
  });

  it("does not confirm when the connection goes away or the control cannot be read", async () => {
    const { api, store, sample, offline } = healthFixture();
    store.site = new Error("Network unavailable.");
    await sample(0);
    await sample(5);
    offline();
    store.app = new Error("Network unavailable.");
    for (const minute of [10, 15, 20]) {
      const record = await sample(minute);
      expect(record.problems).toEqual([]);
      expect(Object.values(record.checks).every((check) => check.failure === null)).toBe(true);
      expect(api.listCards({ open: true })).toEqual([]);
    }
  });

  it("confirms a soft error and delisting only after three checks over ten minutes, then records recovery", async () => {
    const { api, store, sample } = healthFixture();
    store.site = { status: 200, body: `${page("a1").body}<h1>Bad Gateway</h1>` };
    store.app = null;
    for (const minute of [0, 3, 5, 5]) expect((await sample(minute)).problems).toEqual([]);
    const { problems } = await sample(10);
    expect(problems).toEqual([
      { project: "ppn", channel: "site:https://ppn.example.com/", firstSeenAt: "2026-12-21T18:00:00.000Z", confirmedAt: "2026-12-21T18:10:00.000Z", endedAt: null, reason: "Served an error or placeholder page." },
      { project: "trek", channel: "app-store:com.example.trek", firstSeenAt: "2026-12-21T18:00:00.000Z", confirmedAt: "2026-12-21T18:10:00.000Z", endedAt: null, reason: "Missing from the App Store." }
    ]);
    store.site = page("a2");
    store.app = { version: "2.0", releasedAt: null, notes: null, url: null };
    await sample(15);
    expect(api.productHealth().problems).toEqual(problems.map((problem) => ({ ...problem, endedAt: "2026-12-21T18:15:00.000Z" })));
  });

  it("raises nothing while the App Store's look-up doesn't answer, and still ends or raises a real one", async () => {
    const { store, sample } = healthFixture();
    const trek = async (minute: number) => (await sample(minute)).problems.filter((problem) => problem.project === "trek");
    const listed = store.app;
    store.app = new Error("ETIMEDOUT");
    for (const minute of [0, 5, 10, 15, 20]) expect(await trek(minute)).toEqual([]);
    // No answer in the middle starts the count over, and says nothing about a problem already open.
    store.app = null;
    for (const minute of [25, 30]) expect(await trek(minute)).toEqual([]);
    store.app = new Error("ETIMEDOUT");
    expect(await trek(35)).toEqual([]);
    store.app = null;
    for (const minute of [40, 45]) expect(await trek(minute)).toEqual([]);
    expect(await trek(50)).toMatchObject([{ endedAt: null, reason: "Missing from the App Store." }]);
    store.app = new Error("ETIMEDOUT");
    expect(await trek(55)).toMatchObject([{ endedAt: null }]);
    store.app = listed;
    expect(await trek(59)).toMatchObject([{ endedAt: "2026-12-21T18:59:00.000Z" }]);
  });

  it("raises nothing for an app that never launched", async () => {
    const { api, store, sample, recorded } = healthFixture();
    recorded("midi", "com.example.midi");
    store.app = null;
    for (const minute of [0, 5, 10, 15]) expect((await sample(minute)).problems).toEqual([]);
    expect(api.listCards()).toEqual([]);
  });

  it("raises a missing app until the release check has looked for it, and never judges from a failed lookup", async () => {
    const { api, state, store, sample, recorded } = healthFixture();
    recorded("midi", "com.example.midi");
    const checks = path.join(state, "release-checks.json");
    const looked = readFileSync(checks, "utf8");
    rmSync(checks);
    store.app = null;
    for (const minute of [0, 5, 10]) await sample(minute);
    expect(api.listCards({ open: true })).toHaveLength(1);
    writeFileSync(checks, looked);
    store.app = new Error("Timed out.");
    expect((await sample(15)).problems[0].endedAt).toBeNull();
    store.app = null;
    expect((await sample(20)).problems[0].endedReason).toBe("never-live");
    store.app = new Error("Timed out.");
    for (const minute of [25, 30, 35, 40]) await sample(minute);
    expect(api.listCards({ open: true })).toEqual([]);
  });

  // Found 2026-12-29: one release check that failed brought back a false "customers are affected" ping.
  it("keeps what it knows of an app that never launched when a later release check fails, until the app is seen", async () => {
    const { api, state, store, sample, recorded } = healthFixture();
    recorded("midi", "com.example.midi");
    store.app = null;
    await sample(0);
    const checks = path.join(state, "release-checks.json");
    const failed = JSON.parse(readFileSync(checks, "utf8")) as Record<string, { ok: boolean; note: string | null; version: string | null }>;
    for (const check of Object.values(failed)) Object.assign(check, { ok: false, note: "Timed out.", version: null });
    writeFileSync(checks, JSON.stringify(failed));
    for (const minute of [5, 10, 15, 20]) expect((await sample(minute)).problems).toEqual([]);
    expect(api.listCards()).toEqual([]);
    // Once it has been listed, going missing is an outage again.
    store.app = { version: "1.0", releasedAt: null, notes: null, url: null };
    await sample(25);
    store.app = null;
    for (const minute of [30, 35, 40]) await sample(minute);
    expect((await sample(45)).problems.at(-1)).toMatchObject({ endedAt: null, reason: "Missing from the App Store." });
  });

  it("raises a delisting that only a health check, or another Project's record, had seen live", async () => {
    for (const seenBy of ["health", "record"]) {
      const { store, sample, recorded } = healthFixture();
      recorded("midi", seenBy === "record" ? "com.example.trek" : "com.example.midi");
      if (seenBy === "health") await sample(0);
      store.app = null;
      for (const minute of [5, 10, 15]) await sample(minute);
      expect((await sample(20)).problems).toMatchObject([{ project: "trek", endedAt: null, reason: "Missing from the App Store." }]);
    }
  });

  it("keeps the alarm with no release record to go by, and closes it once the record shows the app never launched", async () => {
    const { api, store, sample, recorded } = healthFixture();
    store.app = null;
    for (const minute of [0, 5, 10]) await sample(minute);
    const [wrong] = api.listCards({ open: true });
    expect(wrong.title).toBe("TREK App Store listing is having a problem");
    recorded("midi", "com.example.midi");
    expect((await sample(15)).problems[0]).toMatchObject({ endedAt: "2026-12-21T18:15:00.000Z", endedReason: "never-live" });
    expect(api.listCards({ open: true })).toEqual([]);
    expect(api.listCards().find((card) => card.id === wrong.id)?.answer?.note).toBe("Arcadia has never seen this app on the App Store, so this isn't an outage.");
  });

  it("raises a delisting when a line of the release record can't be read, or an older recovery shows the app was listed", async () => {
    for (const evidence of ["damaged record", "older recovery", "older healthy check"]) {
      const { api, store, sample, recorded } = healthFixture();
      if (evidence === "older recovery") {
        store.app = null;
        for (const minute of [0, 1, 10]) await sample(minute);
        store.app = { version: "2.0", releasedAt: null, notes: null, url: null };
        const { appsSeen: _none, ...older } = await sample(11);
        writeFileSync(path.join(api.store.stateDir, "product-health.json"), JSON.stringify(older));
      }
      if (evidence === "older healthy check") {
        const { appsSeen: _none, ...older } = await sample(11);
        writeFileSync(path.join(api.store.stateDir, "product-health.json"), JSON.stringify(older));
      }
      recorded("midi", "com.example.midi");
      if (evidence === "damaged record") appendFileSync(path.join(api.store.stateDir, "releases.jsonl"), '{"channel":"app-store:com.example.trek","ver\n');
      store.app = null;
      for (const minute of [15, 20, 25]) await sample(minute);
      expect((await sample(30)).problems.at(-1), evidence).toMatchObject({ project: "trek", endedAt: null, reason: "Missing from the App Store." });
    }
  });

  it("needs three samples even when two are ten minutes apart", async () => {
    const { store, sample } = healthFixture();
    store.site = { status: 200, body: "<title>Different page</title>" };
    await sample(0);
    expect((await sample(10)).problems).toEqual([]);
    expect((await sample(15)).problems[0].reason).toBe("The expected page marker is missing.");
  });

  it("puts a confirmed outage first in Operator's triage and request order, then clears it on recovery", async () => {
    const { api, state, store, sample } = healthFixture();
    const source = createLoopSource(api, { conversationsDir: path.join(state, "conversations") });
    const ordinary = api.store.updateCards((file) => raiseCard(file, {
      kind: "needs-you", project: "midi", taskId: null, questionKey: "choose-name", title: "Choose a name", body: "Pick one.",
      options: [{ id: "a", label: "A", consequence: "Use A" }, { id: "b", label: "B", consequence: "Use B" }]
    }).card);
    const projectBefore = api.store.readProject("ppn");
    await sample(0);
    // The site stops answering just after the healthy check. A five-minute poll sees it next.
    store.site = { status: 503, body: "" };
    await sample(5);
    await sample(10);
    expect(await source.cards({ open: true })).toEqual([expect.objectContaining({ id: ordinary.id })]);
    await sample(15);
    const cards = await source.cards({ open: true });
    const outage = cards.find((card) => card.kind === "product-outage")!;
    expect(outage).toMatchObject({ project: "ppn", title: "PPN website is having a problem", options: [], taskId: null });
    expect(outage.body).toContain("Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC.");
    expect(outage.body).toContain("The investigation could not start. Automatic work is turned off.");
    expect((await source.triage!())?.items[0]).toMatchObject({
      level: 1, verdict: "tell-now", urgency: { kind: "now", since: "2026-12-21T18:05:00.000Z" },
      why: expect.stringContaining(`${outage.title}. ${outage.body}`), source: { cardIds: [outage.id] }
    });
    expect((await source.workPriority!())?.ranked.map((entry) => entry.target.id)).toEqual([outage.id, ordinary.id]);
    await expect(source.answerCard(outage.id, { optionId: null })).rejects.toThrow("closes when the product recovers");
    store.site = page("a1");
    await sample(20);
    expect((await source.triage!())?.items.every((item) => item.level !== 1)).toBe(true);
    expect((await source.workPriority!())?.ranked.map((entry) => entry.target.id)).toEqual([ordinary.id]);
    expect(api.listCards().find((card) => card.id === outage.id)?.answer).toMatchObject({ by: "arcadia", answeredAt: "2026-12-21T18:20:00.000Z" });
    expect(api.store.readProject("ppn")).toEqual(projectBefore);
    expect(readReleaseRecord(state)).toEqual([]);
  });

  it("brings the latest change for the affected watch into Operator and keeps approval with the operator", async () => {
    const { api, state, store, sample } = healthFixture();
    const source = createLoopSource(api, { conversationsDir: path.join(state, "conversations") });
    const release: ReleaseEntry = {
      kind: "release", project: "ppn", product: "PPN", channel: "site:https://ppn.example.com/",
      version: "a2", previous: "a1", changes: "Updated the booking page.",
      firstUsableAt: "2026-12-21T17:50:00Z", recordedAt: "2026-12-21T17:55:00Z",
      evidence: { read: "https://ppn.example.com/", at: "2026-12-21T17:55:00Z", saw: "a2" }
    };
    for (const entry of [
      release,
      { ...release, project: "midi", version: "other-project", firstUsableAt: "2026-12-21T17:55:00Z" },
      { ...release, channel: "site:https://other.example.com/", version: "other-channel", firstUsableAt: "2026-12-21T17:55:00Z" },
      { ...release, version: "after-outage", firstUsableAt: "2026-12-21T18:05:00Z" },
      { ...release, kind: "unknown", version: "unverified", firstUsableAt: "2026-12-21T17:58:00Z" },
      { ...release, version: "older-import", firstUsableAt: "2026-12-20T12:00:00Z", addedLater: true }
    ] satisfies ReleaseEntry[]) appendReleaseEntry(state, entry);
    const releaseRecordBefore = readReleaseRecord(state);
    const projectBefore = api.store.readProject("ppn");
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);

    const [outage] = await source.cards({ open: true });
    expect(outage).toMatchObject({
      kind: "product-outage", options: [], taskId: null,
      body: expect.stringContaining("The last recorded change before the outage was version a2 replacing a1 (Updated the booking page.) at 2026-12-21 17:50 UTC.")
    });
    expect(outage.body).toContain("Any deploy or rollback requires your approval.");
    expect((await source.triage!())?.items[0].why).toContain(outage.body);
    await expect(source.answerCard(outage.id, { optionId: "rollback" })).rejects.toThrow("closes when the product recovers");
    expect(api.store.readProject("ppn")).toEqual(projectBefore);
    expect(readReleaseRecord(state)).toEqual(releaseRecordBefore);

    appendReleaseEntry(state, {
      ...release, kind: "rollback", version: "a1", previous: "a2", changes: null,
      firstUsableAt: null, recordedAt: "2026-12-21T17:58:00Z"
    });
    await sample(15);
    expect(await source.cards({ open: true })).toEqual([expect.objectContaining({
      id: outage.id,
      body: expect.stringContaining("The last recorded change before the outage was a rollback to version a1 from a2 at 2026-12-21 17:58 UTC.")
    })]);
  });

  it("still raises an alarm with the unknown-cause fallback when the release record cannot be read", async () => {
    const { api, state, store, sample } = healthFixture({ ARCADIA_LOOP: "1" });
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    mkdirSync(recordFile(state), { recursive: true });
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    const [outage] = api.listCards({ open: true });
    expect(outage.outageInvestigation).toMatchObject({ startedAt: "2026-12-21T18:10:00.000Z",
      finding: "The investigation found no clue. Arcadia has no saved passing check for this outage. The release record could not be read." });
    expect(api.productRecoveries("ppn")?.[0]?.investigation).toBe(outage.outageInvestigation?.finding);
  });

  it("ends the alert without claiming recovery when its watch is removed and starts fresh if restored", async () => {
    const { api, store, sample, asked } = healthFixture();
    const releases = api.store.requireProject("ppn").settings.releases!;
    await sample(-5);
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    const [outage] = api.listCards({ open: true });
    api.updateSettings("ppn", { releases: [] });
    api.updateSettings("trek", { releases: [] });
    asked.length = 0;

    const { problems, checks } = await sample(15);
    expect(asked).toEqual([]);
    expect(checks["ppn site:https://ppn.example.com/"]).toMatchObject({ failure: null, lastHealthyAt: "2026-12-21T17:55:00.000Z" });
    expect(problems[0]).toMatchObject({ endedAt: "2026-12-21T18:15:00.000Z", endedReason: "watch-removed" });
    expect(api.listCards({ open: true })).toEqual([]);
    expect(api.listCards().find((card) => card.id === outage.id)?.answer?.note).toBe("This product watch was removed.");

    api.updateSettings("ppn", { releases });
    for (const minute of [20, 25]) await sample(minute);
    expect(api.listCards({ open: true })).toEqual([]);
    await sample(30);
    expect(api.listCards({ open: true })).toEqual([expect.objectContaining({ kind: "product-outage", outageSince: "2026-12-21T18:20:00.000Z" })]);
  });

  describe("during a protected focus", () => {
    const focused = () => {
      const h = healthFixture();
      h.api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
        { code: "MO-1", project: "midi", kind: "you", title: "Protected step" }
      ] });
      const pings: string[] = [];
      const notify = (batch: Parameters<typeof digestPing>[0], cards: Parameters<typeof digestPing>[1]) => { pings.push(digestPing(batch, cards).message); };
      const poll = (quiet = false) => h.api.pollWorkers({
        launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null }, provider: "test", notify, quietNow: () => quiet
      });
      const begin = () => h.api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 }).period.since;
      return { ...h, pings, notify, poll, begin };
    };
    const down = { status: 503, body: "" };

    it.each(["the worker watch", "the outage notifier"])("interrupts once for a new outage through %s, and shows it until recovery", async (through) => {
      const { api, store, sample, pings, notify, poll, begin } = focused();
      await sample(0);
      begin();
      store.site = down;
      for (const minute of [5, 10, 15]) await sample(minute);
      const [outage] = api.listCards({ open: true });
      expect(api.protectedFocus()?.alert).toMatchObject({ cardId: outage.id, dueAt: null, why: "Customers are being harmed now.", waitingCost: `${outage.links[0]} · ${outage.body}` });
      const send = through === "the worker watch" ? () => poll() : () => notifyProductOutages({ store: api.store, notify }, new Date("2026-12-21T18:15:00Z"));
      await send();
      await send();
      expect(pings).toEqual([expect.stringMatching(/^PPN website is having a problem · Now\. Customers are being harmed now\./)]);
      store.site = page("a1");
      await sample(20);
      expect(api.protectedFocus()?.alert).toBeNull();
    });

    it("keeps a known outage in view without a second ping, shows a newer one beside it, and waits out a quiet night", async () => {
      const { api, store, sample, pings, poll, begin } = focused();
      store.site = down;
      for (const minute of [0, 5, 10]) await sample(minute);
      await poll();
      expect(pings).toHaveLength(1);
      const [known] = api.listCards({ open: true });
      await sample(15);
      const since = begin();
      await poll();
      expect(pings).toHaveLength(1);
      expect(api.protectedFocus()?.alert?.cardId).toBe(known.id);
      store.app = null;
      for (const minute of [20, 25, 30]) await sample(minute);
      const newer = api.listCards({ open: true }).find((card) => card.id !== known.id)!;
      expect(api.protectedFocus()).toMatchObject({ alert: { cardId: known.id }, more: [{ cardId: newer.id }] });
      await poll(true);
      expect(pings).toHaveLength(1);
      await poll();
      expect(pings).toHaveLength(2);
      const recap = api.endFocus(since);
      expect(recap.unanswered?.map(({ cardId }) => cardId).sort()).toEqual([known.id, newer.id].sort());
      expect(recap.held).toEqual([]);
    });

    it.each(["the worker watch", "the outage notifier"])("lets only an outage through a met daily goal, with and without a focus, through %s", async (through) => {
      for (const focus of [true, false]) {
        const { api, store, sample, pings, notify, poll, begin } = focused();
        await sample(0);
        if (focus) begin();
        const { day } = api.dailyGoal();
        api.changeDailyGoal({ day, action: "set", title: "Finish the draft" });
        api.changeDailyGoal({ day, action: "meet" });
        const other = api.store.updateCards((file) => raiseCard(file, {
          project: "midi", taskId: null, kind: "needs-you", title: "Choose the wording", questionKey: "wording", body: "", links: [],
          options: ["Short", "Long"].map((label) => ({ id: label, label, consequence: "" })), recommended: null
        }, new Date("2026-12-21T18:01:00Z"))).card;
        store.site = down;
        for (const minute of [5, 10, 15]) await sample(minute);
        const send = (quiet = false) => through === "the worker watch" ? poll(quiet) : notifyProductOutages({ store: api.store, notify, quietNow: () => quiet }, new Date("2026-12-21T18:15:00Z"));
        await send(true);
        expect(pings).toEqual([]);
        await send();
        await send();
        expect(pings).toEqual([expect.stringMatching(/^PPN website is having a problem/)]);
        expect(api.listCards().find(({ id }) => id === other.id)?.batchId).toBeNull();
      }
    });

    it("pings for two outages together in one check, each naming what is down", async () => {
      const { api, store, sample, pings, notify, begin } = focused();
      await sample(0);
      begin();
      store.site = down;
      store.app = null;
      for (const minute of [5, 10, 15]) await sample(minute);
      const send = () => notifyProductOutages({ store: api.store, notify }, new Date("2026-12-21T18:15:00Z"));
      // A send that never settles leaves the other outage unclaimed, for the next check.
      void notifyProductOutages({ store: api.store, notify: (batch, cards) => { notify(batch, cards); return new Promise(() => {}); } }, new Date("2026-12-21T18:15:00Z"));
      expect(api.listCards({ open: true }).filter((card) => card.batchId === null)).toHaveLength(1);
      // Pings turned off just after a check starts stay off.
      let on = true;
      const before = pings.length;
      await notifyProductOutages({ store: api.store, notify, notifyOn: () => on && !(on = false) }, new Date("2026-12-21T18:15:00Z"));
      expect(pings).toHaveLength(before);
      await send();
      await send();
      expect(pings).toHaveLength(2);
      expect(pings.filter((ping) => /https:\/\//.test(ping))).toHaveLength(1);
      expect(pings.filter((ping) => /App ID: /.test(ping))).toHaveLength(1);
    });
  });

  it("closes an orphaned outage card with a missing-record receipt", async () => {
    const { api, store, sample, state } = healthFixture();
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    const [outage] = api.listCards({ open: true });
    rmSync(path.join(state, "product-health.json"));
    await sample(15);
    expect(api.listCards({ open: true })).toEqual([]);
    expect(api.listCards().find((card) => card.id === outage.id)?.answer?.note).toBe("The health record for this outage is missing.");
  });

  it("keeps other cards visible in the same digest as an outage", async () => {
    const { api, store, sample } = healthFixture();
    store.site = { status: 503, body: "" };
    for (const minute of [0, 5, 10]) await sample(minute);
    const [outage] = api.listCards({ open: true });
    const { batch, cards } = api.store.updateCards((file) => {
      raiseCard(file, {
        kind: "needs-you", project: "midi", taskId: null, questionKey: "alias", title: "Choose an alias", body: "Which alias?",
        options: [{ id: "a", label: "A", consequence: "Use A" }, { id: "b", label: "B", consequence: "Use B" }]
      });
      raiseCard(file, { kind: "failed", project: "trek", taskId: null, questionKey: "failed", title: "Export failed", body: "Export stopped." });
      return { batch: batchPending(file)!, cards: file.cards };
    });
    const ping = digestPing(batch, cards, "https://operator.example.test");
    expect(ping).toMatchObject({ kind: "attention", link: `https://operator.example.test/#/focus/card/${outage.id}` });
    expect(ping.message).toContain(outage.title);
    expect(ping.message).toContain("Plus 2 other cards.");
    expect(ping.message.length).toBeLessThanOrEqual(140);
  });

  it("uses the configured digest routes and sends one attention ping per outage across polls", async () => {
    const { api, state, store, sample } = healthFixture();
    api.updateSettings("trek", { push: "quiet" });
    api.updateSettings("ppn", { push: ["ntfy"] });
    const config = api.store.readConfig();
    config.appUrl = "https://operator.example.test";
    config.push.ntfy = { ...config.push.ntfy, enabled: true, server: "https://ntfy.example.test", topic: "test-alerts" };
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response());
    const notify = loopDigestNotifier(config, { stateDir: state, workspace: null, fetchImpl, roomPush: (slug) => api.store.requireProject(slug).settings.push })!;
    const digest = { store: api.store, notify, quietNow: (date: Date) => quietNow(config, date) };
    store.site = { status: 503, body: "" };
    store.app = null;
    for (const minute of [0, 5, 10]) await sample(minute);
    expect(api.listCards({ open: true })).toHaveLength(2);
    await notifyProductOutages({ ...digest, notifyOn: () => false }, new Date(2026, 11, 21, 18));
    await notifyProductOutages(digest, new Date(2026, 11, 21, 23));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(api.listBatches()).toEqual([]);
    const morning = new Date(2026, 11, 22, 8);
    await Promise.all([notifyProductOutages(digest, morning), notifyProductOutages(digest, morning)]);
    await sample(15);
    await notifyProductOutages(digest, morning);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, request] = fetchImpl.mock.calls[0];
    const id = api.listCards({ project: "ppn", open: true })[0].id;
    expect(url).toBe("https://ntfy.example.test");
    expect(JSON.parse(String(request?.body))).toMatchObject({
      topic: "test-alerts", priority: 4, message: expect.stringContaining("PPN website"), click: `https://operator.example.test/#/focus/card/${id}`
    });
    expect(api.listBatches()).toHaveLength(1);

    store.site = page("a1");
    await sample(20);
    store.site = { status: 503, body: "" };
    for (const minute of [25, 30, 35]) await sample(minute);
    const newOutage = api.listCards({ project: "ppn", open: true })[0];
    expect(newOutage.id).not.toBe(id);
    await notifyProductOutages(digest, morning);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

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
    // The new app release gets one immediate health read. The site's baseline does not.
    expect(asked.sort()).toEqual(["com.example.trek", "com.example.trek", "https://ppn.example.com/"]);
  });
});

describe("a site with no version on the page", () => {
  // Every visit gets a new token, nonce, time and request id, as a real server's page does.
  let visit = 0;
  const served = (build: string, text = "Practice notes, done in minutes.") => () => {
    visit += 1;
    const id = `${visit}f${(visit * 7919).toString(16)}`;
    return {
      status: 200,
      body: [
        "<!doctype html><html><head>",
        `<meta name="csrf-token" content="tok-${id}">`,
        `<script nonce="n${id}">window.__CF$cv$params={r:'${id}',t:'MTcz${id}'};</script>`,
        `<script type="module" src="/assets/index-${build}.js"></script>`,
        `<link rel="stylesheet" href="/assets/index-${build}.css">`,
        "</head><body>",
        `<h1>${text}</h1>`,
        `<p>Rendered 2026-12-2${visit % 10}T10:${String(visit % 60).padStart(2, "0")}:00.000Z (${1766800000 + visit})</p>`,
        `<span id="request">${id}</span>`,
        `<script>window.__DATA__={"timestamp":${1766800000123 + visit},"requestId":"${id}"}</script>`,
        "</body></html>"
      ].join("\n")
    };
  };
  const noPattern = () => {
    const env = setUp();
    env.api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/" }] });
    env.store.site = served("a1b2c3");
    return env;
  };

  it("is accepted with no version pattern, and a page that differs only by tokens and times is the same page", async () => {
    expect(releaseWatchesProblem([{ kind: "site", url: "https://ppn.example.com/" }])).toBeNull();
    const page1 = served("a1b2c3")().body;
    const page2 = served("a1b2c3")().body;
    expect(page1).not.toBe(page2);
    expect(pageFingerprint([page1, page2]).version).toBe(pageFingerprint([served("a1b2c3")().body, served("a1b2c3")().body]).version);
    expect(pageFingerprint([page1, page2]).version).toMatch(/^page-[0-9a-f]{12}$/);
    expect(pageFingerprint([page1, page2]).version).not.toBe(pageFingerprint([served("d4e5f6")().body, served("d4e5f6")().body]).version);
  });

  it("never counts a noisy page: five checks of a page that only changes by a token or a time add nothing past its baseline", async () => {
    const { api, state, readers, at, asked } = noPattern();
    const first = site(await api.checkReleases(readers));
    expect(first).toMatchObject({ outcome: "baseline" });
    // A fingerprint the record doesn't have yet is read six times before it is believed; one it has, twice.
    expect(asked.filter((url) => url.startsWith("https://ppn")).length).toBe(6);
    for (let i = 0; i < 5; i++) {
      at(`2026-12-22T1${i}:00:00.000Z`);
      expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "same", version: first?.version });
    }
    expect(asked.filter((url) => url.startsWith("https://ppn")).length).toBe(6 + 5 * 2);
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn").map((entry) => entry.kind)).toEqual(["baseline"]);
    expect(readReleaseRecord(state).find((entry) => entry.project === "ppn")?.evidence.saw).toMatch(/parts compared over 6 reads, 1 that changed between reads left out/);
  });

  it("reads a page that is mostly different on every visit as unreadable, never as releases", async () => {
    const { api, state, store, readers } = noPattern();
    store.site = () => ({ status: 200, body: ["<main>", ...Array.from({ length: 6 }, () => `offer ${Math.random()}`), "</main>"].join("\n") });
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: expect.stringContaining("between reads in a row") });
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn")).toEqual([]);
  });

  it("records a real change once a second check shows it, dated by the first, and a rollback without counting it", async () => {
    const { api, state, store, readers, at } = noPattern();
    const baseline = site(await api.checkReleases(readers))!;
    store.site = served("d4e5f6", "Practice notes, done in seconds.");
    at("2026-12-22T10:00:00.000Z");
    const seen = site(await api.checkReleases(readers))!;
    expect(seen).toMatchObject({ outcome: "unconfirmed" });
    expect(seen.version).not.toBe(baseline.version);
    at("2026-12-22T10:30:00.000Z");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "release", version: seen.version });
    // Back to the old build: a rollback, not a release.
    store.site = served("a1b2c3");
    at("2026-12-22T11:00:00.000Z");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unconfirmed", version: baseline.version });
    at("2026-12-22T11:30:00.000Z");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "rollback", version: baseline.version });
    const ppnRecord = readReleaseRecord(state).filter((entry) => entry.project === "ppn");
    expect(ppnRecord.map((entry) => [entry.kind, entry.version, entry.previous])).toEqual([
      ["baseline", baseline.version, null], ["release", seen.version, baseline.version], ["rollback", baseline.version, seen.version]
    ]);
    expect(ppnRecord[1]).toMatchObject({ firstUsableAt: "2026-12-22T10:00:00.000Z", link: "https://ppn.example.com/", evidence: { read: "https://ppn.example.com/" } });
    const ppn = api.releases().projects.find((project) => project.slug === "ppn");
    expect(ppn?.tracked && ppn.releases.map((entry) => entry.version)).toEqual([seen.version]);
  });

  // A page that rotates variants: each read serves the next one in `order` (a random quote, an A/B test).
  const rotating = (order: string) => {
    let read = 0;
    return () => {
      const variant = order[read++ % order.length];
      return { status: 200, body: served("a1b2c3")().body.replace("<h1>", `<blockquote>Quote ${variant}</blockquote>\n<h1>`) };
    };
  };

  it("never counts a page's rotating variants as releases, even when one check sees only one variant and the next only another", async () => {
    const { api, state, store, readers, at } = noPattern();
    // The first check happens to see variant A on all six reads.
    store.site = rotating("A");
    const baseline = site(await api.checkReleases(readers))!;
    expect(baseline).toMatchObject({ outcome: "baseline" });
    // The next check sees only B on its first two reads; the fingerprint differs, so it reads on and sees A too.
    store.site = rotating("BBABAB");
    at("2026-12-22T10:00:00.000Z");
    const learned = site(await api.checkReleases(readers))!;
    expect(learned).toMatchObject({ outcome: "baseline", note: expect.stringContaining("left out from now on") });
    expect(learned.version).not.toBe(baseline.version);
    // From now on the quote is left out: only A, only B, or both, it is the same page.
    for (const [i, order] of ["BB", "AA", "AB", "BA", "B"].entries()) {
      store.site = rotating(order);
      at(`2026-12-22T1${i + 1}:00:00.000Z`);
      expect(site(await api.checkReleases(readers)), order).toMatchObject({ outcome: "same", version: learned.version });
    }
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn").map((entry) => entry.kind)).toEqual(["baseline", "baseline"]);
    // A real build after that still counts.
    store.site = () => ({ status: 200, body: rotating("AB")().body.replaceAll("a1b2c3", "d4e5f6") });
    at("2026-12-23T10:00:00.000Z");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unconfirmed" });
    at("2026-12-23T10:30:00.000Z");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "release" });
  });

  it("learns a variant seen on two reads or more from the first check, and never remembers a part seen on one read only", () => {
    const reads = ["ABAB", "AABB"].flatMap((order) => { const next = rotating(order); return [0, 1, 2, 3].map(() => next().body); });
    const found = pageFingerprint(reads.slice(0, 4));
    // Quote A and quote B: two parts learned; each read's request id appears once and is not remembered.
    expect(found.learned).toHaveLength(2);
    expect(found.shifted).toBe(false);
    const again = pageFingerprint(reads.slice(4), { varying: new Set(found.learned), stable: new Set(found.kept) });
    expect(again).toMatchObject({ version: found.version, learned: [], shifted: false });
  });

  it("starts a new baseline, never a release, when a site switches between a version pattern and comparing the page", async () => {
    const { api, state, store, readers, at } = setUp();
    store.site = { status: 200, body: served("a1b2c3")().body.replace("<head>", "<head>\n<meta name=\"build\" content=\"a1\">") };
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "baseline", version: "a1" });
    api.updateSettings("ppn", { releases: [siteWatch(api.getProject("ppn").settings.releases ?? [], "https://ppn.example.com/", false)] });
    at("2026-12-22T10:00:00.000Z");
    const switched = site(await api.checkReleases(readers))!;
    expect(switched).toMatchObject({ outcome: "baseline", version: expect.stringMatching(/^page-/) });
    expect(readReleaseRecord(state).filter((entry) => entry.project === "ppn").map((entry) => [entry.kind, entry.previous])).toEqual([["baseline", null], ["baseline", "a1"]]);
    expect(api.releases().projects.find((project) => project.slug === "ppn")).toMatchObject({ releases: [] });
  });

  it("adds nothing when the site can't be reached, answers an error, or fails on the second read", async () => {
    const { api, state, store, readers, at } = noPattern();
    await api.checkReleases(readers);
    const before = readFileSync(recordFile(state), "utf8");
    at("2026-12-22T10:00:00.000Z");
    store.site = new Error("https://ppn.example.com/ couldn't be reached (getaddrinfo ENOTFOUND).");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", version: null, note: expect.stringContaining("couldn't be reached") });
    store.site = () => ({ status: 503, body: "Service unavailable" });
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: "https://ppn.example.com/ answered 503." });
    let reads = 0;
    const good = served("a1b2c3");
    store.site = () => (++reads % 2 === 0 ? { status: 502, body: "" } : good());
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "unreadable", note: "https://ppn.example.com/ answered 502." });
    expect(readFileSync(recordFile(state), "utf8")).toBe(before);
    const ppn = api.releases().projects.find((project) => project.slug === "ppn");
    expect(ppn?.tracked && ppn.places[0].last).toMatchObject({ ok: false });
    // Once it answers again with the same build, nothing is new.
    store.site = served("a1b2c3");
    expect(site(await api.checkReleases(readers))).toMatchObject({ outcome: "same" });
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

  it("keeps a site's version pattern when the site is named again without one, and drops it only with --no-pattern", () => {
    const watched = [{ kind: "site" as const, url: "https://ppn.example.com/", version: "v(\\d+)" }];
    expect(siteWatch(watched, "https://ppn.example.com/", undefined)).toEqual(watched[0]);
    expect(siteWatch(watched, "https://ppn.example.com/", "build-(\\w+)")).toEqual({ kind: "site", url: "https://ppn.example.com/", version: "build-(\\w+)" });
    expect(siteWatch(watched, "https://ppn.example.com/", false)).toEqual({ kind: "site", url: "https://ppn.example.com/" });
    expect(siteWatch(watched, "https://other.example.com/", undefined)).toEqual({ kind: "site", url: "https://other.example.com/" });
  });

  it("is checked when a project's settings are saved", () => {
    const { api } = setUp();
    expect(() => api.updateSettings("midi", { releases: [{ kind: "site", url: "https://localhost/", version: "(x)" }] })).toThrow(/public name/);
    expect(api.getProject("midi").settings.releases).toBeUndefined();
  });
});
