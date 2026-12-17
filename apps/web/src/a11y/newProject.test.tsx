import { viewport } from "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, expect, it, vi } from "vitest";
import type { NewProjectReport } from "../contract/operator.ts";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  viewport.phone = false;
});

async function openSetup(phone = false) {
  viewport.phone = phone;
  const source = createFixtureSource();
  const create = vi.spyOn(source, "createProject");
  window.history.replaceState(null, "", "#/projects");
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<SourceProvider source={source}><App /></SourceProvider>));
  await enterSetup();
  return { create, source };
}

async function enterSetup() {
  await act(async () => {
    window.location.hash = "#/new";
    await new Promise<void>((resolve) => window.addEventListener("hashchange", () => resolve(), { once: true }));
  });
}

function button(name: string | RegExp) {
  const result = [...document.querySelectorAll<HTMLButtonElement>("main button")].find((el) => {
    const label = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
    return typeof name === "string" ? label === name : name.test(label);
  });
  expect(result, String(name)).toBeDefined();
  return result!;
}

const click = (name: string | RegExp) => act(async () => button(name).click());
const heading = () => document.querySelector("main h1")?.textContent;
const field = (label: string) => [...document.querySelectorAll<HTMLInputElement>("main input")].find(
  (el) => [...el.labels ?? []].some((l) => l.textContent?.trim().startsWith(label))
)!;
const input = (el: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const traverse = (move: () => void) => act(async () => {
  const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
  move();
  await popped;
});

it("restores the Harbor Cafe draft through browser history and the step Back button", async () => {
  const { create } = await openSetup(true);
  await click(/^Sites\./);
  await click(/^harbor-cafe,/);
  await click("Use this folder");
  expect(document.activeElement).toBe(field("Name"));
  await input(field("Name"), "Harbor Coffee");
  await click("Change the short name");
  await input(field("Short name"), "coffee");

  await traverse(() => window.history.back());
  expect(heading()).toContain("Choose a folder on your Mac");
  expect(document.querySelector(".new-project-path")?.textContent).toBe("~/Sites/harbor-cafe");
  expect(document.activeElement).toBe(document.querySelector("main h1"));
  await traverse(() => window.history.forward());
  expect(document.activeElement).toBe(field("Name"));
  expect(field("Name").value).toBe("Harbor Coffee");
  expect(field("Short name").value).toBe("coffee");
  await traverse(() => button("Back").click());
  await traverse(() => window.history.back());
  expect(window.location.hash).toBe("#/projects");
  await traverse(() => window.history.forward());
  await traverse(() => window.history.forward());
  expect(field("Name").value).toBe("Harbor Coffee");
  expect(create).not.toHaveBeenCalled();
});

it("cancels a blank setup immediately and clears a dirty setup only after discard", async () => {
  const { create } = await openSetup();
  await click("Cancel");
  expect(window.location.hash).toBe("#/projects");
  await traverse(() => window.history.back());
  await traverse(() => window.history.forward());
  await enterSetup();
  await click("New folder");
  await input(field("New folder's name"), "saved-draft");
  await click("Choose this new folder");
  const dialog = document.querySelector<HTMLDialogElement>(".new-project-discard")!;
  // jsdom does not implement modal display or focus trapping.
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  await click("Cancel");
  expect(dialog.open).toBe(true);
  await click("Keep editing");
  expect(field("Name").value).toBe("Saved Draft");
  await click("Cancel");
  await click("Discard setup");
  expect(window.location.hash).toBe("#/projects");
  await traverse(() => window.history.back());
  expect(heading()).toContain("step 1 of 5");
  expect(field("New folder's name")).toBeUndefined();
  await traverse(() => window.history.forward());
  await enterSetup();
  expect(document.querySelector(".new-project-path")?.textContent).toBe("Home");
  expect(create).not.toHaveBeenCalled();
});

it("shows progress, validates pasted paths and names, and waits for one explicit Make", async () => {
  const { source, create } = await openSetup(true);
  expect(heading()).toContain("step 1 of 5");
  expect(document.querySelector(".new-project-progress")?.textContent).toBe("Step 1 of 5");
  expect(field("Folder path")).toBeUndefined();
  await click("Paste a folder path");
  expect(document.querySelector("#new-project-path-help")?.textContent).toContain("~/Sites/my-site");
  await input(field("Folder path"), "~/missing");
  await click("Open");
  expect(field("Folder path").getAttribute("aria-invalid")).toBe("true");
  expect(document.querySelector("#new-project-path-error")?.textContent).toMatch(/folder/i);
  await input(field("Folder path"), "~/Sites");
  await click("Open");
  await click("New folder");
  await input(field("New folder's name"), "garden-journal");
  expect(button("Choose this new folder").disabled).toBe(true);
  const longName = "a".repeat(79);
  await input(field("New folder's name"), longName);
  await click("Choose this new folder");
  expect(field("Name").value.toLowerCase()).toBe(longName);
  await click("Next");
  await click("Next");
  await click("Skip");

  await traverse(() => window.history.go(-3));
  await input(field("Name"), "");
  await click("Next");
  expect(document.querySelector("#name-help")?.textContent).toBe("Give it a name.");
  await traverse(() => window.history.go(3));
  expect(button(/^Make/).disabled).toBe(true);
  await traverse(() => window.history.go(-3));
  await input(field("Name"), "Garden Project");
  await traverse(() => window.history.go(3));
  await input(field("GitHub repo"), "invalid");
  expect(button("Make Garden Project").disabled).toBe(true);
  await input(field("GitHub repo"), "sample/garden");
  expect(create).not.toHaveBeenCalled();
  expect((await source.folders!("~/Sites")).folders.some((f) => f.name === longName)).toBe(false);

  let finish!: (value: NewProjectReport) => void;
  create.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => {
    const make = button("Make Garden Project");
    make.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(create).not.toHaveBeenCalled();
    make.click();
    make.click();
  });
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    path: "/Users/you/Sites", makeFolder: longName, startGit: true, github: "sample/garden"
  }));
  await act(async () => finish({ slug: "garden-project", title: "Garden Project", path: `/Users/you/Sites/${longName}`, did: [] }));
  expect(heading()).toContain("Garden Project is ready");
});

it("exposes the picker and short-name editor to assistive technology", async () => {
  await openSetup(true);
  await click("Paste a folder path");
  expect((await axe.run(document.querySelector("main")!)).violations).toEqual([]);
  await click(/^Sites\./);
  await click(/^harbor-cafe,/);
  await click("Use this folder");
  await click("Change the short name");
  expect((await axe.run(document.querySelector("main")!)).violations).toEqual([]);
});
