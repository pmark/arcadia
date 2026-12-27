// A Lab's public site in a real browser: a piece plays in its shell's
// sandboxed frame, saves in the visitor's browser and finds the value after a
// reload; its raw files stay opaque when opened directly; another site embeds
// its shell; a stranger's messages get nothing; with storage blocked or full the
// piece still runs and lab.set says it could not save. The site is served by
// the Lab's Cloudflare stand-in (templates/lab/scripts/serve-site.mjs); nothing
// is published.
import { chromium, expect, test, type Frame, type Page } from "@playwright/test";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSite } from "../../templates/lab/scripts/build-site.mjs";
import { siteServer } from "../../templates/lab/scripts/serve-site.mjs";
import { labPieceScenario, labPieceScenarioSeen } from "../fixtures/labPieceScenario.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
// Any real font will do: the test proves it loads from the frame's opaque origin.
const FONT = path.join(path.dirname(createRequire(path.join(REPO, "apps/dashboard/package.json")).resolve("next/package.json")), "dist/esm/next-devtools/server/font/geist-latin.woff2");

const PIECE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>@font-face { font-family: Piece; src: url("./piece.woff2") format("woff2"); }</style>
  </head>
  <body>
    <output id="count">…</output>
    <button id="more" type="button">More</button>
    <p id="note"></p>
    <p id="module"></p>
    <p id="font"></p>
    <pre id="scenario"></pre>
    <script src="../_lab/lab.js"></script>
    <script type="module" src="./part.mjs"></script>
    <script>
      const note = document.getElementById("note");
      document.fonts.load("16px Piece").then((f) => (document.getElementById("font").textContent = f.length ? "font loaded" : "no font"), () => (document.getElementById("font").textContent = "font failed"));
      const show = async () => (document.getElementById("count").textContent = String((await lab.get("count")) ?? 0));
      document.getElementById("more").addEventListener("click", async () => {
        try {
          await lab.set("count", ((await lab.get("count")) ?? 0) + 1);
          note.textContent = "saved";
        } catch (error) {
          note.textContent = "not saved: " + error.message;
        }
        await show();
      });
      window.scenario = () => (${labPieceScenario.toString()})(lab);
      show().catch((error) => (note.textContent = "read failed: " + error.message));
    </script>
  </body>
</html>
`;

function makeLab(): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-e2e-")), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  put("site/site.json", JSON.stringify({ version: 1, name: "Lab", pieces: [{ id: "saver", shown: true }, { id: "other", shown: true }, { id: "quiet", shown: true, embed: false }] }));
  put("experiments/_lab/lab.js", "throw new Error('the Operator app lab.js must not be on the site');");
  for (const id of ["saver", "other", "quiet"]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title: id }));
    put(`experiments/${id}/index.html`, PIECE);
    put(`experiments/${id}/part.mjs`, 'import { word } from "./word.mjs"; document.getElementById("module").textContent = word;');
    put(`experiments/${id}/word.mjs`, 'export const word = "module loaded";');
    copyFileSync(FONT, path.join(dir, `experiments/${id}/piece.woff2`));
  }
  buildSite(dir);
  return path.join(dir, "public-site");
}

async function listen(server: Server, host: string): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return `http://${host === "127.0.0.1" ? "127.0.0.1" : "localhost"}:${(server.address() as AddressInfo).port}`;
}

/** The piece's own frame inside the shell (the one whose address is the piece's folder). */
async function pieceFrame(page: Page, id: string): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => new URL(f.url()).pathname === `/pieces/${id}/`)).toBe(true);
  return page.frames().find((f) => new URL(f.url()).pathname === `/pieces/${id}/`)!;
}

let out: string;
let site: Server;
let away: Server;
let at: string;
let elsewhere: string;

