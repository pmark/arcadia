import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { queueScheduled } from "../src/loop/recurring.js";
import { nextOccurrence, occurrence, readSchedule, SCHEDULE_QUESTION } from "../src/loop/recurringTime.js";
import { readAsks } from "../src/loop/permit.js";
import type { WorkerOutcome } from "../src/loop/types.js";

const zone = "America/Los_Angeles";
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-scheduled-"));
  dirs.push(dir);
  let now = new Date("2026-12-28T16:00:00Z");
  let outcome: WorkerOutcome | null = null;
  let canSpend = true;
  let quiet = false;
  const restart = (flag = "1") => new LoopApi(dir, { ARCADIA_LOOP: flag }, () => now);
  const api = restart();
  api.setEnabled(true);
  api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
  const start = vi.fn(async () => ({ id: "worker" }));
  const deps = {
    launcher: { name: "test worker", start, poll: async () => outcome }, provider: "claude",
    spendCheck: () => canSpend ? { ok: true as const } : { ok: false as const, reason: "Spend guard refused" },
    quietNow: () => quiet
  };
  return { api, dir, restart, deps, start, at: (iso: string) => { now = new Date(iso); }, result: (value: WorkerOutcome) => { outcome = value; }, spend: (value: boolean) => { canSpend = value; }, quiet: (value: boolean) => { quiet = value; } };
}

it("reads the operator's words back in the project time zone and saves nothing on ambiguity", () => {
  const { api, restart } = host();
  expect(api.captureSchedule("shop", "1", "How did that go?")).toBeNull();
  expect(api.captureSchedule("shop", "2", "Every Monday at 9, check the App Store listing")).toBe(SCHEDULE_QUESTION);
  expect(api.scheduledWork()).toEqual([]);
  const words = "Every Monday, check the App Store listing";
  expect(api.captureSchedule("shop", "3", words)).toContain("Monday, Dec 28, 2026, 9:00 AM PST (America/Los_Angeles)");
  expect(api.captureSchedule("shop", "4", "remind me Friday")).toContain("Friday, Jan 1, 2027, 9:00 AM PST");
  restart().captureSchedule("shop", "3", words);
  expect(restart().scheduledWork()).toHaveLength(2);
  expect(restart().store.requireProject("shop").schedules?.[0]?.words).toBe(words);
  expect(api.store.requireProject("shop").tasks).toEqual([]);
});

it("recognizes explicit cadences and still clarifies incomplete schedules", () => {
  const now = new Date("2026-12-28T16:00:00Z");
  for (const words of ["Daily, check builds", "Daily at 9 AM check builds", "Repeat every day, check builds"]) {
    expect(readSchedule(words, now, zone)).toMatchObject({ title: "check builds", time: { cadence: "daily", hour: 9 } });
  }
  for (const words of ["Weekly, check builds", "Every week, check builds", "Daily at 9, check builds", "Remind me to check builds"]) {
    expect(readSchedule(words, now, zone)).toEqual({ question: SCHEDULE_QUESTION });
  }
  expect(readSchedule("Weekly, check builds", now, zone, "Friday at 4 pm")).toMatchObject({
    title: "check builds", time: { cadence: "weekly", hour: 16 }
  });
  expect(readSchedule("Remind me to check builds", now, zone, "Friday at 4 pm")).toMatchObject({
    reminder: true, title: "check builds", time: { cadence: "once", hour: 16 }
  });
});

it("uses local wall time across both DST changes and chooses exactly one instant in a fold", () => {
  const now = new Date("2026-03-01T20:00Z");
  const read = readSchedule("Every Monday at 9 am, check the listing", now, zone);
  if (!read || !("time" in read)) throw new Error("Expected a weekly schedule");
  expect(read.nextAt).toBe("2026-03-02T17:00:00.000Z");
  expect(nextOccurrence(read.time, new Date(read.nextAt))).toBe("2026-03-09T16:00:00.000Z");
  expect(nextOccurrence(read.time, new Date("2026-10-31T19:00Z"))).toBe("2026-11-02T17:00:00.000Z");
  expect(occurrence("2026-03-08", { ...read.time, hour: 2, minute: 30 }).toISOString()).toBe("2026-03-08T10:30:00.000Z");
  expect(occurrence("2026-11-01", { ...read.time, hour: 1, minute: 30 }).toISOString()).toBe("2026-11-01T08:30:00.000Z");
});

