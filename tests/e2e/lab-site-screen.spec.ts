/** Your site, #/lab/site, on the app's fixtures, built once and served from memory as in room-display.ts; screenshots in test-results/lab-site-screen/. */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Browser } from "@playwright/test";
import { fixtureLab } from "../../apps/web/src/client/lab.ts";
import { fixtureLabSite } from "../../apps/web/src/client/labSite.ts";
import { OPERATOR_API_PREFIX } from "../../apps/web/src/contract/operator.ts";

const ORIGIN = "http://site.test";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
let root = "";
let dist = "";

async function open(browser: Browser, width: number, height: number, scheme: "light" | "dark", publish?: { presses: string[] }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, serviceWorkers: "block" });
  await context.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = normalize(join(dist, path === "/" ? "index.html" : path));
    try {
      if (!file.startsWith(dist)) throw new Error("outside");
      return route.fulfill({ status: 200, body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      return route.fulfill({ status: 200, body: readFileSync(join(dist, "index.html")), contentType: "text/html" });
    }
  });
  if (publish) {
    const site = await fixtureLabSite().open();
    const preview = { ...await fixtureLabSite().preview(), href: "/private-preview/" };
    const address = "https://lab.example.workers.dev/";
    await context.route(`${ORIGIN}${OPERATOR_API_PREFIX}/**`, async (route) => {
      const pathname = new URL(route.request().url()).pathname.slice(OPERATOR_API_PREFIX.length);
      if (pathname === "/lab") return route.fulfill({ json: await fixtureLab().view() });
      if (pathname === "/lab/site") return route.fulfill({ json: site });
      if (pathname === "/lab/site/publish") {
        const { op } = route.request().postDataJSON();
        publish.presses.push(op as string);
        return route.fulfill({ json: op === "review" ? { address, preview, confirmation: "fixture-confirmation", legacy: ["The old Lab still shows: tide-clock."] } : { address, view: { ...site, publicAddress: address } } });
      }
      return route.fulfill({ status: 404, json: {} });
    });
  }
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/${publish ? "" : "?source=fixtures"}#/lab/site`);
  await expect(page.getByRole("heading", { name: "Your site" })).toBeVisible();
  return page;
}

test.describe("Your site", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = mkdtempSync(join(tmpdir(), "arcadia-lab-site-"));
    dist = join(root, "dist");
    await promisify(execFile)("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { timeout: 90_000 });
  });
  test.afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  for (const scheme of ["light", "dark"] as const)
    for (const [name, width, height] of [["phone", 390, 844], ["laptop", 1280, 800]] as const)
      test(`shows pages, a switch per experiment and the changes only you can see: ${name}, ${scheme}`, async ({ browser }) => {
        const page = await open(browser, width, height, scheme);
        await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
        await expect(page.locator(".site-thumb")).toHaveCount(2);
        const switches = page.getByRole("switch", { name: /on your site$/ });
        await expect(switches).toHaveCount(3);
        await expect(page.getByText("Goes up when you publish")).toBeVisible();
        await expect(page.locator(".site-bar")).toContainText("2 changes only you can see");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        for (const box of await Promise.all((await switches.all()).map((s) => s.boundingBox()))) expect(box!.height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: `test-results/lab-site-screen/${name}-${scheme}.png`, fullPage: true });
      });

  test("a switch, a new page, taking one off and Undo", async ({ browser }) => {
    const page = await open(browser, 390, 844, "light");
    await page.getByRole("switch", { name: "Tide clock on your site" }).click();
    await expect(page.getByRole("switch", { name: "Tide clock on your site" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".site-bar")).toContainText("3 changes");
    await page.getByLabel("Add a page").fill("Art");
    await page.getByRole("button", { name: "Add the page" }).click();
    await expect(page.locator(".site-page-row")).toHaveCount(3);
    await page.locator(".site-page-row", { hasText: "Games" }).click();
    await page.getByRole("button", { name: "Take this page off" }).click();
    await expect(page.locator(".site-page-row")).toHaveCount(2);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".site-page-row").nth(1)).toContainText("Games");
  });

  test("on a narrow screen, review and Cancel send nothing until Confirm Publish is pressed", async ({ browser }) => {
    const presses: string[] = [];
    const page = await open(browser, 320, 720, "light", { presses });
    await page.getByText("First time? Connect Cloudflare").click();
    await expect(page.getByText("wrangler login")).toBeVisible();
    await expect(page.getByText(/https:\/\/[a-z0-9-]+\.you\.workers\.dev/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOT) await page.getByText("First time? Connect Cloudflare").locator("xpath=ancestor::section").screenshot({ path: process.env.SHOT });
    await page.getByLabel("Public site address").fill("https://lab.example.workers.dev/");
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    await publish.evaluate((button: HTMLButtonElement) => button.click());
    expect(presses).toEqual([]);
    await publish.click();
    await expect(page.getByRole("heading", { name: "What will change" })).toBeVisible();
    await expect(page.getByText("The old Lab still shows: tide-clock.")).toBeVisible();
    expect(presses).toEqual(["review"]);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "Confirm Publish" })).toHaveCount(0);
    expect(presses).toEqual(["review"]);
    await publish.click();
    await page.getByRole("button", { name: "Confirm Publish" }).press("Enter");
    await expect(page.getByRole("link", { name: "Open your public site" })).toHaveAttribute("href", "https://lab.example.workers.dev/");
    expect(presses).toEqual(["review", "review", "confirm"]);
  });
});
