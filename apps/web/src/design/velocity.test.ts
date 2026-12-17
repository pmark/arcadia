import { describe, expect, it } from "vitest";
import type { VelocityView } from "../contract/operator.ts";
import { fixturePortfolioVelocity, fixtureVelocity } from "../fixtures/velocity.ts";
import { arrow, chartShape, dayLong, dayReadout, dayShort, deliveryRows, duration, miniBars, tilePhrase, tokenCount, unitOf, velocitySentence } from "./velocity.ts";

const TODAY = "2026-12-13";
const ppn = fixtureVelocity("ppn", "PPN", TODAY);

/** A view with nothing sized: every number counts tasks. */
function unsized(): VelocityView {
  const v = fixtureVelocity("ppn", "PPN", TODAY);
  return { ...v, sized: false, unsizedTasks: [{ project: "ppn", taskId: "t1", title: "A" }] };
}

describe("velocity in words", () => {
  it("says the design's one sentence: merged against last week, planned, and the queue", () => {
    expect(velocitySentence(ppn, "PPN")).toBe("PPN merged 21 points in the last 7 days, up from 14. It planned 26, so the queue grew by 5. 3 unsized tasks aren't counted.");
    const down = fixturePortfolioVelocity(TODAY);
    expect(velocitySentence(down, "The portfolio")).toBe("The portfolio merged 40 points in the last 7 days, down from 44. It planned 52, so the queue grew by 12. 7 unsized tasks aren't counted.");
  });

  it("counts tasks, and says so, when nothing has a size", () => {
    const v = unsized();
    expect(unitOf(v)).toBe("tasks");
    expect(velocitySentence(v, "PPN")).toMatch(/^No sizes yet, so this counts tasks\. PPN merged \d+ tasks in the last 7 days/);
    expect(velocitySentence(v, "PPN")).not.toMatch(/unsized/);
  });

  it("names each tile in a full phrase and shows change as an arrow, never a colour", () => {
    expect(tilePhrase("Merged", 21, 14, "points")).toBe("Merged: 21 points in the last 7 days, up 7 from 14");
    expect(tilePhrase("Planned", 4, 8, "points")).toBe("Planned: 4 points in the last 7 days, down 4 from 8");
    expect(tilePhrase("Merged", 1, 1, "tasks")).toBe("Merged: 1 task in the last 7 days, the same as the 7 days before");
    expect([arrow(21, 14), arrow(40, 44), arrow(3, 3)]).toEqual(["↑7", "↓4", "="]);
  });

  it("names days in the operator's calendar, today last", () => {
    expect(ppn.days.map((d) => dayShort(d.day, ppn.today))).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Today"]);
    expect(dayLong("2026-12-07", TODAY)).toBe("Monday 7 Dec");
    expect(dayLong(TODAY, TODAY)).toBe("Today, Sunday 13 Dec");
    expect(dayReadout(ppn.days[5], TODAY, "points")).toBe("Saturday 12 Dec: planned 6, merged 8");
  });
});

describe("the 7-day chart", () => {
  it("draws a filled merged bar and an outlined planned bar per day, nothing for a zero", () => {
    const shape = chartShape(ppn.days, "points");
    const merged = shape.bars.filter((b) => b.kind === "merged");
    const planned = shape.bars.filter((b) => b.kind === "planned");
    expect(merged).toHaveLength(ppn.days.filter((d) => d.merged > 0).length);
    expect(planned).toHaveLength(ppn.days.filter((d) => d.planned > 0).length);
    // The tallest bar reaches the top gridline; every bar stands on the baseline.
    expect(shape.ceiling).toBe(8);
    const tallest = merged.find((b) => b.height === Math.max(...merged.map((m) => m.height)))!;
    expect(tallest.y).toBeCloseTo(shape.ceilingY);
    for (const b of shape.bars) expect(b.y + b.height).toBeCloseTo(shape.base);
    // Merged sits left of planned within a day's column.
    const sat = 5 * (shape.width / 7);
    const satBars = shape.bars.filter((b) => b.x > sat && b.x < sat + shape.width / 7);
    expect(satBars.map((b) => b.kind)).toEqual(["merged", "planned"]);
  });

  it("keeps a sane scale when nothing happened", () => {
    const none = fixtureVelocity("quiet", "Quiet", TODAY);
    const shape = chartShape(none.days, unitOf(none));
    expect(shape.bars).toEqual([]);
    expect(shape.ceiling).toBe(2);
    expect(miniBars(none.days, "tasks")).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("delivery in words", () => {
  it("says what completed, how the queue moved, time to completion, who was waited on, retries, failures and usage", () => {
    const rows = Object.fromEntries(deliveryRows(ppn).map((r) => [r.label, r]));
    expect(rows["Completed"].value).toBe("3 tasks");
    expect(rows["Queue"].value).toMatch(/^(Grew by|Shrank by|Held steady)/);
    expect(rows["Request to completion"].value).toBe("Median 30 h, longest 2 d 4 h");
    expect(rows["Waiting"].value).toBe("Agents working 12 h · waiting on you 22 h · queued or merging 2 d 9 h");
    expect(rows["Retries and failures"].value).toBe("1 retry · 1 failure");
    expect(rows["Usage per completion"].value).toBe("515k tokens (2 of 3 measured)");
    expect(deliveryRows(ppn).every((r) => !r.unavailable)).toBe(true);
  });

  it("shows unavailable measurements explicitly, never as zero", () => {
    const quiet = fixtureVelocity("nothing", "Nothing", TODAY);
    const rows = Object.fromEntries(deliveryRows(quiet).map((r) => [r.label, r]));
    expect(rows["Request to completion"]).toEqual({ label: "Request to completion", value: "Not available: nothing completed in the last 7 days", unavailable: true });
    expect(rows["Waiting"].unavailable).toBe(true);
    expect(rows["Usage per completion"]).toEqual({ label: "Usage per completion", value: "Not available: no agent work completed", unavailable: true });

    const unmeasured: VelocityView = { ...ppn, delivery: { ...ppn.delivery!, usage: { measured: 0, of: 3, tokensPerCompletion: null } } };
    expect(deliveryRows(unmeasured).find((r) => r.label === "Usage per completion")).toEqual({ label: "Usage per completion", value: "Not measured (0 of 3 completions)", unavailable: true });

    const older: VelocityView = { ...ppn, delivery: undefined };
    expect(deliveryRows(older)).toEqual([{ label: "Delivery", value: "Not available: this host's loop doesn't measure delivery yet", unavailable: true }]);
  });

  it("names no target or utilization", () => {
    const words = deliveryRows(ppn).map((r) => `${r.label} ${r.value}`).join(" ");
    expect(words).not.toMatch(/target|utiliz|capacity|goal|%/i);
  });

  it("writes durations and token counts short", () => {
    expect([duration(40 * 60_000), duration(5 * 3_600_000), duration(52 * 3_600_000), duration(48 * 3_600_000)]).toEqual(["40 min", "5 h", "2 d 4 h", "2 d"]);
    expect([tokenCount(950), tokenCount(120_400), tokenCount(1_250_000), tokenCount(2_000_000)]).toEqual(["950", "120k", "1.3M", "2M"]);
  });
});
