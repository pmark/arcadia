import { describe, expect, it } from "vitest";
import type { DirectSessionView, ProjectSummary } from "../contract/operator.ts";
import { afterPart, sessionCount, spotsOf, spotWords, stepFrom } from "./spots.ts";
import { worldOf } from "./world.ts";

const NOW = new Date("2026-12-28T04:00:00Z");
const task = (id: string, extra: object = {}) => ({ id, title: `Do ${id}`, persona: "ellis" as const, state: "working" as const, pending: [], ...extra });
const project = (slug: string, activeTasks: ProjectSummary["activeTasks"], running = 0): ProjectSummary => ({ slug, title: slug.toUpperCase(), brand: null, summary: "", health: "idle", openCards: 0, counts: { ready: 0, running, "needs-you": 0, done: 0, failed: 0, skipped: 0 }, paused: false, lastActivityAt: null, activeTasks });
const direct = (key: string, extra: Partial<DirectSessionView> = {}) => ({ key, name: "Codex", state: "active", project: null, taskId: null, purpose: "Fix the garden gate", startedAt: "2026-12-28T03:30:00Z", lastEvidenceAt: "2026-12-28T03:59:00Z", ...extra }) as DirectSessionView;
const world = (projects: ProjectSummary[], sessions: DirectSessionView[] = []) => worldOf({ portfolio: { id: "p", title: "P", brand: null, projects }, statuses: [], fronts: [], later: new Set(), since: null, unchecked: false, sessions });

describe("the way round", () => {
  it("gives a robot to each session under way, once, and none to what only waits for a merge", () => {
    const { rovers, guests } = world(
      [project("a", [task("one"), task("two", { state: "stuck" }), task("three", { state: "review" })])],
      [direct("same", { project: "a", taskId: "one" }), direct("reading", { project: "a", taskId: "three" }), direct("hand", { project: "a" }), direct("over", { project: "a", state: "ended" }), direct("away")]
    );
    expect(rovers[0].crew.map(({ id, state }) => [id, state])).toEqual([["one", "working"], ["two", "quiet"], ["reading", "working"], ["hand", "working"]]);
    expect(guests.map(({ id }) => id)).toEqual(["away"]);
    expect(sessionCount(rovers, guests)).toBe(5);
  });

  it("goes base, rover, robots, then the next project, round both ways, or only from robot to robot", () => {
    const { rovers } = world([project("a", [task("one")]), project("b", [task("two")])]);
    const all = spotsOf(rovers);
    expect(all.map(({ slug, part }) => `${slug}:${part}`)).toEqual(["a:base", "a:rover", "a:one", "b:base", "b:rover", "b:two"]);
    expect(stepFrom(all, { slug: "a", part: "one" }, 1)).toEqual({ slug: "b", part: "base" });
    expect(stepFrom(all, { slug: "a", part: "base" }, -1)).toEqual({ slug: "b", part: "two" });
    expect(stepFrom(all, null, 1)).toEqual({ slug: "a", part: "base" });
    expect(stepFrom(all, null, -1)).toEqual({ slug: "b", part: "two" });
    expect(stepFrom(spotsOf(rovers, true), { slug: "a", part: "one" }, 1)).toEqual({ slug: "b", part: "two" });
    // Its work ended while it was in view.
    expect(stepFrom(all, { slug: "b", part: "gone" }, 1)).toEqual({ slug: "b", part: "base" });
    expect(stepFrom(spotsOf(rovers, true), { slug: "b", part: "gone" }, -1)).toEqual({ slug: "b", part: "two" });
    expect(stepFrom([], null, 1)).toBeNull();
    expect([afterPart(rovers[0], "base"), afterPart(rovers[0], "rover"), afterPart(rovers[0], "one")]).toEqual(["rover", "one", null]);
  });

  it("says at the rover why its request matters and how long it takes, only where a record says", () => {
    const [rover] = world([project("a", [])]).rovers;
    expect(spotWords({ ...rover, said: "Check playback", why: "“Ship it” waits on it. It takes about 10 minutes." }, "rover", NOW).said).toBe("Check playback. “Ship it” waits on it. It takes about 10 minutes.");
    expect(spotWords({ ...rover, said: "Check playback" }, "rover", NOW).said).toBe("Check playback");
  });

  it("says who is on it first, and keeps the rest for More", () => {
    const { rovers } = world([project("a", [task("one", { agent: "Claude Code", startedAt: "2026-12-28T03:48:00Z", progress: { done: 1, total: 4, now: "Drawing" }, session: true }), task("two", { state: "stuck" })])]);
    const words = spotWords(rovers[0], "one", NOW);
    expect(words.said).toMatch(/^Ellis is on it, for 12/);
    expect(words.facts).toEqual([["Right now", "Drawing"], ["Steps", "1 of 4"], ["Runs on", "Claude Code"]]);
    expect(words.link?.words).toBe("Open the session");
    expect(spotWords(rovers[0], "two", NOW).said).toBe("Ellis has gone quiet. Arcadia is watching it.");
  });

  it("counts robots an older host doesn't name", () => {
    expect(sessionCount(world([project("a", undefined, 2)]).rovers)).toBe(2);
  });
});
