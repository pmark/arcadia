/**
 * Task "Say when the operator will hear back" (views/hearBack.ts):
 * 1. After an answer, the screen says who has it, what happens next and when to expect news.
 * 2. The time comes from records (past run times for that kind of work); with nothing to go on it says so and never invents a time.
 * 3. If that time passes, the item says it is late and what Arcadia is doing about it.
 * The screen itself is proved in a11y/oneScreen.test.tsx.
 */
import { describe, expect, it } from "vitest";
import type { PersonaId, ProjectSummary, RecentTask } from "../contract/operator.ts";
import { clockWords, durationWords, hearBackAfterAnswer, hearBackWhileRunning, LATE_RUN_DOING, personaOf, roleOf, typicalRun } from "./hearBack.ts";
import { zenWords } from "./zen.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const ran = (id: string, persona: PersonaId, minutes: number, endedMinAgo = 60): RecentTask => ({
  id, title: id, persona, outcome: "done", startedAt: at(-endedMinAgo - minutes), endedAt: at(-endedMinAgo), summary: null, links: [], session: false
});
const project = (recentTasks: RecentTask[], extra: Partial<ProjectSummary> = {}) => ({ recentTasks, activeTasks: [], paused: false, ...extra }) as Pick<ProjectSummary, "recentTasks" | "activeTasks" | "paused">;
const UTC = "UTC";

describe("2. the time comes from records", () => {
  it("is the middle of the same crew member's recent runs in that project, and only theirs", () => {
    const p = project([ran("a", "ellis", 20), ran("b", "ellis", 40), ran("c", "ellis", 30), ran("d", "quinn", 300)]);
    expect(typicalRun(p, "ellis")).toEqual({ ms: 30 * 60_000, runs: 3 });
    expect(typicalRun(project([ran("a", "ellis", 20), ran("b", "ellis", 40)]), "ellis")).toEqual({ ms: 30 * 60_000, runs: 2 });
    // Runs without both times, or of nobody named, give nothing.
    expect(typicalRun(project([{ ...ran("a", "ellis", 20), startedAt: "" }]), "ellis")).toBeNull();
    expect(typicalRun(p, null)).toBeNull();
    expect(typicalRun(null, "ellis")).toBeNull();
  });

  it("gives a time only from those runs, saying what it is based on", () => {
    const p = project([ran("a", "ellis", 25)], { activeTasks: [{ id: "t1", title: "x", persona: "ellis", state: "stuck", pending: [] }] });
    const hear = hearBackAfterAnswer({ taskId: "t1", questionKey: "task:t1" }, "x", p, NOW, NOW, UTC)!;
    expect(hear).toEqual({ who: "The builder has it.", when: "Expect news around 12:25 PM: the builder's last run here took about 25 min.", by: at(25) });
  });

  it("says plainly when nothing has run to go on, and gives no time", () => {
    const p = project([ran("a", "quinn", 25)], { activeTasks: [{ id: "t1", title: "x", persona: "ellis", state: "stuck", pending: [] }] });
    const hear = hearBackAfterAnswer({ taskId: "t1", questionKey: "task:t1" }, "x", p, NOW, NOW, UTC)!;
    expect(hear.who).toBe("The builder has it.");
    expect(hear.when).toMatch(/^No time is known yet/);
    expect(hear.by).toBeUndefined();
    expect(hear.when).not.toMatch(/\d:\d\d/);
  });

  it("names no time for a start, a paused project, a hold or a skip", () => {
    const busy = project([ran("a", "ellis", 25)]);
    const cases = [
      hearBackAfterAnswer({ taskId: null, questionKey: "momentum:asked:p1" }, "start", busy, NOW, NOW),
      hearBackAfterAnswer({ taskId: "t1", questionKey: "task:t1" }, "retry", { ...busy, paused: true }, NOW, NOW),
      hearBackAfterAnswer({ taskId: null, questionKey: "momentum:asked:p1" }, "later", busy, NOW, NOW),
      hearBackAfterAnswer({ taskId: "t1", questionKey: "task:t1" }, "skip", busy, NOW, NOW)
    ];
    expect(cases.map((hear) => hear?.who)).toEqual(["Arcadia has it.", "Nobody has it while the project is paused.", "Nobody has it until you start it.", "Nobody has it now: it is set aside."]);
    for (const hear of cases) expect(hear?.by).toBeUndefined();
    // An acknowledgement hands nothing over.
    expect(hearBackAfterAnswer({ taskId: null, questionKey: "x" }, null, busy, NOW, NOW)).toBeNull();
  });

  it("finds who is on a task in the host's running and recent lists", () => {
    const p = project([ran("r1", "quinn", 5)], { activeTasks: [{ id: "a1", title: "x", persona: "ellis", state: "working", pending: [] }] });
    expect([personaOf(p, "a1"), personaOf(p, "r1"), personaOf(p, "gone"), personaOf(p, null)]).toEqual(["ellis", "quinn", null, null]);
  });
});

describe("3. once that time passes", () => {
  it("running work says it is late, by how much, and what Arcadia is doing about it", () => {
    const p = project([ran("a", "ellis", 30)]);
    const onTime = hearBackWhileRunning({ persona: "ellis", startedAt: at(-10) }, p, NOW, UTC);
    expect(onTime).toEqual({ who: "The builder has it.", when: "Expect news around 12:20 PM: the builder's last run here took about 30 min.", by: at(20) });
    const late = hearBackWhileRunning({ persona: "ellis", startedAt: at(-75) }, p, NOW, UTC);
    expect(late.when).toBe("News was expected around 11:15 AM: the builder's last run here took about 30 min.");
    expect(late.late).toBe(`Late by 45 min. ${LATE_RUN_DOING}`);
  });

  it("never calls work late without a time to be late against", () => {
    expect(hearBackWhileRunning({ persona: "ellis", startedAt: at(-600) }, project([]), NOW).late).toBeUndefined();
    expect(hearBackWhileRunning({ persona: "ellis", startedAt: undefined }, project([ran("a", "ellis", 5)]), NOW).late).toBeUndefined();
  });
});

describe("words", () => {
  it("names a role, never a persona, and every sentence passes Zen's plain-words guard", () => {
    expect([roleOf("ellis"), roleOf("sage"), roleOf("rowan")]).toEqual(["the builder", "the reviewer", "Arcadia"]);
    const p = project([ran("a", "ellis", 30)]);
    const late = hearBackWhileRunning({ persona: "ellis", startedAt: at(-75) }, p, NOW);
    const none = hearBackWhileRunning({ persona: "quinn", startedAt: at(-75) }, p, NOW);
    for (const line of [late.who, late.when, late.late!, none.who, none.when]) expect(zenWords(line)).toBe(line);
  });

  it("says durations in whole units and times on the clock, with the day when it isn't soon", () => {
    expect([durationWords(10_000), durationWords(25 * 60_000), durationWords(90 * 60_000), durationWords(40 * 3600_000), durationWords(24 * 3600_000 * 3)]).toEqual(["1 min", "25 min", "2 h", "2 days", "3 days"]);
    expect(clockWords(NOW + 30 * 60_000, NOW, UTC)).toBe("12:30 PM");
    expect(clockWords(NOW + 48 * 3600_000, NOW, UTC)).toBe("Tuesday 12:00 PM");
  });
});
