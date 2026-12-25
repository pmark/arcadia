import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LoopTask, Persona, ProjectSummary } from "../contract/operator.ts";
import { activeTasks, recentTasks, RECENT_PER_PROJECT } from "../design/activeTasks.ts";
import { activityCounts, activitySentence, countPhrases, elapsedWords, freshnessWords, progressWords, pullRequests, spanWords, glanceSpan } from "../design/activity.ts";
import { href, parse } from "../client/router.ts";
import { placeName } from "../client/back.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { FIXTURE_NOW } from "../fixtures/data.ts";
import { ActivityBody, dayWords } from "./Activity.tsx";

// The real clock: workState reads it to tell working from stuck.
const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

const base: LoopTask = { id: "t1", planId: "p", title: "Build it", acceptance: [], persona: "ellis", status: "running", dependsOn: [], order: 1, attempts: [], openCardId: null };
const attempt = (over: Partial<LoopTask["attempts"][number]> = {}): LoopTask["attempts"][number] => ({ id: "a1", persona: "ellis", startedAt: ago(42), endedAt: null, outcome: null, summary: null, links: [], ...over });

describe("Activity place", () => {
  it("is its own address, named for Back", () => {
    expect(parse("#/activity")).toEqual({ name: "activity" });
    expect(href({ name: "activity" })).toBe("#/activity");
    expect(placeName({ name: "activity" })).toBe("Activity");
  });
});

describe("active and recent rows", () => {
  it("carry elapsed time, last activity, last output, session and who launched it", () => {
    const task: LoopTask = { ...base, activeAt: ago(1), lastOutput: "Running the tests.", progress: { done: 1, total: 3, now: "Tests" }, attempts: [attempt({ sessionId: "s1", launchedBy: "operator" })] };
    const [row] = activeTasks([task], undefined);
    expect(row).toMatchObject({ state: "working", startedAt: ago(42), activeAt: ago(1), lastOutput: "Running the tests.", session: true, launchedBy: "operator", progress: { done: 1, total: 3 } });
  });

  it("lists what ended in the last day, newest first, capped, and never a running task", () => {
    const ended = (id: string, min: number, outcome: "done" | "failed" = "done"): LoopTask => ({
      ...base,
      id,
      status: outcome === "done" ? "done" : "needs-you",
      attempts: [attempt({ endedAt: ago(min), outcome, summary: `${id} summary`, links: ["https://github.com/o/r/pull/7", "https://example.com/log"], sessionId: "s" })]
    });
    const tasks = [ended("old", 25 * 60), ended("a", 10), ended("b", 5, "failed"), { ...base, attempts: [attempt()] }, ...[1, 2, 3, 4, 5].map((n) => ended(`x${n}`, 100 + n))];
    const rows = recentTasks(tasks, NOW);
    expect(rows).toHaveLength(RECENT_PER_PROJECT);
    expect(rows.map((r) => r.id).slice(0, 2)).toEqual(["b", "a"]);
    expect(rows.find((r) => r.id === "old")).toBeUndefined();
    expect(rows[0]).toMatchObject({ outcome: "failed", summary: "b summary", session: true });
    expect(pullRequests(rows[0].links)).toEqual(["https://github.com/o/r/pull/7"]);
  });
});

