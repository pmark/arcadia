import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleasesBody } from "./Releases.tsx";
import { href, parse } from "../client/router.ts";
import { placeName } from "../client/back.ts";
import { fixtureReleases } from "../fixtures/releases.ts";
import { releasesSentence, waitWords, waitingGroups, weekName } from "../design/releases.ts";

const view = fixtureReleases("2026-12-27");
const html = renderToStaticMarkup(createElement(ReleasesBody, { view }));

describe("the Releases view", () => {
  it("has its own place", () => {
    expect(parse("#/releases")).toEqual({ name: "releases" });
    expect(href({ name: "releases" })).toBe("#/releases");
    expect(placeName({ name: "releases" })).toBe("Releases");
  });

  it("leads with this week's releases by product, each with a link where a customer finds it", () => {
    expect(releasesSentence(view)).toBe("2 releases reached customers this week: Private Practice Now 1, Number Trek 1.");
    expect(html.indexOf("This week")).toBeLessThan(html.indexOf("Dec 14 – Dec 20"));
    expect(html).toMatch(/<h3 class="t-label">Number Trek<\/h3>/);
    expect(html).toContain("1.4 on App Store, usable Dec 25");
    expect(html).toContain('href="https://apps.apple.com/app/id1"');
    expect(html).toContain('href="https://ppn.example.com/"');
  });

  it("shows the four weeks before, a week with none saying so as a fact", () => {
    expect(view.weeks.map((week, i) => weekName(week, i))).toEqual(["This week", "Dec 14 – Dec 20", "Dec 7 – Dec 13", "Nov 30 – Dec 6", "Nov 23 – Nov 29"]);
    expect(html.match(/No releases reached customers\./g)).toHaveLength(3);
    expect(html).toContain("Not tracked, so not counted: MIDI Opener.");
  });

  it("lists finished work not yet with customers by who it waits on, and since when", () => {
    expect(waitingGroups(view.waiting).map((group) => group.waitsOn)).toEqual(["operator", "outside"]);
    expect(html).toContain("Waits on: You");
    expect(html).toContain("Waits on: Someone outside");
    expect(waitWords(view.waiting[0], view.timeZone)).toBe("Waits on you since Dec 26, 2:10 PM.");
    expect(html).toContain('href="#/board/DEPLOY-INTAKE"');
    expect(html).toContain("Sent to the App Store; Apple&#x27;s public listing doesn&#x27;t show it yet (in review).");
  });

  it("marks a release added later from public evidence, and lists a deploy that can't be judged without counting it", () => {
    const week = view.weeks[1];
    const later = {
      ...view,
      weeks: [{ ...week, products: [
        ...week.products.filter((product) => product.slug !== "trek"),
        { slug: "number-trek", title: "Number Trek", releases: [{ version: "df8f5ae", channel: "site:https://numbertrek.com/", link: "https://numbertrek.com/", firstUsableAt: "2026-12-16T17:21:22Z", changes: "Release 2026-12-16", addedLater: true as const }],
          unknown: [{ version: "5c98a1b", channel: "site:https://numbertrek.com/", link: "https://numbertrek.com/", firstUsableAt: "2026-12-15T23:17:04Z", changes: null }] }
      ] }]
    };
    const shown = renderToStaticMarkup(createElement(ReleasesBody, { view: later }));
    expect(shown).toContain("Release 2026-12-16 (added later)");
    expect(shown).toContain("1 deploy that week can&#x27;t be judged, so it isn&#x27;t counted (unknown).");
    expect(shown).not.toContain("5c98a1b");
  });

  it("states facts only: no streak, score, comparison or reminder", () => {
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/streak|score|in a row|goal|target|↑|↓|up \d|down \d|remember|don['’]t forget|keep it up|great/i);
  });
});
