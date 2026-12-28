/**
 * The one browser every Operator check uses (docs/browser-checks.md).
 *
 * - Playwright's own headless Chromium, never the operator's Chrome: no
 *   executablePath, no channel, no attaching to a running browser. Its profile
 *   is the throwaway one Playwright makes for each launch and deletes on close,
 *   so no sign-in, cookie or history of the operator's is ever there.
 * - One process (--single-process): the Claude Code and Codex sandboxes refuse
 *   the Mach port Chromium's helper processes check in with
 *   (MachPortRendezvousServer … Permission denied), so a normal launch dies
 *   inside a worker. One process needs no wider permission.
 * - Only Operator's sample data on this Mac: every context refuses any address
 *   but the check origins below, which the check itself serves from the built
 *   app on disk. Anything that slips past the router goes to a proxy that
 *   isn't there, so it fails instead of reaching the network or another port.
 *
 * ARCADIA_BROWSER_CHECK_LOG=<file> appends one JSON line per console error,
 * page error and refused address, for the runner's report.
 */
import { appendFileSync } from "node:fs";
import { chromium } from "@playwright/test";

/** Where the runner serves Operator's built app with sample data. Never resolved: the check answers every request. */
export const SAMPLE_ORIGIN = "http://operator.test";
/** Every origin a check may open: the runner's, and the ones the older checks serve their build on. All are made-up `.test` hosts. */
export const CHECK_ORIGINS = Object.freeze([SAMPLE_ORIGIN, "http://app.test", "http://card-patterns.test"]);

const REFUSED_WHY = "a browser check opens only Operator's sample data served on this Mac";

/**
 * Why a check may not open this address, or null when it may. Allowed: a
 * check origin (any path), about:blank, and data: or blob: addresses the page
 * itself made from a check origin.
 */
export function refusal(address, origins = CHECK_ORIGINS) {
  if (typeof address !== "string" || address.length === 0) return `not an address; ${REFUSED_WHY}`;
  if (address === "about:blank") return null;
  let url;
  try {
    url = new URL(address);
  } catch {
    return `not an address; ${REFUSED_WHY}`;
  }
  if (url.protocol === "data:") return null;
  if (url.protocol === "blob:") return refusal(address.slice("blob:".length), origins);
  // A user name or password in the address could be a sign-in: never one of ours.
  if (url.username || url.password) return `${url.origin} carries a sign-in; ${REFUSED_WHY}`;
  if (origins.includes(url.origin)) return null;
  return `${url.protocol === "http:" || url.protocol === "https:" ? url.origin : url.protocol} is not Operator's sample data; ${REFUSED_WHY}`;
}

/**
 * Why the runner may not open this place, or null. A place is "world" (the
 * rover world Operator opens on), a hash route ("#/projects") or a full
 * sample-origin address that asks for sample data (`source=fixtures`).
 */
export function placeRefusal(place) {
  if (typeof place !== "string") return `not a place; ${REFUSED_WHY}`;
  if (place === "world") return null;
  if (/^#\/[\w\-/.~%]*$/.test(place)) return null;
  const why = refusal(place, [SAMPLE_ORIGIN]);
  if (why) return why;
  const url = new URL(place);
  if (url.searchParams.get("source") !== "fixtures") return `it doesn't ask for sample data (source=fixtures); ${REFUSED_WHY}`;
  return null;
}

/** The launch options, and nothing that could point at another browser or profile. */
export function launchOptions() {
  return {
    headless: true,
    timeout: 30_000,
    args: [
      "--single-process",
      // Past the router, nothing reaches the network or another port on this Mac.
      "--proxy-server=http://127.0.0.1:9",
      "--proxy-bypass-list=<-loopback>",
      "--disable-background-networking",
      "--disable-component-update"
    ]
  };
}

function log(entry) {
  const file = process.env.ARCADIA_BROWSER_CHECK_LOG;
  if (file) appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

/** Refuse every address but the check origins, and note what the page says went wrong. */
export async function guardContext(context, { origins = CHECK_ORIGINS, onEvent = () => {} } = {}) {
  const note = (entry) => {
    log(entry);
    onEvent(entry);
  };
  // Registered first, so it answers only what the check's own routes leave: every address it doesn't serve.
  await context.route("**/*", (route) => {
    const address = route.request().url();
    const why = refusal(address, origins);
    if (why) {
      note({ kind: "refused", url: address, text: why });
      return route.abort("blockedbyclient");
    }
    return route.fallback();
  });
  const watch = (page) => {
    page.on("console", (message) => {
      if (message.type() === "error") note({ kind: "console-error", url: page.url(), text: message.text() });
    });
    page.on("pageerror", (error) => note({ kind: "page-error", url: page.url(), text: error.message }));
  };
  context.pages().forEach(watch);
  context.on("page", watch);
  return context;
}

/**
 * The check browser: the part of Playwright's Browser the checks use
 * (newContext, newPage, close). A single-process Chromium can't open a second
 * context's page, so each context is its own Chromium (about 0.2 s to start),
 * with its own throwaway profile; closing the context closes that Chromium.
 * Every context is guarded before the check sees it and blocks service workers.
 */
export async function launchCheckBrowser({ origins = CHECK_ORIGINS, onEvent } = {}) {
  const open = new Set();
  // Started once up front, so a browser that can't start fails here, before the check begins.
  const first = await chromium.launch(launchOptions());
  let spare = first;
  const browser = {
    async newContext(options = {}) {
      const own = spare ?? (await chromium.launch(launchOptions()));
      spare = null;
      open.add(own);
      const context = await own.newContext({ ...options, serviceWorkers: "block" });
      const close = context.close.bind(context);
      context.close = async (closeOptions) => {
        await close(closeOptions).catch(() => {});
        open.delete(own);
        await own.close().catch(() => {});
      };
      return guardContext(context, { origins, onEvent });
    },
    async newPage(options = {}) {
      const context = await browser.newContext(options);
      const page = await context.newPage();
      page.on("close", () => void context.close());
      return page;
    },
    browserType: () => chromium,
    version: () => first.version(),
    async close() {
      await Promise.all([...open, ...(spare ? [spare] : [])].map((each) => each.close().catch(() => {})));
      open.clear();
      spare = null;
    }
  };
  return browser;
}
