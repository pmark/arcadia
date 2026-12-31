/**
 * With the Lab switched off on the host (ARCADIA_LAB=0, so GET /lab/on answers 503),
 * its entries leave the desk's header and the More menu; switched on, they are as before.
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LAB_ON_PATH } from "../contract/lab.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
};

/** The app over HTTP, with a host whose Lab is on or off; every other read comes from fixtures. */
async function open(hash: string, labOn: boolean, phone: boolean) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    if (url.endsWith(`${OPERATOR_API_PREFIX}${LAB_ON_PATH}`)) return new Response(JSON.stringify(labOn ? { on: true } : { error: "unavailable" }), { status: labOn ? 200 : 503 });
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  });
  viewport.phone = phone;
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={0} overHttp>
        <App labs={false} />
      </SourceProvider>
    );
  });
  await settle();
  return asked;
}

const labLinks = () => document.querySelectorAll('a[href="#/lab"]').length;

describe("the Lab's menu entries", () => {
  it("go from a desk's header when the Lab is off, and stay when it is on", async () => {
    const asked = await open("#/", true, false);
    expect(asked.some((u) => u.endsWith(LAB_ON_PATH))).toBe(true);
    expect(document.querySelector('.chrome-tools a[href="#/lab"]')).toBeTruthy();
    act(() => root?.unmount());
    await open("#/", false, false);
    expect(document.querySelector('.chrome-tools a[href="#/lab"]')).toBeNull();
  });

  it("go from the phone's More menu when the Lab is off, heading and all", async () => {
    await open("#/p/ppn", false, true);
    await act(async () => void document.querySelector<HTMLElement>("button.more-button")!.click());
    await settle();
    const menu = document.querySelector(".more-panel")!;
    expect(menu).toBeTruthy();
    expect(labLinks()).toBe(0);
    expect([...menu.querySelectorAll(".menu-group-title")].map((p) => p.textContent)).not.toContain("Lab");
    act(() => root?.unmount());
    await open("#/p/ppn", true, true);
    await act(async () => void document.querySelector<HTMLElement>("button.more-button")!.click());
    await settle();
    expect(document.querySelector('.more-panel a[href="#/lab"]')?.textContent).toMatch(/Experiments/);
  });
});
