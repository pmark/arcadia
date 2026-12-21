/**
 * REQ-11 milestone moments on the room display (views/ambientMoment.ts),
 * under a fake clock against the host's own claim rules
 * (src/loop/milestoneMoments.ts): one slow brighten and arc for six seconds
 * at most, only after the host grants the durable claim; no dialog, sound,
 * flashing, focus change or dismissal; zero motion when paused, reduced,
 * answering, private or hidden; no replay; every win in one quiet recap.
 */
import "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { withAmbientFixture } from "../fixtures/ambient.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { OperatorSource, ProjectSummary } from "../contract/operator.ts";
import type { MomentClaimAnswer, MomentClaimRequest } from "../contract/moments.ts";
import { decideMomentClaim, type MomentLedger } from "../../../../src/loop/milestoneMoments.ts";
import { MOMENT_PLAY_MS } from "../views/ambientMoment.ts";
import { recapGroups, type AmbientTile } from "../views/ambient.ts";

const NOW = Date.parse("2026-12-21T18:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
let roots: Root[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  act(() => roots.forEach((r) => r.unmount()));
  roots = [];
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (document as unknown as Record<string, unknown>).visibilityState;
});

type Win = { slug: number; id: string; milestone: string; at: number };

function evidence(project: string, wins: Win[]): ProjectSummary["milestoneEvidence"] {
  return {
    status: "verified",
    achievements: wins.map((w) => ({ project, milestone: w.milestone, revision: `rev-${w.id}`, at: iso(w.at), eventId: w.id,
      proof: { kind: "vision-ledger" as const, owner: "operator" as const, records: [w.id] } }))
  };
}

/** One host: its ledger outlives every screen and reload. `hold` lets a test answer a claim later. */
function host() {
  const ledger: { value: MomentLedger } = { value: { claims: [] } };
  const calls: MomentClaimRequest[] = [];
  let hold: ((go: () => void) => void) | null = null;
  return {
    ledger,
    calls,
    holdNext(fn: (go: () => void) => void) {
      hold = fn;
    },
    claim(wins: Win[], slugs: string[]) {
      return (input: MomentClaimRequest): Promise<MomentClaimAnswer> => {
        calls.push(input);
        const decide = () => {
          const known = wins.map((w) => ({ id: w.id, project: slugs[w.slug], milestone: w.milestone, at: iso(w.at) }));
          const { answer, ledger: next } = decideMomentClaim(ledger.value, known, input, { preferred: false, preferredPresent: false }, Date.now());
          if (next) ledger.value = next;
          return answer;
        };
        const waiting = hold;
        hold = null;
        if (!waiting) return Promise.resolve(decide());
        return new Promise((resolve) => waiting(() => resolve(decide())));
      };
    }
  };
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
}

async function show(h: ReturnType<typeof host>, wins: Win[], count = 3) {
  history.replaceState(null, "", "/#/display");
  const source: OperatorSource = withAmbientFixture(createFixtureSource({ latencyMs: 0 }), { count, seed: 2612, urgentAt: 0, now: NOW });
  const portfolio = source.portfolio.bind(source);
  const slugs = (await portfolio()).projects.map((p) => p.slug);
  source.portfolio = async () => {
    const data = await portfolio();
    return { ...data, projects: data.projects.map((p, i) => {
      const mine = wins.filter((w) => w.slug === i);
      return mine.length ? { ...p, milestoneEvidence: evidence(p.slug, mine) } : p;
    }) };
  };
  source.claimMoment = h.claim(wins, slugs);
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => {
    root.render(<SourceProvider source={source}><App /></SourceProvider>);
  });
  await settle();
  return { root, el, slugs };
}

