/**
 * Activity is a place in the main navigation, on a desk and on a phone:
 * Focus · Activity · Projects. Its page is its own (one h1, current in the
 * nav), and Focus stays Focus: the two never share a page or a current mark.
 */
import { viewport } from "./dom.ts";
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
  viewport.phone = false;
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function draw(hash: string, phone = false) {
  act(() => root?.unmount());
  viewport.phone = phone;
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

const navItems = () => [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Places"] .seg a')].map((a) => ({ text: a.textContent?.trim().replace(/\s+\d+$/, ""), href: a.getAttribute("href"), current: a.getAttribute("aria-current") }));

describe("Activity in the main navigation", () => {
  for (const phone of [false, true]) {
    const where = phone ? "on a phone" : "on a desk";

    it(`sits between Focus and Projects ${where}`, async () => {
      await draw("#/focus", phone);
      expect(navItems().map((i) => i.text)).toEqual(["Focus", "Activity", "Projects"]);
      expect(navItems().find((i) => i.text === "Activity")).toMatchObject({ href: "#/activity", current: null });
      expect(navItems().find((i) => i.text === "Focus")?.current).toBe("page");
    });

    it(`opens its own page, current in the nav, ${where}`, async () => {
      await draw("#/activity", phone);
      expect(navItems().find((i) => i.text === "Activity")?.current).toBe("page");
      expect(navItems().find((i) => i.text === "Focus")?.current).toBeNull();
      const h1 = [...document.querySelectorAll("h1")].map((h) => h.textContent?.trim());
      expect(h1).toEqual(["Activity"]);
      const main = document.querySelector("main")!;
      expect(main.querySelector('[aria-label="Portfolio counts"]')).not.toBeNull();
      expect(main.querySelector('a[href="#/p/ppn/thread/task%3Atalk-email"]')).not.toBeNull();
      // Focus's own board isn't drawn here, and Velocity's chart isn't either: each stays its own place.
      expect(main.querySelector(".velocity")).toBeNull();
      // Velocity is its own place, one row away.
      expect(main.querySelector('a[href="#/velocity"]')).not.toBeNull();
      expect(main.querySelector(".focus")).toBeNull();
    });
  }
});
