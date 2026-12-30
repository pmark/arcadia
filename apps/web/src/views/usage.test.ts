import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UsagePanel, valueWords, weekWords } from "./Usage.tsx";
import { fixtureUsage } from "../fixtures/usage.ts";

const render = (slug: string, title: string) => renderToStaticMarkup(createElement(UsagePanel, { view: fixtureUsage(slug, title, "2026-12-30") }));

describe("a Project's Customers section", () => {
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
    expect(html).toContain("Unavailable. The last daily run failed: no token was available.");
  });

  it("words weeks and values", () => {
    expect(weekWords({ start: "2026-12-23", end: "2026-12-30", value: 1 })).toBe("Dec 23 – Dec 29");
    expect(valueWords("visitors", { start: "", end: "", value: null })).toBe("unknown");
    expect(valueWords("visitors", { start: "", end: "", value: 1234 })).toBe("1,234");
    expect(valueWords("ratings", { start: "", end: "", value: 4, count: 1 })).toBe("4.0 of 5 (1 rating)");
  });
});