const moving = () => [...document.querySelectorAll("[data-moment]")];
const arcs = () => [...document.querySelectorAll(".ambient-moment-arc")];
const recapEntries = () => [...document.querySelectorAll(".ambient-recap [data-win]")].map((e) => e.textContent ?? "");
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("a verified win", () => {
  it("brightens one project and traces an arc for at most six seconds, then leaves the win in the recap", async () => {
    const h = host();
    const live = () => document.querySelectorAll("[aria-live]").length;
    const wins = [{ slug: 1, id: "w1", milestone: "M1", at: NOW - 2_000 }];
    const before = document.activeElement;
    await show(h, wins);
    expect(h.calls).toHaveLength(1);
    expect(moving()).toHaveLength(1);
    expect(moving()[0]).toBe(document.querySelectorAll(".ambient-place")[1]);
    // The arc is decoration only: hidden from assistive technology and never focusable.
    expect(arcs()).toHaveLength(1);
    expect(arcs()[0].getAttribute("aria-hidden")).toBe("true");
    expect(arcs()[0].getAttribute("tabindex")).toBeNull();
    // No modal, sound, focus change, dismissal or announcement; the place's link still works as before.
    expect(document.querySelector("dialog, [role=dialog], [role=alertdialog], [aria-modal], audio, video")).toBeNull();
    expect(document.activeElement).toBe(before);
    expect(moving()[0].querySelector("a.ambient-tile")).not.toBeNull();
    expect(document.querySelector(".ambient-recap [aria-live], .ambient-recap[aria-live]")).toBeNull();
    const liveRegions = live();
    expect(recapEntries()).toHaveLength(1);
    expect(recapEntries()[0]).toMatch(/reached M1, verified on Dec 21/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOMENT_PLAY_MS - 10);
    });
    expect(moving()).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(moving()).toHaveLength(0);
    expect(arcs()).toHaveLength(0);
    expect(live()).toBe(liveRegions);
    expect(recapEntries()).toHaveLength(1);
    expect(h.calls).toHaveLength(1);
  });

  it("never replays: a reload asks once more, is refused, and nothing moves", async () => {
    const h = host();
    const wins = [{ slug: 0, id: "w1", milestone: "M1", at: NOW - 1_000 }];
    const first = await show(h, wins);
    expect(moving()).toHaveLength(1);
    act(() => first.root.unmount());
    roots = roots.filter((r) => r !== first.root);
    document.body.replaceChildren();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    await show(h, wins);
    expect(h.calls).toHaveLength(2);
    expect(moving()).toHaveLength(0);
    expect(h.ledger.value.claims).toHaveLength(1);
    expect(recapEntries()).toHaveLength(1);
  });

  it("keeps the recap only for a win the host says is past its 30 seconds", async () => {
    const h = host();
    await show(h, [{ slug: 0, id: "old", milestone: "M1", at: NOW - 31_000 }]);
    expect(h.calls).toHaveLength(1);
    expect(moving()).toHaveLength(0);
    expect(recapEntries()).toHaveLength(1);
  });
});

