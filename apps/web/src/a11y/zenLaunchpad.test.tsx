import "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceProvider } from "../client/data.tsx";
import { createHttpSource } from "../client/http.ts";
import { keepDraft, recoverKept } from "../client/keptWords.ts";
import { trackNetwork } from "../client/network.ts";
import { href, parse } from "../client/router.ts";
import { adoptLegacyHomeLink, isZenHome, restoreLegacyFullVisit, savedHome, saveHome } from "../client/zen.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { Zen } from "../views/Zen.tsx";

let root: Root | undefined;
const heading = () => document.querySelector("h1")?.textContent;
const choice = (name: string) => [...document.querySelectorAll("a, button")].find((el) => el.textContent?.trim() === name);
const refresh = () => act(async () => { window.dispatchEvent(new Event("online")); });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("Operator home and migration", () => {
  it.each(["", "#/", "#/board"])("cold install and ordinary bookmark %j default to Zen without writing a preference", (hash) => {
    adoptLegacyHomeLink("");
    expect(isZenHome(parse(hash), savedHome())).toBe(true);
    expect(localStorage.getItem("arcadia.zen")).toBeNull();
  });

  it.each(["#/p/midi", "#/p/midi/card/ready", "#/focus/card/ready", "#/board/MIDI-1", "#/focus/MIDI-1", "#/pair/4821"])(
    "retains explicit %s on reload regardless of home choice", (hash) => {
      for (const home of ["zen", "full"] as const) {
        saveHome(home);
        const place = parse(hash);
        expect(href(place)).toBe(hash);
        expect(isZenHome(place, savedHome())).toBe(false);
      }
    }
  );

  it("keeps a temporary Full visit in its URL and saves only explicit choices, including legacy links", () => {
    expect(isZenHome(parse("#/focus"), savedHome())).toBe(false);
    expect(isZenHome(parse("#/"), savedHome())).toBe(true);
    adoptLegacyHomeLink("?zen=0");
    adoptLegacyHomeLink("");
    expect(savedHome()).toBe("full");
    expect(isZenHome(parse("#/zen"), savedHome())).toBe(true);
    expect(savedHome()).toBe("full");
    adoptLegacyHomeLink("?zen=1");
    expect(savedHome()).toBe("zen");
    saveHome("full");
    expect(isZenHome(parse("#/"), savedHome())).toBe(false);
    saveHome("zen");
    expect(isZenHome(parse("#/"), savedHome())).toBe(true);
  });

  it("recovers the old tab's half-written Project reply and leaves the address intact", () => {
    const hash = "#/p/midi/thread/topic%3Asetup";
    const key = "thread:midi:topic:setup";
    history.replaceState(null, "", `/${hash}`);
    sessionStorage.setItem(`arcadia:composer-draft:${key}`, "I got as far as the MIDI input");
    adoptLegacyHomeLink("");
    expect(href(parse(location.hash))).toBe(hash);
    expect(recoverKept(key).text).toBe("I got as far as the MIDI input");
    expect(recoverKept(key).text).toBe("I got as far as the MIDI input");
  });

  it.each([
    { hash: "#/", continuing: true, expected: "#/focus" },
    { hash: "#/", continuing: false, expected: "#/" },
    { hash: "#/p/midi", continuing: true, expected: "#/p/midi" }
  ])("migrates a legacy temporary Full visit at $hash to $expected", ({ hash, continuing, expected }) => {
    history.replaceState(null, "", `/${hash}`);
    sessionStorage.setItem("arcadia.zen.full", "1");
    restoreLegacyFullVisit(continuing);
    expect(location.hash).toBe(expected);
    expect(sessionStorage.getItem("arcadia.zen.full")).toBeNull();
    expect(localStorage.getItem("arcadia.zen")).toBeNull();
  });
});

