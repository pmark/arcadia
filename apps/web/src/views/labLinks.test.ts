/**
 * Lab links (task "Open Lab experiment and preview links in a new tab"): an
 * experiment, its share link and a preview open in a new tab with
 * rel="noopener" and say so to screen readers; a link inside the Operator
 * app (the project an experiment became) keeps the same tab.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureLab } from "../client/lab.ts";
import type { LabExperiment } from "../contract/lab.ts";
import { Copies, ExperimentRow, PreviewLinks } from "./Lab.tsx";
import { PlaceRow } from "../components/Places.tsx";

const experiment: LabExperiment = {
  name: "tide-clock",
  title: "Tide clock",
  about: "",
  href: "/lab/tide-clock/",
  share: "https://lab.example.dev/tide-clock/",
  graduated: { slug: "tide-clock", title: "Tide Clock" }
};

const row = (x: LabExperiment) => renderToStaticMarkup(createElement("ul", null, createElement(ExperimentRow, { experiment: x })));

describe("Lab links", () => {
  const html = row(experiment);

  it("opens an experiment in a new tab with rel=noopener, and says so", () => {
    expect(html).toContain('<a class="btn btn-quiet" href="/lab/tide-clock/" target="_blank" rel="noopener" aria-label="Open it: Tide clock, opens in a new tab">Open it</a>');
  });

  it("keeps the experiment's own page in the app, in the same tab", () => {
    expect(html).toContain('<a class="grow lab-title" href="#/lab/tide-clock">Tide clock<span aria-hidden="true"> ›</span></a>');
  });

  it("opens the share link in a new tab and its name says so", () => {
    expect(html).toContain('href="https://lab.example.dev/tide-clock/" target="_blank" rel="noopener" aria-label="Share link for Tide clock, opens in a new tab">Share link</a>');
  });

  it("opens each preview page in a new tab with rel=noopener, and says so", () => {
    const preview = renderToStaticMarkup(createElement(PreviewLinks, { links: [{ title: "Tide clock", href: "http://127.0.0.1:5199/tide-clock/" }] }));
    expect(preview).toBe('<div class="row lab-links"><a class="btn btn-primary" href="http://127.0.0.1:5199/tide-clock/" target="_blank" rel="noopener">Open Tide clock<span class="sr-only"> (opens in a new tab)</span></a></div>');
    expect(renderToStaticMarkup(createElement(PreviewLinks, { links: [] }))).toBe("");
  });

  it("lists each worker's copy under Being built, with a Preview press named for it", () => {
    const copies = renderToStaticMarkup(createElement(Copies, { copies: [{ id: "0123456789ab", branch: "loop/task_rush-att_1", subject: "Fix the water level", at: null }], client: fixtureLab() }));
    expect(copies).toContain("Being built");
    expect(copies).toContain("Fix the water level");
    expect(copies).toContain('aria-label="Preview: Fix the water level"');
  });

  it("keeps a link inside the app (the project it became) in the same tab", () => {
    const inApp = html.match(/<a href="[^"]*">Tide Clock<\/a>/)?.[0];
    expect(inApp).toBeDefined();
    expect(inApp).not.toContain("target=");
    expect(inApp).not.toContain("new tab");
  });

  it("opens a Where-it-runs link in a new tab with rel=noopener, and says so", () => {
    const place = renderToStaticMarkup(createElement(PlaceRow, { link: { kind: "live", name: "Lab site", url: "https://lab.example.dev/" }, away: false }));
    expect(place).toContain('target="_blank" rel="noopener noreferrer" aria-label="Lab site, live, lab.example.dev, opens in a new tab."');
  });
});
