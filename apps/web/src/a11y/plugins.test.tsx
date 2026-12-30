/** The Plugins page: read what one adds, turn it on for some projects, and start work from one. */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";

/** While set, a start waits for it, so a test can act before the answer arrives. */
let held: Promise<void> | null = null;
vi.mock("../fixtures/plugins.ts", async (original) => {
  const real = await original<typeof import("../fixtures/plugins.ts")>();
  return {
    ...real,
    createFixturePlugins: () => {
      const plugins = real.createFixturePlugins();
      return { ...plugins, start: async (request: Parameters<typeof plugins.start>[0]) => (await held, plugins.start(request)) };
    }
  };
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  held = null;
  document.body.innerHTML = "";
});
const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
};
async function open() {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = "#/plugins";
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={0}>
        <App labs />
      </SourceProvider>
    );
  });
  await settle();
}
const main = () => document.querySelector("main")!;
const button = (name: string) => [...main().querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name))!;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await settle();
};
const type = async (el: HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
};

describe("#/plugins", () => {
  it("says what a plugin may touch before it can be turned on, and never turns on for no project", async () => {
    await open();
    await press(button("Bakery client"));
    const text = main().textContent;
    expect(text).toContain("Runs on this computer as you");
    expect(text).toContain("Agents use list_tasks without asking. Anything else asks you.");
    expect(text).toContain("Not set on this computer yet: BOARD_TOKEN.");
    expect(text).toContain("Write amounts in euros.");
    expect(text).toContain("Start with what sold best.");
    expect(text).toContain("The note fits on one page");
    const some = [...main().querySelectorAll<HTMLInputElement>("input[type=radio]")][1];
    await press(some);
    expect(button("Turn on").disabled).toBe(true);
    await press(main().querySelector<HTMLInputElement>("input[type=checkbox]")!);
    await press(button("Turn on"));
    expect(button("Bakery client").textContent).toContain("On");
    expect(button("Turn off")).toBeTruthy();
  });

  it("starts work from a plugin and links to it", async () => {
    await open();
    await press(button("Check an idea"));
    const start = () => main().querySelector<HTMLButtonElement>("button[type=submit]")!;
    expect(start().disabled).toBe(true);
    await type(main().querySelector("textarea")!, "A bell that rings at low tide");
    expect(start().disabled).toBe(true);
    await type(main().querySelector("select")!, "ppn");
    await press(start());
    const link = main().querySelector<HTMLAnchorElement>("[role=status] a")!;
    expect(link.textContent).toContain("A bell that rings at low tide");
    expect(link.getAttribute("href")).toBe("#/p/ppn/thread/task%3Atask_sample");
    expect(main().querySelector("textarea")!.value).toBe("");
  });

  it("keeps words typed while the last ones are starting", async () => {
    let finish = () => {};
    held = new Promise<void>((resolve) => (finish = resolve));
    await open();
    await press(button("Check an idea"));
    const box = () => main().querySelector("textarea")!;
    await type(box(), "First idea");
    await type(main().querySelector("select")!, "ppn");
    await act(async () => main().querySelector<HTMLButtonElement>("button[type=submit]")!.click());
    await type(box(), "Second idea");
    expect(main().querySelector("[role=status] a")).toBeNull();
    finish();
    await settle();
    expect(main().querySelector("[role=status] a")!.textContent).toContain("First idea");
    expect(box().value).toBe("Second idea");
  });
});
