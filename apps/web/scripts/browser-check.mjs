#!/usr/bin/env node
/**
 * One command for every browser check of Operator (docs/browser-checks.md):
 *
 *   pnpm run test:browser [tour] [walk-away] [focus-period] [protected-focus] [card-patterns] [phone-controls]
 *       [<place>…] [--page <place>]… [--dist <built app>] [--out <folder>]
 *
 * A place is "world", a hash route ("#/p/arcadia") or a sample address
 * (http://operator.test/?source=fixtures…). Places alone tour only those.
 *
 * It builds Operator once (or takes --dist), then, in the check browser
 * (check-browser.mjs: Playwright's own Chromium, a throwaway profile, only
 * Operator's sample data served on this Mac, no port opened):
 *
 *   tour            opens each Operator place at phone (390×844) and laptop
 *                   (1440×900) sizes with sample data, screenshots it and
 *                   notes console errors, page errors and refused addresses;
 *   <check names>   runs the repository's own checks in apps/web/scripts
 *                   against the same build.
 *
 * With no names it runs the tour and the default checks. It writes
 * <out>/report.json, screenshots under <out>/screens and each check's output
 * under <out>/logs (default out: test-results/browser-check, kept out of Git).
 * Exit 0 when everything passed, 1 when something failed, 2 when it refused
 * its arguments (another address, an unknown check) before opening anything.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SAMPLE_ORIGIN, launchCheckBrowser, placeRefusal } from "./check-browser.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..");

/** The repository's own checks that run in the check browser with no port. */
export const CHECKS = Object.freeze({
  scheduled: { file: "check-scheduled.ts", default: false },
  "room-follow-up": { file: "check-room-follow-up.ts", default: false },
  "conversation-ideas": { file: "check-conversation-ideas.ts", default: false },
  "lab-site": { file: "check-lab-site.mjs", default: false },
  "site-counting": { file: "check-site-counting.ts", default: false },
  "site-latest": { file: "check-site-latest.ts", default: false },
  "walk-away": { file: "check-walk-away.mjs", default: true },
  "focus-period": { file: "check-focus-period.mjs", default: true },
  "focus-priority": { file: "check-focus-priority.mjs", default: false },
  "protected-focus": { file: "check-protected-focus.mjs", default: true },
  "card-patterns": { file: "check-card-patterns.mjs", default: true },
  // Long (about a minute and a half), so asked for by name.
  "phone-controls": { file: "check-phone-controls.mjs", default: false }
});

/** Operator's places the tour opens, each with sample data. "world" is the rover world Operator opens on; "#/" is its flat home. */
export const PLACES = Object.freeze(["world", "#/", "#/focus", "#/projects", "#/p/arcadia", "#/display", "#/vision", "#/releases", "#/activity", "#/settings"]);

/** Phone and laptop, the two sizes a whole-day walkthrough is proven at. */
export const SIZES = Object.freeze({
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  laptop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }
});

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

/** The parsed arguments, or { refused } naming what it won't do. Opens nothing. */
export function parseArgs(argv) {
  const names = [];
  const pages = [];
  let dist = null;
  let out = join(ROOT, "test-results", "browser-check");
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[++index];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "--page") pages.push(value());
      else if (arg === "--dist") dist = resolve(value());
      else if (arg === "--out") out = resolve(value());
      else if (arg === "--help" || arg === "-h") return { help: true };
      else if (arg.startsWith("-")) return { refused: `unknown option ${arg}` };
      // A place by itself ("world", "#/p/arcadia", an address) is the same as --page: no flag, so a worker needs no card for it.
      else if (arg === "world" || arg.startsWith("#") || arg.includes(":") || arg.includes("/")) pages.push(arg);
      else names.push(arg);
    } catch (error) {
      return { refused: error.message };
    }
  }
  for (const page of pages) {
    const why = placeRefusal(page);
    if (why) return { refused: `Refused ${page}: ${why}.` };
  }
  for (const name of names) if (name !== "tour" && !Object.hasOwn(CHECKS, name)) return { refused: `unknown check ${name}; known: tour, ${Object.keys(CHECKS).join(", ")}` };
  // Places alone tour just those; nothing named runs the tour and the default checks.
  const chosen = names.length > 0 ? names : pages.length > 0 ? ["tour"] : ["tour", ...Object.keys(CHECKS).filter((name) => CHECKS[name].default)];
  return { tour: chosen.includes("tour") || pages.length > 0, checks: chosen.filter((name) => name !== "tour"), pages: pages.length > 0 ? pages : [...PLACES], dist, out };
}

/** The address the tour opens for a place: always the sample origin, always with sample data. */
export function placeAddress(place) {
  if (place === "world") return `${SAMPLE_ORIGIN}/?source=fixtures#/`;
  if (place.startsWith("#/")) return `${SAMPLE_ORIGIN}/?source=fixtures&world=0${place}`;
  return place;
}

/** Serve the built app from disk to this context only: its files, never an API, never anything outside the build. */
async function serveBuild(context, dist) {
  await context.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = normalize(join(dist, pathname === "/" ? "index.html" : decodeURIComponent(pathname)));
    if (!file.startsWith(dist + sep) || pathname.startsWith("/api/") || !existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
  });
}

