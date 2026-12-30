/**
 * The morning brief (docs/design/calm/README.md §3.6, §4.6, §4.7): the day's
 * needs and the overnight results in at most five lines and 70 words, the
 * words heard the same as the words shown.
 */
import { describe, expect, it } from "vitest";
import { OVERNIGHT_MS, briefSince, composeBrief, greeting } from "./brief.ts";
import type { DecisionCard, LoopProject, LoopTask, YourStep } from "../contract/operator.ts";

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

  describe("a plan stopped at the operator", () => {
    const stop = (extra: Partial<YourStep> = {}): YourStep =>
      ({ project: "trek", taskId: "sign", code: "YOU-SIGN", title: "Sign the store form", plan: { id: "p", title: "Ship to the store" }, waiting: { count: 3, next: "Upload the build" }, ...extra });
    const tasks = () => [trek([task("sign", { title: "Sign the store form", status: "ready", owner: "operator" }), task("up", { title: "Upload the build", status: "ready" })])];

    it("counts with the cards, says the plan stopped at them and names what waits on it", () => {
      const brief = composeBrief(tasks(), [card("c1")], ago(9), NOW, TZ, { steps: [stop()] });
      expect(brief.headline).toBe("Good morning. 2 things need you.");
      expect(brief.lines).toEqual([
        "Since yesterday 10:30 PM: nothing merged and nothing stuck.",
        "First for you in Number Trek: Add a sound library.",
        "“Ship to the store” in Number Trek has stopped at your step “Sign the store form”; “Upload the build” and 2 more steps wait on it."
      ]);
      expect(brief.needYou.map((r) => [r.kind, r.id])).toEqual([["card", "c1"], ["step", "YOU-SIGN"]]);
    });

    it("leads with the first in the host's shared work order, not a ranking of its own", () => {
      const brief = composeBrief(tasks(), [card("c1")], ago(9), NOW, TZ, { steps: [stop()], first: { project: "trek", title: "Sign the store form", target: { kind: "step", id: "YOU-SIGN" } } });
      expect(brief.lines[1]).toBe("First for you in Number Trek: your step “Sign the store form”. “Ship to the store” has stopped at it; “Upload the build” and 2 more steps wait on it.");
      expect(brief.needYou.map((r) => r.id)).toEqual(["YOU-SIGN", "c1"]);
      // A card first in the order leads too, even when it isn't the first card.
      const second = composeBrief(tasks(), [card("c1"), card("c2", { title: "Pick a font" })], ago(9), NOW, TZ, { first: { project: "trek", title: "Pick a font", target: { kind: "card", id: "c2" } } });
      expect(second.lines[1]).toBe("First for you in Number Trek: Pick a font.");
      expect(second.needYou.map((r) => r.id)).toEqual(["c2", "c1"]);
    });

    it("counts a step and its card once, and names more stopped plans by number", () => {
      const about = card("c1", { taskId: "sign" });
      expect(composeBrief(tasks(), [about], ago(9), NOW, TZ, { steps: [stop()] }).headline).toBe("Good morning. 1 thing needs you.");
      const two = composeBrief(tasks(), [], ago(9), NOW, TZ, { steps: [stop(), stop({ project: "trek", taskId: "other", code: "YOU-OTHER", plan: { id: "q", title: "Sounds" } })] });
      expect(two.headline).toBe("Good morning. 2 things need you.");
      expect(two.lines[1]).toBe("First for you: “Ship to the store” in Number Trek has stopped at your step “Sign the store form”; “Upload the build” and 2 more steps wait on it. 1 more plan has stopped at you.");
      // Nothing waiting behind the stopped plan is "next up".
      expect(two.lines.some((l) => l.startsWith("Next up"))).toBe(false);
    });

    // Issue #3984: with a card first in the work order, the stopped plan named is the order's, not the record's.
    it("names the stopped plans in the host's shared work order, and the one that frees the most without it", () => {
      const none = stop({ taskId: "none", code: "YOU-NONE", title: "Pick a colour", plan: { id: "a", title: "Paint" }, waiting: { count: 0, next: null } });
      const seven = stop({ taskId: "seven", code: "YOU-SEVEN", title: "Sign the store form", waiting: { count: 7, next: "Upload the build" } });
      const order = [
        { project: "trek", title: "Add a sound library", target: { kind: "card", id: "c1" } },
        { project: "trek", title: "Sign the store form", target: { kind: "step", id: "YOU-SEVEN" } },
        { project: "trek", title: "Pick a colour", target: { kind: "step", id: "YOU-NONE" } }
      ];
      const ranked = composeBrief(tasks(), [card("c1")], ago(9), NOW, TZ, { steps: [none, seven], first: order[0], order });
      expect(ranked.lines[2]).toBe("“Ship to the store” in Number Trek has stopped at your step “Sign the store form”; “Upload the build” and 6 more steps wait on it. 1 more plan has stopped at you.");
      expect(ranked.needYou.map((r) => r.id)).toEqual(["c1", "YOU-SEVEN", "YOU-NONE"]);
      // The order ranks the one that frees nothing first: the brief follows the order, never a ranking of its own.
      const reversed = composeBrief(tasks(), [card("c1")], ago(9), NOW, TZ, { steps: [seven, none], first: order[0], order: [order[0], order[2], order[1]] });
      expect(reversed.needYou.map((r) => r.id)).toEqual(["c1", "YOU-NONE", "YOU-SEVEN"]);
      // No order to read: the one that frees the most leads.
      const unordered = composeBrief(tasks(), [], ago(9), NOW, TZ, { steps: [none, seven] });
      expect(unordered.lines[1]).toMatch(/^First for you: “Ship to the store” in Number Trek has stopped at your step “Sign the store form”/);
    });
  });
});