describe("zero celebratory motion", () => {
  const win = [{ slug: 0, id: "w1", milestone: "M1", at: NOW - 1_000 }];

  it.each([
    ["motion paused", () => localStorage.setItem("arcadia.display.still", "1")],
    ["reduced motion", () => vi.spyOn(window, "matchMedia").mockImplementation((media: string) =>
      ({ matches: /prefers-reduced-motion: reduce/.test(media), media, onchange: null, addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {}, dispatchEvent: () => false }))],
    ["a focused answer", () => {
      const answer = document.createElement("textarea");
      answer.setAttribute("aria-label", "Your answer");
      document.body.append(answer);
      answer.focus();
    }],
    ["privacy mode", () => localStorage.setItem("arcadia.display.private", "1")],
    ["a hidden screen", () => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })]
  ])("with %s: no claim, nothing moves, the win stays in the recap", async (_name, arrange) => {
    arrange();
    const h = host();
    await show(h, win);
    expect(h.calls).toHaveLength(0);
    expect(moving()).toHaveLength(0);
    expect(arcs()).toHaveLength(0);
    expect(recapEntries()).toHaveLength(1);
    expect(h.ledger.value.claims).toHaveLength(0);
  });

  it("in privacy mode the recap names the anonymous mark only", async () => {
    localStorage.setItem("arcadia.display.private", "1");
    const h = host();
    const { slugs } = await show(h, win);
    expect(recapEntries()[0]).toMatch(/^Project [A-Z]\d\d reached a verified milestone on /);
    expect(recapEntries()[0]).not.toContain(slugs[0]);
    expect(recapEntries()[0]).not.toContain("M1");
  });

  it("plays nothing when the screen goes hidden after claiming, and never asks again", async () => {
    const h = host();
    let go: (() => void) | null = null;
    h.holdNext((resolve) => (go = resolve));
    await show(h, win);
    expect(h.calls).toHaveLength(1);
    setVisibility("hidden");
    await settle();
    await act(async () => go!());
    await settle();
    expect(h.ledger.value.claims).toHaveLength(1);
    expect(moving()).toHaveLength(0);
    setVisibility("visible");
    await settle();
    expect(moving()).toHaveLength(0);
    expect(h.calls).toHaveLength(1);
  });

  it("stops at once, for good, when the screen goes hidden or Pause motion is pressed mid-moment", async () => {
    const h = host();
    await show(h, win);
    expect(moving()).toHaveLength(1);
    setVisibility("hidden");
    await settle();
    expect(moving()).toHaveLength(0);
    setVisibility("visible");
    await settle();
    expect(moving()).toHaveLength(0);

    const again = host();
    document.body.replaceChildren();
    await show(again, [{ slug: 1, id: "w2", milestone: "M2", at: NOW - 1_000 }]);
    expect(moving()).toHaveLength(1);
    await act(async () => button("Pause motion")!.click());
    expect(button("Pause motion")!.getAttribute("aria-pressed")).toBe("true");
    expect(moving()).toHaveLength(0);
  });

  it("still works without storage: choices hold for the page and the recap is whole", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage off"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage off"); });
    const h = host();
    await show(h, win);
    expect(moving()).toHaveLength(1);
    await act(async () => button("Pause motion")!.click());
    expect(moving()).toHaveLength(0);
    expect(recapEntries()).toHaveLength(1);
  });
});

describe("the 10-minute group", () => {
  it("keeps every win in one quiet recap group and allows one animation for the group", async () => {
    const h = host();
    const wins = [
      { slug: 0, id: "a", milestone: "M1", at: NOW - 4 * 60_000 },
      { slug: 1, id: "b", milestone: "M2", at: NOW - 2_000 },
      { slug: 2, id: "c", milestone: "M3", at: NOW - 1_000 }
    ];
    await show(h, wins);
    expect(moving()).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOMENT_PLAY_MS + 1_000);
    });
    await settle();
    expect(moving()).toHaveLength(0);
    // The newest was granted; the other fresh one shares its group and is refused. Only one claim exists.
    expect(h.ledger.value.claims.map((c) => c.win)).toEqual(["c"]);
    expect(h.calls.map((c) => c.win)).toEqual(["c", "b"]);
    const groups = [...document.querySelectorAll(".ambient-recap > ol > li")];
    expect(groups).toHaveLength(1);
    expect(groups[0].querySelectorAll("[data-win]")).toHaveLength(3);
    expect(groups[0].querySelector("ul")?.getAttribute("aria-label")).toBe("3 wins within ten minutes");
  });

  it("lists a replayed win once and starts a new group after ten minutes", () => {
    const tile = (slug: string, wins: Array<[string, number]>) => ({ slug, wins: wins.map(([id, at]) => ({ id, slug, milestone: "M1", at: iso(at) })) }) as AmbientTile;
    const groups = recapGroups([
      tile("a", [["x", NOW], ["old", NOW - 11 * 60_000]]),
      tile("b", [["x", NOW], ["y", NOW - 9 * 60_000]])
    ]);
    expect(groups.map((g) => g.map((w) => w.id))).toEqual([["x", "y"], ["old"]]);
  });
});
