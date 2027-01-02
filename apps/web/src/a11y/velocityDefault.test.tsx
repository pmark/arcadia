/**
 * Velocity shows by default (docs/design/velocity/README.md): the portfolio
 * home's Velocity row and every Project's Views menu carry it with no
 * ?velocity=1 in the address and nothing stored in the browser, and both of
 * its places still open from their addresses.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function draw(hash: string) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={0}>
        <App />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 6; i++) await tick();
}

describe("Velocity with no flag", () => {
  it("has no flag in the address or the browser", () => {
    localStorage.clear();
    expect(window.location.search).toBe("");
    expect(localStorage.getItem("arcadia.velocity")).toBeNull();
  });

  it("shows separate Releases and Velocity links on the portfolio home", async () => {
    await draw("#/projects");
    const row = (name: string) => [...document.querySelectorAll("main a.tap-row")].find((a) => a.textContent?.trim().startsWith(name));
    const releases = row("Releases");
    const velocity = row("Velocity");
    expect(releases?.getAttribute("href")).toBe("#/releases");
    expect(velocity?.getAttribute("href")).toBe("#/velocity");
    expect(localStorage.getItem("arcadia.velocity")).toBeNull();
  });

  it("lists Velocity in a Project's Views menu, and names it for screen readers", async () => {
    await draw("#/p/ppn");
    const button = document.querySelector<HTMLButtonElement>("button.views-button")!;
    expect(button.getAttribute("aria-label")).toBe("Views: plans, docs, crew, learned, library, history, site, settings and velocity");
    act(() => button.click());
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".views-panel a")].map((a) => a.textContent?.trim());
    expect(links).toContain("Velocity");
    expect(document.querySelector('.views-panel a[href="#/p/ppn/velocity"]')).not.toBeNull();
  });

  it("still opens #/velocity and #/p/<slug>/velocity", async () => {
    await draw("#/velocity");
    expect(document.querySelector(".velocity")).not.toBeNull();
    await draw("#/p/ppn/velocity");
    expect(document.querySelector(".velocity")).not.toBeNull();
  });
});