const slug = (place) => place.replace(/^https?:\/\/[^/]+/, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "home";

async function tour(dist, out, places) {
  const results = [];
  let events = [];
  const browser = await launchCheckBrowser({ onEvent: (event) => events.push(event) });
  try {
    for (const [size, options] of Object.entries(SIZES)) {
      for (const place of places) {
        // One place at a time, so every event the guard notes belongs to this one.
        events = [];
        const context = await browser.newContext({ ...options, reducedMotion: "reduce" });
        await serveBuild(context, dist);
        const page = await context.newPage();
        const address = placeAddress(place);
        const screenshot = join(out, "screens", `${size}-${slug(place)}.png`);
        let error = null;
        let rendered = false;
        try {
          await page.goto(address, { waitUntil: "load", timeout: 20_000 });
          await page.waitForTimeout(1500);
          rendered = await page.locator("#root").evaluate((root) => root.innerText.trim().length > 0 || root.querySelector("canvas") !== null);
          await page.screenshot({ path: screenshot, timeout: 10_000 });
        } catch (caught) {
          error = caught.message.split("\n")[0];
        }
        await context.close();
        const pick = (kind) => events.filter((event) => event.kind === kind).map(({ url, text }) => ({ url, text }));
        const result = { place, size, address, rendered, screenshot: existsSync(screenshot) ? relative(out, screenshot) : null, consoleErrors: pick("console-error"), pageErrors: pick("page-error"), refused: pick("refused"), error };
        result.ok = rendered && !error && result.consoleErrors.length === 0 && result.pageErrors.length === 0 && result.refused.length === 0;
        results.push(result);
        console.log(`${result.ok ? "ok  " : "FAIL"} tour ${size} ${place}${result.ok ? "" : `: ${[error, !rendered && "nothing rendered", ...result.pageErrors.map((e) => `page error ${e.text}`), ...result.consoleErrors.map((e) => `console ${e.text}`), ...result.refused.map((e) => `refused ${e.url}`)].filter(Boolean).join("; ")}`}`);
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

function runCheck(name, dist, out) {
  const logs = join(out, "logs");
  const log = join(logs, `${name}.jsonl`);
  const shots = join(out, "screens", name);
  mkdirSync(shots, { recursive: true });
  rmSync(log, { force: true });
  const started = Date.now();
  return new Promise((done) => {
    const file = join(HERE, CHECKS[name].file);
    const child = spawn(process.execPath, file.endsWith(".ts") ? ["--import", "tsx", file] : [file], {
      cwd: ROOT,
      env: { ...process.env, ARCADIA_WEB_DIST: dist, DIST: dist, SHOTS: shots, ARCADIA_BROWSER_CHECK_LOG: log },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 10 * 60_000);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      writeFileSync(join(logs, `${name}.txt`), output);
      const events = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
      const pick = (kind) => events.filter((event) => event.kind === kind).map(({ url, text }) => ({ url, text }));
      const lines = output.split("\n").filter((line) => line.trim() && !/^\[pid=|^<|^\s+at /.test(line));
      const result = { check: name, ok: code === 0, exit: signal ? signal : code, seconds: Math.round((Date.now() - started) / 100) / 10, log: relative(out, join(logs, `${name}.txt`)), screens: relative(out, shots), consoleErrors: pick("console-error"), pageErrors: pick("page-error"), refused: pick("refused"), last: lines.slice(-3) };
      console.log(`${result.ok ? "ok  " : "FAIL"} ${name} (${result.seconds} s)${result.ok ? "" : `: ${result.last.join(" | ")}`}`);
      done(result);
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
    return 0;
  }
  if (args.refused) {
    console.error(args.refused);
    return 2;
  }
  mkdirSync(join(args.out, "logs"), { recursive: true });
  mkdirSync(join(args.out, "screens"), { recursive: true });
  let dist = args.dist;
  if (!dist) {
    dist = join(args.out, "app");
    console.log("Building Operator…");
    await promisify(execFile)("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { cwd: ROOT, timeout: 5 * 60_000, maxBuffer: 32 * 1024 * 1024 });
  }
  if (!existsSync(join(dist, "index.html"))) {
    console.error(`No built Operator at ${dist} (index.html is missing).`);
    return 1;
  }
  const report = { startedAt: new Date().toISOString(), origin: SAMPLE_ORIGIN, dist, tour: [], checks: [] };
  if (args.tour) report.tour = await tour(dist, args.out, args.pages);
  for (const name of args.checks) report.checks.push(await runCheck(name, dist, args.out));
  report.finishedAt = new Date().toISOString();
  report.ok = [...report.tour, ...report.checks].every((item) => item.ok);
  const file = join(args.out, "report.json");
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  const failed = [...report.tour, ...report.checks].filter((item) => !item.ok).length;
  console.log(`\n${failed === 0 ? "Every browser check passed." : `${failed} browser check(s) failed.`} Report: ${relative(process.cwd(), file) || file}`);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error);
      process.exit(1);
    }
  );
}