test.beforeAll(async () => {
  out = makeLab();
  site = siteServer(out);
  at = await listen(site, "127.0.0.1");
  // Another site, on another origin, that embeds two pieces' shells.
  away = createServer((req, res) => {
    const id = new URL(req.url ?? "/", "http://x").searchParams.get("piece") ?? "saver";
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>Elsewhere</title><iframe id="embed" src="${at}/play/${id}/" width="390" height="500"></iframe>`);
  });
  elsewhere = await listen(away, "localhost");
});

test.afterAll(() => {
  site.closeAllConnections();
  site.close();
  away.closeAllConnections();
  away.close();
});

test("a piece plays sandboxed in its shell, saves in the browser and finds the value after a reload", async ({ page }) => {
  await page.goto(`${at}/play/saver/`);
  let frame = await pieceFrame(page, "saver");
  await expect(frame.locator("#module")).toHaveText("module loaded");
  await expect(frame.locator("#font")).toHaveText("font loaded");
  await expect(frame.locator("#count")).toHaveText("0");
  // Opaque: the piece can't reach its shell, and has no origin of its own.
  expect(await frame.evaluate(() => self.origin)).toBe("null");
  expect(await frame.evaluate(() => { try { return String(window.parent.document.title); } catch { return "blocked"; } })).toBe("blocked");
  expect(await frame.evaluate(() => { try { return String(localStorage.length); } catch { return "blocked"; } })).toBe("blocked");
  await frame.locator("#more").click();
  await expect(frame.locator("#note")).toHaveText("saved");
  await expect(frame.locator("#count")).toHaveText("1");
  await page.reload();
  frame = await pieceFrame(page, "saver");
  await expect(frame.locator("#count")).toHaveText("1");
  // Kept apart for each piece: another piece reads none of it, and runs the same calls as on the Operator app.
  await page.goto(`${at}/play/other/`);
  const other = await pieceFrame(page, "other");
  await expect(other.locator("#count")).toHaveText("0");
  expect(await other.evaluate(async () => JSON.parse(JSON.stringify(await (window as unknown as { scenario: () => Promise<unknown> }).scenario())))).toEqual(labPieceScenarioSeen);
  // A piece that names another piece's data is refused.
  const refused = await other.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener("message", (e) => e.data?.id === 99 && resolve(e.data));
        parent.postMessage({ lab: 1, id: 99, op: "get", key: "count", piece: "saver" }, "*");
      })
  );
  expect(refused).toMatchObject({ ok: false, code: "not-yours" });
});

test("opened directly, the raw files are still opaque, and modules and fonts load; lab.set says it can't save there", async ({ page }) => {
  const shown = await page.goto(`${at}/pieces/saver/`);
  expect(shown?.headers()["content-security-policy"]).toMatch(/^sandbox /);
  await expect(page.locator("#module")).toHaveText("module loaded");
  await expect(page.locator("#font")).toHaveText("font loaded");
  expect(await page.evaluate(() => self.origin)).toBe("null");
  await page.locator("#more").click();
  await expect(page.locator("#note")).toContainText("not saved: This piece saves only when it plays from its page on the site (play/saver/)");
});

test("another site embeds the shell and the piece saves there; a stranger's messages get no answer; embedding off stays home", async ({ page }) => {
  await page.goto(`${elsewhere}/?piece=saver`);
  const frame = await pieceFrame(page, "saver");
  await expect(frame.locator("#module")).toHaveText("module loaded");
  await frame.locator("#more").click();
  await expect(frame.locator("#note")).toHaveText("saved");
  // The embedding page asks the shell as if it were the piece: nothing comes back.
  const heard = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const got: unknown[] = [];
        addEventListener("message", (e) => got.push(e.data));
        const shell = (document.getElementById("embed") as HTMLIFrameElement).contentWindow!;
        for (const op of ["get", "keys", "set"]) shell.postMessage({ lab: 1, id: 1, op, key: "count", value: "9" }, "*");
        setTimeout(() => resolve(got), 1000);
      })
  );
  expect(heard).toEqual([]);
  await expect(frame.locator("#count")).toHaveText("1");
  // A piece with embedding off doesn't load on another site.
  await page.goto(`${elsewhere}/?piece=quiet`);
  await page.waitForTimeout(1000);
  expect(page.frames().some((f) => f.url().startsWith(at) && new URL(f.url()).pathname === "/pieces/quiet/")).toBe(false);
});

test("with browser storage blocked, the piece still runs and lab.set says it could not save", async () => {
  // A real block: Chromium told to keep no site data for any site (cookies and storage alike). Full Chromium
  // honours it; the headless shell ignores the setting.
  const profile = mkdtempSync(path.join(tmpdir(), "lab-e2e-profile-"));
  mkdirSync(path.join(profile, "Default"));
  writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }));
  const context = await chromium.launchPersistentContext(profile, { headless: true, channel: "chromium" });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${at}/play/saver/`);
    expect(await page.evaluate(() => new Promise((resolve) => { try { const r = indexedDB.open("probe"); r.onsuccess = () => resolve("open"); r.onerror = () => resolve("refused"); } catch { resolve("refused"); } }))).toBe("refused");
    const frame = await pieceFrame(page, "saver");
    await expect(frame.locator("#module")).toHaveText("module loaded");
    await expect(frame.locator("#count")).toHaveText("0");
    await frame.locator("#more").click();
    await expect(frame.locator("#note")).toHaveText("not saved: This browser isn't keeping saves for this site, so that wasn't saved");
  } finally {
    await context.close();
  }
});

test("when the browser has no room left, lab.set says so", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin: at, quotaSize: 1 });
  await page.goto(`${at}/play/other/`);
  const frame = await pieceFrame(page, "other");
  await expect(frame.locator("#module")).toHaveText("module loaded");
  await frame.evaluate(() => lab.set("big", "x".repeat(60_000)).then(() => (document.getElementById("note")!.textContent = "saved"), (e: Error) => (document.getElementById("note")!.textContent = "not saved: " + e.message)));
  await expect(frame.locator("#note")).toHaveText("not saved: This browser has no room left for this piece's saves, so that wasn't saved");
});

declare const lab: { set: (k: string, v: unknown) => Promise<void> };
