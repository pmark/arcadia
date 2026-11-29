import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectOvernightReport,
  lastCompletedNight,
  nightWindow,
  overnightEpisodeKey,
  overnightPingMessage,
  runOvernightTimerStep,
  silencePeriod,
  tallyNights,
  type NightSilenceFacts,
  type OvernightReportData
} from "../src/commands/productionOvernight.js";
import type { LivenessPingInput } from "../src/commands/productionLiveness.js";
import { runProductionLivenessTimerCommand } from "../src/commands/productionMomentum.js";
import { withDatabase } from "../src/db/connection.js";
import { classifyAuthorityPaths } from "../src/decisions/batchMerge.js";
import { NIGHT_SILENCE_HOURS_DEFAULT, nightSilencePage } from "../src/production/overnightVerify.js";
import { ensureWorkerMergeTable } from "../src/production/workerMerge.js";
import { queueOperatorPing } from "../src/ping/operatorPing.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function workspace(): string {
  const root = tempDir("arcadia-overnight-");
  initWorkspace(root);
  mkdirSync(path.join(root, ".arcadia"), { recursive: true });
  return root;
}

const HOUR = 3_600_000;
const RELEASE = "d5c60155b511b0360804190c1cdb67892408dfc2";
const REPO = "pmark/arcadia";
const url = (n: number) => `https://github.com/${REPO}/pull/${n}`;
const head = (n: number) => String(n).repeat(10).slice(0, 40).padEnd(40, "a");

/** The night of 2026-11-24 as GitHub recorded it: the four pin merges (06:34 to 07:38 UTC on 11-25, 10:34 to 11:38 PM Pacific). */
const NIGHT_MERGES: Record<number, string> = {
  3060: "2026-11-25T06:34:20Z",
  3061: "2026-11-25T06:50:43Z",
  3062: "2026-11-25T07:12:52Z",
  3063: "2026-11-25T07:38:51Z"
};

function insertReceipt(root: string, n: number, outcome: "merged" | "refused", recordedAt: string): void {
  withDatabase(root, (db) => {
    ensureWorkerMergeTable(db);
    db.prepare(`INSERT INTO production_worker_merges (request_id, session_id, action_key, pull_request_url, head, outcome, code, reason, boundaries_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)`)
      .run(`worker-merge-s${n}-${head(n)}`, `s${n}`, `arcadia/pin-${n}`, url(n), head(n), outcome, outcome === "refused" ? "checks_pending" : null, `${outcome} ${n}`, recordedAt);
  });
}

