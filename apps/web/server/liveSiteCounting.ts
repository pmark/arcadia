import { beaconReferences, loadsBeacon } from "../../../src/loop/siteCounting.js";
import { fetchPublic, type FetchOptions } from "./publicFetch.ts";

/** Read the public page and its own scripts as text. Nothing executes or calls the beacon. */
export async function liveCountingWarnings(pages: string[], network?: FetchOptions): Promise<string[]> {
  const options = { resolve: network?.resolve, get: network?.get, timeoutMs: 2500, maxBytes: 2_000_000 };
  const scripts = new Map<string, Promise<boolean>>();
  const ownLoader = (url: URL) => {
    const known = scripts.get(url.href);
    if (known) return known;
    const read = fetchPublic(url.href, { ...options, maxRedirects: 0 })
      .then(({ body }) => loadsBeacon(body.toString("utf8")), () => false);
    scripts.set(url.href, read);
    return read;
  };
  const warnings = await Promise.all(pages.map(async (address) => {
    const page = await fetchPublic(address, options).catch(() => null);
    if (!page || (page.type !== "text/html" && page.type !== "application/xhtml+xml")) return [];
    const url = new URL(page.url);
    const refs = beaconReferences(page.body.toString("utf8"), url);
    const own = refs.direct.length < 2 ? (await Promise.all(refs.scripts.slice(0, 20).map(ownLoader))).filter(Boolean).length : 0;
    if (refs.direct.length + own < 2) return [];
    return [`${url.host}${url.pathname} loads Cloudflare's counting tag more than once. Visits to this live page may be counted twice.`];
  }));
  return [...new Set(warnings.flat())];
}
