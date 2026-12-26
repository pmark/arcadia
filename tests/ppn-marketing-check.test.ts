import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkMarketing } from "../scripts/check-ppn-marketing.mjs";

const origin = "https://privatepracticenow.com";
const consultation = "/contact/?topic=consultation";
const now = new Date("2026-12-26T12:00:00Z");
const pages = new Map([
  ["/discoverability/", `<a href="/snapshot/">Snapshot</a><a href="${consultation}">Request a free consultation</a>`],
  ["/snapshot/", `<div id="snapshot-form"></div><a href="${consultation}">Consultation</a>`],
  [consultation, '<h1 id="contact-title">Contact</h1>'],
]);

function fixture(overrides = new Map<string, Response>()) {
  return async (url: URL, options: RequestInit) => {
    expect(url.origin).toBe(origin);
    expect(options.method ?? "GET").toBe("GET");
    expect(options.redirect).toBe("manual");
    const path = url.pathname + url.search;
    return overrides.get(path) ?? new Response(pages.get(path), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  };
}

describe("PPN experiment checks", () => {
  it("checks that the draft points people to the verified consultation path", async () => {
    const draft = readFileSync(
      new URL("../docs/ppn-discoverability/referral-link-test.md", import.meta.url), "utf8",
    );
    expect(draft).toContain(`[Request a free consultation](${origin}${consultation})`);
    await expect(checkMarketing(origin, { now, fetchPage: fixture() }))
      .resolves.toMatchObject({ status: "pass", paths: 3, failures: [] });
  });

  it("raises a path-specific alert during a simulated outage and passes after recovery", async () => {
    const broken = fixture(new Map([[consultation, new Response(null, { status: 404 })]]));
    const alert = await checkMarketing(origin, { now, fetchPage: broken });
    expect(alert).toMatchObject({ status: "alert", failures: [expect.stringContaining(`${consultation} expected 200 HTML, got HTTP 404`)] });
    const recovered = await checkMarketing(origin, { now, fetchPage: fixture() });
    expect(recovered).toMatchObject({ status: "pass", failures: [] });
  });

  it("detects a changed link or a 200 fallback page", async () => {
    const fetchPage = fixture(new Map([
      ["/discoverability/", new Response('<a href="/snapshot/">Snapshot</a>Request a free consultation', { headers: { "content-type": "text/html" } })],
      [consultation, new Response("<h1>Home</h1>", { headers: { "content-type": "text/html" } })],
    ]));
    await expect(checkMarketing(origin, { now, fetchPage })).resolves.toMatchObject({
      status: "alert",
      failures: [
        `/discoverability/ missing link to ${consultation}`,
        expect.stringContaining(`${consultation} missing page marker`),
      ],
    });
  });

  it("requires fact revalidation on the ledger review date even when paths pass", async () => {
    const facts = JSON.parse(readFileSync(
      new URL("../docs/ppn-discoverability/marketing-facts.json", import.meta.url), "utf8",
    )) as { reviewOn: string };
    await expect(checkMarketing(origin, {
      now: new Date(`${facts.reviewOn}T00:00:00Z`),
      fetchPage: fixture(),
    })).resolves.toMatchObject({
      status: "alert",
      failures: [`Public facts need review (due ${facts.reviewOn})`],
    });
  });
});