describe("Pacific nights", () => {
  it("names the night 9 PM to 8 AM Pacific, DST-correct, and the last night that has ended", () => {
    const night = nightWindow("2026-11-24");
    expect(new Date(night.start).toISOString()).toBe("2026-11-25T05:00:00.000Z");
    expect(new Date(night.end).toISOString()).toBe("2026-11-25T16:00:00.000Z");
    // The spring change (2026-03-08): the night starts in PST and ends in PDT.
    const spring = nightWindow("2026-03-07");
    expect(new Date(spring.start).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(new Date(spring.end).toISOString()).toBe("2026-03-08T15:00:00.000Z");
    expect(lastCompletedNight(Date.parse("2026-11-25T16:00:00Z"))).toBe("2026-11-24");
    expect(lastCompletedNight(Date.parse("2026-11-25T15:59:59Z"))).toBe("2026-11-23");
    expect(lastCompletedNight(Date.parse("2026-11-26T07:00:00Z"))).toBe("2026-11-24");
    expect(silencePeriod(Date.parse("2026-11-25T05:00:00Z"))).toBe("2026-11-24");
    expect(silencePeriod(Date.parse("2026-11-25T04:59:59Z"))).toBe("2026-11-23");
  });

  it("a week with two empty nights says two", () => {
    const at = (iso: string) => ({ at: Date.parse(iso) });
    const merges = [
      at("2026-11-19T06:00:00Z"), // night of 11-18
      at("2026-11-20T06:00:00Z"), // night of 11-19
      at("2026-11-21T12:00:00Z"), // night of 11-20
      // night of 11-21: none
      at("2026-11-23T08:00:00Z"), // midnight Pacific on 11-23 is the night of 11-22
      at("2026-11-24T06:00:00Z"), // night of 11-23
      at("2026-11-25T06:34:20Z"), // night of 11-24
      at("2026-11-25T20:00:00Z") // 12 PM Pacific on 11-25: daytime, no night
    ];
    const nights = tallyNights(merges, "2026-11-24");
    expect(nights.map((n) => n.night)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24"]);
    expect(nights.map((n) => n.workerMerges)).toEqual([1, 1, 1, 0, 1, 1, 1]);
    const twoEmpty = tallyNights(merges.filter((m) => m.at !== Date.parse("2026-11-23T08:00:00Z")), "2026-11-24");
    expect(twoEmpty.filter((n) => n.workerMerges === 0).map((n) => n.night)).toEqual(["2026-11-21", "2026-11-22"]);
  });
});

describe("overnight report for the night of 2026-11-24", () => {
  function fixture() {
    const root = workspace();
    for (const n of [3060, 3061, 3062, 3063]) insertReceipt(root, n, "merged", NIGHT_MERGES[n]);
    // An earlier night in the same week, so that night is not empty.
    insertReceipt(root, 3050, "merged", "2026-11-23T07:00:00Z");
    // A refusal is no merge.
    insertReceipt(root, 3064, "refused", "2026-11-25T08:00:00Z");
    const calls: string[][] = [];
    const run = (c: { args: string[] }) => {
      calls.push(c.args);
      if (c.args[1] === "list") {
        // GitHub lists #3219 merged too: worker-shaped branch name, merged by the same login, but no worker receipt.
        const listed = [...Object.entries(NIGHT_MERGES).map(([n, mergedAt]) => ({ number: Number(n), mergedAt })), { number: 3050, mergedAt: "2026-11-23T06:58:00Z" }, { number: 3219, mergedAt: "2026-11-25T07:00:00Z" }];
        return { status: 0, stderr: "", stdout: JSON.stringify(listed) };
      }
      const n = Number(/\/pull\/(\d+)$/.exec(c.args[2] ?? "")?.[1]);
      if (c.args.includes("headRefOid,statusCheckRollup,files")) {
        return { status: 0, stderr: "", stdout: JSON.stringify({ headRefOid: head(n), statusCheckRollup: [{ name: "ci", conclusion: "SUCCESS" }], files: [{ path: `tests/pin-${n}.test.ts` }] }) };
      }
      return { status: 0, stderr: "", stdout: JSON.stringify({ comments: [{ url: `${url(n)}#review`, body: `Independent review, head ${head(n).slice(0, 12)}\nLoosens a gate: no` }] }) };
    };
    return { root, calls, run };
  }

  it("lists the worker merges #3060 to #3063, each re-read from GitHub, and counts by receipt, never by branch name", async () => {
    const { root, calls, run } = fixture();
    const now = Date.parse("2026-11-25T16:05:00Z");
    const data = await collectOvernightReport(root, { night: "2026-11-24", release: RELEASE }, {
      now: () => now,
      runCommand: run,
      heartbeatAt: () => now - 3 * 60_000,
      loadClassifier: async (sha) => (sha === RELEASE ? classifyAuthorityPaths : null)
    });
    const lines = data.text.split("\n");
    expect(lines[0]).toBe("Heartbeat age: 3 min. Host death is detected only at 8 AM, by this report.");
    expect(data.merges.map((m) => m.number)).toEqual([3060, 3061, 3062, 3063]);
    expect(data.merges.every((m) => m.verdict === "verified")).toBe(true);
    for (const n of [3060, 3061, 3062, 3063]) {
      expect(data.text).toContain(`- #${n} VERIFIED head ${head(n).slice(0, 12)}, checks 1/1 green, classes none, merged ${NIGHT_MERGES[n]}`);
      // Re-read from GitHub: the head, checks and files, then the review marker.
      expect(calls).toContainEqual(["pr", "view", url(n), "--json", "headRefOid,statusCheckRollup,files"]);
      expect(calls).toContainEqual(["pr", "view", url(n), "--json", "comments"]);
    }
    expect(data.text).not.toContain("#3219");
    expect(calls.some((args) => args.includes(url(3219)))).toBe(false);
    expect(data.workerMerges).toBe(4);
    expect(data.text).toContain("Night of 2026-11-24 (9 PM to 8 AM Pacific): 4 worker merges.");
    // Of 11-18 to 11-24 only 11-22 (#3050) and 11-24 had a worker merge.
    expect(data.emptyNights).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-23"]);
    expect(data.text).toContain("Nights with no worker merge in the last 7: 5 (2026-11-18, 2026-11-19, 2026-11-20, 2026-11-21, 2026-11-23).");
    expect(data.text).toContain("Idle: not recorded");
    expect(data.text).toContain("Token burn: not recorded");
  });

  it("a moved head is a mismatch, and an unlisted receipt is never a pass", async () => {
    const { root, run } = fixture();
    const moved = (c: { command: string; args: string[]; cwd: string }) => {
      const result = run(c);
      if (c.args[1] === "list") return { ...result, stdout: JSON.stringify(Object.entries(NIGHT_MERGES).filter(([n]) => n !== "3062").map(([n, mergedAt]) => ({ number: Number(n), mergedAt }))) };
      if (c.args.includes(url(3061)) && c.args.includes("headRefOid,statusCheckRollup,files")) return { ...result, stdout: result.stdout.replace(head(3061), "f".repeat(40)) };
      return result;
    };
    const data = await collectOvernightReport(root, { night: "2026-11-24", release: RELEASE }, { now: () => Date.parse("2026-11-25T16:05:00Z"), runCommand: moved, heartbeatAt: () => null, loadClassifier: async () => classifyAuthorityPaths });
    const byNumber = new Map(data.merges.map((m) => [m.number, m]));
    expect(byNumber.get(3061)?.verdict).toBe("mismatch");
    expect(byNumber.get(3062)?.verdict).toBe("mismatch");
    expect(byNumber.get(3062)?.problems).toContain("GitHub does not list this pull request as merged; the time shown is the receipt's");
    expect(data.text.split("\n")[0]).toContain("Heartbeat age: unreadable.");
  });

  it("with no release to classify by, every merge is unverifiable", async () => {
    const { root, run } = fixture();
    const data = await collectOvernightReport(root, { night: "2026-11-24" }, { now: () => Date.parse("2026-11-25T16:05:00Z"), runCommand: run, heartbeatAt: () => null, workerRelease: () => null });
    expect(data.merges.map((m) => m.verdict)).toEqual(["unverifiable", "unverifiable", "unverifiable", "unverifiable"]);
    expect(data.text).toContain("Release pinned at first admission: none recorded");
  });
});

function report(night: string): OvernightReportData {
  return {
    night, window: { start: "", end: "" }, workerMerges: 4, emptyNights: ["2026-11-21", "2026-11-22"],
    nights: Array.from({ length: 7 }, (_, i) => ({ night: `n${i}`, workerMerges: i < 2 ? 0 : 1 })),
    merges: [3060, 3061, 3062, 3063].map((number) => ({ number, url: url(number), verdict: "verified" as const, problems: [] })),
    parks: 0, notes: [], text: "Heartbeat age: 3 min. Host death is detected only at 8 AM, by this report.\n"
  };
}

const OFF: NightSilenceFacts = { active: false, activeSince: null, lastMergeAt: null, lastParkAt: null };

describe("morning delivery", () => {
  it("queues one report per morning through the ping outbox, and a second run that morning sends nothing", async () => {
    const root = tempDir("arcadia-overnight-state-");
    const sent: LivenessPingInput[] = [];
    const built: string[] = [];
    const deps = {
      readSilenceFacts: () => OFF,
      buildReport: async (_w: string, night: string) => { built.push(night); return report(night); },
      queuePing: (input: LivenessPingInput) => { sent.push(input); return { id: `ping-${sent.length}` }; }
    };
    const at = (iso: string) => ({ ...deps, now: () => Date.parse(iso) });
    // 7:59 AM Pacific on 11-25: the night of 11-24 has not ended; the night of 11-23 is due once.
    await runOvernightTimerStep({ workspace: root }, at("2026-11-25T15:59:00Z"));
    expect(built).toEqual(["2026-11-23"]);
    // 8:00 and 8:01 AM: the night of 11-24, once.
    const first = await runOvernightTimerStep({ workspace: root }, at("2026-11-25T16:00:00Z"));
    const second = await runOvernightTimerStep({ workspace: root }, at("2026-11-25T16:01:00Z"));
    const later = await runOvernightTimerStep({ workspace: root }, at("2026-11-26T02:00:00Z"));
    expect(built).toEqual(["2026-11-23", "2026-11-24"]);
    expect(sent.map((p) => p.episodeKey)).toEqual([overnightEpisodeKey("2026-11-23"), overnightEpisodeKey("2026-11-24")]);
    expect(first.morning).toMatchObject({ night: "2026-11-24", outcome: "queued", pingId: "ping-2" });
    expect(second.morning).toMatchObject({ night: "2026-11-24", outcome: "already_sent", message: null });
    expect(later.morning.outcome).toBe("already_sent");
    expect(sent[1]).toMatchObject({ kind: "fyi", agent: "Overnight report", link: "http://127.0.0.1:3020/production" });
    expect(sent[1]?.message).toContain(overnightEpisodeKey("2026-11-24"));
    expect(sent[1]?.message).toContain("4 worker merges (4 verified, 0 mismatch, 0 unverifiable), 0 parks.");
    expect(sent[1]?.message).toContain("Nights with no worker merge in the last 7: 2.");
    expect(sent[1]?.message).toContain("Full report: arcadia production overnight-report --night 2026-11-24");
    // The next morning is a new report.
    await runOvernightTimerStep({ workspace: root }, at("2026-11-26T16:00:00Z"));
    expect(sent.map((p) => p.episodeKey)).toEqual([overnightEpisodeKey("2026-11-23"), overnightEpisodeKey("2026-11-24"), overnightEpisodeKey("2026-11-25")]);
  });

  it("a queue failure leaves the night undelivered so the next run retries", async () => {
    const root = tempDir("arcadia-overnight-state-");
    let fail = true;
    const sent: string[] = [];
    const deps = {
      now: () => Date.parse("2026-11-25T16:00:00Z"),
      readSilenceFacts: () => OFF,
      buildReport: async (_w: string, night: string) => report(night),
      queuePing: (input: LivenessPingInput) => { if (fail) throw new Error("outbox locked"); sent.push(input.message); return { id: "p" }; }
    };
    const failed = await runOvernightTimerStep({ workspace: root }, deps);
    expect(failed.errors[0]).toContain("was not queued and will be retried: outbox locked");
    fail = false;
    await runOvernightTimerStep({ workspace: root }, deps);
    await runOvernightTimerStep({ workspace: root }, deps);
    expect(sent).toHaveLength(1);
  });

  it("the outbox itself refuses a second report for the same night when the state file is lost", async () => {
    const root = workspace();
    const queuePing = (input: LivenessPingInput) => {
      const queued = withDatabase(root, (db) => queueOperatorPing(db, input));
      return { id: queued.ping.id, deduplicated: queued.deduplicated };
    };
    const deps = { now: () => Date.parse("2026-11-25T16:00:00Z"), readSilenceFacts: () => OFF, buildReport: async (_w: string, night: string) => report(night), queuePing };
    const first = await runOvernightTimerStep({ workspace: root }, deps);
    rmSync(path.join(root, ".arcadia", "overnight-report.json"));
    const again = await runOvernightTimerStep({ workspace: root }, { ...deps, now: () => Date.parse("2026-11-25T17:00:00Z") });
    expect(first.morning.outcome).toBe("queued");
    expect(again.morning).toMatchObject({ outcome: "already_sent", pingId: first.morning.pingId, message: null });
    const rows = withDatabase(root, (db) => db.prepare("SELECT COUNT(*) AS n FROM operator_pings WHERE agent = 'Overnight report'").get() as { n: number });
    expect(rows.n).toBe(1);
  });

  it("the summary fits the outbox", () => {
    const message = overnightPingMessage(report("2026-11-24"));
    expect(message.length).toBeLessThanOrEqual(500);
  });
});

describe("night-silence page on the liveness timer", () => {
  const activeSince = Date.parse("2026-11-25T05:30:00Z"); // 9:30 PM Pacific, night of 11-24
  function silenceDeps(facts: () => NightSilenceFacts, sent: LivenessPingInput[]) {
    return {
      readSilenceFacts: facts,
      // The morning step is already done for the nights this test spans.
      buildReport: async (_w: string, night: string) => report(night),
      queuePing: (input: LivenessPingInput) => { sent.push(input); return { id: `ping-${sent.length}` }; }
    };
  }

  it("pages exactly once after N hours Active with no merge and no park, and never before", async () => {
    const root = tempDir("arcadia-overnight-silence-");
    mkdirSync(path.join(root, ".arcadia"), { recursive: true });
    writeFileSync(path.join(root, ".arcadia", "overnight-report.json"), JSON.stringify({ schema: "arcadia-overnight-report-v1", deliveredNight: "2026-11-24", silence: null }));
    const sent: LivenessPingInput[] = [];
    const deps = silenceDeps(() => ({ active: true, activeSince, lastMergeAt: null, lastParkAt: null }), sent);
    const N = NIGHT_SILENCE_HOURS_DEFAULT;
    const runAt = (ms: number) => runOvernightTimerStep({ workspace: root }, { ...deps, now: () => activeSince + ms });
    for (const ms of [0, HOUR, 2 * HOUR, N * HOUR - 60_000]) {
      const run = await runAt(ms);
      expect(run.silence.outcome).toBe("quiet");
    }
    expect(sent).toEqual([]);
    const paged = await runAt(N * HOUR);
    expect(paged.silence.outcome).toBe("paged");
    for (const ms of [N * HOUR + 60_000, 5 * HOUR, 8 * HOUR]) expect((await runAt(ms)).silence.outcome).toBe("quiet");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "attention", agent: "Night silence", episodeKey: "Night of 2026-11-24." });
    expect(sent[0]?.message).toBe(`${nightSilencePage(N)} Night of 2026-11-24.`);
    const saved = JSON.parse(readFileSync(path.join(root, ".arcadia", "overnight-report.json"), "utf8")) as { silence: { pagedAt: number } };
    expect(saved.silence.pagedAt).toBe(activeSince + N * HOUR);
  });

  it("a merge or park restarts the clock, and production Off never pages", async () => {
    const root = tempDir("arcadia-overnight-silence-");
    mkdirSync(path.join(root, ".arcadia"), { recursive: true });
    writeFileSync(path.join(root, ".arcadia", "overnight-report.json"), JSON.stringify({ schema: "arcadia-overnight-report-v1", deliveredNight: "2026-11-24", silence: null }));
    const sent: LivenessPingInput[] = [];
    let facts: NightSilenceFacts = { active: true, activeSince, lastMergeAt: activeSince + 2 * HOUR, lastParkAt: null };
    const deps = silenceDeps(() => facts, sent);
    const runAt = (ms: number) => runOvernightTimerStep({ workspace: root }, { ...deps, now: () => activeSince + ms });
    expect((await runAt(4 * HOUR)).silence.outcome).toBe("quiet");
    facts = { ...facts, lastParkAt: activeSince + 4.5 * HOUR };
    expect((await runAt(5 * HOUR)).silence.outcome).toBe("quiet");
    expect((await runAt(7.5 * HOUR)).silence.outcome).toBe("paged");
    facts = OFF;
    expect((await runAt(12 * HOUR)).silence.outcome).toBe("inactive");
    expect(sent).toHaveLength(1);
  });
});

