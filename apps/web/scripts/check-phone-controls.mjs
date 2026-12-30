/**
 * The operator app in a real browser (Chromium), on the fixtures, checking
 * what jsdom can't: layout (#3631). Build first, then run from the repo root:
 *
 *   pnpm --filter arcadia-web build
 *   node apps/web/scripts/check-phone-controls.mjs [floating|forms|targets|contrast|all]
 *
 * floating  Every choice, explanation, evidence and Undo of a question on the
 *           page is unobstructed by the floating merge button and companion:
 *           at both scroll ends, with the More menu shut and open, at 360×780,
 *           390×844, 1280×780 and a short 360×480 visual viewport. A tap at
 *           each one's visible centre lands on it, and Tab focus is never under
 *           the sticky header or the corner row.
 * forms     Scrolled to the end of a page with a form (a Project's Site and
 *           Settings, Settings, New project), no floating control, the
 *           catch-up's "Just <project>" included, is drawn over the page's
 *           own buttons and fields, at 390×844, 360×780 and 1280×780.
 * targets   Nothing tappable in the shell is under 44×44 (inline links in
 *           running text excepted), at 360 and 390 with long titles.
 * contrast  Words on the sky (Pair, Settings) read at 4.5:1 or better, light
 *           and dark, noon and night, with the background sampled from the
 *           rendered pixels around each one.
 *
 * It serves apps/web/dist through Playwright's request routing (no port is
 * opened) and opens `?source=fixtures`, so nothing real is read or written.
 * Exit status 1 when a check fails. Screenshots, when asked for with
 * SHOTS=<dir>, are written there (keep them out of Git). SIZES=260x520
 * checks other screens (large text at 150% on a 390 phone lays out like 260
 * wide); REDUCED_MOTION=1 runs with reduced motion; DIST=<dir> checks
 * another build.
 */
import { launchCheckBrowser } from "./check-browser.mjs";
import { readFile, mkdir } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = process.env.DIST ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const SHOTS = process.env.SHOTS ?? null;
// SIZES=260x520,1280x780 checks other screens: large text at 150% on a 390 phone lays out like 260 wide.
const SIZES = process.env.SIZES ? process.env.SIZES.split(",").map((s) => ({ width: +s.split("x")[0], height: +s.split("x")[1] })) : null;
// REDUCED_MOTION=1 opens every page with prefers-reduced-motion: reduce.
const REDUCED_MOTION = process.env.REDUCED_MOTION === "1";
// One sol is ten minutes and every session opens at midnight; noon is 156 s in (src/sky/sol-phase.ts).
const NOON_MS = 60_000 + (0.5 - 0.34) * 600_000;

const failures = [];
const fail = (line) => {
  failures.push(line);
  console.log(`  FAIL ${line}`);
};

