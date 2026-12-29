import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanJourneyList } from "./journey-plan";
import type { PlanJourney } from "../lib/journey-types";

const action = (id: string, phase: PlanJourney["actions"][number]["journey"]["activity"]["phase"], headline: string, extra: Partial<PlanJourney["actions"][number]> = {}, yourMove: string | null = null): PlanJourney["actions"][number] => ({
  id, title: `Title ${id}`, status: "open", current: false,
  journey: { activity: { phase, headline, since: "2026-10-19T15:00:00.000Z", yourMove }, destination: { reached: phase === "arrived" }, counts: { victories: 0, cleared: 0, open: 0 } },
  ...extra
});

const journey: PlanJourney = {
  schema: "arcadia-plan-journey-v1", generatedAt: "2026-10-19T16:00:00.000Z", project: "arcadia",
  plan: { slug: "demo-plan", milestone: "M1", active: true },
  context: { project: { name: "Arcadia", goal: "Goal", outcome: null, milestone: "M1" }, plan: { slug: "demo-plan", milestone: "M1", active: true, position: null, total: 3, done: 1 }, action: null },
  northStar: null,
  actions: [action("a", "arrived", "Done"), action("b", "in-review", "In review", { current: true }, "Merge PR 5"), action("c", "parked", "Parked", { responsibility: "agent" })],
  warnings: []
};

describe("PlanJourneyList", () => {
  it("shows evidence warnings without progress and retains Action navigation", () => {
    const html = renderToStaticMarkup(<PlanJourneyList journey={{ ...journey, progress: undefined, warnings: ["Progress unavailable: stale Session schema"] }} formatTime={(iso) => iso} />);
    expect(html).toContain('aria-label="Journey warnings"');
    expect(html).toContain("Progress unavailable: stale Session schema");
    expect(html.indexOf("Plan stops")).toBeLessThan(html.indexOf("Evidence warnings"));
    expect(html).toContain('href="/journey/arcadia/b#now"');
    expect(html).not.toContain("Travel recorded along the way");
  });

  it("renders one linked row per Action, the current one marked, with a Your move chip", () => {
    const html = renderToStaticMarkup(<PlanJourneyList journey={journey} formatTime={(iso) => iso.slice(11, 16)} />);
    expect(html.match(/<li/g)).toHaveLength(3);
    expect(html).toContain('href="/journey/arcadia/b#now"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Your move: </span>Merge PR 5");
    expect(html).toContain("Next in Plan");
    expect(html).toContain("Title c</strong> · Agent");
    expect(html).toContain("<details open");
    expect(html).toContain('data-phase="arrived"');
    expect(html).toContain('since <time dateTime="2026-10-19T15:00:00.000Z">15:00');
    expect(html).toContain("1 of 3 Actions done");
    expect(html.indexOf("for Title a")).toBeLessThan(html.indexOf("for Title c"));
  });

  it("uses runtime detail as blocker evidence only for a blocked runtime phase", () => {
    const actions = [
      action("a", "waiting", "Waiting to launch", { status: "blocked", detail: "The worker launches it on a coming tick." }),
      action("b", "blocked", "Launch refused", { detail: "A required decision is open." })
    ];
    const html = renderToStaticMarkup(<PlanJourneyList journey={{ ...journey, actions }} formatTime={(iso) => iso} />);
    expect(html).toContain("Blocker details unavailable.");
    expect(html).toContain("A required decision is open.");
    expect(html).not.toContain("The worker launches it on a coming tick.");
  });
});
