/**
 * The morning brief on the screen (docs/design/calm/README.md §4.6, §4.7):
 * it opens at #/brief (the phone's link from Focus or the ping), shows the
 * composed words, and reads them aloud: once on opening with voice on, and
 * on "Hear it" or "brief me" at any time.
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { composeBrief, greeting } from "../design/brief.ts";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { FIXTURE_NOW } from "../fixtures/data.ts";
import { parse as parseUtterance } from "../voice/grammar.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { appCss } from "../../scripts/css-sources.mjs";

// No host in these tests: Arcadia's voice can't be reached, so the device reads the brief (catchUpScope.test.tsx plays the host's).
vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(async () => null), unlockedPlayer: vi.fn(() => null) }));

let root: Root | null = null;
const spoken: string[] = [];
function fakeSpeech() {
  spoken.length = 0;
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {}, speak: (u: { text: string }) => spoken.push(u.text) } });
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  localStorage.clear();
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function draw(source: OperatorSource, hash: string, labs: boolean) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs={labs} />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 6; i++) await tick();
}
const awaySource = () => createFixtureSource({ now: () => FIXTURE_NOW, visits: { lastSeenAt: new Date(Date.parse(FIXTURE_NOW) - 9 * 3_600_000).toISOString(), digestSince: null } });

/** What stands at the top of the brief and in its fold, which is what is heard. */
const shown = () => [...document.querySelectorAll(".brief h1, .brief header p, .brief-lines p")].map((p) => p.textContent).join(" ");