describe("wired into production liveness-check", () => {
  it("the timer runs decideNightSilence and the morning report, and their pages reach its log", async () => {
    const root = workspace();
    const sent: LivenessPingInput[] = [];
    const activeSince = Date.parse("2026-11-25T05:30:00Z");
    const now = activeSince + NIGHT_SILENCE_HOURS_DEFAULT * HOUR;
    const response = await runProductionLivenessTimerCommand(
      { workspace: root },
      {
        liveness: { readProductionActive: () => false, now: () => now },
        momentum: { readRow: async () => { throw new Error("not under test"); } },
        budget: { sources: { claudeProjectsDir: null, codexHome: null, claudeStatusLinePath: null } },
        overnight: {
          readSilenceFacts: () => ({ active: true, activeSince, lastMergeAt: null, lastParkAt: null }),
          buildReport: async (_w: string, night: string) => report(night),
          queuePing: (input: LivenessPingInput) => { sent.push(input); return { id: `ping-${sent.length}` }; }
        }
      }
    ).catch((error: Error) => error);
    // The momentum failure makes the run exit non-zero, but both overnight steps ran and their lines are in the log.
    expect(response).toBeInstanceOf(Error);
    expect(sent.map((p) => p.agent)).toEqual(["Overnight report", "Night silence"]);
    expect((response as Error).message).toContain(`queued ping ping-2: ${nightSilencePage(NIGHT_SILENCE_HOURS_DEFAULT)} Night of 2026-11-24.`);
    expect((response as Error).message).toContain(`queued ping ping-1: ${overnightEpisodeKey("2026-11-23")}`);
  });
});
