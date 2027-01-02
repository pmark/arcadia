/**
 * No word is squeezed or cut off on a phone (the operator, 2027-01-01: "Text
 * wrap problems are unacceptable"). Build first, then from the repo root:
 *
 *   pnpm --filter arcadia-web build
 *   node apps/web/scripts/check-words-fit.mjs
 *
 * It opens every screen on the fixtures at 320, 390 and 430 px, plus the folds and
 * the message sheet, and fails where
 *
 *   broken   a word is split over two lines, letter by letter
 *   column   words are squeezed into a column of four or more lines narrower than a few words
 *   cut      words are cut off by their own box with no ellipsis, or a field's prompt doesn't fit it
 *   spills   words run out of the button or panel they are in
 *   over     words are drawn over other words
 *   wide     the page scrolls sideways
 *
 * It serves dist through Playwright's request routing (no port is opened) and
 * reads `?source=fixtures`, so nothing real is read or written. SHOTS=<dir>
 * writes a picture of each screen with a finding; CHROMIUM names a browser.
 */
import { chromium } from "@playwright/test";
import { launchCheckBrowser } from "./check-browser.mjs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = process.env.DIST ?? process.env.ARCADIA_WEB_DIST ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const SHOTS = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const SCREENS = {
  rovers: ["world=1", "#/"], "rovers list": ["world=1", "#/", { "arcadia.world.list": "1" }], home: ["world=0&one=1", "#/"], calm: ["world=0", "#/"], focus: ["zen=0", "#/"],
  next: ["", "#/zen/next"], todo: ["", "#/todo"], "one request": ["", "#/ask/card-ppn-icons"], talk: ["", "#/zen/talk"], projects: ["", "#/projects"], everything: ["", "#/everything"], activity: ["", "#/activity"], sessions: ["", "#/sessions"], brief: ["", "#/brief"],
  settings: ["", "#/settings"], "ping settings": ["", "#/settings/push"], learned: ["", "#/learned"], lab: ["", "#/lab"], health: ["", "#/health"], releases: ["", "#/releases"],
  scheduled: ["", "#/scheduled"], plugins: ["", "#/plugins"], vision: ["", "#/vision"], velocity: ["", "#/velocity"], "new project": ["", "#/new"],
  project: ["", "#/p/ppn"], "project docs": ["", "#/p/ppn/docs"], "project crew": ["", "#/p/ppn/crew"], "project settings": ["", "#/p/ppn/settings"]
};

/** Runs in the page: every visible run of words, and what is wrong with how it is set. */
function look() {
  const found = new Set();
  const said = (el, text) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).join(".")}` : ""} "${text.trim().replace(/\s+/g, " ").slice(0, 60)}"`;
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest(".sr-only, [aria-hidden='true'], pre, code, svg");
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  /** The part of a box its clipping ancestors let show (an ellipsis hides the rest). */
  const seen = (el, { left, right, top, bottom }) => {
    for (let box = el; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      const edge = box.getBoundingClientRect();
      if (style.overflowX !== "visible") [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)];
      if (style.overflowY !== "visible") [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)];
    }
    return { left, right, top, bottom };
  };
  /** Where each run of words stands, with the layer it is on: a sheet or a bar floats over the page on purpose, so words are compared within one layer. */
  const placed = [];
  const layerOf = (el) => { for (let box = el; box && box !== document.body; box = box.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(box).position)) return box; return null; };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = node.textContent;
    if (!text.trim() || !el || ["SCRIPT", "STYLE", "OPTION", "TEXTAREA"].includes(el.tagName) || !shown(el)) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    for (const word of text.matchAll(/\S+/gu)) {
      // An address, an id or a command may break, and a hyphenated word at its hyphen; a word a person reads may not.
      if (word[0].length < 2 || !/^[\p{L}'’]+[.,:;!?)…]*$/u.test(word[0])) continue;
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const tops = new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top / (size / 2))));
      if (tops.size > 1) found.add(`broken ${said(el, text)}`);
    }
    range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
    if (!boxes.length) continue;
    const lines = new Set(boxes.map((box) => Math.round(box.top)));
    const width = Math.max(...boxes.map((box) => box.right)) - Math.min(...boxes.map((box) => box.left));
    if (lines.size >= 4 && width < size * 7) found.add(`column ${said(el, text)}`);
    const own = range.getBoundingClientRect();
    const part = seen(el, own);
    for (const holder of [el.closest(".btn, button"), el.closest(".panel, .sheet")]) {
      const held = holder?.getBoundingClientRect();
      if (held && held.width > 1 && (part.right > held.right + 2 || part.left < held.left - 2 || part.bottom > held.bottom + 3 || part.top < held.top - 3)) found.add(`spills ${said(el, text)}`);
    }
    const layer = layerOf(el);
    for (const box of boxes) placed.push({ el, text, layer, box: seen(el, box) });
    for (let box = el; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      if (style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") break;
      const edge = box.getBoundingClientRect();
      const scrolls = (axis) => ["auto", "scroll"].includes(axis);
      if (edge.width > 1 && ((!scrolls(style.overflowX) && own.right > edge.right + 2 && own.left < edge.right) || (!scrolls(style.overflowY) && own.bottom > edge.bottom + 3 && own.top < edge.bottom))) found.add(`cut ${said(el, text)}`);
      break;
    }
  }
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      if (a.el === b.el || a.layer !== b.layer) continue;
      const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      // Two lines set close share a few pixels of leading; words over words share half a line.
      if (across > 2 && down > Math.min(a.box.bottom - a.box.top, b.box.bottom - b.box.top) / 2) found.add(`over ${said(a.el, a.text)} and ${said(b.el, b.text)}`);
    }
  });
  const pen = document.createElement("canvas").getContext("2d");
  for (const field of document.querySelectorAll("textarea[placeholder], input[placeholder]")) {
    if (!shown(field) || field.value) continue;
    const style = getComputedStyle(field);
    pen.font = style.font;
    const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const lines = field.tagName === "TEXTAREA" ? Math.max(1, Math.floor((field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) + 2) / parseFloat(style.lineHeight))) : 1;
    // Word by word, as it wraps.
    let [needs, line] = [1, ""];
    for (const word of field.tagName === "TEXTAREA" ? field.placeholder.split(" ") : [field.placeholder]) {
      const longer = line ? `${line} ${word}` : word;
      if (line && pen.measureText(longer).width > room + 1) [needs, line] = [needs + 1, word];
      else line = longer;
      if (pen.measureText(line).width > room + 1) needs = Infinity;
    }
    if (needs > lines) found.add(`cut ${said(field, field.placeholder)}`);
  }
  const over = document.documentElement.scrollWidth - window.innerWidth;
  if (over > 1) found.add(`wide the page is ${over} px too wide`);
  return [...found];
}

