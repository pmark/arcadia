/**
 * The Operator's releases view: this week's releases by product with a link
 * to each and the four weeks before (releases.ts releaseWeeks), and finished
 * work not yet with customers with who it waits on and since when
 * (finishedWaiting.ts).
 */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import type { BoardFile, BoardStep } from "../src/loop/board.js";
import { finishedWaiting } from "../src/loop/finishedWaiting.js";
import { recordFile, releaseLink, releaseWeeks, type ReleaseEntry } from "../src/loop/releases.js";
import type { LoopProject, LoopTask } from "../src/loop/types.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const entry = (over: Partial<ReleaseEntry>): ReleaseEntry => ({
  kind: "release", project: "trek", product: "TREK", channel: "app-store:com.example.trek", version: "1.0", previous: null, changes: null,
  firstUsableAt: "2026-12-21T08:00:00Z", recordedAt: "2026-12-21T09:00:00Z",
  evidence: { read: "https://itunes.apple.com/lookup?bundleId=com.example.trek&country=us", at: "2026-12-21T09:00:00Z", saw: "version 1.0 (https://apps.apple.com/app/id1)" },
  ...over
});

function setUp(now = "2026-12-27T20:00:00.000Z") {
  const base = mkdtempSync(path.join(tmpdir(), "arcadia-release-weeks-"));
  dirs.push(base);
  const state = path.join(base, "state");
  const api = new LoopApi(state, {}, () => new Date(now));
  for (const slug of ["trek", "ppn", "midi"]) {
    const repo = path.join(base, slug);
    mkdirSync(repo);
    api.registerProject({ slug, title: slug.toUpperCase(), repoPath: repo });
  }
  api.updateSettings("trek", { releases: [{ kind: "app-store", bundleId: "com.example.trek" }] });
  api.updateSettings("ppn", { releases: [{ kind: "site", url: "https://ppn.example.com/", version: "build=(\\w+)" }] });
  const write = (...entries: ReleaseEntry[]) => {
    mkdirSync(state, { recursive: true });
    appendFileSync(recordFile(state), entries.map((line) => `${JSON.stringify(line)}\n`).join(""));
  };
  return { api, state, write };
}