async function open(browser, { width, height, scheme = "light", sky = "night", hash = "#/" }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: REDUCED_MOTION ? "reduce" : "no-preference" });
  if (sky === "noon") await context.addInitScript(`try { sessionStorage.setItem("sol-start", String(Date.now() - ${NOON_MS})); } catch {}`);
  const page = await context.newPage();
  await page.route("http://app.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = path === "/" ? "/index.html" : path;
    try {
      await route.fulfill({ body: await readFile(join(DIST, file)), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  });
  page.on("pageerror", (e) => fail(`page error on ${hash}: ${e.message}`));
  await page.goto(`http://app.test/?source=fixtures&world=0${hash}`);
  // The merge button arrives 1.2 s after the page settles.
  await page.waitForTimeout(1600);
  return { context, page };
}

async function shot(page, name) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/* ---------- floating ---------- */

// What a question shows: its choices, their explanations, its evidence and the Undo after an answer.
// A question is a Decision card (.card) on Focus and in sheets, a thread card (.thread-card) in the room.
const PROTECTED = [".option", ".option-consequence", ".btn", ".icon-tab", ".icon-tile", ".md p"]
  .flatMap((s) => [`.main .card ${s}`, `.main .thread-card ${s}`])
  .concat([".main .answer-soon button", ".main .answer-soon p", ".main .fix-it .btn"])
  .join(", ");

/** In the page: every protected element in view, with what a tap at its visible centre hits. */
function inspect({ PROTECTED, sweep }) {
  const header = document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0;
  const band = getComputedStyle(document.querySelector(".corner") ?? document.body, "::before");
  const reserved = band.content !== "none" && band.position === "fixed";
  const bandTop = reserved ? innerHeight - parseFloat(band.height) : innerHeight;
  const menu = document.querySelector(".more-panel")?.getBoundingClientRect() ?? null;
  const floating = [...document.querySelectorAll(".merge-fab:not([hidden]), .companion-fab")].map((el) => ({ name: el.className.split(" ")[0], r: el.getBoundingClientRect() })).filter((f) => f.r.width > 0);
  const out = { reserved, bandTop, header, floatingOutsideBand: [], blocked: [], underMenu: 0, checked: 0 };
  for (const f of floating) if (reserved && f.r.top < bandTop - 0.5) out.floatingOutsideBand.push(`${f.name} top ${Math.round(f.r.top)} above the reserved row at ${Math.round(bandTop)}`);
  const check = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const top = Math.max(r.top, header);
    const bottom = Math.min(r.bottom, bandTop);
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, innerWidth);
    if (bottom - top < 4 || right - left < 4) return; // out of view, or under an opaque edge
    out.checked++;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    if (menu && x >= menu.left && x <= menu.right && y >= menu.top && y <= menu.bottom) {
      out.underMenu++;
      return;
    }
    const hit = document.elementFromPoint(x, y);
    const what = `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    // Only what floats over the page counts: the corner's buttons and dock, or the sticky header. (A
    // clamped paragraph's hidden overflow hitting its own card is the card's business, not this check's.)
    const over = hit && !(el === hit || el.contains(hit) || hit.contains(el)) && hit.closest("aside.corner, .merge-fab, .companion-fab, .chrome");
    if (!hit || over) out.blocked.push(`${what} at ${Math.round(x)},${Math.round(y)} hits ${hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}` : "nothing"}`);
    // A floating control drawn over visible content is a block even where the centre is clear.
    if (!reserved)
      for (const f of floating)
        if (f.r.left < right && f.r.right > left && f.r.top < bottom && f.r.bottom > top) out.blocked.push(`${what} partly under ${f.name}`);
  };
  for (const el of document.querySelectorAll(PROTECTED)) {
    // Sweep: scroll each one down to the screen's bottom edge, where the floating controls sit.
    if (sweep) window.scrollTo(0, window.scrollY + el.getBoundingClientRect().bottom - (innerHeight - 12));
    check(el);
  }
  return out;
}

/** Tab through the page; every focused control in the place must show between the header and the corner row. */
async function tabWalk(page, backwards = false, presses = 120) {
  const hidden = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.closest(".main") || el.closest("[role='dialog']")) return null;
      const b = el.getBoundingClientRect();
      const header = document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0;
      const corner = getComputedStyle(document.documentElement).scrollPaddingBottom;
      const limit = innerHeight - parseFloat(corner || "0");
      const fits = b.height <= limit - header;
      const shown = fits ? b.top >= header - 1 && b.bottom <= limit + 1 : b.top >= header - 1 && b.top < limit;
      return shown ? null : `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}" at ${Math.round(b.top)}–${Math.round(b.bottom)}, visible band ${Math.round(header)}–${Math.round(limit)}`;
    });
    if (r) hidden.push(r);
  }
  return [...new Set(hidden)];
}