describe("honest words", () => {
  it("says unknown instead of drawing progress it doesn't have", () => {
    expect(progressWords({ state: "working" })).toMatch(/^Progress unknown/);
    expect(progressWords({ state: "working", progress: { done: 0, total: 0, now: null } })).toMatch(/^Progress unknown/);
    expect(progressWords({ state: "working", progress: { done: 2, total: 4, now: "Running the tests" } })).toBe("2 of 4 steps done; now: Running the tests");
    expect(elapsedWords({ state: "working" }, NOW)).toBe("Running time unknown");
    expect(elapsedWords({ state: "working", startedAt: ago(125) }, NOW)).toBe("Running 2 h 5 min");
    expect(freshnessWords({ state: "working" }, NOW)).toBe("Last activity unknown");
    expect(freshnessWords({ state: "working", activeAt: ago(3) }, NOW)).toBe("Active 3 min ago");
    expect(freshnessWords({ state: "stuck", activeAt: ago(36 * 60) }, NOW)).toBe("Stuck: quiet for 36 h");
    expect(spanWords("not a date", NOW)).toBeNull();
    // A row's glance keeps whole units only, so it never crowds the title.
    expect(glanceSpan(ago(38 * 60 + 1), NOW)).toBe("38 h");
    expect(glanceSpan(ago(25), NOW)).toBe("25 min");
    expect(glanceSpan(new Date(NOW).toISOString(), NOW)).toBe("now");
    expect(glanceSpan(null, NOW)).toBeNull();
    // History's day dividers use calendar dates, so a 23-hour daylight-saving day still has a Yesterday.
    const local = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h, 30).getTime();
    expect(dayWords(new Date(local(2026, 2, 8, 12)).toISOString(), local(2026, 2, 9, 0))).toBe("Yesterday");
    expect(dayWords(new Date(local(2026, 2, 7, 23)).toISOString(), local(2026, 2, 9, 0))).not.toBe("Yesterday");
    expect(dayWords(new Date(local(2026, 2, 9, 0)).toISOString(), local(2026, 2, 9, 0))).toBe("Today");
  });

  it("counts the portfolio in full phrases, and says no worker runs rather than nothing", () => {
    const p = (slug: string, over: Partial<ProjectSummary>): ProjectSummary => ({
      slug, title: slug, brand: null, summary: "", health: "idle", openCards: 0, paused: false, lastActivityAt: null,
      counts: { ready: 2, running: 0, "needs-you": 1, done: 0, failed: 0, skipped: 0 }, ...over
    });
    const counts = activityCounts([
      p("a", { activeTasks: [{ id: "1", title: "x", persona: "ellis", state: "working", pending: [] }, { id: "2", title: "y", persona: "ellis", state: "stuck", pending: [] }] }),
      p("b", { activeTasks: [{ id: "3", title: "z", persona: "ellis", state: "review", pending: ["u"] }], recentTasks: [{ id: "4", title: "w", persona: "ellis", outcome: "done", startedAt: ago(9), endedAt: ago(3), summary: null, links: [], session: false }] })
    ]);
    expect(counts).toEqual({ working: 1, stuck: 1, review: 1, next: 4, needsYou: 2, finished: 1, projects: 1 });
    expect(activitySentence(counts)).toBe("1 working on 1 Project, 1 stuck, 1 waiting to merge.");
    expect(countPhrases(counts).map((c) => c.phrase)).toContain("2 tasks need you");
    expect(activitySentence({ ...counts, working: 0, stuck: 0, review: 0 })).toBe("No worker running.");
  });
});

describe("Activity view", () => {
  it("shows counts, provider, role, Project, task, elapsed, progress, last output and every link it has", async () => {
    const source = createFixtureSource();
    const portfolio = await source.portfolio();
    const people: Persona[] = await source.personas();
    const html = renderToStaticMarkup(createElement(ActivityBody, { projects: portfolio.projects, people, now: Date.parse(FIXTURE_NOW) + 60_000 }));
    // Portfolio counts, in words a screen reader hears whole.
    expect(html).toContain('aria-label="Portfolio counts"');
    expect(html).toMatch(/\d+ tasks? working/);
    // A running row: Project, task, persona and role, provider, elapsed, progress and last output.
    expect(html).toContain("Use the practice&#x27;s name in the confirmation email");
    expect(html).toContain("Private Practice Now");
    const ellis = people.find((x) => x.id === "ellis")!;
    expect(html).toContain(`${ellis.name}, ${ellis.title}`);
    expect(html).toContain("Claude Code");
    expect(html).toMatch(/Running \d/);
    expect(html).toContain("2 of 4 steps done; now: Running the tests");
    expect(html).toContain("The template now reads the practice name from settings");
    // The stuck row knows less, and says so.
    expect(html).toContain("Coding agent unknown");
    expect(html).toContain("Progress unknown");
    expect(html).toContain("Last output unknown");
    expect(html).toContain("Stuck: quiet for");
    // Links: work, thread, session, and the pull request waiting to merge.
    expect(html).toContain('href="#/p/ppn/task/talk-email"');
    expect(html).toContain('href="#/p/ppn/thread/task%3Atalk-email"');
    expect(html).toContain('href="#/p/ppn/task/talk-email/session"');
    expect(html).toContain('href="https://github.com/pmark/example/pull/3399"');
    // Recent work from the last day, and what needs the operator leads to Focus, its own place.
    expect(html).toContain("Last 24 hours");
    expect(html).toContain('href="#/focus"');
  });

  it("says recent work is unknown on a host that doesn't report it", async () => {
    const portfolio = await createFixtureSource().portfolio();
    const projects = portfolio.projects.map(({ recentTasks: _drop, ...p }) => p);
    const html = renderToStaticMarkup(createElement(ActivityBody, { projects, people: [], now: NOW }));
    expect(html).toContain("Recent work unknown");
    expect(html).toContain("role unknown");
  });
});
