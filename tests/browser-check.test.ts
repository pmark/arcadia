/**
 * The one browser-check command (docs/browser-checks.md): it opens only
 * Operator's sample data served on this Mac, in Playwright's own Chromium with
 * a throwaway profile, and refuses any other address.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askOptions } from "../src/loop/permit.js";
import { plainForPermit, routineTemplate } from "../src/loop/plain.js";
// @ts-expect-error: plain .mjs check scripts carry no types.
import { CHECK_ORIGINS, SAMPLE_ORIGIN, launchCheckBrowser, launchOptions, placeRefusal, refusal } from "../apps/web/scripts/check-browser.mjs";
// @ts-expect-error: plain .mjs check scripts carry no types.
import { CHECKS, PLACES, SIZES, parseArgs, placeAddress } from "../apps/web/scripts/browser-check.mjs";

const RUNNER = path.resolve(import.meta.dirname, "../apps/web/scripts/browser-check.mjs");

describe("which addresses a browser check may open", () => {
  it("allows Operator's sample origins and what a page makes itself", () => {
    expect(CHECK_ORIGINS).toContain(SAMPLE_ORIGIN);
    for (const address of [
      `${SAMPLE_ORIGIN}/?source=fixtures#/projects`,
      `${SAMPLE_ORIGIN}/assets/index.js`,
      "http://app.test/index.html",
      "http://card-patterns.test/",
      "about:blank",
      "data:image/png;base64,AAAA",
      `blob:${SAMPLE_ORIGIN}/0b4a6a9e-0000-4000-8000-000000000000`
    ]) expect(refusal(address), address).toBeNull();
  });

  it("refuses every other address: the web, the operator's live Operator, other ports, files and browser pages", () => {
    for (const address of [
      "https://example.com/",
      "http://example.com/",
      "https://operator.test/",
      "http://operator.test:8080/",
      "http://127.0.0.1:3020/",
      "http://localhost:3030/?source=fixtures",
      "http://[::1]:3020/",
      "http://192.168.1.10/",
      "ws://127.0.0.1:3020/live",
      "file:///Users/someone/Library/Application%20Support/Google/Chrome/Default/Cookies",
      "chrome://settings/",
      "javascript:alert(1)",
      "http://user:secret@operator.test/",
      "blob:https://example.com/0b4a6a9e-0000-4000-8000-000000000000",
      "",
      "not an address"
    ]) expect(refusal(address), address).toMatch(/opens only Operator's sample data served on this Mac/);
  });

  it("takes a place as world, a hash route or a sample address that asks for sample data", () => {
    expect(placeRefusal("world")).toBeNull();
    expect(placeRefusal("#/p/arcadia")).toBeNull();
    expect(placeRefusal(`${SAMPLE_ORIGIN}/?source=fixtures&world=0#/display`)).toBeNull();
    expect(placeRefusal(`${SAMPLE_ORIGIN}/#/display`)).toMatch(/source=fixtures/);
    expect(placeRefusal("http://app.test/?source=fixtures")).toMatch(/not Operator's sample data/);
    expect(placeRefusal("https://example.com/?source=fixtures")).toMatch(/not Operator's sample data/);
    expect(placeRefusal("#/<script>")).not.toBeNull();
    for (const place of PLACES) expect(placeRefusal(place), place).toBeNull();
    for (const place of PLACES) expect(new URL(placeAddress(place)).searchParams.get("source"), place).toBe("fixtures");
  });
});

describe("the check browser's launch", () => {
  it("is Playwright's own Chromium in one process, never another browser or a kept profile", () => {
    const options = launchOptions();
    expect(options.headless).toBe(true);
    expect(options).not.toHaveProperty("executablePath");
    expect(options).not.toHaveProperty("channel");
    expect(options.args).toContain("--single-process");
    expect(options.args).toContain("--proxy-bypass-list=<-loopback>");
    for (const arg of options.args) expect(arg).not.toMatch(/user-data-dir|remote-debugging-port|profile-directory|load-extension/);
  });
});

describe("the command's arguments", () => {
  it("runs the tour and the default checks at phone and laptop sizes with no names", () => {
    const parsed = parseArgs([]);
    expect(parsed.tour).toBe(true);
    expect(parsed.checks).toEqual(Object.keys(CHECKS).filter((name) => CHECKS[name].default));
    expect(parsed.pages).toEqual([...PLACES]);
    expect(Object.keys(SIZES)).toEqual(["phone", "laptop"]);
  });

  it("takes places by themselves, and then tours only those", () => {
    expect(parseArgs(["world", "#/p/arcadia"])).toMatchObject({ tour: true, checks: [], pages: ["world", "#/p/arcadia"] });
    expect(parseArgs(["walk-away", "#/display"])).toMatchObject({ tour: true, checks: ["walk-away"], pages: ["#/display"] });
    expect(parseArgs(["walk-away"])).toMatchObject({ tour: false, checks: ["walk-away"] });
    expect(parseArgs(["https://example.com/"]).refused).toMatch(/^Refused https:\/\/example\.com\/: /);
  });

  it("refuses an unknown check or option", () => {
    expect(parseArgs(["deploy"]).refused).toMatch(/unknown check deploy/);
    expect(parseArgs(["--executable-path", "/Applications/Google Chrome.app"]).refused).toMatch(/unknown option/);
  });

  it("refuses another address before it builds or opens anything", () => {
    const out = mkdtempSync(path.join(tmpdir(), "browser-check-refused-"));
    rmSync(out, { recursive: true });
    try {
      for (const [address, how] of [["https://example.com/", "--page"], ["http://127.0.0.1:3020/#/projects", "--page"], ["file:///etc/hosts", null], ["http://localhost:3030/?source=fixtures", null]] as const) {
        const run = spawnSync(process.execPath, [RUNNER, ...(how ? [how] : []), address, "--out", out], { encoding: "utf8", timeout: 30_000 });
        expect(run.status, address).toBe(2);
        expect(run.stderr, address).toContain(`Refused ${address}`);
        expect(existsSync(out), address).toBe(false);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe("asking for the command", () => {
  it("is a routine test run for a worker in its own copy: no card for the operator", () => {
    const context = { project: "Arcadia", slug: "arcadia", workspace: "/Users/op/runs/w1/worktree", shellStartsInWorktree: true };
    for (const command of ["pnpm run test:browser", "pnpm run test:browser world '#/p/arcadia'", "pnpm run test:browser walk-away focus-period"]) {
      const ask = plainForPermit("Bash", { command }, context, askOptions("Bash", { command }));
      expect(ask.tier, command).toBe("routine");
      expect(ask.sentence, command).toMatch(/test its work/);
    }
    expect(routineTemplate(["pnpm", "run", "test:browser"])).toBe(true);
    // Another address isn't routine either: it reaches the operator as an ask, and the command refuses it anyway.
    expect(plainForPermit("Bash", { command: "pnpm run test:browser https://example.com" }, context).tier).not.toBe("routine");
  });
});

describe("in the check browser", () => {
  let browser: { newContext: (options?: object) => Promise<any>; close: () => Promise<void> } | null = null;
  let missing = "";
  const events: { kind: string; url: string }[] = [];

  beforeAll(async () => {
    try {
      browser = await launchCheckBrowser({ onEvent: (event: { kind: string; url: string }) => events.push(event) });
    } catch (error) {
      // Only a machine without Playwright's Chromium skips; any other launch failure is this test failing.
      if (!/Executable doesn't exist/.test(String(error))) throw error;
      missing = String(error).split("\n")[0];
    }
  });
  afterAll(async () => browser?.close());

  it("refuses to open another address, and to fetch from one, while a sample page works", async (context) => {
    if (!browser) return context.skip(missing);
    const page = await (await browser.newContext()).newPage();
    await page.context().route(`${SAMPLE_ORIGIN}/**`, (route: any) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>sample</title><p>Sample Operator</p>" }));
    await page.goto(`${SAMPLE_ORIGIN}/?source=fixtures`);
    expect(await page.textContent("p")).toBe("Sample Operator");
    const fetched = await page.evaluate(async () => {
      const results: string[] = [];
      for (const address of ["http://127.0.0.1:3020/api/work", "https://example.com/"]) {
        try {
          await fetch(address, { mode: "no-cors" });
          results.push(`reached ${address}`);
        } catch {
          results.push(`refused ${address}`);
        }
      }
      return results;
    });
    expect(fetched).toEqual(["refused http://127.0.0.1:3020/api/work", "refused https://example.com/"]);
    await expect(page.goto("https://example.com/")).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/);
    await expect(page.goto("http://127.0.0.1:3020/")).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/);
    const refused = events.filter((event) => event.kind === "refused").map((event) => event.url);
    expect(refused).toEqual(expect.arrayContaining(["http://127.0.0.1:3020/api/work", "https://example.com/", "http://127.0.0.1:3020/"]));
  });

  it("starts each context with an empty, throwaway profile", async (context) => {
    if (!browser) return context.skip(missing);
    const first = await browser.newContext();
    const page = await first.newPage();
    await first.route(`${SAMPLE_ORIGIN}/**`, (route: any) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>sample</p>" }));
    await page.goto(`${SAMPLE_ORIGIN}/`);
    await page.evaluate(() => localStorage.setItem("kept", "yes"));
    await first.addCookies([{ name: "kept", value: "yes", url: SAMPLE_ORIGIN }]);
    await first.close();
    const second = await browser.newContext();
    await second.route(`${SAMPLE_ORIGIN}/**`, (route: any) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>sample</p>" }));
    const again = await second.newPage();
    await again.goto(`${SAMPLE_ORIGIN}/`);
    expect(await again.evaluate(() => localStorage.getItem("kept"))).toBeNull();
    expect(await second.cookies()).toEqual([]);
    await second.close();
  });
});
