import { describe, expect, it } from "vitest";
import { fixtureSessions } from "../fixtures/sessions.ts";
import type { SessionRow, SessionsView } from "../contract/operator.ts";
import { sessionMap } from "./sessionMap.ts";
import { effortByProject, forProject, groupRows, handoffStatus, handoffTokenWords, handoffWords, sessionsSummary, sortRows, timeWords, tokenWords, worthFixing } from "./sessions.ts";

const view = fixtureSessions(24);
const now = Date.parse(view.asOf);
const titleOf = (slug: string) => view.projects.find((p) => p.slug === slug)?.title ?? slug;

describe("Sessions words and sums", () => {
  it("says the state in one sentence", () => {
    expect(sessionsSummary(2, 3, 1)).toBe("2 agents are working, 3 things here need you and 1 is stuck.");
    expect(sessionsSummary(0, 0, 0)).toBe("No agent is working and nothing here needs you.");
  });

  it("rounds tokens and time without a jump at the edge", () => {
    expect([0, 999, 1_000, 999_499, 999_500, 1_250_000].map(tokenWords)).toEqual(["0", "999", "1K", "999K", "1.0M", "1.3M"]);
    expect([20_000, 59 * 60_000, 60 * 60_000, 130 * 60_000, 700 * 60_000].map(timeWords)).toEqual(["<1 min", "59 min", "1 h", "2 h 10 min", "12 h"]);
  });

  it("adds up effort by Project and leaves a conversation's days out of agent time", () => {
    const effort = effortByProject(view, now);
    expect(effort.map((e) => e.project)).toEqual(["ppn", "numbertrek", "arcadia"]);
    expect(effort[0]).toMatchObject({ input: 1_040_000, output: 100_000, prs: 1 });
    expect(effort.map((e) => e.counted)).toEqual([true, false, true]);
    expect(effort[2]).toMatchObject({ ms: 0, input: 90_000 });
  });

  it("keeps one Project's part of everything", () => {
    const one = forProject(view, "numbertrek");
    expect([one.sessions.length, one.stuck.length, one.handoffs.length, one.finishedPrs.length, one.tracked.length]).toEqual([1, 1, 0, 0, 0]);
  });

  it("says who took over and why", () => {
    expect(handoffWords(view.handoffs[0])).toBe("Codex took over from Claude Code. The one before ran out of usage.");
    expect(handoffWords({ fresh: false, why: "resumed", agents: [null, null] })).toBe("The same session carried on.");
    expect(handoffWords(view.handoffs[2])).toBe("A fresh session took over. The one before was running out of room.");
    expect(handoffWords({ fresh: true, why: "context", agents: ["Codex", null], to: null })).toBe("No new session started. The one before was running out of room.");
  });

  it("says whether each handoff worked, was retried or failed, and what its save and restart used", () => {
    expect(view.handoffs.map((h) => handoffStatus(h))).toEqual([{ status: "done", word: "Worked" }, { status: "done", word: "Worked after a retry" }, { status: "done", word: "Worked" }]);
    expect(handoffStatus({ outcome: "failed", retried: true })).toEqual({ status: "failed", word: "Failed after a retry" });
    expect(handoffStatus({ outcome: "failed", retried: false })).toEqual({ status: "failed", word: "Failed" });
    expect(handoffStatus({ outcome: "pending", retried: false })).toEqual({ status: "working", word: "Handing over" });
    expect(handoffTokenWords(view.handoffs[1])).toBe("Saving its place used 14K tokens. The new session's first request read 52K tokens.");
    expect(handoffTokenWords(view.handoffs[0])).toBe("Nothing was saved first. The new session's first request read 31K tokens.");
    expect(handoffTokenWords({ saveStep: true, to: null, outcome: "failed" })).toBe("What saving its place used isn't in its log.");
    expect(handoffTokenWords({ saveStep: true, to: "worker:x", outcome: "pending" })).toBe("What saving its place used isn't in its log. The new session hasn't made its first request yet.");
  });

  it("sorts with unknown tokens last, and groups shared work with the biggest first", () => {
    const rows = sortRows(view.sessions, "input", true, { from: 0, now, titleOf });
    expect(rows[0].id).toBe("worker:a2");
    expect(rows.at(-1)!.id).toBe("worker:b1");
    const groups = groupRows(rows, "work", titleOf);
    expect(groups.map((g) => [g.title, g.rows.length])).toEqual([["New booking page", 2], ["Let clients pick a time", 2], ["On its own", 2]]);
  });

  it("raises a pattern only when it is big enough to act on", () => {
    const permits = (n: number, allowed: boolean): SessionsView["permits"] => Array.from({ length: n }, () => ({ project: "ppn", at: view.asOf, by: allowed ? "operator" as const : "arcadia" as const, allowed, what: "git" }));
    expect(worthFixing(view)).toEqual([]);
    expect(worthFixing({ ...view, permits: permits(9, false) })).toEqual([]);
    expect(worthFixing({ ...view, permits: [...permits(9, false), ...permits(2, true)] })[0]).toMatchObject({ title: "Agents asked permission 11 times. You answered 2.", detail: expect.stringContaining("Most often: git (9)") as string });
  });
});

describe("Sessions map", () => {
  const many: SessionRow[] = Array.from({ length: 200 }, (_, i) => ({ ...view.sessions[1], id: `worker:${i}`, project: `p${i % 4}`, work: { key: `w${i % 30}`, title: `Work ${i % 30}` } }));
  const lay = (rows: SessionRow[], before?: Map<string, { x: number; y: number }>) => sessionMap(rows, "work", { titleOf, radius: () => 5, before });

  it("lands the same sessions in the same places, apart and inside the frame", () => {
    const a = lay(many);
    expect(a.nodes.map((n) => [n.x, n.y])).toEqual(lay(many).nodes.map((n) => [n.x, n.y]));
    for (const n of a.nodes) {
      expect(n.x > a.box.x && n.x < a.box.x + a.box.w && n.y > a.box.y && n.y < a.box.y + a.box.h).toBe(true);
    }
    expect(new Set(a.nodes.map((n) => `${Math.round(n.x)},${Math.round(n.y)}`)).size).toBeGreaterThan(a.nodes.length * 0.95);
  });

  it("starts from where things stood, so one more session doesn't throw the map around", () => {
    const first = lay(many.slice(1));
    const next = lay(many, new Map(first.nodes.map((n) => [n.id, n])));
    const moved = first.nodes.map((n) => { const m = next.nodes.find((o) => o.id === n.id)!; return Math.hypot(m.x - n.x, m.y - n.y); }).sort((a, b) => a - b);
    expect(moved[Math.floor(moved.length / 2)]).toBeLessThan(first.box.w * 0.15);
  });
});
