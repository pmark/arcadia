import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DayTable, ProjectTable, VelocityPanel } from "./Velocity.tsx";
import { VIEWS } from "./Project.tsx";
import { href, parse } from "../client/router.ts";
import { placeName } from "../client/back.ts";
import { fixturePortfolioVelocity, fixtureVelocity } from "../fixtures/velocity.ts";

const TODAY = "2026-12-13";
const ppn = fixtureVelocity("ppn", "PPN", TODAY);
const all = fixturePortfolioVelocity(TODAY);

const projectPanel = () =>
  renderToStaticMarkup(createElement(VelocityPanel, { view: ppn, who: "PPN", table: createElement(DayTable, { view: ppn, caption: "PPN velocity, points per day" }) }));

describe("the Project's Velocity view", () => {
  const html = projectPanel();

  it("leads with the heading and the summary sentence, then the two tiles", () => {
    expect(html).toMatch(/<h2[^>]*>Velocity<\/h2>/);
    expect(html.indexOf("PPN merged 21 points")).toBeLessThan(html.indexOf("velocity-tiles"));
    expect(html).toContain('aria-label="Merged: 21 points in the last 7 days, up 7 from 14"');
    expect(html).toContain('aria-label="Planned: 26 points in the last 7 days, up 8 from 18"');
    expect(html).toContain("↑7 · last wk 14");
  });

  it("draws planned and merged bars per day: merged filled, planned outlined", () => {
    const merged = html.match(/class="velocity-bar" data-kind="merged"/g) ?? [];
    const planned = html.match(/class="velocity-bar" data-kind="planned"/g) ?? [];
    expect(merged).toHaveLength(ppn.days.filter((d) => d.merged > 0).length);
    expect(planned).toHaveLength(ppn.days.filter((d) => d.planned > 0).length);
  });

  it("gives the chart an accessible name and description, and a named button per day", () => {
    const svg = /<svg [^>]*role="img"[^>]*>/.exec(html)?.[0] ?? "";
    expect(svg).toContain('aria-label="Planned and merged points per day, last 7 days"');
    const described = /aria-describedby="([^"]+)"/.exec(svg)?.[1];
    expect(html).toContain(`id="${described}" class="t-small velocity-sum">PPN merged 21 points`);
    const days = html.match(/<button type="button" aria-pressed="(true|false)" aria-label="[^"]+"/g) ?? [];
    expect(days).toHaveLength(7);
    // Each day's name leads with the word it shows (Voice Control: "tap Sat").
    expect(html).toContain('aria-label="Sat 12 Dec: planned 6, merged 8"');
    // Today is picked and read out politely; only it takes Tab (arrow keys move between days).
    expect(html).toMatch(/aria-pressed="true" aria-label="Today, Sunday 13 Dec: planned 4, merged 0" tabindex="0"/);
    expect(html).toMatch(/<p class="t-small velocity-readout" aria-live="polite">Today, Sunday 13 Dec: planned 4 · merged 0<\/p>/);
  });

  it("keeps the table in the DOM for screen readers, with a toggle for eyes", () => {
    expect(html).toMatch(/class="velocity-table sr-only"><table><caption>PPN velocity, points per day<\/caption>/);
    expect(html).toContain('<th scope="col">Day</th><th scope="col">Planned</th><th scope="col">Merged</th>');
    expect(html).toContain('<th scope="row">Monday 7 Dec</th><td>5</td><td>3</td>');
    expect(html).toContain('<th scope="row">Today, Sunday 13 Dec</th><td>4</td><td>0</td>');
    expect(html).toContain('<th scope="row">This week</th><td>26</td><td>21</td>');
    expect(html).toContain('<th scope="row">Last week</th><td>18</td><td>14</td>');
    expect(html).toMatch(/<th scope="row">Unsized tasks \(not counted\)<\/th><td colspan="2">3<\/td>/i);
    expect(html).toMatch(/<button type="button" class="btn" aria-expanded="false" aria-controls="[^"]+">Show as table<\/button>/);
  });

  it("counts unsized tasks apart and lists them, with the size key", () => {
    expect(html).toContain("3 unsized tasks not counted");
    expect(html).toContain('href="#/p/ppn/task/ppn-unsized-1"');
    expect(html).toContain("Sizes: XS 1 · S 2 · M 3 · L 5 · XL 8");
    // Velocity asks nothing: no attention glyph.
    expect(html).not.toContain("status-attention");
  });
});

