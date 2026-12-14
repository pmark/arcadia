/**
 * The morning brief (docs/design/calm/README.md §3.6, §4.6, §4.7): the day's
 * needs and the overnight results in at most five lines and 70 words, the
 * words heard the same as the words shown.
 */
import { describe, expect, it } from "vitest";
import { OVERNIGHT_MS, briefSince, composeBrief, greeting } from "./brief.ts";
import type { DecisionCard, LoopProject, LoopTask } from "../contract/operator.ts";

// 7:30 AM Pacific, the default brief time.
const NOW = new Date("2026-12-14T15:30:00Z");
const TZ = "America/Los_Angeles";
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const task = (id: string, extra: Partial<LoopTask>): LoopTask => ({ id, planId: "p", title: `Task ${id}`, acceptance: [], persona: "ellis", status: "done", dependsOn: [], order: 0, attempts: [], openCardId: null, ...extra });
const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard =>
  ({ id, project: "trek", taskId: null, kind: "needs-you", questionKey: id, title: `Add a sound library?`, body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: ago(1), batchId: null, answer: null, ...extra });
const trek = (tasks: LoopTask[]): Pick<LoopProject, "slug" | "title" | "tasks"> => ({ slug: "trek", title: "Number Trek", tasks });

describe("the morning brief", () => {
  it("says what needs the operator, what happened overnight and what is next", () => {
    const projects = [
      trek([
        task("map", { title: "Level map", mergedAt: ago(3) }),
        task("score", { title: "Score screen", mergedAt: ago(5) }),
        task("csv", { title: "CSV import", status: "failed", updatedAt: ago(2) }),
        task("sound", { title: "Sound plan", status: "ready" }),
        task("old", { title: "Old work", mergedAt: ago(30) })
      ])
    ];
    const brief = composeBrief(projects, [card("c1"), card("c2", { createdAt: ago(2) })], ago(9), NOW, TZ);
    expect(brief.headline).toBe("Good morning. 2 things need you.");
    expect(brief.lines).toEqual([
      "Since yesterday 10:30 PM: 2 merged, 1 stuck.",
      "First for you in Number Trek: Add a sound library.",
      "Stuck in Number Trek: CSV import.",
      "Next up in Number Trek: Sound plan."
    ]);
    expect(brief.spoken).toBe([brief.headline, ...brief.lines].join(" "));
    expect(brief.needYou.map((r) => r.id)).toEqual(["c1", "c2"]);
    expect(brief.merged.map((r) => r.id)).toEqual(["map", "score"]);
    expect(brief.at).toBe(NOW.toISOString());
  });

  it("says Nothing needs you plainly, and names the newest merge when nothing is stuck", () => {
    const brief = composeBrief([trek([task("map", { title: "Level map", mergedAt: ago(3) })])], [card("c1", { answer: { optionId: "a", at: ago(1) } as never })], ago(9), NOW, TZ);
    expect(brief.headline).toBe("Good morning. Nothing needs you.");
    expect(brief.lines).toEqual(["Since yesterday 10:30 PM: 1 merged, 0 stuck.", "Merged in Number Trek: Level map."]);
    expect(brief.needYou).toEqual([]);
  });

  it("has a line even on a quiet night", () => {
    const brief = composeBrief([trek([])], [], ago(9), NOW, TZ);
    expect(brief.spoken).toBe("Good morning. Nothing needs you. Since yesterday 10:30 PM: nothing merged and nothing stuck.");
  });

  it("stays within five lines and 70 words, cutting long titles", () => {
    const long = "Rewrite the whole onboarding flow so every screen reads well aloud and works with one switch and with a keyboard alone";
    const projects = [trek([task("a", { title: long, mergedAt: ago(1) }), task("b", { title: long, status: "failed", updatedAt: ago(1) }), task("c", { title: long, status: "ready" })])];
    const brief = composeBrief(projects, [card("c1", { title: long })], ago(9), NOW, TZ);
    expect(1 + brief.lines.length).toBeLessThanOrEqual(5);
    expect(brief.spoken.split(/\s+/).length).toBeLessThanOrEqual(70);
    expect(brief.lines[1]).toMatch(/…\.$/);
  });

  it("starts at the last look after time away, else covers the night", () => {
    expect(briefSince({ lastSeenAt: ago(10), digestSince: null }, NOW)).toBe(ago(10));
    expect(briefSince({ lastSeenAt: null, digestSince: null }, NOW)).toBe(new Date(NOW.getTime() - OVERNIGHT_MS).toISOString());
    // Just looked: the brief still covers the night rather than the last minute.
    expect(briefSince({ lastSeenAt: ago(0.1), digestSince: null }, NOW)).toBe(ago(12));
  });

  it("greets by the hour where the operator is", () => {
    expect(greeting(NOW, TZ)).toBe("Good morning.");
    expect(greeting(NOW, "Europe/London")).toBe("Good afternoon.");
    expect(greeting(NOW, "Asia/Kolkata")).toBe("Good evening.");
  });
});
