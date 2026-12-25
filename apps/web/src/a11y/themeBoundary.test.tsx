/**
 * REQ-13, the theme boundary (docs/design/zen/theme-boundary.md). The only
 * visual layer today is the sky (`sky/`). The same read-only snapshot, with
 * Private on, is drawn with the sky drawing, with the sky disabled (not
 * mounted) and with the sky failed (at mount, and on its first frame). The
 * operator must get the same ranking, text, controls, approvals, focus and
 * accessibility in every case, and act the same way. The sky must read
 * nothing from Arcadia and, failed or unmounted, leave no listener, timer or
 * frame behind.
 */
import "./dom.ts";
import axe from "axe-core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { flushAnswers } from "../client/answerSoon.ts";
import { SourceProvider } from "../client/data.tsx";
import type { OperatorSource, Portfolio } from "../contract/operator.ts";
import { withAmbientFixture } from "../fixtures/ambient.ts";
import { createFixtureSource } from "../fixtures/source.ts";

type Mode = "visible" | "disabled" | "failed-mount" | "failed-draw";
const MODES: Mode[] = ["visible", "disabled", "failed-mount", "failed-draw"];
const scene = vi.hoisted(() => ({ mode: "visible" }));

// "disabled" is the visual layer switched off: the shell's slot renders nothing.
vi.mock("../sky/Sky.tsx", async (importOriginal) => {
  const real = await importOriginal<typeof import("../sky/Sky.tsx")>();
  return { Sky: () => (scene.mode === "disabled" ? null : createElement(real.Sky)) };
});

const NOW = Date.parse("2026-12-20T18:00:00Z");
let root: Root | null = null;

// --- the canvas: a recording 2D context, or one that fails ------------------
const originalGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext")!;
let paints = 0;
function fakeContext(failOnPaint: boolean): CanvasRenderingContext2D {
  const gradient = { addColorStop() {} };
  const state: Record<string, unknown> = {};
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key as string];
      if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
      return () => {
        if (failOnPaint && key === "fillRect") throw new Error("GPU lost");
        paints++;
      };
    },
    set(target, key, value) {
      target[key as string] = value;
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
}
function canvasFor(mode: Mode) {
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, options?: { willReadFrequently?: boolean }) {
    // axe's icon-font probe keeps jsdom's stand-in (a11y/dom.ts).
    if (options?.willReadFrequently) return Reflect.apply(originalGetContext.value as (...a: unknown[]) => unknown, this, [id, options]);
    if (mode === "failed-mount") throw new Error("No canvas here");
    return fakeContext(mode === "failed-draw");
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

// --- what is live: listeners, intervals and frames ---------------------------
type Live = { listeners: Map<string, number>; intervals: Set<unknown>; frames: Set<unknown> };
let live: Live;
/** Starts counting afresh. jsdom's globals are bound copies of window's (a11y/dom.ts), so both are watched. */
function track() {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  live = { listeners: new Map(), intervals: new Set(), frames: new Set() };
  const listenerIds = new Map<unknown, number>();
  const keyOf = (where: string, type: string, fn: unknown) => {
    if (!listenerIds.has(fn)) listenerIds.set(fn, listenerIds.size);
    return `${where}:${type}:${listenerIds.get(fn)}`;
  };
  type Target = Record<string, (...args: never[]) => unknown>;
  const targets = [...new Set([window, globalThis])] as unknown as Target[];
  for (const [where, target] of [...targets.map((t) => ["window", t] as const), ["document", document as unknown as Target] as const]) {
    const add = target.addEventListener.bind(target) as (...a: unknown[]) => void;
    const remove = target.removeEventListener.bind(target) as (...a: unknown[]) => void;
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, fn: unknown, opts?: unknown) => {
      if (fn) live.listeners.set(keyOf(where, type, fn), 1);
      add(type, fn, opts);
    }));
    vi.spyOn(target, "removeEventListener").mockImplementation(((type: string, fn: unknown, opts?: unknown) => {
      if (fn) live.listeners.delete(keyOf(where, type, fn));
      remove(type, fn, opts);
    }));
  }
  for (const target of targets) {
    const setInterval = target.setInterval.bind(target) as (...a: unknown[]) => unknown;
    const clearInterval = target.clearInterval.bind(target) as (...a: unknown[]) => void;
    vi.spyOn(target, "setInterval").mockImplementation(((fn: unknown, ms?: number) => {
      const id = setInterval(fn, ms);
      live.intervals.add(id);
      return id;
    }));
    vi.spyOn(target, "clearInterval").mockImplementation(((id?: unknown) => {
      live.intervals.delete(id);
      clearInterval(id);
    }));
    const raf = target.requestAnimationFrame.bind(target) as (fn: FrameRequestCallback) => unknown;
    const caf = target.cancelAnimationFrame.bind(target) as (id: unknown) => void;
    vi.spyOn(target, "requestAnimationFrame").mockImplementation(((fn: FrameRequestCallback) => {
      const id = raf((t) => {
        live.frames.delete(id);
        fn(t);
      });
      live.frames.add(id);
      return id;
    }));
    vi.spyOn(target, "cancelAnimationFrame").mockImplementation(((id: unknown) => {
      live.frames.delete(id);
      caf(id);
    }));
  }
  // The page's own media queries: the sky listens for reduced motion and the scheme.
  const media = new Set<string>();
  const mediaKey = (query: string, type: string, fn: unknown) => `${query}:${type}:${keyOf("media", type, fn)}`;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    addEventListener: (type: string, fn: unknown) => media.add(mediaKey(query, type, fn)),
    removeEventListener: (type: string, fn: unknown) => media.delete(mediaKey(query, type, fn))
  }));
  return () => ({
    listeners: [...live.listeners.keys()].map((k) => k.replace(/:\d+$/, "")).sort(),
    intervals: live.intervals.size,
    frames: live.frames.size,
    media: [...media].map((k) => k.replace(/:media:.*$/, "")).sort()
  });
}