it("coalesces sleep and reuses the unclaimed task and then the running worker after restart", async () => {
  const { api, restart, deps, start, at, result } = host();
  api.captureSchedule("shop", "1", "Every Monday, check the listing");
  api.registerProject({ slug: "studio", title: "Studio", repoPath: api.store.stateDir });
  api.captureSchedule("studio", "2", "Every Monday, check the site");
  at("2027-01-18T18:00Z");
  api.store.updateProject("shop", (project) => queueScheduled(project, new Date("2027-01-11T18:00Z")));
  await restart().pollWorkers(deps);
  expect(start).toHaveBeenCalledTimes(1);
  expect(restart().store.requireProject("shop").tasks).toHaveLength(1);
  expect(restart().scheduledWork()[0]?.nextAt).toBe("2027-01-25T17:00:00.000Z");
  at("2027-01-18T18:01Z");
  await Promise.all([restart().tick(deps), restart().pollWorkers(deps)]);
  expect(start).toHaveBeenCalledTimes(1);
  expect(restart().store.requireProject("studio").tasks).toEqual([]);
  api.stopSchedule("studio", api.scheduledWork().find((job) => job.project === "studio")!.id);
  result({ kind: "done", summary: "No change." });
  at("2027-01-18T18:02Z");
  await restart().pollWorkers(deps);
  expect(restart().scheduledWork()[0]?.last).toMatchObject({ status: "done", summary: "No change." });
  expect(api.store.readCards().cards).toEqual([]);
  await restart().pollWorkers(deps);
  expect(start).toHaveBeenCalledTimes(1);
  at("2027-01-25T18:00Z");
  await restart().pollWorkers(deps);
  expect(start).toHaveBeenCalledTimes(2);
  expect(restart().scheduledWork()[0]?.last).toMatchObject({ status: "done", summary: "No change." });
});

it("waits for the flag, loop switch, OFF, pause, cap, quiet night and spend check", async () => {
  const { api, restart, deps, start, at, spend, quiet } = host();
  api.captureSchedule("shop", "1", "Every day, check the listing");
  at("2026-12-28T18:00Z");
  await restart("0").pollWorkers(deps);
  api.setEnabled(false);
  await api.pollWorkers(deps);
  api.setEnabled(true);
  api.turnOff("test");
  await api.tick(deps);
  api.turnOn();
  api.store.updateProject("shop", (project) => { project.settings.paused = true; });
  await api.pollWorkers(deps);
  api.store.updateProject("shop", (project) => { project.settings.paused = false; project.startsByDay["2026-12-28"] = project.settings.maxStartsPerDay; });
  await api.tick(deps);
  api.store.updateProject("shop", (project) => { project.startsByDay = {}; });
  quiet(true);
  await api.pollWorkers(deps);
  quiet(false);
  spend(false);
  await api.pollWorkers(deps);
  expect(start).not.toHaveBeenCalled();
  spend(true);
  await api.tick(deps);
  expect(start).toHaveBeenCalledTimes(1);
  expect(api.store.requireProject("shop").startsByDay).toEqual({ "2026-12-28": 1 });
});

it("holds a reminder during focus or off duty, then records it once without a worker", async () => {
  const { api, restart, deps, start, at } = host();
  api.captureSchedule("shop", "1", "remind me Friday");
  at("2027-01-01T18:00Z");
  api.changeOffDuty({ returnAt: "2027-01-01T19:00:00Z", exceptions: [] });
  await api.pollWorkers(deps);
  expect(api.store.readCards().cards).toEqual([]);
  at("2027-01-01T19:10Z");
  const focus = api.beginFocus({ kind: "creative", title: "Quiet work", project: "shop", minutes: 25 });
  await api.pollWorkers(deps);
  expect(api.store.readCards().cards).toEqual([]);
  at("2027-01-01T19:40Z");
  api.endFocus(focus.period.since, focus.period.id);
  await restart().pollWorkers(deps);
  await restart().pollWorkers(deps);
  expect(start).not.toHaveBeenCalled();
  expect(api.store.readCards().cards.map((card) => card.title)).toEqual(["Reminder"]);
  expect(api.scheduledWork()[0]).toMatchObject({ nextAt: null, last: { status: "done" } });
});

it("asks individually for deploy, publish, spending, deletion and messages on every occurrence", async () => {
  const { api, dir, deps, at } = host();
  const asks = join(dir, "asks");
  mkdirSync(asks);
  const commands = ["wrangler deploy", "npm publish", "stripe charges create", "rm -rf old", "gh issue comment 10 --body hi"];
  api.captureSchedule("shop", "1", "Every day, check the listing");
  const launch = { ...deps, launcher: { ...deps.launcher, asksDir: () => asks, shellStartsInWorktree: () => true } };
  at("2026-12-28T18:00Z");
  await api.pollWorkers(launch);
  const record = (key: string, command: string) => writeFileSync(join(asks, `${key}.json`), JSON.stringify({ id: key, tool: "Bash", input: { command }, at: new Date().toISOString() }));
  commands.forEach((command, index) => record(`ask${index}`, command));
  await api.pollWorkers(launch);
  const first = api.store.readCards().cards.filter((card) => card.kind === "needs-you");
  expect(first).toHaveLength(commands.length);
  expect(first.every((card) => card.answer === null && !card.standingCandidate && !card.options.some((option) => option.id === "always"))).toBe(true);
  const permit = readAsks(asks).find((ask) => ask.input.command === commands[0]);
  const deploy = first.find((card) => card.id === permit?.cardId)!;
  api.answerCard(deploy.id, { optionId: "allow" });
  await api.pollWorkers(launch);
  expect(readAsks(asks).find((ask) => ask.input.command === commands[0])?.answer).toMatchObject({ behavior: "allow", by: "operator" });
  record("askagain", commands[0]);
  await api.pollWorkers(launch);
  expect(readAsks(asks).find((ask) => ask.id === "askagain")?.answer).toBeNull();
  expect(api.store.readCards().cards.filter((card) => card.kind === "needs-you")).toHaveLength(commands.length + 1);
});
