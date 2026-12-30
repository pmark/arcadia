/**
 * The since-you-were-away digest (docs/design/calm/README.md §3.3, §3.4):
 * when a look is a return, and what it counts since the last visit.
 */
import { describe, expect, it } from "vitest";
import { AWAY_MS, FIRST_WINDOW_MS, composeDigest, digestFor, digestRows, digestSentence, digestStart, markSeen, sinceClock, sinceOf } from "./digest.ts";
import type { DecisionCard, LoopTask, VisitMarks } from "../contract/operator.ts";

const NOW = new Date("2026-12-14T17:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const none: VisitMarks = { lastSeenAt: null, digestSince: null };

const task = (id: string, extra: Partial<LoopTask>): LoopTask => ({ id, planId: "p", title: `Task ${id}`, acceptance: [], persona: "ellis", status: "done", dependsOn: [], order: 0, attempts: [], openCardId: null, ...extra });
const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard =>
  ({ id, project: "trek", taskId: null, kind: "needs-you", questionKey: id, title: `Card ${id}`, body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: ago(10), batchId: null, answer: null, ...extra });

describe("the last visit", () => {
  it("has no digest on a first look, or a look within 30 minutes", () => {
    expect(sinceOf(none, NOW)).toBeNull();
    const first = markSeen(none, NOW);
    expect(first).toEqual({ lastSeenAt: NOW.toISOString(), digestSince: null });
    expect(sinceOf({ lastSeenAt: ago(29), digestSince: null }, NOW)).toBeNull();
  });

  it("starts the digest at the last look after 30 minutes away, and keeps it frozen while the operator looks", () => {
    const away = { lastSeenAt: ago(120), digestSince: null };
    // The same answer before and after the look is recorded.
    expect(sinceOf(away, NOW)).toBe(ago(120));
    const back = markSeen(away, NOW);
    expect(back).toEqual({ lastSeenAt: NOW.toISOString(), digestSince: ago(120) });
    const later = new Date(NOW.getTime() + 5 * 60_000);
    expect(sinceOf(back, later)).toBe(ago(120));
    expect(markSeen(back, later).digestSince).toBe(ago(120));
    expect(AWAY_MS).toBe(30 * 60_000);
  });

  it("Got it acknowledges the shown recap through its snapshot time, and nothing newer", () => {
    const back = markSeen({ lastSeenAt: ago(120), digestSince: null }, NOW);
    const shownAt = ago(5);
    const ack = markSeen(back, NOW, true, shownAt);
    expect(ack).toEqual({ lastSeenAt: shownAt, digestSince: shownAt, ackedThrough: shownAt });
    // Never later than now, and never back before an earlier Got it.
    expect(markSeen(back, NOW, true, new Date(NOW.getTime() + 60_000).toISOString()).ackedThrough).toBe(NOW.toISOString());
    expect(markSeen(ack, NOW, true, ago(60)).ackedThrough).toBe(shownAt);
    // An older client that sends no snapshot acknowledges through now.
    expect(markSeen(back, NOW, true).ackedThrough).toBe(NOW.toISOString());
  });
});

describe("the digest after Got it", () => {
  const shownAt = ago(20);
  const asking = card("c-old", { createdAt: ago(60) });
  const newer = card("c-new", { createdAt: ago(10) });
  const projects = [{ slug: "trek", tasks: [task("m-before", { mergedAt: ago(40) }), task("m-after", { mergedAt: ago(15) })] }];

  it("folds away when nothing arrived after the acknowledged snapshot", () => {
    const marks = markSeen({ lastSeenAt: ago(120), digestSince: ago(120) }, NOW, true, shownAt);
    const d = digestFor(marks, [{ slug: "trek", tasks: [task("m-before", { mergedAt: ago(40) })] }], [asking], NOW);
    expect(d).toEqual({ since: null, merged: [], stuck: [], needYou: [], at: NOW.toISOString() });
    // Got it resolves nothing: the card is still open and asking.
    expect(asking.answer).toBeNull();
  });

  it("keeps a newer arrival unread, on every device that reads the host's marks", () => {
    const marks = markSeen({ lastSeenAt: ago(120), digestSince: ago(120) }, NOW, true, shownAt);
    const d = digestFor(marks, projects, [asking, newer], NOW);
    expect(d.since).toBe(shownAt);
    expect(d.at).toBe(NOW.toISOString());
    expect(d.needYou.map((r) => r.id)).toEqual(["c-new"]);
    expect(d.merged.map((r) => r.id)).toEqual(["m-after"]);
    // The same answer 40 minutes on (a "return"): what came after the Got it is still there.
    expect(digestFor(marks, projects, [asking, newer], new Date(NOW.getTime() + 40 * 60_000)).needYou.map((r) => r.id)).toEqual(["c-new"]);
  });

  it("gives a host where nothing was ever acknowledged a read-only first recap", () => {
    const d = digestFor(none, projects, [asking], NOW);
    expect(d.since).toBe(new Date(NOW.getTime() - FIRST_WINDOW_MS).toISOString());
    expect(d.needYou.map((r) => r.id)).toEqual(["c-old"]);
    expect(digestStart(none, NOW)).toBe(d.since);
  });
});

describe("what the digest counts since the last visit", () => {
  const projects = [
    {
      slug: "trek",
      tasks: [
        task("m-new", { mergedAt: ago(30) }),
        task("m-newer", { mergedAt: ago(5) }),
        task("m-old", { mergedAt: ago(200) }),
        task("f-new", { status: "failed", attempts: [{ id: "a", persona: "ellis", startedAt: ago(50), endedAt: ago(40), outcome: "failed", summary: "", links: [] } as never] }),
        task("f-old", { status: "failed", updatedAt: ago(300) }),
        task("f-asked", { status: "failed", openCardId: "c-gaveup" }),
        task("f-withdrawn", { status: "failed", withdrawn: true })
      ]
    }
  ];
  const cards = [card("c-new"), card("c-old", { createdAt: ago(500) }), card("c-gaveup", { kind: "failed" }), card("notice", { options: [] }), card("answered", { answer: { optionId: "a", note: null, by: "operator", answeredAt: ago(1) } })];

  it("counts merged since, and stuck and need you now, each item once", () => {
    const d = composeDigest(projects, cards, ago(120));
    expect(d.merged.map((r) => r.id)).toEqual(["m-newer", "m-new"]);
    expect(d.stuck.map((r) => [r.id, r.new])).toEqual([
      ["f-new", true],
      ["f-old", false]
    ]);
    // A task that gave up and raised a card is under need you, never stuck too; a notice and an answered card are not.
    expect(d.needYou.map((r) => [r.id, r.new])).toEqual([
      ["c-new", true],
      ["c-gaveup", true],
      ["c-old", false]
    ]);
    expect(d.needYou.every((r) => r.status === "attention")).toBe(true);
    expect(digestRows(d).map((r) => r.id)).toEqual(["c-new", "c-gaveup", "c-old", "f-new", "f-old", "m-newer", "m-new"]);
  });

  it("has nothing without a since", () => {
    expect(composeDigest(projects, cards, null)).toEqual({ since: null, merged: [], stuck: [], needYou: [] });
  });

  it("says the line as one sentence, and 'no changes' when all are zero", () => {
    const d = composeDigest(projects, cards, ago(120));
    expect(digestSentence(d, NOW, "UTC")).toBe("Since 3:00 PM: 2 merged, 2 stuck, 3 need you.");
    expect(digestSentence(composeDigest([], [], ago(120)), NOW, "UTC")).toBe("Since 3:00 PM: no changes.");
    // On Focus "need you" is the one number, the badge's, which also counts plans stopped at the operator (issue 3990).
    expect(digestSentence(d, NOW, "UTC", 5)).toBe("Since 3:00 PM: 2 merged, 2 stuck, 5 need you.");
    expect(digestSentence(composeDigest([], [], null), NOW, "UTC")).toBeNull();
  });

  it("uses a clock time, never 'hours ago'", () => {
    expect(sinceClock("2026-12-14T07:02:00Z", NOW, "UTC")).toBe("7:02 AM");
    expect(sinceClock("2026-12-13T18:40:00Z", NOW, "UTC")).toBe("yesterday 6:40 PM");
    expect(sinceClock("2026-12-10T18:40:00Z", NOW, "UTC")).toBe("Thu 6:40 PM");
    expect(sinceClock("2026-12-03T18:40:00Z", NOW, "UTC")).toBe("Dec 3");
  });
});