// --- the snapshot and what the views ask of it ------------------------------
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Every call the views make on the source, in order, with its arguments. */
function recorded(source: OperatorSource, calls: string[]): OperatorSource {
  return new Proxy(source, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(`${String(key)}(${JSON.stringify(args)})`);
        return value.apply(target, args);
      };
    }
  });
}

const READS = /^(portfolio|weather|cards|workPriority|project|personas|conversation|threads|directSessions|vision|standingAllows|activity|artifactUrl|library)\(/;

/** Everything the operator can see, press, hear or reach, minus the visual layer itself. */
function observe() {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelectorAll("canvas.scene-sky, canvas.scene-stars").forEach((c) => c.remove());
  const name = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  const controls = [...document.querySelectorAll("a[href], button, input, select, textarea, [role=button], [tabindex]")];
  const reachable = controls.filter((el) => (el as HTMLElement).tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest("[aria-hidden=true], [hidden], [inert]"));
  return {
    title: document.title,
    ranking: [...document.querySelectorAll(".ambient-place, .zen-marks li, .zen-choices > *")].map(name),
    text: (body.textContent ?? "").replace(/\s+/g, " ").trim(),
    controls: controls.map((el) => [el.tagName, name(el), el.getAttribute("aria-pressed"), el.getAttribute("aria-expanded"), el.getAttribute("href"), (el as HTMLButtonElement).disabled].join("|")),
    focusOrder: reachable.map(name),
    focused: document.activeElement === document.body ? "body" : name(document.activeElement!),
    dom: body.innerHTML
  };
}

async function accessibility(): Promise<string[]> {
  const result = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const press = async (label: string) => {
  const el = [...document.querySelectorAll<HTMLElement>("a, button")].find((b) => b.textContent?.trim().startsWith(label));
  if (!el) throw new Error(`No control "${label}" on screen`);
  await act(async () => el.click());
  await settle();
};

async function draw(mode: Mode, source: OperatorSource, hash: string) {
  scene.mode = mode;
  canvasFor(mode);
  paints = 0;
  history.replaceState(null, "", `/${hash}`);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 4; i++) await settle();
}

function unmount() {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  unmount();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("REQ-13: the room display with the sky visible, disabled or failed", () => {
  it.each([9, 24])("gives the same private reading of %i projects and the same actions in every case", async (count) => {
    const snapshot = deepFreeze(await withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count, seed: 2612, urgentAt: count, now: NOW }).portfolio());
    const before = JSON.stringify(snapshot);
    const runs: Record<string, unknown> = {};
    // React adds one document listener for good on its first root; draw once so it is not counted against any case.
    await draw("disabled", createFixtureSource({ latencyMs: 0 }), "#/display");
    unmount();
    for (const mode of MODES) {
      const live = track();
      const calls: string[] = [];
      const base = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count, seed: 2612, urgentAt: count, now: NOW });
      base.portfolio = async (): Promise<Portfolio> => snapshot;
      localStorage.setItem("arcadia.display.private", "1");
      await draw(mode, recorded(base, calls), "#/display");

      // The sky drew where it was visible, began and stopped where its first frame failed, and left no canvas but where it is visible.
      const canvases = document.querySelectorAll("canvas.scene-sky, canvas.scene-stars").length;
      expect({ mode, canvases, painted: paints > 0 }).toEqual({ mode, canvases: mode === "visible" ? 2 : 0, painted: mode === "visible" || mode === "failed-draw" });
      const mounted = live();

      const shown = observe();
      // Privacy-filtered: no project name or slug anywhere a person or a screen reader could reach.
      expect(shown.dom).not.toMatch(/room-\d/);
      for (const p of snapshot.projects) expect(shown.dom).not.toContain(p.title);
      const a11y = await accessibility();
      await press("Pause motion");
      const paused = observe();
      await press("Private");
      const opened = observe();
      runs[mode] = { shown, a11y, paused, opened, calls: calls.filter((c, i) => calls.indexOf(c) === i) };
      // The display only reads.
      expect(calls.filter((c) => !READS.test(c) && !c.startsWith("claimMoment("))).toEqual([]);

      unmount();
      localStorage.clear();
      runs[`${mode}:left`] = live();
      runs[`${mode}:mounted`] = mounted;
    }
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(runs.visible).toMatchObject({ a11y: [] });
    for (const mode of MODES) expect({ mode, run: runs[mode] }).toEqual({ mode, run: runs.visible });
    // Failed, the sky left behind exactly what an absent sky does; left, every case is clean alike.
    expect(runs["failed-mount:mounted"]).toEqual(runs["disabled:mounted"]);
    expect(runs["failed-draw:mounted"]).toEqual(runs["disabled:mounted"]);
    for (const mode of MODES) expect({ mode, left: runs[`${mode}:left`] }).toEqual({ mode, left: runs["disabled:left"] });
    expect(runs["disabled:left"]).toEqual({ listeners: [], intervals: 0, frames: 0, media: [] });
  });
});