describe("this week's releases and the four weeks before", () => {
  it("lists each week's releases by product with a link to each, weeks in the operator's days, untracked products apart", () => {
    const { api, write } = setUp();
    write(
      entry({ version: "1.2", firstUsableAt: "2026-12-26T18:00:00Z", changes: "Faster maps.", link: "https://apps.apple.com/app/id1" }),
      // Dec 21, 12:30 AM Pacific is Dec 21 08:30 UTC: this week (Dec 21–27 Pacific).
      entry({ project: "ppn", product: "PPN", channel: "site:https://ppn.example.com/", version: "b9", firstUsableAt: "2026-12-21T08:30:00Z" }),
      // Dec 20, 11:30 PM Pacific, though Dec 21 in UTC: the week before.
      entry({ version: "1.1", firstUsableAt: "2026-12-21T07:30:00Z" }),
      entry({ version: "1.0", firstUsableAt: "2026-11-23T18:00:00Z" }),
      // Older than five weeks: not shown.
      entry({ version: "0.9", firstUsableAt: "2026-10-01T18:00:00Z" }),
      // Never counted.
      entry({ kind: "baseline", project: "ppn", channel: "site:https://ppn.example.com/", version: "a1", firstUsableAt: null }),
      entry({ kind: "rollback", version: "1.1", firstUsableAt: null, recordedAt: "2026-12-27T01:00:00Z" })
    );
    const view = api.releaseWeeks();
    expect(view.timeZone).toBe("America/Los_Angeles");
    expect(view.weeks.map((week) => [week.from, week.to, week.count])).toEqual([
      ["2026-12-21", "2026-12-27", 2], ["2026-12-14", "2026-12-20", 1], ["2026-12-07", "2026-12-13", 0], ["2026-11-30", "2026-12-06", 0], ["2026-11-23", "2026-11-29", 1]
    ]);
    const [thisWeek] = view.weeks;
    expect(thisWeek.products).toEqual([
      { slug: "ppn", title: "PPN", releases: [{ version: "b9", channel: "site:https://ppn.example.com/", link: "https://ppn.example.com/", firstUsableAt: "2026-12-21T08:30:00Z", changes: null }], unknown: [] },
      { slug: "trek", title: "TREK", releases: [{ version: "1.2", channel: "app-store:com.example.trek", link: "https://apps.apple.com/app/id1", firstUsableAt: "2026-12-26T18:00:00Z", changes: "Faster maps." }], unknown: [] }
    ]);
    // A product with none in a week is still listed, with none: that is a fact. One that isn't tracked never is.
    expect(view.weeks[2].products.map((product) => [product.slug, product.releases.length])).toEqual([["ppn", 0], ["trek", 0]]);
    expect(view.notTracked).toEqual([{ slug: "midi", title: "MIDI" }]);
    // Nothing read yet: each tracked product may be missing some.
    expect(view.unread.map((product) => product.slug)).toEqual(["ppn", "trek"]);
  });

  it("states facts only: no streak, score, target or comparison in what it returns", () => {
    const { api, write } = setUp();
    write(entry({ firstUsableAt: "2026-12-26T18:00:00Z" }));
    const keys = JSON.stringify(api.releaseWeeks()).match(/"(\w+)":/g)?.map((key) => key.slice(1, -2)) ?? [];
    expect(keys.filter((key) => /streak|score|target|goal|change|trend|remind|best|rank/i.test(key) && key !== "changes")).toEqual([]);
  });

  it("links each release where a customer finds it, including lines written before links were kept", () => {
    expect(releaseLink(entry({ link: "https://apps.apple.com/app/id9" }))).toBe("https://apps.apple.com/app/id9");
    expect(releaseLink(entry({}))).toBe("https://apps.apple.com/app/id1");
    expect(releaseLink(entry({ evidence: { read: "https://itunes.apple.com/lookup?bundleId=x.y", at: "", saw: "version 1.0" } }))).toBe("https://itunes.apple.com/lookup?bundleId=x.y");
    expect(releaseLink(entry({ channel: "site:https://ppn.example.com/" }))).toBe("https://ppn.example.com/");
  });

  it("reads the same record the room display or a future theme would, without the network", () => {
    const { state, write } = setUp();
    write(entry({ firstUsableAt: "2026-12-26T18:00:00Z" }));
    const view = releaseWeeks(state, [{ slug: "trek", title: "TREK", releases: [{ kind: "app-store", bundleId: "com.example.trek" }] }], new Date("2026-12-27T20:00:00Z"), "America/Los_Angeles");
    expect(view.weeks[0].count).toBe(1);
  });
});

// ---- finished work not yet with customers ----

const task = (over: Partial<LoopTask>): LoopTask => ({
  id: "task_a", planId: "plan_1", title: "Faster maps", acceptance: ["x"], persona: "ellis", status: "done", dependsOn: [], order: 0,
  attempts: [{ id: "att_1", startedAt: "2026-12-20T17:00:00Z", endedAt: "2026-12-20T18:00:00Z", outcome: "done" }], openCardId: null,
  createdAt: "2026-12-20T16:00:00Z", mergedAt: "2026-12-20T19:00:00Z", ...over
} as unknown as LoopTask);

const project = (slug: string, tasks: LoopTask[]): LoopProject => ({ slug, title: slug.toUpperCase(), tasks } as unknown as LoopProject);

const deployStep = (over: Partial<BoardStep> = {}): BoardStep => ({
  code: "DEPLOY-A", project: "trek", group: "Deploys waiting", kind: "agent", title: "Deploy: Faster maps", detail: "", taskId: null,
  deploys: [{ taskId: "task_a", title: "Faster maps", ship: "wrangler deploy --env production", prs: ["https://github.com/o/trek/pull/7"] }],
  ...over
});

const board = (...steps: BoardStep[]): BoardFile => ({ schema: 1, title: "Focus Board", asOf: null, projects: [{ slug: "trek", title: "TREK", goal: "", stand: [] }], steps, updatedAt: "" } as unknown as BoardFile);

