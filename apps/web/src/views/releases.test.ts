import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleasesBody } from "./Releases.tsx";
import { href, parse } from "../client/router.ts";
import { placeName } from "../client/back.ts";
import { fixtureReleases } from "../fixtures/releases.ts";
import { releaseName, releasesSentence, unreadWords, waitWords, waitingGroups, weekName } from "../design/releases.ts";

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
    expect(html).toContain("Number Trek");
    expect(html).toContain("Version 1.4: Daily trek and calmer sounds.");
    expect(html).toMatch(/Dec 25, \d+:\d+ AM · not checked/);
    // A build's code says nothing to an operator.
    expect(html).not.toMatch(/c41f9e|b7a2d0/);
    expect(html).toContain('href="https://apps.apple.com/app/id1"');
    expect(html).toContain('href="https://ppn.example.com/"');
  });

  it("shows the four weeks before, a week with none saying so as a fact", () => {
    expect(view.weeks.map((week, i) => weekName(week, i))).toEqual(["This week", "Dec 14 – Dec 20", "Dec 7 – Dec 13", "Nov 30 – Dec 6", "Nov 23 – Nov 29"]);
    expect(html.match(/>none</g)).toHaveLength(3);
    expect(html).toContain("Not tracked, so not counted: MIDI Opener.");
  });

  it("lists finished work not yet with customers by who it waits on, and since when", () => {
    expect(waitingGroups(view.waiting).map((group) => group.waitsOn)).toEqual(["operator", "outside"]);
    expect(html).toContain("Waits on you");
    expect(html).toContain("Waits on someone outside");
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
    expect(shown).toContain("added later");
    expect(shown).toContain("1 deploy that week can&#x27;t be judged, so it isn&#x27;t counted (unknown).");
    expect(shown).not.toContain("5c98a1b");
  });

  it("says what a release brought, without codes, pull request numbers or file counts", () => {
    const name = (version: string, changes: string | null) => releaseName({ version, changes });
    expect(name("2026-12-19T09:30:00Z", null)).toBe("Updated");
    expect(name("2026-12-19-hotfix", null)).toBe("Version 2026-12-19-hotfix");
    expect(name("8989a0b80700e8a9f1bd", "Family Unlock screen, plus Play Billing (#48) (7 of 18 files changed since c68064a are what visitors get, like site/a.js)")).toBe("Family Unlock screen, plus Play Billing");
    expect(name("5.9", "Version 5.9: Export and Mac fixes")).toBe("Version 5.9: Export and Mac fixes");
    expect(name("5.9", null)).toBe("Version 5.9");
    expect(name("1234567", null)).toBe("Version 1234567");
    expect(name("2026-12-19", null)).toBe("Updated");
    for (const empty of [null, "page-e8546c25fe14 → page-3c9f250cc78b", "Release 2026-12-19 (2) (#98)", "Merge pull request #80 from someone/main"]) expect(name("page-3c9f250cc78b", empty)).toBe("Updated");
  });

  it("names the products that couldn't be read once, in one sentence", () => {
    expect(unreadWords(view)).toBeNull();
    const unread = ["Garden", "Pond"].map((title) => ({ slug: title.toLowerCase(), title, channels: [] }));
    expect(unreadWords({ ...view, unread })).toBe("There may be more: Garden and Pond couldn't be read last time.");
  });

  it("states facts only: no streak, score, comparison or reminder", () => {
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/streak|score|in a row|goal|target|↑|↓|up \d|down \d|remember|don['’]t forget|keep it up|great/i);
  });
});