describe("the morning brief", () => {
  async function noSteps(count: number) {
    const s = awaySource();
    const [board, portfolio, cards] = await Promise.all([s.board(), s.portfolio(), s.cards({ open: true })]);
    const requests = Array.from({ length: count }, (_, i) => ({
      ...cards[0], id: "request-" + i, title: i ? "Allow shell permission " + i : "Approve icon",
      createdAt: new Date(Date.parse(FIXTURE_NOW) + i * 1000).toISOString()
    }));
    s.board = async () => ({ ...board, steps: [] });
    s.portfolio = async () => ({ ...portfolio, projects: portfolio.projects.map(p => ({ ...p, activeTasks: [], counts: { ...p.counts, running: 0 } })) });
    s.cards = async () => requests;
    s.brief = async () => composeBrief([], requests, FIXTURE_NOW, new Date(FIXTURE_NOW));
    return { s, requests };
  }

  it("greets and leads to the list while what happened is still being read", async () => {
    const s = awaySource();
    const brief = await s.brief!();
    let answer!: () => void;
    s.brief = () => new Promise((done) => { answer = () => done(brief); });
    await draw(s, "#/brief", false);
    expect(document.querySelector(".brief h1")?.textContent).toMatch(/^Good /);
    expect(document.querySelector(".brief .zen-line")?.textContent).toBe("One moment.");
    expect(document.querySelector('.brief a[href="#/todo"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="What happened"]')).toBeNull();
    answer();
    await tick();
    expect(document.querySelector(".brief .zen-line")?.textContent).not.toBe("One moment.");
    expect(document.querySelector('[aria-label="What happened"]')).not.toBeNull();
  });

  it("opens a live outage on the existing Focus card route without an answer button", async () => {
    const { s, requests } = await noSteps(1);
    requests[0] = {
      ...requests[0], kind: "product-outage", title: "Example website is having a problem",
      body: "Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC.", options: [], recommended: null
    };
    await draw(s, "#/focus/card/request-0", false);
    expect(document.querySelector(".next-up")?.textContent).toContain(requests[0].body);
    expect(document.querySelector(".next-up .btn-answer")).toBeNull();
    requests.pop();
    await draw(s, "#/focus/card/request-0", false);
    expect(document.body.textContent).toContain("no longer open");
  });

  it.each([1, 5])("accounts for all %i requests with the last selected on a stepless board", async count => {
    const { s, requests } = await noSteps(count);
    await draw(s, "#/focus/card/" + requests[count - 1].id, false);
    expect(document.querySelector("#stage-title")?.textContent).toBe(requests[count - 1].title);
    expect(document.querySelectorAll(".next-up .card")).toHaveLength(1);
    expect(document.querySelectorAll('[aria-labelledby="waiting-title"] li')).toHaveLength(count - 1);
    // The board's own number stands alone; Everything lists every one of them, by the home screen's count.
    expect(document.querySelector(".nav-badge")).toBeNull();
    await draw(s, "#/everything", false);
    for (const { id } of requests) expect(document.querySelector(`[aria-labelledby="everything-needs"] a[href$="${id}"]`), id).not.toBeNull();
  });

  it("keeps source rank across Show me and refresh, respects n, then handles a missing selection", async () => {
    const { s, requests } = await noSteps(2);
    const title = () => document.querySelector("#stage-title")?.textContent;
    await draw(s, "#/brief", false);
    expect(document.querySelector(".brief-lines")?.textContent).toContain("Approve icon");
    const link = document.querySelector<HTMLAnchorElement>(".brief-actions a")!;
    expect(link.hash).toBe("#/ask/request-0");
    await draw(s, "#/focus", false);
    expect(title()).toBe("Approve icon");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n" })); });
    await tick();
    expect(title()).toBe("Allow shell permission 1");
    requests.pop();
    await draw(s, "#/focus/card/request-1", false);
    expect(document.body.textContent).toContain("no longer open");
    expect(document.querySelectorAll('[aria-labelledby="waiting-title"] li')).toHaveLength(1);
    s.cards = async () => { throw new Error("503"); };
    await draw(s, "#/focus/card/request-1", false);
    expect(document.body.textContent).not.toMatch(/card is answered|Nothing needs you/i);
    expect(document.body.textContent).toContain("couldn't be read");
  });

  it("retries a failed board without a write or dropping the readable request", async () => {
    const { s } = await noSteps(1);
    const read = s.board.bind(s);
    s.board = async () => { throw new Error("503"); };
    const answer = vi.spyOn(s, "answerCard");
    const refresh = vi.spyOn(s, "refreshBoard");
    await draw(s, "#/focus", false);
    expect(document.querySelector(".focus h1")?.textContent).toContain("Focus Board couldn't load");
    expect(document.querySelector('.focus a[href="#/projects"]')).toBeTruthy();
    expect(document.querySelector(".next-up .card")).toBeTruthy();
    expect(document.querySelector(".calm-stage")).toBeNull();
    s.board = read;
    await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === "Retry")!.click());
    await tick();
    expect(document.querySelector("#stage-title")?.textContent).toBe("Approve icon");
    expect(document.querySelector(".focus-header")?.textContent).toContain("Board updated");
    expect(answer).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the last board on a failed refresh and can read it again", async () => {
    const { s } = await noSteps(1);
    await draw(s, "#/focus", false);
    vi.spyOn(s, "board").mockRejectedValueOnce(new Error("503"));
    await act(async () => document.querySelector<HTMLButtonElement>('.focus [role="switch"]')!.click());
    await tick();
    expect(document.querySelector(".focus .stale")?.textContent).toContain("Not refreshed");
    expect(document.querySelector("#stage-title")?.textContent).toBe("Approve icon");
    await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === "Refresh Focus")!.click());
    await tick();
    expect(document.querySelector(".focus .stale")).toBeNull();
  });

  it("gives the brief link a minimum target", () => {
    const css = appCss();
    const link = css.match(/\.focus \.brief-link\s*\{([^}]+)/)?.[1];
    expect(link).toContain("min-height: var(--size-target-min)");
    expect(link).toContain("min-width: var(--size-target-min)");
  });

  it("sets the brief's words on panels", async () => {
    await draw(awaySource(), "#/brief", false);
    for (const words of document.querySelectorAll(".brief p, .brief h1, .brief h2")) expect(words.closest(".panel")).toBeTruthy();
  });

  it("advances Focus and Brief together after a fixture answer", async () => {
    const s = awaySource();
    const [first, second] = (await s.cards({ open: true }));
    await draw(s, "#/focus", false);
    expect(document.querySelector("#stage-title")?.textContent).toBe(first.title);
    await s.answerCard(first.id, { optionId: first.options[0].id });
    await draw(s, "#/focus", false);
    expect(document.querySelector("#stage-title")?.textContent).toBe(second.title);
    expect((await s.brief!()).needYou[0].id).toBe(second.id);
  });

  it("offers one project action, an isolated sample and a disclosure for import", async () => {
    const { s } = await noSteps(0);
    const board = await s.board();
    const portfolio = await s.portfolio();
    s.board = async () => ({ ...board, projects: [] });
    s.portfolio = async () => ({ ...portfolio, projects: [] });
    await draw(s, "#/focus", false);
    expect([...document.querySelectorAll(".focus a")].filter(a => a.textContent?.includes("New project"))).toHaveLength(1);
    expect(document.body.textContent).toContain("connected Mac");
    expect(document.querySelector('.focus a[href="?source=fixtures#/"]')).toBeTruthy();
    const advanced = document.querySelector<HTMLDetailsElement>(".focus details")!;
    expect(advanced.open).toBe(false);
    advanced.querySelector("summary")!.click();
    expect(advanced.open).toBe(true);
    expect(advanced.textContent).toContain("board import");
    window.history.replaceState(null, "", "?source=fixtures#/");
    try {
      const network = vi.spyOn(globalThis, "fetch");
      await draw(createFixtureSource({ inBrowser: true }), "#/focus", false);
      expect(document.querySelector('.focus a[href="/"]')?.textContent).toBe("Exit sample projects");
      expect(network).not.toHaveBeenCalled();
      network.mockRestore();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("opens from Focus at #/brief and shows the day's needs and the overnight results", async () => {
    const source = awaySource();
    const brief = await source.brief!();
    expect(brief.needYou.length).toBeGreaterThan(0);
    expect(brief.merged.length).toBeGreaterThan(0);
    await draw(source, "#/focus", false);
    expect(document.querySelector(".brief-link")?.getAttribute("href")).toBe("#/brief");

    await draw(source, "#/brief", false);
    expect(document.querySelector("#brief-hello")?.textContent).toBe(greeting(new Date(brief.at)));
    expect([...document.querySelectorAll(".brief-lines p")].map((p) => p.textContent)).toEqual(brief.lines);
    // Show me puts the first card that needs the operator by itself.
    const show = [...document.querySelectorAll(".brief-actions a")].find((a) => a.textContent === "Show me");
    expect(show?.getAttribute("href")).toBe(`#/ask/${brief.needYou[0].id}`);
  });

  it("stays silent with voice off until Hear it is pressed, then reads it aloud", async () => {
    fakeSpeech();
    const source = awaySource();
    await draw(source, "#/brief", false);
    expect(spoken).toEqual([]);
    const hear = [...document.querySelectorAll(".brief-actions button")].find((b) => b.textContent?.includes("Hear it")) as HTMLButtonElement;
    await act(async () => hear.click());
    // Arcadia's voice is asked first; with no host here, the screen says so and the device reads it.
    await tick();
    expect(spoken).toEqual([shown()]);
    expect(document.querySelector(".brief-voice-note")?.textContent).toMatch(/Arcadia's voice can't be reached/);
  });

  it("is read aloud once on opening when voice is on, and again on Hear it", async () => {
    fakeSpeech();
    const source = awaySource();
    await draw(source, "#/brief", true);
    expect(spoken).toEqual([shown()]);
    for (let i = 0; i < 3; i++) await tick();
    expect(spoken).toHaveLength(1);
    const hear = [...document.querySelectorAll(".brief-actions button")].find((b) => b.textContent?.includes("Hear it")) as HTMLButtonElement;
    await act(async () => hear.click());
    await tick();
    expect(spoken).toEqual([shown(), shown()]);
  });

  it("shows no amber and no Show me when no card asks", async () => {
    const source = awaySource();
    for (const card of (await source.brief!()).needYou) {
      const c = (await source.cards({ open: true })).find((x) => x.id === card.id)!;
      await source.answerCard(c.id, { optionId: c.options[0].id });
    }
    await draw(source, "#/brief", false);
    expect(document.querySelector('.brief [data-status="attention"]')).toBeNull();
    expect([...document.querySelectorAll(".brief-actions a")].some((a) => a.textContent === "Show me")).toBe(false);
  });

  it("hears brief me and morning brief as the brief", () => {
    for (const said of ["brief me", "Morning brief", "read me the brief", "today's brief"]) expect(parseUtterance(said, []).kind).toBe("brief");
  });
});
