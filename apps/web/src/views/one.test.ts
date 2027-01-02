import { describe, expect, it } from "vitest";
import type { DecisionCard, Portfolio, WorkPriority } from "../contract/operator.ts";
import { arrivals, frontsOf, frontUrgent, heldRows, inPlainWords, leadTitle, pickFront, plainTitle, requestKeys, restWords, shortSince, urgentWords, urgentWork, waitingWords } from "./one.ts";

const off = { on: false, waiting: 0 };
const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id, project: "garden", taskId: null, kind: "needs-you", questionKey: id, title: `Question ${id}?`, body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: "2026-12-20T00:00:00Z", batchId: null, answer: null, ...extra
});
const billed = (id: string) => card(id, { kind: "failed", title: `Blocked: Fix PR #1: ${id}`, body: "Blocked by GitHub Actions billing.", options: [{ id: "unblocked", label: "Try again", consequence: "" }] });
const ranked = (...targets: [("card" | "step"), string][]) =>
  ({ revision: "r", rotationAvailable: true, ranked: targets.map(([kind, id]) => ({ id, project: "garden", title: id, target: { kind, id }, explanation: "", impact: null, consequenceAt: null, actionableAt: null, effortMinutes: null })) }) as unknown as WorkPriority;
const NOW = Date.parse("2026-12-20T12:00:00Z");