describe("Velocity's delivery facts", () => {
  const html = projectPanel();

  it("lists delivery as plain facts, each completion linked to its task record", () => {
    expect(html).toMatch(/<h3 id="[^"]+" class="t-label">Delivery · last 7 days<\/h3>/);
    expect(html).toContain('<dt class="t-small">Request to completion</dt><dd class="t-small grow">Median 30 h, longest 2 d 4 h</dd>');
    expect(html).toContain("Agents working 12 h · waiting on you 22 h · queued or merging 2 d 9 h");
    expect(html).toContain("1 retry · 1 failure");
    expect(html).toContain("515k tokens (2 of 3 measured)");
    expect(html).toContain("3 completed tasks");
    expect(html).toContain('href="#/p/ppn/task/ppn-done-1"');
    expect(html).toContain("Clinic list</a> · 2 points · 9 h from request · 1 attempt · usage not measured");
  });

  it("marks unavailable measurements with the unknown glyph and words, never a zero", () => {
    const quiet = fixtureVelocity("nothing", "Nothing", TODAY);
    const out = renderToStaticMarkup(createElement(VelocityPanel, { view: quiet, who: "Nothing", table: createElement(DayTable, { view: quiet, caption: "c" }) }));
    expect(out).toMatch(/<div class="row" data-unavailable="true"><dt class="t-small">Request to completion<\/dt><dd class="t-small grow"><span aria-hidden="true">.*?<\/span>Not available: nothing completed in the last 7 days<\/dd>/);
    expect(out).toContain("Not available: no agent work completed");
    expect(out).not.toContain("completed tasks</summary>");
  });
});

describe("the Portfolio's Velocity view", () => {
  const html = renderToStaticMarkup(createElement(VelocityPanel, { view: all, who: "The portfolio", table: createElement(ProjectTable, { view: all }) }));

  it("sums every Project and tables them busiest first, then All", () => {
    expect(html).toContain("The portfolio merged 40 points in the last 7 days, down from 44.");
    expect(html).toContain("<caption>Portfolio velocity by Project, points</caption>");
    const rows = [...html.matchAll(/<tr><th scope="row">([^<]+)<\/th>((?:<td>\d+<\/td>)+)<\/tr>/g)].map((m) => [m[1], m[2].replace(/<\/?td>/g, " ").trim().split(/\s+/).map(Number)]);
    expect(rows).toEqual([
      ["Private Practice Now", [21, 14, 26, 18, 3]],
      ["Arcadia", [15, 22, 20, 21, 4]],
      ["NumberTrek", [4, 8, 6, 8, 0]],
      ["All", [40, 44, 52, 47, 7]]
    ]);
  });
});

describe("where Velocity lives", () => {
  it("has a portfolio place and a Project tab, each a round trip", () => {
    expect(parse("#/velocity")).toEqual({ name: "velocity" });
    expect(href({ name: "velocity" })).toBe("#/velocity");
    expect(parse("#/p/ppn/velocity")).toEqual({ name: "project", slug: "ppn", tab: "velocity", sheet: null });
    expect(href({ name: "project", slug: "ppn", tab: "velocity", sheet: null })).toBe("#/p/ppn/velocity");
    expect(placeName({ name: "velocity" })).toBe("Velocity");
  });

  it("is one of every Project's views by default, with no switch", () => {
    expect(VIEWS.at(-1)).toBe("velocity");
  });
});
