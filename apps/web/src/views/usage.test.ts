import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SiteCountingPanel, UsagePanel, valueWords, weekWords } from "./Usage.tsx";
import { fixtureSiteCounting, fixtureUsage } from "../fixtures/usage.ts";

const render = (slug: string, title: string) => renderToStaticMarkup(createElement(UsagePanel, { view: fixtureUsage(slug, title, "2026-12-30") }));

describe("a Project's Customers section", () => {
  it("explains a lost report once, keeps each number unknown and clears on recovery", () => {
    const view = fixtureUsage("ppn", "Example", "2026-12-30");
    const why = "No report is set up for this product on this host.";
    const lines = view.lines.map((line) => ({ ...line, metric: { state: "not-connected" as const, why } }));
    const counting = { choice: "counted" as const, check: "unknown" as const, label: "Counted, can't be checked", words: "No daily report is set up.", source: null, asOf: null };
    const disconnected = () => renderToStaticMarkup(createElement(UsagePanel, { view: { ...view, counting, lines, events: null, fullReport: null } }));
    for (const html of [disconnected(), disconnected()]) {
      expect(html.split(why)).toHaveLength(2);
      expect(html).toContain("Counted, can&#x27;t be checked");
      expect(html).not.toContain(counting.words);
      for (const label of ["Visitors", "Enquiries", "Sales"]) {
        expect(html).toContain(`<h3 class="t-label">${label}</h3><p class="t-small">Unknown.`);
      }
      expect(html).not.toContain("<td>0</td>");
    }
    const restored = renderToStaticMarkup(createElement(UsagePanel, { view }));
    expect(restored).not.toContain(why);
    expect(restored).toContain("<td>142</td>");
  });

  it("keeps separate steps when two reports have the same explanation", () => {
    const view = fixtureUsage("ppn", "Example", "2026-12-30");
    const why = "The report is missing.";
    const lines = view.lines.map((line, index) => ({
      ...line, metric: { state: "not-connected" as const, why, sourceIndex: index === 2 ? 1 : 0,
        setup: index === 1 ? undefined : { page: "https://example.org", minutes: 2, access: "Read", keyPlace: line.label } }
    }));
    const html = renderToStaticMarkup(createElement(UsagePanel, { view: { ...view, lines } }));
    expect(html.split(why)).toHaveLength(3);
    expect(html.match(/Connect it:/g)).toHaveLength(2);
    expect(html).toContain("It goes in Sales.");
  });

  it("shows four weeks of visitors with their source and date, and an unknown week as unknown", () => {
    const html = render("ppn", "Private Practice Now");
    expect(html).toContain('<h2 id="usage-ppn" class="t-heading">Customers</h2>');
    expect(html).toContain("<th scope=\"row\">Dec 2 – Dec 8</th><td>118</td>");
    expect(html).toContain("<td>unknown</td>");
    expect(html).toContain("The Project&#x27;s own saved weekly report, as of Dec 29.");
    expect(html).toContain("Not connected. None of this product&#x27;s reports counts sales.");
    // Nothing unknown is drawn as zero.
    expect(html).not.toMatch(/<td>0<\/td>/);
  });

  it("shows public ratings with how many there are, and installs as not connected", () => {
    const html = render("midi", "MIDI Opener");
    expect(html).toContain("<td>4.6 of 5 (26 ratings)</td>");
    expect(html).toContain("Not connected. Arcadia can&#x27;t read App Store Connect yet");
  });

  it("gives a missing connection its one prepared step, and says when a report failed", () => {
    const html = render("numbertrek", "NumberTrek");
    expect(html).toContain("Connect it: one step, about 5 minutes");
    expect(html).toContain('href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">https://dash.cloudflare.com/profile/api-tokens</a>');
    expect(html).toContain("Make a read-only key: Custom token, Account · Account Analytics · Read, for the one account.");
    expect(html).toContain("It goes in the login Keychain item example.site-analytics.");
    expect(html).toContain("<code class=\"usage-command\">example-install-daily-report --config /path/sites.json</code>");
    expect(html.match(/Connect it:/g)).toHaveLength(1);
    expect(html.match(/hasn&#x27;t written its report/g)).toHaveLength(1);
    expect(html).toContain("Unavailable. The last daily run failed: no token was available.");
  });

  it("says whether the product is counted, shows the site's own events for seven days, and opens the full daily report", () => {
    const html = render("ppn", "Private Practice Now");
    expect(html).toContain("<strong>Counted, checked.</strong> Visits are in the daily report for 2026-12-29.");
    expect(html).toContain('<h3 class="t-label">Events</h3>');
    expect(html).toContain("<th scope=\"col\">Dec 23 – Dec 29</th>");
    expect(html).toContain("<th scope=\"row\"><code>game_played</code></th><td>37</td>");
    expect(html).toContain("<code>share_opened</code></th><td>unknown</td>");
    expect(html).toContain("Events counted by the site, from the daily site-analytics report, the seven days to Dec 29.");
    expect(html).toContain('<a href="/api/v1/projects/ppn/usage/report" target="_blank" rel="noreferrer">Open the full daily report for Dec 29</a>');
    expect(render("midi", "MIDI Opener")).not.toContain("Open the full daily report");
    expect(render("numbertrek", "NumberTrek")).toContain("<strong>Not counted.</strong> The sample app promises families no tracking.");
  });

  it("lists every live product's counting, each kind in words, and links each to its Customers", () => {
    const html = renderToStaticMarkup(createElement(SiteCountingPanel, { view: fixtureSiteCounting(
      ["ppn", "midi", "numbertrek", "garden", "harbor", "loom"].map((slug) => ({ slug, title: slug })), "2026-12-30") }));
    expect(html).toContain('<h2 id="site-counting" class="t-heading">Counting</h2>');
    expect(html).toContain("1 needs a choice.");
    expect(html).toContain('<a href="#/p/ppn/velocity">ppn</a>');
    for (const words of ["Counted, checked.", "Counted elsewhere.", "Not counted.", "Counted, not in the daily report.", "Counted, no visits yet.", "Needs a choice."]) {
      expect(html).toContain(`<strong>${words}</strong>`);
    }
  });

  it("words weeks and values", () => {
    expect(weekWords({ start: "2026-12-23", end: "2026-12-30", value: 1 })).toBe("Dec 23 – Dec 29");
    expect(valueWords("visitors", { start: "", end: "", value: null })).toBe("unknown");
    expect(valueWords("visitors", { start: "", end: "", value: 1234 })).toBe("1,234");
    expect(valueWords("visitors", { start: "", end: "", value: 100, estimate: true })).toBe("about 100");
    expect(valueWords("ratings", { start: "", end: "", value: 4, count: 1 })).toBe("4.0 of 5 (1 rating)");
  });
});
