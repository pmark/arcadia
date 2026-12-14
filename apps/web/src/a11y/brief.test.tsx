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
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { FIXTURE_NOW } from "../fixtures/data.ts";
import { parse as parseUtterance } from "../voice/grammar.ts";
import type { OperatorSource } from "../contract/operator.ts";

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

describe("the morning brief", () => {
  it("opens from Focus at #/brief and shows the day's needs and the overnight results", async () => {
    const source = awaySource();
    const brief = await source.brief!();
    expect(brief.needYou.length).toBeGreaterThan(0);
    expect(brief.merged.length).toBeGreaterThan(0);
    await draw(source, "#/", false);
    expect(document.querySelector(".brief-link")?.getAttribute("href")).toBe("#/brief");

    await draw(source, "#/brief", false);
    expect(document.querySelector("#brief-headline")?.textContent).toBe(brief.headline);
    expect([...document.querySelectorAll(".brief-lines p")].map((p) => p.textContent)).toEqual(brief.lines);
    // The words on the screen are the words heard.
    expect([document.querySelector("#brief-headline")?.textContent, ...[...document.querySelectorAll(".brief-lines p")].map((p) => p.textContent)].join(" ")).toBe(brief.spoken);
    // Show me puts the first card that needs the operator on Focus's stage.
    const show = [...document.querySelectorAll(".brief-actions a")].find((a) => a.textContent === "Show me");
    expect(show?.getAttribute("href")).toBe(`#/focus/card/${brief.needYou[0].id}`);
  });

  it("stays silent with voice off until Hear it is pressed, then reads it aloud", async () => {
    fakeSpeech();
    const source = awaySource();
    const brief = await source.brief!();
    await draw(source, "#/brief", false);
    expect(spoken).toEqual([]);
    const hear = [...document.querySelectorAll(".brief-actions button")].find((b) => b.textContent?.includes("Hear it")) as HTMLButtonElement;
    await act(async () => hear.click());
    expect(spoken).toEqual([brief.spoken]);
  });

  it("is read aloud once on opening when voice is on, and again on Hear it", async () => {
    fakeSpeech();
    const source = awaySource();
    const brief = await source.brief!();
    await draw(source, "#/brief", true);
    expect(spoken).toEqual([brief.spoken]);
    for (let i = 0; i < 3; i++) await tick();
    expect(spoken).toHaveLength(1);
    const hear = [...document.querySelectorAll(".brief-actions button")].find((b) => b.textContent?.includes("Hear it")) as HTMLButtonElement;
    await act(async () => hear.click());
    expect(spoken).toEqual([brief.spoken, brief.spoken]);
  });

  it("says Nothing needs you with no amber when no card asks", async () => {
    const source = awaySource();
    for (const card of (await source.brief!()).needYou) {
      const c = (await source.cards({ open: true })).find((x) => x.id === card.id)!;
      await source.answerCard(c.id, { optionId: c.options[0].id });
    }
    await draw(source, "#/brief", false);
    expect(document.querySelector("#brief-headline")?.textContent).toMatch(/Nothing needs you\.$/);
    expect(document.querySelector('.brief [data-status="attention"]')).toBeNull();
    expect([...document.querySelectorAll(".brief-actions a")].some((a) => a.textContent === "Show me")).toBe(false);
  });

  it("hears brief me and morning brief as the brief", () => {
    for (const said of ["brief me", "Morning brief", "read me the brief", "today's brief"]) expect(parseUtterance(said, []).kind).toBe("brief");
  });
});