describe("Zen's first read", () => {
  it.each(["calm", "needs help", "idle", "unknown"])("shows %s with at most two prominent choices and a quiet Full view", async (state) => {
    const fixtures = createFixtureSource({ latencyMs: 0 });
    const p = await fixtures.portfolio();
    const cards = state === "needs help" ? await fixtures.cards({ open: true }) : [];
    const source = {
      ...fixtures,
      portfolio: async () => {
        if (state === "unknown") throw new Error("unknown");
        return { ...p, projects: state === "idle" ? [] : p.projects };
      },
      cards: async () => cards,
      workPriority: async () => null
    };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<SourceProvider source={source}><Zen /></SourceProvider>));
    expect(heading()).toMatch(state === "unknown" ? /couldn't check everything/ : state === "needs help" ? /need.*you/ : /All calm/);
    if (state === "idle") expect(document.body.textContent).toContain("No projects yet.");
    expect(document.querySelectorAll(".zen-choices .btn-large").length).toBeLessThanOrEqual(2);
    expect(choice("Full view")?.classList.contains("btn-quiet")).toBe(true);
    if (state !== "unknown") {
      act(() => (choice("Catch me up") as HTMLButtonElement).click());
      expect(document.querySelector(".zen-panel [role=status]")?.textContent).toContain(state === "needs help" ? "need" : "All calm");
    }
  });

  it("keeps saved reads and the unsent draft until the host successfully refreshes all recommendation inputs", async () => {
    const fixtures = createFixtureSource({ latencyMs: 0 });
    const payload = { portfolio: await fixtures.portfolio(), cards: await fixtures.cards({ open: true }), "work-priority": null, triage: null, waiting: [], now: { working: 0, now: [], recent: [] } };
    let live = false;
    let priorityReady = false;
    const fetcher = vi.fn(async (input: string) => {
      const endpoint = new URL(input, location.href).pathname.split("/").at(-1) as keyof typeof payload;
      if (live && !priorityReady && endpoint === "work-priority") return new Response("{}", { status: 503 });
      return new Response(JSON.stringify(payload[endpoint]), { headers: live ? {} : { "x-arcadia-saved": "1" } });
    });
    const target = { fetch: fetcher as typeof fetch };
    trackNetwork(target);
    vi.stubGlobal("fetch", target.fetch);
    const source = createHttpSource();
    const render = () => root!.render(<SourceProvider source={source} overHttp pollMs={60_000}><Zen /></SourceProvider>);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => render());
    expect(document.body.textContent).toContain("Saved status");
    expect(choice("Show me")).toBeUndefined();

    keepDraft("zen:start", "Make the MIDI setup easier to revisit");
    await act(async () => { location.hash = "#/zen/start"; window.dispatchEvent(new Event("hashchange")); });
    const draft = () => document.querySelector("textarea")?.value;
    expect(draft()).toBe("Make the MIDI setup easier to revisit");
    expect(document.body.textContent).toContain("Unsent draft");
    expect((choice("Next") as HTMLButtonElement).disabled).toBe(true);
    live = true;
    await refresh();
    expect((choice("Next") as HTMLButtonElement).disabled).toBe(true);
    priorityReady = true;
    await refresh();
    expect((choice("Next") as HTMLButtonElement).disabled).toBe(false);
    expect(draft()).toBe("Make the MIDI setup easier to revisit");
    expect(fetcher.mock.calls.every(([address]) => /^\/api\/v1\//.test(address))).toBe(true);
  });

  it("asks again soon when a reconnect's first reads still come from the saved shell, and stops asking when it can't help", async () => {
    vi.useFakeTimers();
    try {
      const fixtures = createFixtureSource({ latencyMs: 0 });
      const payload = { portfolio: await fixtures.portfolio(), cards: [], "work-priority": null, triage: null, waiting: [], now: { working: 0, now: [], recent: [] } };
      // The browser says "online" before the network is back: the first reads get saved copies, the last a live answer.
      let saved: string[] = [];
      let slow: Promise<void> | undefined;
      const fetcher = vi.fn(async (input: string) => {
        const endpoint = new URL(input, location.href).pathname.split("/").at(-1) as keyof typeof payload;
        if (endpoint === "work-priority") await slow;
        return new Response(JSON.stringify(payload[endpoint]), { headers: saved.includes(endpoint) ? { "x-arcadia-saved": "1" } : {} });
      });
      const target = { fetch: fetcher as typeof fetch };
      trackNetwork(target);
      vi.stubGlobal("fetch", target.fetch);
      // Who is at work has its own few seconds (client/sessionsNow.ts) and isn't one of the home's asks.
      const asks = () => fetcher.mock.calls.filter(([address]) => !address.endsWith("/sessions/now")).length;
      const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      root = createRoot(document.body.appendChild(document.createElement("div")));
      await act(async () => root!.render(<SourceProvider source={createHttpSource()} overHttp pollMs={3_600_000}><Zen /></SourceProvider>));
      await wait(0);
      expect(heading()).toBe("All calm.");
      const calm = asks();
      await wait(60_000);
      expect(asks()).toBe(calm); // a live home asks for nothing extra

      saved = ["portfolio", "cards"];
      await refresh();
      await wait(0);
      expect(heading()).toBe("Checking for current work.");
      saved = [];
      await wait(1_000);
      expect(heading()).toBe("All calm.");

      // A slow host that is still answering isn't asked again on top.
      const answer = deferred();
      slow = answer.promise;
      const asked = asks();
      await refresh();
      for (let second = 0; second < 20; second++) await wait(1_000);
      // Its three home reads, what Arcadia finished by itself (the triage record), and the sites ready to publish.
      expect(asks() - asked).toBe(5);
      slow = undefined;
      await act(async () => answer.resolve());
      await wait(0);
      expect(heading()).toBe("All calm.");

      saved = ["portfolio", "cards"];
      const before = asks();
      await refresh();
      for (let second = 0; second < 60; second++) await wait(1_000);
      expect(heading()).toBe("Checking for current work.");
      expect(asks() - before).toBe(5 * (1 + 4)); // five reads: the reconnect, then four tries; the poll takes over
    } finally {
      vi.useRealTimers();
    }
  });

  it("revalidates Zen after suspension and 20 reconnects, without retaining stale controls or multiplying reads", async () => {
    const fixtures = createFixtureSource({ latencyMs: 0 });
    const payload = { portfolio: await fixtures.portfolio(), cards: await fixtures.cards({ open: true }), "work-priority": null, triage: null, waiting: [], now: { working: 0, now: [], recent: [] } };
    let hostDown = false;
    let delayed: Promise<void> | undefined;
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.method).toBe("GET");
      const endpoint = new URL(input, location.href).pathname.split("/").at(-1) as keyof typeof payload;
      // Capture what the host knew at request start, even when delivery is delayed.
      const body = JSON.stringify(payload[endpoint]);
      if (hostDown) throw new TypeError("Host unavailable");
      if (endpoint === "work-priority") await delayed;
      return new Response(body);
    });
    const target = { fetch: fetcher as typeof fetch };
    trackNetwork(target);
    vi.stubGlobal("fetch", target.fetch);
    const hidden = vi.spyOn(document, "hidden", "get");
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const clock = vi.spyOn(Date, "now");
    const show = () => choice("Show me");
    const source = createHttpSource();
    root = createRoot(document.body.appendChild(document.createElement("div")));
    try {
      await act(async () => root!.render(<SourceProvider source={source} overHttp pollMs={60_000}><Zen /></SourceProvider>));
      expect(show()).toBeDefined();
      const freshAt = Date.now();
      clock.mockReturnValue(freshAt + 3_600_000);
      // Simulate a wake without a browser event before the next scheduled poll.
      await act(async () => (show() as HTMLButtonElement).click());
      expect(choice("Back to calm")).toBeUndefined();
      clock.mockRestore();

      // This old request returns after the tab becomes visible again.
      const old = deferred();
      delayed = old.promise;
      await refresh();
      hidden.mockReturnValue(true);
      visibility.mockReturnValue("hidden");
      const changeVisibility = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      await changeVisibility();
      expect(show()).toBeUndefined();
      const current = deferred();
      delayed = current.promise;
      hidden.mockReturnValue(false);
      visibility.mockReturnValue("visible");
      await changeVisibility();
      await act(async () => old.resolve());
      expect(show()).toBeUndefined();
      expect(heading()).toBe("Checking for current work.");
      await act(async () => current.resolve());
      expect(show()).toBeDefined();
      delayed = undefined;

      for (let cycle = 0; cycle < 20; cycle++) {
        await act(async () => { window.dispatchEvent(new Event("offline")); });
        expect(show()).toBeUndefined();
        const before = fetcher.mock.calls.length;
        await refresh();
        expect(fetcher.mock.calls.slice(before).map(([address]) => new URL(address, location.href).pathname).sort())
          .toEqual(["/api/v1/cards", "/api/v1/portfolio", "/api/v1/project-site/waiting", "/api/v1/sessions/now", "/api/v1/triage", "/api/v1/work-priority"]);
        expect(show()).toBeDefined();
      }

      hostDown = true;
      await refresh();
      expect(heading()).toBe("Arcadia can't be reached right now.");
      expect(show()).toBeUndefined();
      expect(choice("Full view")).toBeDefined();
      expect(localStorage.getItem("arcadia.zen.seen")).toBeNull();
    } finally {
      clock.mockRestore();
      hidden.mockRestore();
      visibility.mockRestore();
    }
  });

  it("asks for a draft only after explicit read-back confirmation", async () => {
    const fixture = createFixtureSource({ latencyMs: 0 });
    const portfolio = await fixture.portfolio();
    const source = { ...fixture, portfolio: async () => ({ ...portfolio, projects: portfolio.projects.slice(0, 1) }) };
    const say = vi.spyOn(source, "say");
    const launch = vi.spyOn(source, "startPlan");
    const answer = vi.spyOn(source, "answerCard");
    history.replaceState(null, "", "/#/zen/start");
    keepDraft("zen:start", "Check availability before release");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<SourceProvider source={source}><Zen /></SourceProvider>));
    await act(async () => (choice("Next") as HTMLButtonElement).click());
    expect(document.body.textContent).toContain("Nothing starts until you say so.");
    expect(say).not.toHaveBeenCalled();
    await act(async () => (choice("Yes, plan it") as HTMLButtonElement).click());
    expect(say).toHaveBeenCalledOnce();
    expect(say.mock.calls[0][1]).toContain("Check availability before release");
    expect(launch).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });
});