const browser = process.env.CHROMIUM ? await chromium.launch({ executablePath: process.env.CHROMIUM }) : await launchCheckBrowser();
const problems = [];
/** Each screen has a device of its own: what one remembers never changes another. */
async function visit(size, [name, [query, hash, saved = {}]]) {
  const context = await browser.newContext({ viewport: { width: size, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  await context.route("http://operator.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    try {
      const file = path === "/" ? "/index.html" : path;
      await route.fulfill({ body: await readFile(join(DIST, file)), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  // Chromium's headless shell crashes when a page asks whether speech can be heard on the device.
  await page.addInitScript(() => { for (const Speech of [window.SpeechRecognition, window.webkitSpeechRecognition]) if (Speech) delete Speech.available; });
  await page.addInitScript((entries) => Object.entries(entries).forEach(([key, value]) => localStorage.setItem(key, value)), saved);
  await page.goto(`http://operator.test/?source=fixtures&${query}${hash}`);
  await page.locator("main").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  // The samples keep no ideas, so the button a real Arcadia has beside the brief is put there: it once ran off the panel.
  if (name === "focus") await page.evaluate(() => document.querySelector(".focus-header .brief-link")?.insertAdjacentHTML("beforebegin", '<button type="button" class="btn">Keep an idea</button>'));
  const check = async (part) => {
    const found = await page.evaluate(look);
    for (const line of found) problems.push(`${size} ${part}: ${line}`);
    if (found.length && SHOTS) await page.screenshot({ path: join(SHOTS, `fit-${size}-${part.replace(/\W+/g, "-")}.png`), fullPage: true });
  };
  await check(name);
  // Everything folded away is read too.
  const opened = await page.evaluate(() => { const shut = [...document.querySelectorAll("main details:not([open])")]; shut.forEach((fold) => { fold.open = true; }); return shut.length; });
  if (opened) {
    await page.waitForTimeout(150);
    await check(`${name}, opened`);
  }
  if (name === "rovers") {
    await page.getByRole("button", { name: "Something else" }).first().evaluate((button) => button.click());
    await page.waitForTimeout(150);
    await check("something else");
    await page.keyboard.press("Escape");
    // The message box in use: its tools, and where the words go.
    await page.getByLabel("Message Arcadia", { exact: true }).focus();
    await page.waitForTimeout(150);
    await check("say anything");
    // The one conversation, filling the phone.
    await page.getByRole("button", { name: "Open the conversation" }).click();
    await page.locator(".companion-thread .companion-mark").first().waitFor();
    await check("conversation");
  }
  await context.close();
}
if (SHOTS) await mkdir(SHOTS, { recursive: true });
for (const size of [320, 390, 430]) {
  const left = Object.entries(SCREENS);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = left.shift(); next; next = left.shift()) await visit(size, next).catch((error) => problems.push(`${size} ${next[0]}: not read, ${String(error.message).split("\n")[0]}`));
  }));
}
await browser.close();
// To stderr: a test that runs this shows what it said there when it fails.
for (const line of problems) console.error(line);
console.log(problems.length ? `${problems.length} places where words don't fit.` : "Every word fits on every screen.");
process.exitCode = problems.length ? 1 : 0;