const waiting = (steps: BoardStep[], tasks: LoopTask[], record: ReleaseEntry[] = [], watched = ["trek"]) =>
  finishedWaiting({ board: board(...steps), projects: new Map([["trek", project("trek", tasks)]]), record, appWatched: new Set(watched) });

describe("finished work not yet with customers", () => {
  it("lists a merged change whose deploy nobody launched as waiting on the operator since its merge", () => {
    expect(waiting([deployStep()], [task({})])).toEqual([{
      project: "trek", product: "TREK", title: "Faster maps", waitsOn: "operator", why: "Its deploy hasn't been launched.",
      since: "2026-12-20T19:00:00Z", step: "DEPLOY-A", link: "https://github.com/o/trek/pull/7"
    }]);
  });

  it("says who moves next from the deploy's own state: Arcadia while it runs or is queued, the operator on a card or a failure that is his", () => {
    const run = (status: LoopTask["status"], extra: Partial<LoopTask> = {}) =>
      waiting([deployStep({ taskId: "task_d" })], [task({}), task({ id: "task_d", status, mergedAt: null, ...extra })])[0];
    expect(run("running")).toMatchObject({ waitsOn: "arcadia", why: "Deploying now." });
    expect(run("ready")).toMatchObject({ waitsOn: "arcadia" });
    expect(run("needs-you")).toMatchObject({ waitsOn: "operator", why: "Its deploy is asking you on a card." });
    expect(run("failed")).toMatchObject({ waitsOn: "operator" });
    expect(run("failed", { attempts: [{ id: "att_2", startedAt: "", endedAt: "", outcome: "failed", recovering: true }] as unknown as LoopTask["attempts"] })).toMatchObject({ waitsOn: "arcadia" });
  });

  it("lists a deploy parked for someone's reply as waiting on someone outside", () => {
    const step = deployStep({ parked: { at: "2026-12-21T00:00:00Z", by: "operator", wake: { kind: "someday" }, waitingOn: { who: "the host's admin", part: 0 } } });
    expect(waiting([step], [task({})])[0]).toMatchObject({ waitsOn: "outside", why: "Waiting for the host's admin's reply." });
  });

  it("leaves out a change that hasn't merged, a let-go step and a finished deploy", () => {
    expect(waiting([deployStep()], [task({ pendingMerges: ["https://github.com/o/trek/pull/7"] })])).toEqual([]);
    expect(waiting([deployStep({ letGo: { at: "2026-12-22T00:00:00Z" } })], [task({})])).toEqual([]);
    expect(waiting([deployStep({ doneAt: "2026-12-22T00:00:00Z", doneBy: "deployed" })], [task({})])).toEqual([]);
  });

  it("lists an app sent to the App Store as waiting on someone outside (Apple) until the record has a release from it", () => {
    const sent = deployStep({
      taskId: "task_d", doneAt: "2026-12-22T00:00:00Z", doneBy: "deployed",
      deploys: [{ taskId: "task_a", title: "Version 1.3", ship: "fastlane deliver to the App Store for review", prs: [] }]
    });
    const deploy = task({ id: "task_d", attempts: [{ id: "att_9", startedAt: "2026-12-21T20:00:00Z", endedAt: "2026-12-21T21:00:00Z", outcome: "done" }] as unknown as LoopTask["attempts"] });
    expect(waiting([sent], [task({}), deploy])).toEqual([expect.objectContaining({ waitsOn: "outside", since: "2026-12-21T21:00:00Z", title: "Version 1.3", why: expect.stringContaining("in review") })]);
    // An older release doesn't settle it; one usable after it was sent does.
    expect(waiting([sent], [task({}), deploy], [entry({ firstUsableAt: "2026-12-01T00:00:00Z" })])).toHaveLength(1);
    expect(waiting([sent], [task({}), deploy], [entry({ version: "1.3", firstUsableAt: "2026-12-23T00:00:00Z" })])).toEqual([]);
    // A project whose app isn't watched can't say, so it says nothing.
    expect(waiting([sent], [task({}), deploy], [], [])).toEqual([]);
  });

  it("reaches the Operator's view through the loop's API, oldest first", () => {
    const { api } = setUp();
    expect(api.releaseWeeks().waiting).toEqual([]);
  });
});