describe("REQ-13: Zen with an ask, the sky visible, disabled or failed", () => {
  it("ranks, words, focuses and answers the same ask the same way in every case", async () => {
    const runs: Record<string, unknown> = {};
    for (const mode of MODES) {
      track();
      const calls: string[] = [];
      await draw(mode, recorded(createFixtureSource({ latencyMs: 0 }), calls), "#/");
      const home = observe();
      const homeA11y = await accessibility();
      await press("Show me");
      const ask = observe();
      const askA11y = await accessibility();
      const first = document.querySelector<HTMLButtonElement>(".zen-choices button");
      expect(first).not.toBeNull();
      await act(async () => first!.click());
      await settle();
      if ([...document.querySelectorAll("button")].some((b) => b.textContent?.trim().startsWith("Yes, "))) await press("Yes, ");
      const waiting = observe();
      await act(async () => flushAnswers());
      await settle();
      const answered = observe();
      const answers = calls.filter((c) => !READS.test(c));
      expect(answers.some((c) => c.startsWith("answerCard("))).toBe(true);
      runs[mode] = { home, homeA11y, ask, askA11y, waiting, answered, answers };
      unmount();
      localStorage.clear();
      sessionStorage.clear();
    }
    expect(runs.visible).toMatchObject({ homeA11y: [], askA11y: [] });
    for (const mode of MODES) expect({ mode, run: runs[mode] }).toEqual({ mode, run: runs.visible });
  });
});
