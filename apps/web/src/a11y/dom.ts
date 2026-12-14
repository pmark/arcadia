/**
 * A browser for the accessibility suite: jsdom, put on the globals before the
 * app's modules load (import this first). It is set up here rather than with
 * `@vitest-environment jsdom` so jsdom resolves from this repository, wherever
 * vitest itself is installed.
 */
import { JSDOM } from "jsdom";
import { populateGlobal } from "vitest/runtime";

const dom = new JSDOM("<!doctype html><html lang=\"en\"><head><title>arcadia</title></head><body></body></html>", {
  url: "http://127.0.0.1:3030/",
  pretendToBeVisual: true
});
populateGlobal(globalThis, dom.window, { bindFunctions: true });

const w = window as unknown as Record<string, unknown>;
// What jsdom leaves out and the app touches: no layout, no media, no network.
/** The screen the app is drawn for: a phone matches every max-width query, a desk none. */
export const viewport = { phone: false };
w.matchMedia = (media: string) => ({ matches: viewport.phone && /max-width/.test(media), media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false });
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
for (const name of ["ResizeObserver", "IntersectionObserver"]) {
  w[name] ??= Quiet;
  (globalThis as Record<string, unknown>)[name] ??= Quiet;
}
Object.assign(Element.prototype, { scrollIntoView() {} });
w.scrollTo = () => {};
globalThis.fetch = () => Promise.reject(new Error("No network in the accessibility suite."));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
// axe asks what sits on top at a point to tell whether a modal is open; with no
// layout nothing does, so it falls back to the DOM (aria-modal) to decide.
Object.assign(document, { elementFromPoint: () => null, elementsFromPoint: () => [] });
// No canvas in jsdom, and the sky draws nothing without one. axe's icon-font
// check (the one caller asking for a context it reads back) only needs the
// object to exist: with an occurrence threshold of 0 it never draws.
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, _id: string, options?: { willReadFrequently?: boolean }) {
  return options?.willReadFrequently ? ({ canvas: this } as unknown as CanvasRenderingContext2D) : null;
} as unknown as typeof HTMLCanvasElement.prototype.getContext;