async function floating(browser) {
  console.log("\nfloating: questions stay clear of the merge button and the companion");
  const views = [
    { name: "Focus", hash: "#/" },
    { name: "Brief › Show me", hash: "#/brief", via: async (page) => page.getByRole("link", { name: "Show me" }).click() },
    { name: "Room (PPN)", hash: "#/p/ppn" },
    { name: "Focus, after an answer (Undo)", hash: "#/", via: async (page) => page.locator(".main .card .option-tap").first().click() }
  ];
  const sizes = SIZES ?? [
    { width: 360, height: 780 },
    { width: 390, height: 844 },
    { width: 360, height: 480 },
    { width: 1280, height: 780 }
  ];
  for (const size of sizes)
    for (const view of views) {
      const { context, page } = await open(browser, { ...size, hash: view.hash });
      if (view.via) {
        await view.via(page);
        await page.waitForTimeout(600);
      }
      const phone = size.width <= 700;
      for (const menuOpen of phone ? [false, true] : [false]) {
        if (menuOpen) await page.locator("button.more-button").click();
        for (const end of ["top", "bottom", "sweep"]) {
          await page.evaluate((e) => window.scrollTo(0, e === "bottom" ? document.documentElement.scrollHeight : 0), end);
          await page.waitForTimeout(250);
          const r = await page.evaluate(inspect, { PROTECTED, sweep: end === "sweep" });
          const label = `${view.name} ${size.width}×${size.height}${menuOpen ? " menu open" : ""} ${end === "sweep" ? "with each one at the bottom edge" : `at the ${end}`}`;
          await shot(page, `floating-${size.width}x${size.height}-${view.name.replace(/\W+/g, "-")}${menuOpen ? "-menu" : ""}-${end}`);
          if (r.checked > 0 && !r.reserved) fail(`${label}: a question is on the page but the corner row isn't reserved`);
          for (const line of r.floatingOutsideBand) fail(`${label}: ${line}`);
          for (const line of r.blocked) fail(`${label}: ${line}`);
          console.log(`  ok? ${r.blocked.length + r.floatingOutsideBand.length === 0 ? "yes" : "NO "} ${label}: ${r.checked} in view checked${r.underMenu ? `, ${r.underMenu} under the open menu` : ""}, corner row ${r.reserved ? "reserved" : "free"}`);
        }
      }
      // Tab from each end of the page (the menu shut: Tab out of it closes it).
      await page.keyboard.press("Escape");
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      const down = await tabWalk(page, false);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.locator("aside.corner").focus().catch(() => {});
      const up = await tabWalk(page, true);
      for (const line of [...down, ...up]) fail(`${view.name} ${size.width}×${size.height} Tab: ${line}`);
      console.log(`  ok? ${down.length + up.length === 0 ? "yes" : "NO "} ${view.name} ${size.width}×${size.height}: Tab forwards from the top and backwards from the bottom`);
      await context.close();
    }
}

/* ---------- forms ---------- */

/** In the page, scrolled to its end: each of the page's own buttons a floating control is drawn over. */
function underFloating() {
  const FLOATING = ".merge-fab[data-shown]:not([hidden]), .companion-fab, .catchup-fab, .catchup-narrow";
  const floats = [...document.querySelectorAll(FLOATING)].map((el) => ({ name: el.className.split(" ")[0], r: el.getBoundingClientRect() })).filter((f) => f.r.width > 0);
  const out = { checked: 0, covered: [] };
  // What shows of an element: its box cut by every ancestor that clips (a pane that scrolls inside the room).
  const shown = (el) => {
    let { left, top, right, bottom } = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflow === "visible") continue;
      const c = a.getBoundingClientRect();
      left = Math.max(left, c.left); top = Math.max(top, c.top); right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  // The panels count too: a form's buttons sit inside one, and a pill over its edge hides the line below them.
  for (const el of document.querySelectorAll(".main button, .main .btn, .main input, .main select, .main textarea, .main .panel")) {
    if (el.closest(".sr-only, [hidden], [inert], .catchup")) continue;
    const r = shown(el);
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight) continue;
    out.checked++;
    for (const f of floats)
      if (f.r.left < r.right && f.r.right > r.left && f.r.top < r.bottom && f.r.bottom > r.top)
        out.covered.push(`${el.tagName.toLowerCase()}${el.classList.contains("panel") ? ".panel" : ""} "${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || "").trim().slice(0, 40)}" under ${f.name}`);
  }
  return out;
}

