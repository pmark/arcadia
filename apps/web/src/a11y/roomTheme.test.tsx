/**
 * Brand-themed rooms (DESIGN.md §4): every room wears its own project's
 * theme, its colour on the frame and its mark in the header, and crossing to
 * another room changes both.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { BRANDS, fixtureProjects } from "../fixtures/data.ts";
import { brandStyle } from "../design/brand.ts";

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
        <App labs />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 6; i++) await tick();
}

describe("each room uses its own theme", () => {
  const rooms = fixtureProjects().map((p) => p.slug);

  it("has a theme for every fixture room, so the check below covers them all", () => {
    expect(rooms.length).toBeGreaterThan(1);
    for (const slug of rooms) expect(BRANDS[slug], slug).toBeTruthy();
  });

  it.each(rooms)("the %s room's frame carries its colour in light and dark, and its header shows its mark", async (slug) => {
    await draw(`#/p/${slug}`);
    const want = brandStyle(BRANDS[slug])!;
    for (const scope of [".chrome[data-scope=project]", ".main[data-scope=project]"]) {
      const el = document.querySelector<HTMLElement>(scope)!;
      expect(el.hasAttribute("data-branded")).toBe(true);
      for (const [key, value] of Object.entries(want)) expect(el.style.getPropertyValue(key), `${slug} ${scope} ${key}`).toBe(value);
    }
    const mark = document.querySelector(".chrome a.place[aria-current=page] .mark")!;
    expect(mark.getAttribute("aria-label")).toBe(BRANDS[slug].name);
    if (BRANDS[slug].mark.kind === "emoji") expect(mark.textContent).toBe(BRANDS[slug].mark.value);
  });

  it("changes colour and mark when crossing to another room", async () => {
    const [a, b] = rooms;
    await draw(`#/p/${a}`);
    const before = document.querySelector<HTMLElement>(".main[data-scope=project]")!.style.getPropertyValue("--scope-accent-light");
    window.location.hash = `#/p/${b}`;
    for (let i = 0; i < 6; i++) await tick();
    const after = document.querySelector<HTMLElement>(".main[data-scope=project]")!.style.getPropertyValue("--scope-accent-light");
    expect(before).toBe(brandStyle(BRANDS[a])!["--scope-accent-light"]);
    expect(after).toBe(brandStyle(BRANDS[b])!["--scope-accent-light"]);
    expect(after).not.toBe(before);
  });
});
