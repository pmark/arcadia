// Real Operator app and Lab repository. Only external delivery and link metadata are faked.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { operatorAppHandler } from "../../apps/web/server/host.ts";
import { copyTemplate, createLab } from "../../apps/web/server/lab.ts";
import { OUT } from "../../apps/web/server/labSitePublish.ts";
import { createFixtureSource } from "../../apps/web/src/fixtures/source.ts";
import { listFiles } from "../fixtures/labSiteFixture.mjs";

const TEMPLATE = resolve(import.meta.dirname, "../../templates/lab");
const ADDRESS = "https://lab.example.workers.dev/";
const KEY = "fixture-only-cloudflare-key";
const PRIVATE = ["fixture-hidden-experiment", "fixture-private-note", "fixture-attached-picture", "fixture-test", "fixture-patch", KEY];
const POST = "Two new experiments are ready to try.";
const QA = "test-results/qa/lab-site";
let dist: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dist = mkdtempSync(join(tmpdir(), "lab-site-app-"));
  await promisify(execFile)("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { timeout: 90_000 });
});

test.afterAll(() => {
  if (dist) rmSync(dist, { recursive: true, force: true });
});

for (const [size, width, height] of [["phone", 390, 844], ["laptop", 1280, 800]] as const) {
  test(`curate and publish a Lab site on a ${size}`, async ({ browser }, info) => {
    const root = mkdtempSync(join(tmpdir(), "lab-site-walk-"));
    const folder = join(root, "lab");
    const stateDir = join(root, "state");
    const keyFile = join(root, "test-keys");
    let server: Server | undefined;
    try {
      const put = (file: string, body: string) => {
        const path = join(folder, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
      };
      copyTemplate(TEMPLATE, folder);
      for (const [id, title, body] of [["kites", "Kites", "Fly a kite"], ["tides", "Tides", "Watch the tide"], ["private", "Private", PRIVATE[0]]]) {
        put(`experiments/${id}/experiment.json`, JSON.stringify({ title }));
        put(`experiments/${id}/index.html`, `<h1>${body}</h1>`);
      }
      put("experiments/kites/notes/notes.md", PRIVATE[1]);
      put("experiments/kites/notes/attached.png", PRIVATE[2]);
      put("experiments/tides/tests/example.test.js", PRIVATE[3]);
      put("experiments/tides/fix.patch", PRIVATE[4]);
      put("site/covers/private.png", PRIVATE[2]);
      writeFileSync(keyFile, `CLOUDFLARE_API_TOKEN=${KEY}\n`, { mode: 0o600 });
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], { cwd: folder });
      git("init", "-q", "-b", "main");
      git("add", ".");
      git("commit", "-qm", "Create the made-up Lab");

      const fixtures = createFixtureSource();
      const portfolio = await fixtures.portfolio();
      const project = await fixtures.project(portfolio.projects[0].slug);
      const source = {
        ...fixtures,
        portfolio: async () => ({ ...portfolio, projects: [{ ...portfolio.projects[0], slug: "lab", title: "Lab" }] }),
        project: async () => ({ ...project, slug: "lab", title: "Lab", repoPath: folder, tasks: [] })
      };
      const commands: string[] = [];
      let published: Map<string, Buffer> | undefined;
      const lab = createLab({
        source, stateDir,
        env: { ARCADIA_SECRETS_FILE: keyFile },
        capture: async () => { throw new Error("Use the fixture's title cards"); },
        wrangler: async (args, dir, env) => {
          commands.push(args[0]);
          expect(env.CLOUDFLARE_API_TOKEN).toBe(KEY);
          if (args[0] === "deployments") {
            expect(args[1]).toBe("status");
            return { kind: "ok", output: JSON.stringify({ versions: [{ version_id: "00000000-0000-0000-0000-000000000001", percentage: 100 }] }) };
          }
          if (args[0] === "deploy") {
            expect(JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8")).assets.directory).toBe(`./${OUT}`);
            const output = join(dir, OUT);
            published = new Map(listFiles(output).map((file: string) => [file, readFileSync(join(output, file))]));
          }
          return { kind: "ok" };
        },
        fetch: {
          resolve: async () => ["93.184.216.34"],
          get: async (url) => {
            const bytes = url.origin === "https://example.com" ? Buffer.from("<title>Field guide</title>") :
              url.origin === new URL(ADDRESS).origin && url.searchParams.has("build") ? published?.get("index.html") : undefined;
            return { status: bytes ? 200 : 404, type: "text/html", location: null, body: (async function* () { if (bytes) yield bytes; })(), close: () => {} };
          }
        }
      });
      server = createServer(operatorAppHandler({ source, lab, distDir: dist, authenticateActivation: () => true }));
      await new Promise<void>((ready, fail) => server!.once("error", fail).listen(0, "127.0.0.1", ready));
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: size === "phone", serviceWorkers: "block" });
      try {
        await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        await page.goto(`${origin}/#/lab`);
        await page.getByRole("link", { name: "Your site", exact: true }).click();
        for (const title of ["Kites", "Tides"]) {
          const toggle = page.getByRole("switch", { name: `${title} on your site` });
          await expect(toggle).toHaveAttribute("aria-checked", "false");
          await toggle.click();
          await expect(toggle).toHaveAttribute("aria-checked", "true");
        }
        await expect(page.getByRole("switch", { name: "Private on your site" })).toHaveAttribute("aria-checked", "false");

        await button("Add to your site").click();
        const box = page.getByLabel("An https: address, or a post");
        await box.fill("https://example.com/guide");
        await button("Add").click();
        await expect(page.getByRole("heading", { name: "Links", exact: true })).toBeVisible();
        await box.fill(POST);
        await page.getByLabel("Its title (optional)").fill("Lab news");
        await button("Add the post").click();
        await expect(page.getByRole("heading", { name: "Posts, newest first" })).toBeVisible();

        await button("Your site").click();
        await page.getByRole("button", { name: /^Front page/ }).first().click();
        await button("Arrange this page").click();
        await page.getByRole("button", { name: /^Tides, small,/ }).click();
        await button("Earlier").click();
        await button("Large").click();
        await page.getByRole("group", { name: "Look", exact: true }).getByRole("button", { name: "Night" }).click();
        await expect(page.locator(".arrange-page")).toHaveAttribute("data-scheme", "dark");
        await page.screenshot({ path: `${QA}/${size}-arrange.png`, fullPage: true });

        for (const [layout, title] of [["Feed", "News"], ["Wall", "Experiments wall"], ["Gallery", "Showcase"]]) {
          await button("Your site").click();
          await page.getByLabel("Add a page").fill(title);
          await page.getByRole("group", { name: "Its layout" }).getByRole("button", { name: layout }).click();
          await button("Add the page").click();
          await page.getByRole("button", { name: new RegExp(`^${title} ${layout}`) }).click();
          await button("Arrange this page").click();
          const piece = layout === "Feed" ? "Lab news" : "Kites";
          const pieces = page.locator(".arrange-page").getByRole("button");
          for (const remove of ["Kites", "Tides", "Field guide", "Lab news"].filter((name) => name !== piece)) {
            const tile = pieces.filter({ hasText: remove });
            await tile.click();
            await button("Take off").click();
            await expect(tile).toHaveCount(0);
          }
          await expect(pieces).toHaveCount(1);
          await expect(pieces.first()).toContainText(piece);
        }

        await button("Preview").click();
        const [preview] = await Promise.all([context.waitForEvent("page", { timeout: 10_000 }), page.getByRole("link", { name: "Open the preview" }).click()]);
        const cards = preview.locator("article[data-place]");
        await expect(cards).toHaveCount(4);
        await expect(cards.first()).toHaveAttribute("data-piece", "tides");
        await expect(cards.first()).toHaveAttribute("data-size", "large");
        await expect(preview.getByRole("link", { name: "Field guide" })).toBeVisible();
        await expect(preview.getByRole("link", { name: "Go to example.com" })).toHaveAttribute("href", "https://example.com/guide");
        await expect(preview.getByRole("link", { name: "Lab news" })).toBeVisible();
        await expect.poll(() => preview.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");
        const previewHtml = await (await context.request.get(preview.url())).body();
        await preview.screenshot({ path: `${QA}/${size}-preview.png`, fullPage: true });
        await preview.close();

        await page.getByLabel("Public site address").fill(ADDRESS);
        await button("Publish").click();
        await expect(page.getByRole("heading", { name: `Publish to ${ADDRESS}` })).toBeVisible();
        expect(commands).toEqual([]);
        await button("Confirm Publish").click();
        await expect(page.getByRole("link", { name: "Open your public site" })).toHaveAttribute("href", ADDRESS);
        await expect(page.getByText("The new version is live.")).toBeVisible();
        await page.screenshot({ path: `${QA}/${size}-published.png`, fullPage: true });

        expect(commands.filter((command) => command !== "deployments")).toEqual(["whoami", "deploy"]);
        expect(published?.get("index.html")).toEqual(previewHtml);
        const files = [...published!.keys()];
        const embeds = ["example-com", "kites", "lab-news", "tides"].flatMap((id) => ["banner", "button", "card", "player"].map((show) => `embed/${id}/${show}/index.html`));
        expect(files).toEqual([
          "_headers", "embed.js", ...embeds, "example-com/index.html", "experiments-wall/index.html", "experiments-wall/other/index.html", "feed.xml", "fonts/OFL.txt", "fonts/public-sans.woff2",
          "hot.json", "index.html", "kites/index.html", "lab-news/index.html", "lab-site.json", "news/index.html", "pieces/kites/experiment.json",
          "pieces/kites/index.html", "pieces/tides/experiment.json", "pieces/tides/index.html",
          "play/kites/index.html", "play/shell.css", "play/shell.js", "play/tides/index.html", "showcase/index.html", "showcase/kites/index.html", "site.css", "site.js", "tides/index.html"
        ]);
        for (const [file, bytes] of published!) for (const marker of PRIVATE) expect(bytes.includes(marker), file).toBe(false);
        expect(published!.get("lab-news/index.html")?.toString()).toContain(POST);
        await info.attach("published-files", { body: files.join("\n"), contentType: "text/plain" });
      } finally {
        await context.close();
      }
    } finally {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((ready) => server!.close(() => ready()));
      rmSync(root, { recursive: true, force: true });
    }
  });
}
