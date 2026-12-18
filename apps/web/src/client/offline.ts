/**
 * Registers the offline shell (public/sw.js; docs/proposals/offline-capture.md,
 * slice 3) when the app runs from a host over HTTP in a built page. Browsers
 * allow it only on https or localhost. `?offline=off` takes it away again on
 * this device.
 */
export function registerOffline(opts: { overHttp: boolean; prod: boolean }): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const off = new URLSearchParams(window.location.search).get("offline") === "off";
  if (off) {
    void navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => void r.unregister()));
    // And nothing the shell saved stays on this device.
    if (typeof caches !== "undefined") void caches.keys().then((keys) => keys.filter((k) => k.startsWith("arcadia-offline-")).forEach((k) => void caches.delete(k)));
    return;
  }
  if (!opts.overHttp || !opts.prod || !window.isSecureContext) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
