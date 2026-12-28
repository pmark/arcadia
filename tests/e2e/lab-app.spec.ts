// The phone app made from a Lab's site (templates/lab/scripts/build-app.mjs), played in a
// browser behind a stand-in for Capacitor: the same addresses a phone answers (an address
// with no file type gets the app's first page, and no CORS headers), and its settings store.
// The real web views are checked in Xcode's and Android's simulators, not here.
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../../templates/lab/scripts/build-app.mjs";

const PIECE = `<!doctype html><html><head><title>Kites</title></head><body>
<button id="save">Save</button> <a id="out" href="../">All</a> <output id="was"></output> <output id="net"></output>
<script src="../_lab/lab.js"></script>
<script type="module" src="./part.js"></script>
<script>
  const show = async () => (document.getElementById("was").textContent = [await lab.get("level"), localStorage.getItem("best")].join());
  document.getElementById("save").onclick = async () => { await lab.set("level", 3); localStorage.setItem("best", "90"); await show(); };
  Promise.any([fetch("https://example.com/"), parent.fetch("https://example.com/", { mode: "no-cors" })]).then(() => "reached", () => "refused").then((t) => (document.getElementById("net").textContent = t));
  show();
</script></body></html>`;
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };

/** Capacitor's Preferences, kept outside the page as a phone keeps them outside the web view. */
const CAPACITOR = `if (window === top) {
  const call = (op, a) => window.__prefs(op, a?.key, a?.value);
  window.Capacitor = { isNativePlatform: () => true, Plugins: {
    Preferences: { get: (a) => call("get", a), set: (a) => call("set", a), remove: (a) => call("remove", a), keys: () => call("keys") },
    App: { addListener: (name, run) => (window.__back = run), exitApp: () => (window.__exited = true) } } };
}`;

let browser: Browser;
let server: Server;
let origin: string;

test.beforeAll(async () => {
  const lab = path.join(mkdtempSync(path.join(tmpdir(), "lab-app-e2e-")), "lab");
  cpSync(path.resolve(import.meta.dirname, "../../templates/lab"), lab, { recursive: true });
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(lab, file)), { recursive: true });
    writeFileSync(path.join(lab, file), body);
  };
  put("experiments/kites/index.html", PIECE);
  put("experiments/kites/part.js", "document.body.dataset.module = 'ran';");
  put("experiments/kites/experiment.json", JSON.stringify({ title: "Kites", about: "Fly one." }));
  put("experiments/rocks/index.html", PIECE.replace('"90"', '"5"').replaceAll("Kites", "Rocks").replace("<script type", "<button id=\"wipe\" onclick=\"localStorage.clear()\">Wipe</button><script type"));
  put("experiments/rocks/part.js", "");
  put("experiments/rocks/experiment.json", JSON.stringify({ title: "Rocks" }));
  put("site/site.json", JSON.stringify({ version: 1, look: "night", pieces: [{ id: "kites", shown: true, type: "game" }, { id: "rocks", shown: true }, { id: "hello", shown: true }] }));
  put("site/app.json", JSON.stringify({ version: 1, name: "Pocket Arcade", id: "com.example.arcade" }));
  const { folder } = buildApp(lab);
  server = createServer((req, res) => {
    const at = new URL(req.url ?? "/", "http://app").pathname;
    const file = path.extname(at) ? at : "/index.html";
    try {
      const body = readFileSync(path.join(folder, "www", file));
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  browser = await chromium.launch();
});
test.afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** A freshly started app whose web view kept nothing; only `prefs` survives from the last time. */
async function start(prefs: Map<string, string>): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.exposeFunction("__prefs", (op: string, key: string, value: string) => {
    if (op === "set") prefs.set(key, value);
    if (op === "remove") prefs.delete(key);
    return op === "keys" ? { keys: [...prefs.keys()] } : { value: prefs.get(key) ?? null };
  });
  await page.addInitScript(CAPACITOR);
  // The internet answers here, so that only the app's own policy can refuse it.
  await page.route("https://example.com/**", (route) => route.fulfill({ body: "hello", headers: { "access-control-allow-origin": "*" } }));
  await page.goto(origin);
  await expect(page.locator("html[data-ready]")).toBeAttached();
  return page;
}

test("plays a piece with its modules and no internet, and finds both kinds of save after the web view was cleared", async () => {
  const prefs = new Map<string, string>();
  let page = await start(prefs);
  await expect(page.getByRole("heading", { name: "Pocket Arcade" })).toBeVisible();
  await page.getByRole("button", { name: "Kites" }).click();
  let piece = page.frameLocator("#stage iframe");
  await expect(piece.locator("body")).toHaveAttribute("data-module", "ran");
  await expect(piece.locator("#net")).toHaveText("refused");
  await piece.locator("#save").click();
  await expect(piece.locator("#was")).toHaveText("3,90");
  await expect.poll(() => Object.fromEntries(prefs)).toEqual({ "lab:kites:level": "3", "local:kites:best": "90" });
  await page.context().close();

  page = await start(prefs);
  await page.getByRole("button", { name: "Kites" }).click();
  piece = page.frameLocator("#stage iframe");
  await expect(piece.locator("#was")).toHaveText("3,90");
  await page.context().close();
});

test("two pieces that save under the same names keep their own, and one that clears its saves clears only those", async () => {
  const prefs = new Map<string, string>();
  const page = await start(prefs);
  const piece = page.frameLocator("#stage iframe");
  for (const [name, mine] of [["Kites", "3,90"], ["Rocks", "3,5"]]) {
    await page.getByRole("button", { name }).click();
    await expect(piece.locator("#was")).toHaveText(",");
    await piece.locator("#save").click();
    await expect(piece.locator("#was")).toHaveText(mine);
    // Games call it this way, so the piece's own storage has to have it.
    // eslint-disable-next-line no-prototype-builtins
    expect(await piece.locator("html").evaluate(() => [Object.hasOwn(localStorage, "best"), localStorage.hasOwnProperty("none"), localStorage.length, String(localStorage).length > 0])).toEqual([true, false, 1, true]);
    if (name === "Rocks") await piece.locator("#wipe").click();
    await page.getByRole("button", { name: "Back" }).click();
  }
  await expect.poll(() => Object.fromEntries(prefs)).toEqual({ "lab:kites:level": "3", "local:kites:best": "90", "lab:rocks:level": "3" });
  await page.context().close();
});

test("Back, the phone's own back button and a link out of the piece all lead to the wall", async () => {
  const page = await start(new Map());
  const kites = page.getByRole("button", { name: "Kites" });
  const frame = page.locator("#stage iframe");
  await kites.click();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(frame).toHaveCount(0);
  await expect(kites).toBeFocused();
  await kites.click();
  await page.frameLocator("#stage iframe").locator("#out").click();
  await expect(frame).toHaveCount(0);
  await kites.click();
  await expect(frame).toHaveCount(1);
  await page.evaluate("window.__back()");
  await expect(frame).toHaveCount(0);
  expect(await page.evaluate("window.__exited")).toBeUndefined();
  await page.evaluate("window.__back()");
  expect(await page.evaluate("window.__exited")).toBe(true);
  await page.context().close();
});

test("the wall and a playing piece fit a 320 point phone", async () => {
  const page = await start(new Map());
  await page.setViewportSize({ width: 320, height: 568 });
  const wide = () => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.getElementById("wall")!.scrollWidth));
  expect(await wide()).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Kites" }).click();
  expect((await page.locator("#stage iframe").boundingBox())!.height).toBeGreaterThan(500);
  expect(await wide()).toBeLessThanOrEqual(320);
  await page.context().close();
});