/**
 * A form's own buttons at the end of the page (issue 3991): scrolled to the
 * bottom, no floating control (merge button, companion, Catch me up and its
 * "Just <project>") is drawn over any of them. The Site view's set-up form
 * ends a Project's page, and the catch-up's second button stands above its first.
 */
async function forms(browser) {
  console.log("\nforms: the page's last buttons stay clear of every floating button");
  const views = ["#/p/arcadia/site", "#/p/ppn/site", "#/p/arcadia/settings", "#/settings", "#/new"];
  const sizes = SIZES ?? [{ width: 390, height: 844 }, { width: 360, height: 780 }, { width: 1280, height: 780 }];
  for (const size of sizes)
    for (const hash of views) {
      const { context, page } = await open(browser, { ...size, hash });
      // The window and every pane that scrolls inside it, each to its end.
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        for (const el of document.querySelectorAll(".main *")) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(300);
      const r = await page.evaluate(underFloating);
      await shot(page, `forms-${size.width}x${size.height}-${hash.replace(/\W+/g, "-")}`);
      for (const line of r.covered) fail(`${hash} ${size.width}×${size.height} at the bottom: ${line}`);
      console.log(`  ok? ${r.covered.length === 0 ? "yes" : "NO "} ${hash} ${size.width}×${size.height}: ${r.checked} controls in view checked`);
      await context.close();
    }
}

/* ---------- targets ---------- */

async function targets(browser) {
  console.log("\ntargets: nothing tappable under 44×44");
  const places = ["#/", "#/brief", "#/projects", "#/p/ppn", "#/p/arcadia", "#/board/PPN-2", "#/pair", "#/settings", "#/p/ppn/task/talk-typo", "#/p/ppn/task/talk-typo/session"];
  for (const width of SIZES ? SIZES.map((x) => x.width) : [360, 390])
    for (const hash of places) {
      const { context, page } = await open(browser, { width, height: 780, hash });
      // Long titles: the project's name and every step title as long as a real one gets.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll(".sheet-place, .place:not(.place-home) span, .t-title")) el.textContent = `${el.textContent} with a much longer name than usual`;
      });
      const small = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll("a[href], button, [role=button], [role=checkbox], summary, select")) {
          if (el.closest(".sr-only, [hidden], [inert]")) continue;
          const b = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (!b.width || !b.height || cs.visibility === "hidden") continue;
          // WCAG 2.5.8's inline exception: a link inside a sentence.
          const inline = cs.display === "inline" && !!el.closest("p, .md, .msg-text");
          // The session log's tool lines and thread marks are the room's content (other tasks own them).
          const content = !!el.closest(".tool-steps, .session-log, .thread-mark, .msgs");
          if ((b.width < 44 || b.height < 44) && !inline && !content) out.push(`${Math.round(b.width)}×${Math.round(b.height)} ${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}"`);
        }
        // Two targets drawn over each other, within one layer (an open sheet covers the header on a phone).
        for (const layer of [".chrome", ".sheet-head"]) {
        const boxes = [...document.querySelectorAll(`${layer} a[href], ${layer} button`)].map((el) => ({ el, b: el.getBoundingClientRect() })).filter((x) => x.b.width);
        for (let i = 0; i < boxes.length; i++)
          for (let j = i + 1; j < boxes.length; j++) {
            const [a, c] = [boxes[i].b, boxes[j].b];
            if (boxes[i].el.contains(boxes[j].el) || boxes[j].el.contains(boxes[i].el)) continue;
            if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) out.push(`overlap in ${layer}: "${boxes[i].el.textContent.trim().slice(0, 20)}" and "${boxes[j].el.textContent.trim().slice(0, 20)}"`);
          }
        }
        // A sheet's Close stays on Back's line.
        const head = document.querySelector(".sheet-head");
        if (head) {
          const close = head.querySelector(":scope > .btn")?.getBoundingClientRect();
          const back = head.querySelector(".row-tight > *")?.getBoundingClientRect();
          if (close && back && Math.abs(close.top + close.height / 2 - (back.top + back.height / 2)) > 4) out.push("the sheet's Close wrapped below Back");
        }
        return out;
      });
      for (const line of small) fail(`${hash} at ${width}: ${line}`);
      console.log(`  ok? ${small.length === 0 ? "yes" : "NO "} ${hash} at ${width}`);
      await shot(page, `targets-${width}-${hash.replace(/\W+/g, "-")}`);
      await context.close();
    }
}

