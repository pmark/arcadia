/** Your site, #/lab/site, on the app's fixtures, built once and served from memory as in room-display.ts; screenshots in test-results/lab-site-screen/. */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Browser } from "@playwright/test";

const ORIGIN = "http://site.test";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
let root = "";
let dist = "";

async function open(browser: Browser, width: number, height: number, scheme: "light" | "dark") {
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
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/?source=fixtures#/lab/site`);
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
});
