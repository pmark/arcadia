// The Operator app's offline shell (docs/proposals/offline-capture.md, slice 3).
// Network first, always: online, every request goes to the host as before and a
// good answer is saved. With no connection, the saved app and the last reads come
// back, marked x-arcadia-saved so the page knows they are not live
// (src/client/network.ts). Writes, streams and Lab pages are never touched.
const CACHE = "arcadia-offline-v1";
const SAVED = "x-arcadia-saved";
const MAX_ASSETS = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(warmShell().catch(() => undefined).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("arcadia-offline-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })()
  );
});

// The first visit loads before the worker can intercept it. Save the built entry
// points together so the next launch can open offline without an extra reload.
async function warmShell() {
  const key = new Request("/", { cache: "reload" });
  const page = await fetch(key);
  if (!page.ok || !(page.headers.get("content-type") || "").includes("text/html")) return;
  const html = await page.clone().text();
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^" ]+\.(?:js|css))"/g)].map((match) => match[1]))];
  if (!assets.some((asset) => asset.endsWith(".js"))) return;
  const entries = await Promise.all(assets.map(async (asset) => {
    const request = new Request(asset, { cache: "reload" });
    const response = await fetch(request);
    if (!response.ok) throw new Error(`Shell asset unavailable: ${asset}`);
    return [request, response];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(entries.map(([request, response]) => cache.put(request, response)));
  await cache.put(key, page);
}

function kind(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if ((request.headers.get("accept") || "").includes("text/event-stream")) return null;
  // Lab pages, and the Lab's API (boards and settings change under the operator), are never saved.
  if (url.pathname.startsWith("/lab/") || /^\/api\/v1\/lab(\/|$)/.test(url.pathname)) return null;
  // Only the app's own page is "the page": opening a picture or any API address in a tab isn't.
  if (request.mode === "navigate") return url.pathname.startsWith("/api/") || url.pathname.startsWith("/assets/") ? null : "page";
  if (url.pathname.startsWith("/assets/")) return "asset";
  if (url.pathname.startsWith("/api/v1/")) {
    // Streams, the update poll, who is at work now and pictures (held or committed, /assets/) are never saved.
    if (/\/(stream|events|pictures)(\/|$)/.test(url.pathname) || url.pathname.startsWith("/api/v1/assets/") || url.pathname.endsWith("/app/update") || url.pathname === "/api/v1/sessions/now") return null;
    return "read";
  }
  if (/^\/[^/]+\.(svg|png|ico|webmanifest|woff2)$/.test(url.pathname)) return "asset";
  return null;
}

async function save(cache, key, response) {
  await cache.put(key, response);
  const keys = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith("/assets/"));
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(old);
}

async function marked(response) {
  const headers = new Headers(response.headers);
  headers.set(SAVED, "1");
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener("fetch", (event) => {
  const k = kind(event.request);
  if (!k) return;
  const key = k === "page" ? new Request("/") : event.request;
  event.respondWith(
    (async () => {
      // Storage is a bonus: if the cache can't open (quota, private mode), the live request still goes.
      const cache = await caches.open(CACHE).catch(() => null);
      try {
        const response = await fetch(event.request);
        const html = (response.headers.get("content-type") || "").includes("text/html");
        if (cache && response.ok && response.type === "basic" && (k !== "page" || html)) event.waitUntil(save(cache, key, response.clone()).catch(() => undefined));
        return response;
      } catch (error) {
        const hit = cache ? await cache.match(key) : undefined;
        if (hit) return marked(hit);
        throw error;
      }
    })()
  );
});