/* ---------- contrast ---------- */

const lum = (rgb) => {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

async function contrast(browser) {
  console.log("\ncontrast: words on the sky, sampled from rendered pixels");
  const targets = { "#/pair": [".pair > h1", ".pair > .btn.on-sky"], "#/settings": [".settings > h1"] };
  // Chromium can't emulate prefers-reduced-transparency; the solid fallback is held by src/design/phoneControls.test.ts.
  for (const scheme of ["light", "dark"])
    for (const sky of ["noon", "night"])
      for (const [hash, selectors] of Object.entries(targets)) {
          const { context, page } = await open(browser, { width: 390, height: 844, scheme, sky, hash });
          await page.waitForTimeout(400);
          for (const selector of selectors) {
            const el = page.locator(selector).first();
            if (!(await el.count())) {
              fail(`${hash}: ${selector} isn't on the page`);
              continue;
            }
            const box = await el.boundingBox();
            const ink = (await el.evaluate((e) => getComputedStyle(e).color)).match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
            // The plate's own pixels: just inside its edge, all the way round, away from the letters.
            const png = await page.screenshot({ clip: { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: box.height - 4 } });
            const bg = await page.evaluate(async (b64) => {
              const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
              const c = new OffscreenCanvas(bmp.width, bmp.height);
              const g = c.getContext("2d");
              g.drawImage(bmp, 0, 0);
              const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
              const px = [];
              for (let x = 0; x < bmp.width; x++) for (const y of [0, 1, bmp.height - 2, bmp.height - 1]) px.push([d[(y * bmp.width + x) * 4], d[(y * bmp.width + x) * 4 + 1], d[(y * bmp.width + x) * 4 + 2]]);
              const L = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
              px.sort((a, b) => L(a) - L(b));
              // The worst of the plate: the sampled edge pixel closest to the ink, among the middle 80%.
              return [px[Math.floor(px.length * 0.1)], px[Math.floor(px.length * 0.9)]];
            }, png.toString("base64"));
            const worst = Math.min(ratio(ink, bg[0]), ratio(ink, bg[1]));
            const line = `${hash} ${selector} ${scheme} ${sky}: ${worst.toFixed(2)}:1 (ink rgb(${ink}) on rgb(${bg[0]})…rgb(${bg[1]}))`;
            if (worst < 4.5) fail(line);
            console.log(`  ok? ${worst >= 4.5 ? "yes" : "NO "} ${line}`);
          }
          await shot(page, `contrast-${scheme}-${sky}-${hash.replace(/\W+/g, "-")}`);
          await context.close();
        }
}

const which = process.argv[2] ?? "all";
const browser = await launchCheckBrowser();
try {
  if (which === "floating" || which === "all") await floating(browser);
  if (which === "forms" || which === "all") await forms(browser);
  if (which === "targets" || which === "all") await targets(browser);
  if (which === "contrast" || which === "all") await contrast(browser);
} finally {
  await browser.close();
}
console.log(failures.length ? `\n${failures.length} check(s) failed.` : "\nEvery check passed.");
process.exit(failures.length ? 1 : 0);
