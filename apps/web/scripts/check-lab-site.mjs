import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect } from "@playwright/test";
import { register } from "tsx/esm/api";
import { buildSite, listFiles } from "../../../templates/lab/scripts/build-site.mjs";
import { siteAssets } from "../../../templates/lab/scripts/serve-site.mjs";
import worker from "../../../templates/lab/worker/index.js";
import { labSiteFixture } from "../../../tests/fixtures/labSiteFixture.mjs";
import { launchCheckBrowser } from "./check-browser.mjs";

register();
const { makeBuild, servePreview } = await import("../server/labSitePublish.ts");
const maker = "https://maker.example";
const borrower = "https://lab.example";
const templateDir = resolve("templates/lab");
const game = `<!doctype html><title>Game</title><button>Save point</button><output>Ready</output>
  <script src="../_lab/lab.js"></script><script>
  document.querySelector("button").onclick = async () => {
    const score = (await lab.get("score") ?? 0) + 1;
    await lab.set("score", score);
    document.querySelector("output").textContent = score;
  };
  </script>`;
const shows = ["player", "card", "banner", "button"];
const embedLines = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
  ${shows.map((show) => `<p><script async src="${maker}/embed.js" data-piece="tide" data-show="${show}"></script></p>`).join("")}`;
const forbidden = ["HIDDEN-EXPERIMENT-BYTES", "PRIVATE-NOTE-BYTES", "PRIVATE-PICTURE-BYTES", "PRIVATE-TEST-BYTES", "PRIVATE-PATCH-BYTES"];

function put(dir, path, content) {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

async function fulfill(route, response) {
  await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
}

// The private preview uses the real server handler and the exact retained build.
async function preview(route, dir) {
  const base = "/preview/";
  const path = new URL(route.request().url()).pathname.slice(base.length);
  const headers = new Headers();
  let sent;
  const res = {
    setHeader: (name, value) => headers.set(name, value),
    end(body) { sent = route.fulfill({ status: this.statusCode, headers: Object.fromEntries(headers), body }); }
  };
  await servePreview(res, {
    dir, templateDir, base, path: path.replace(/\/$/, ""), slashed: !path || path.endsWith("/"), query: ""
  });
  await sent;
}

const browser = await launchCheckBrowser({ origins: [maker, borrower] });
try {
  for (const look of ["newsprint", "night"]) {
    const lab = labSiteFixture({ look });
    const other = join(dirname(lab), "maker");
    const doc = JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8"));
    doc.pages[0].places.find((place) => place.piece === "tide").size = "large";
    put(lab, "site/site.json", JSON.stringify(doc));
    put(lab, "experiments/rush/index.html", game);
    put(lab, "experiments/secret/index.html", forbidden[0]);
    put(lab, "experiments/rush/notes/idea.md", forbidden[1]);
    put(lab, "experiments/rush/notes/picture.png", forbidden[2]);
    put(lab, "experiments/rush/tests/check.js", forbidden[3]);
    put(lab, "experiments/rush/fix.patch", forbidden[4]);
    const build = await makeBuild({ lab, stateDir: join(dirname(lab), "state"), templateDir, doc, live: null, titles: new Map() });
    const root = join(build.dir, "public-site");
    const files = listFiles(root);
    assert.deepEqual(files, build.files);
    assert.ok(files.includes("pieces/rush/index.html") && files.includes("covers/rush.png"));
    for (const file of files) {
      assert.doesNotMatch(file, /(?:^|\/)(?:notes|tests|secret)(?:\/|$)|\.patch$/);
      for (const bytes of forbidden) assert.equal(readFileSync(join(root, file)).includes(bytes), false, file);
    }
    const own = siteAssets(root);
    put(other, "experiments/tide/experiment.json", '{"title":"Tide Clock"}');
    put(other, "experiments/tide/index.html", game);
    const makerAssets = (shown) => {
      put(other, "site/site.json", JSON.stringify({ version: 1, name: "Maker", maker: "Juniper", pieces: [{ id: "tide", shown }] }));
      const out = join(other, shown ? "up" : "down");
      buildSite(other, { out });
      return siteAssets(out);
    };
    const up = makerAssets(true);
    const down = makerAssets(false);
    try {
      for (const width of [320, 390, 1440]) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 400, hasTouch: width < 400 });
        let assets = up;
        const counted = [];
        let hot = null;
        let release;
        const hold = new Promise((done) => { release = done; });
        const env = { get ASSETS() { return assets; }, STORE: {
          idFromName: (name) => name,
          get: () => ({ async fetch(request) {
            counted.push(Object.fromEntries(new URL(request.url).searchParams));
            await hold;
            return new Response(null, { status: 503 });
          } })
        } };
        const asRequest = async (route) => new Request(route.request().url(), { method: route.request().method(), headers: await route.request().allHeaders() });
        await context.route(`${maker}/**`, async (route) => fulfill(route, await worker.fetch(await asRequest(route), env)));
        await context.route(`${borrower}/**`, async (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === "/embeds/") return route.fulfill({ contentType: "text/html", body: embedLines });
          if (path.startsWith("/preview/")) return preview(route, build.dir);
          if (path === "/_lab/plays") return route.fulfill({ status: 204 });
          if (path === "/hot.json" && hot) return route.fulfill({ json: { pieces: hot } });
          return fulfill(route, own.fetch(await asRequest(route)));
        });
        try {
          const page = await context.newPage();
          await page.clock.install();
          await page.goto(`${borrower}/preview/`);
          const scheme = look === "night" ? "dark" : "light";
          await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
          assert.equal(await page.evaluate(() => self.origin), "null");
          await page.goto(`${borrower}/preview/play/rush/`);
          const saving = page.frameLocator("iframe");
          await saving.getByRole("button", { name: "Save point" }).click();
          await expect(saving.locator("output")).toHaveText("1");

          for (const path of ["", "feed/", "wall/", "games/"]) {
            await page.goto(`${borrower}/${path}`);
            await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} fits at ${width}`);
          }
          await page.goto(`${borrower}/`);
          await expect(page.getByRole("link", { name: /My shop/ }).first()).toBeVisible();
          await expect(page.getByRole("link", { name: /A post/ }).first()).toBeVisible();
          // Quiet: the built file names the shown experiments without numbers, so nothing shows. Then a hot one.
          await expect(page.locator(".hot, .count")).toHaveCount(0);
          hot = [{ id: "rush", title: "Rush <b>hour</b>", plays: 1240, newcomers: 310, growth: 48 }];
          const words = "About 1,240 plays this week, 310 new players, up 48% on the week before";
          await page.goto(`${borrower}/`);
          await expect(page.getByRole("region", { name: "Hot now" }).getByText(words)).toBeVisible();
          await expect(page.locator('article[data-piece="rush"] .count').first()).toHaveText(words);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `hot now fits at ${width}`);
          await page.getByRole("region", { name: "Hot now" }).getByRole("link", { name: "Rush <b>hour</b>" }).click();
          await expect(page).toHaveURL(`${borrower}/rush/`);
          await expect(page.locator(".count")).toHaveText(words);
          hot = null;
          await page.goto(`${borrower}/`);
          const borrowed = page.locator('article[data-from="tide"]');
          await expect(borrowed.getByText("From Juniper")).toBeVisible();
          const embed = borrowed.frameLocator("iframe.borrowed");
          await embed.locator("[data-press]").click();
          const shell = embed.frameLocator("iframe");
          await expect(shell.locator("iframe")).toHaveAttribute("sandbox", /allow-scripts/);
          const piece = shell.frameLocator("iframe");
          assert.equal(await piece.locator("html").evaluate(() => self.origin), "null");
          // The report is still suspended; the game starts and saves anyway.
          await piece.getByRole("button", { name: "Save point" }).click();
          await expect(piece.locator("output")).toHaveText("1");
          await expect.poll(() => counted.filter((row) => row.plays === "1")).toEqual([{ piece: "tide", host: "lab.example", plays: "1", seconds: "0", new: "1" }]);
          await piece.locator("html").evaluate(() => { location.reload(); });
          await expect(piece.locator("output")).toHaveText("Ready");
          await piece.getByRole("button", { name: "Save point" }).click();
          await expect(piece.locator("output")).toHaveText("2");
          release();
          await page.clock.fastForward(31_000);
          await expect.poll(() => counted.some((row) => row.plays === "0" && Number(row.seconds) >= 15)).toBe(true);
          assert.equal(counted.filter((row) => row.plays === "1").length, 1);
          // The same browser again: another play, not another new player.
          await page.goto(`${borrower}/`);
          await embed.locator("[data-press]").click();
          await expect.poll(() => counted.filter((row) => row.plays === "1").map((row) => row.new)).toEqual(["1", "0"]);
          assert.deepEqual(await context.cookies(), []);

          await page.goto(`${borrower}/embeds/`);
          for (const show of shows) {
            const frame = page.locator(`iframe[data-lab-embed="${show}"]`);
            await expect(frame.contentFrame().locator("main")).toBeVisible();
            const box = await frame.boundingBox();
            assert.ok(box.width >= 40 && box.x + box.width <= width, `${show} fits at ${width}`);
          }
          assets = down;
          await page.goto(`${borrower}/`);
          await expect(borrowed).toHaveCount(0);
          assert.ok(page.frames().every((frame) => !frame.url().includes("/tide/")));
          console.log(`ok ${look} ${width}px: private preview, public layouts, four embeds, borrowed play and takedown`);
        } finally {
          release();
          await context.close();
        }
      }
    } finally {
      rmSync(dirname(lab), { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