describe("what stands in front", () => {
  it("follows the host's order, puts one cause where its first request stood and keeps the rest held", () => {
    const { fronts, held } = frontsOf([card("a"), billed("b"), billed("c"), card("d")], ranked(["step", "S-1"], ["card", "c"], ["card", "a"], ["card", "b"]), off);
    expect(fronts.map(({ key }) => key)).toEqual(["step:S-1", "cause:github-bill", "card:a"]);
    expect(held.map(({ id }) => id)).toEqual(["d"]);
  });

  it("asks everything in Zen's order when the shared order is missing, and merges last", () => {
    const { fronts, held } = frontsOf([card("f", { kind: "failed" }), card("a")], null, { on: true, waiting: 2 });
    expect(fronts.map(({ key }) => key)).toEqual(["card:a", "card:f", "merge"]);
    expect(held).toEqual([]);
  });

  it("loses no open request: each is in front, inside a cause, or held", () => {
    const open = [card("a"), billed("b"), card("c"), billed("d"), card("e"), card("f", { kind: "fix-it", options: [] })];
    const { fronts, held } = frontsOf(open, ranked(["card", "e"]), off);
    const shown = fronts.flatMap((front) => (front.kind === "cause" ? front.cause.members.map((m) => m.card.id) : front.kind === "ask" || front.kind === "fix" ? [front.card.id] : []));
    expect([...shown, ...held.map(({ id }) => id)].sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(frontsOf(open, null, off).fronts.find(({ key }) => key === "card:f")?.kind).toBe("fix");
  });

  it("puts the host's next best step first, and what an agent can do after the operator's own", () => {
    const priority = ranked(["step", "AGENT"], ["step", "SECOND"], ["step", "BEST"]);
    const order = [priority.ranked[2], priority.ranked[1]];
    const { fronts } = frontsOf([], { ...priority, next: { order, hand: [], prepare: [], finished: [], still: [], behind: [] } } as unknown as typeof priority, off);
    expect(fronts.map(({ key }) => key)).toEqual(["step:BEST", "step:SECOND", "step:AGENT"]);
  });

  it("keeps what the operator is looking at when something more pressing arrives, and never brings back what they put off", () => {
    const { fronts } = frontsOf([card("a"), card("b")], ranked(["card", "b"], ["card", "a"]), off);
    expect(pickFront(fronts, "card:a", new Set())?.key).toBe("card:a");
    expect(pickFront(fronts, null, new Set(["card:b"]))?.key).toBe("card:a");
    expect(pickFront(fronts, "card:gone", new Set(["card:a", "card:b"]))).toBeNull();
  });
});

describe("the list", () => {
  const portfolio = {
    brand: null,
    projects: [
      {
        slug: "garden", title: "Garden", paused: false,
        activeTasks: [
          { id: "t1", title: "Fix PR #9: Water the beans", persona: "ellis", state: "working", startedAt: "2026-12-20T11:20:00Z", pending: [] },
          { id: "t2", title: "Asked already", persona: "ellis", state: "stuck", pending: [] }
        ],
        recentTasks: [
          { id: "t3", title: "Prune the roses", persona: "ellis", outcome: "done", startedAt: "", endedAt: "", summary: "Pruned.\nMore.", links: [], session: false },
          { id: "t4", title: "Failed one", persona: "ellis", outcome: "failed", startedAt: "", endedAt: "", summary: null, links: [], session: false }
        ],
        plans: { toStart: [{ id: "p2", title: "Build a shed" }], running: 1, next: [{ id: "p1", title: "Plant garlic", paused: false }] }
      }
    ]
  } as unknown as Portfolio;

  it("holds what waits, moves, comes next and finished, and says a stuck task once", () => {
    const open = [card("a"), card("b", { taskId: "t2" }), card("h")];
    const { fronts, held } = frontsOf(open, ranked(["card", "a"], ["card", "b"]), off);
    const rows = heldRows(portfolio, open, fronts, fronts[0], held, NOW);
    expect(rows.map(({ title, glance }) => [title, glance])).toEqual([
      ["Question b?", "For you"],
      ["Water the beans", "40 min"],
      ["Question h?", "Not yet"],
      ["Plant garlic", "Up next"],
      ["Build a shed", "Draft"],
      ["Prune the roses", "Done"]
    ]);
    expect(rows.at(-1)?.said).toEqual(["Pruned."]);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
  });

  it("says who has running work and when to expect news, and once that time passes that it is late and what Arcadia does", () => {
    const row = (recent: { startedAt: string; endedAt: string }[]) => {
      const p = { projects: [{ ...portfolio.projects[0], recentTasks: recent.map((times, i) => ({ id: `r${i}`, title: "Earlier", persona: "ellis", outcome: "done", summary: null, links: [], session: false, ...times })) }] } as unknown as Portfolio;
      return heldRows(p, [], [], null, [], NOW).find(({ key }) => key === "garden:t1")!;
    };
    // Nothing like it has finished lately: it says so, and is not late.
    expect(row([])).toMatchObject({ glance: "40 min", said: ["Being worked on now.", "The builder has it.", expect.stringMatching(/^No time is known yet/)] });
    // The builder's last run took an hour: news is expected in 20 minutes.
    expect(row([{ startedAt: "2026-12-20T08:00:00Z", endedAt: "2026-12-20T09:00:00Z" }]).said[2]).toMatch(/^Expect news around .*about 1 h\.$/);
    // It took 15 minutes: this one, 40 minutes in, is late, and says what Arcadia is doing.
    const late = row([{ startedAt: "2026-12-20T08:00:00Z", endedAt: "2026-12-20T08:15:00Z" }]);
    expect(late.glance).toBe("Late");
    expect(late.said[2]).toMatch(/^News was expected around /);
    expect(late.said[3]).toMatch(/^Late by 25 min\. Arcadia keeps watching it/);
  });

  it("never calls it calm while a project can't be read, and lists that project", () => {
    const unread = { ...portfolio, projects: [...portfolio.projects, { slug: "lab", title: "Lab", unavailable: "Its record is damaged." }] } as unknown as Portfolio;
    expect([restWords(portfolio, 0, 0), restWords(portfolio, 1, 0), restWords(portfolio, 0, 1), restWords(unread, 0, 0)]).toEqual(["Nothing needs you.", "Nothing else needs you.", "Nothing needs you yet.", "One project can't be read right now."]);
    // A record behind the order couldn't be read: never calm, also with things put off or held back.
    expect([restWords(portfolio, 0, 0, true), restWords(portfolio, 1, 0, true), restWords(portfolio, 0, 1, true)]).toEqual(Array(3).fill("Arcadia couldn't check everything."));
    expect(heldRows(unread, [], [], null, [], NOW)[0]).toMatchObject({ title: "Lab", said: ["Its record is damaged."] });
  });

  it("shows technical words only when asked for", () => {
    const row = heldRows({ projects: [{ slug: "g", title: "Garden", activeTasks: [{ id: "t9", title: "Fix src/app.ts for task_ab12", state: "building", lastOutput: "Ran `pnpm test`" }] }] } as unknown as Portfolio, [], [], null, [], NOW)[0];
    expect(row).toMatchObject({ title: "A piece of work", said: ["Being worked on now.", "Arcadia has it.", expect.stringMatching(/^No time is known yet/)], exact: "Fix src/app.ts for task_ab12\nRan `pnpm test`" });
    expect(inPlainWords("Water the beans", [], "x")).toEqual({ title: "Water the beans" });
  });

  it("reads titles without the loop's prefixes, and time in whole units", () => {
    expect(plainTitle("Blocked: Fix PR #12: Tidy the header")).toBe("Tidy the header");
    expect(plainTitle("Fix PR #12:")).toBe("Fix PR #12:");
    expect(plainTitle("Tidy the header")).toBe("Tidy the header");
    const ago = (minutes: number) => shortSince(new Date(NOW - minutes * 60_000).toISOString(), NOW);
    expect([ago(0), ago(59), ago(61), ago(47 * 60), ago(72 * 60), shortSince(undefined, NOW), ago(-5)]).toEqual(["now", "59 min", "1 h", "47 h", "3 days", "", ""]);
  });
});

describe("while the operator writes", () => {
  const hours = (n: number) => new Date(NOW + n * 3_600_000).toISOString();
  it("calls urgent only harm now, or a consequence due within twelve hours or past", () => {
    expect(urgentWork({ level: 1, consequenceAt: null }, NOW)).toBe(true);
    expect(urgentWork({ level: 2, consequenceAt: hours(11) }, NOW)).toBe(true);
    expect(urgentWork({ level: 3, consequenceAt: hours(-2) }, NOW)).toBe(true);
    expect(urgentWork({ level: 2, consequenceAt: hours(13) }, NOW)).toBe(false);
    expect(urgentWork({ level: null, consequenceAt: null }, NOW)).toBe(false);
    expect(urgentWork({ consequenceAt: "not a date" }, NOW)).toBe(false);
  });

  it("reads a request's urgency from the host's order, for a card, a cause and a step", () => {
    const priority = ranked(["card", "a"], ["card", "c"], ["step", "S-1"]);
    priority.ranked[0].level = 1;
    priority.ranked[1].consequenceAt = hours(1);
    const { fronts } = frontsOf([card("a"), billed("c"), card("d")], priority, off);
    const byKey = (key: string) => fronts.find((front) => front.key === key)!;
    expect(frontUrgent(byKey("card:a"), priority, NOW)).toBe(true);
    expect(frontUrgent(byKey("cause:github-bill"), priority, NOW)).toBe(true);
    expect(frontUrgent(byKey("step:S-1"), priority, NOW)).toBe(false);
    expect(frontUrgent(byKey("card:a"), null, NOW)).toBe(false);
    expect(frontUrgent({ kind: "merge", key: "merge", count: 2 }, priority, NOW)).toBe(false);
  });

  it("holds back only what arrived after writing began, and nothing while not writing", () => {
    const before = frontsOf([card("a")], null, off);
    const known = new Set(requestKeys(before.fronts, before.held));
    const after = frontsOf([card("a"), card("b")], null, off);
    const held = [card("h")];
    const shown = arrivals(after.fronts, held, known);
    expect(shown.fronts.map(({ key }) => key)).toEqual(["card:a"]);
    expect(shown.waiting.map(({ key }) => key)).toEqual(["card:b"]);
    expect(shown.waitingHeld.map(({ id }) => id)).toEqual(["h"]);
    expect(shown.held).toEqual([]);
    expect(arrivals(after.fronts, held, null).waiting).toEqual([]);
    expect(arrivals(after.fronts, held, null).fronts).toHaveLength(2);
  });

  it("says the count and the warning in a few plain words", () => {
    expect(waitingWords(1)).toBe("1 new request");
    expect(waitingWords(3)).toBe("3 new requests");
    expect(urgentWords("Is the booking page down?")).toBe("Urgent: Is the booking page down?");
    expect(urgentWords("The booking page is down")).toBe("Urgent: The booking page is down.");
  });
});

describe("the step a page leads with", () => {
  const lead = (title: string, kind: string) => leadTitle({ title, target: { kind, id: "x" } } as Parameters<typeof leadTitle>[0]);
  it("says when a request is about stuck work, and leaves everything else by its plain name", () => {
    expect(lead("Blocked: Check the gains.", "card")).toBe("This is stuck: Check the gains");
    expect(lead("Pick the icons", "card")).toBe("Pick the icons");
    expect(lead("Blocked: Check the gains", "task")).toBe("Check the gains");
  });
});
