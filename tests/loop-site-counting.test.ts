// Counting a site from its first Publish (src/loop/siteCounting.ts): the parts that need no build.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countDetailsProblem, dailyJobs, policyBlocks, sharedTag, syncReportEntry } from "../src/loop/siteCounting.js";

describe("site counting", () => {
  it("reads the daily report job's config and report folder from the host's launchd plist", () => {
    const home = mkdtempSync(path.join(tmpdir(), "site-counting-home-"));
    mkdirSync(path.join(home, "Library", "LaunchAgents"), { recursive: true });
    writeFileSync(path.join(home, "Library", "LaunchAgents", "example.site-analytics.plist"), `<?xml version="1.0"?><plist><dict><key>ProgramArguments</key><array>
      <string>/usr/bin/node</string><string>/x/site-analytics/collector/run.mjs</string>
      <string>--config</string><string>/Users/you/Library/Application Support/site-analytics/a&amp;b.json</string>
      <string>--out</string><string>/Users/you/reports</string></array></dict></plist>`);
    writeFileSync(path.join(home, "Library", "LaunchAgents", "other.plist"), "<plist><string>--config</string><string>/elsewhere.json</string></plist>");
    expect(dailyJobs(home)).toEqual([{ config: "/Users/you/Library/Application Support/site-analytics/a&b.json", out: "/Users/you/reports" }]);
    expect(dailyJobs(path.join(home, "none"))).toEqual([]);
  });

  it("says what in a security policy stops Cloudflare's tag", () => {
    expect(policyBlocks("default-src 'self'")).toHaveLength(2);
    expect(policyBlocks("default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com")).toEqual([]);
    expect(policyBlocks("script-src *.cloudflareinsights.com; connect-src https:")).toEqual([]);
    expect(policyBlocks("script-src 'nonce-abc' 'strict-dynamic' https://static.cloudflareinsights.com")).toEqual(["its scripts must allow https://static.cloudflareinsights.com"]);
    expect(policyBlocks("img-src 'self'")).toEqual([]);
  });

  it("checks the details it keeps", () => {
    expect(countDetailsProblem({ hosts: ["example.com"], skip: ["games"], config: "/a/sites.json" })).toBeNull();
    expect(countDetailsProblem({ skip: ["../up"] })).toMatch(/Folders/);
    expect(countDetailsProblem({ config: "relative.json" })).toMatch(/absolute/);
    expect(countDetailsProblem({ secret: "x" })).toMatch(/Not a counting setting/);
  });

  it("never writes to a config it can't use, and finds the tag another site on the domain uses", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "site-counting-config-"));
    const file = path.join(dir, "sites.json");
    writeFileSync(file, JSON.stringify({ sites: [{ key: "a" }, { key: "a" }] }));
    expect(syncReportEntry(file, { key: "b", counted: true, name: "B", url: "https://b.example/", siteTag: "e".repeat(32), hosts: ["b.example"] })).toMatchObject({ state: "bad", words: expect.stringContaining("two sites in it share a key") });
    writeFileSync(file, JSON.stringify({ sites: [{ key: "a", siteTag: "e".repeat(32) }] }));
    expect(syncReportEntry(file, { key: "b", counted: true, name: "B", url: "https://b.example/", siteTag: "f".repeat(32), hosts: ["b.example"] })).toMatchObject({ state: "bad", words: expect.stringContaining("no account") });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ sites: [{ key: "a", siteTag: "e".repeat(32) }] });
    writeFileSync(file, JSON.stringify({ sites: [{ key: "a", url: "https://www.example.com/", siteTag: "e".repeat(32) }] }));
    expect(sharedTag(file, "shop.example.com")).toBe("e".repeat(32));
    expect(sharedTag(file, "example.org")).toBeNull();
  });

  it("never looks for, creates or tests a key: no Keychain, no process, no network", () => {
    const source = readFileSync(path.join(import.meta.dirname, "..", "src", "loop", "siteCounting.ts"), "utf8");
    expect(source).not.toMatch(/child_process|fetch\(|security (?:find|add)-|keychain|SITE_ANALYTICS_TOKEN|process\.env/i);
  });
});
