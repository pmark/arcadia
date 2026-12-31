/**
 * Experiments in a project's page (docs/proposals/lab-in-any-project.md, step 2), drawn in jsdom:
 * 1. Settings → Experiments turns them on; off hides them and deletes nothing.
 * 2. Turning on is refused with the reason; a public repository is said before the first one.
 * 3. Keep it and Make it a project are on each experiment's page; the project's starters are offered.
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { href, parse } from "../client/router.ts";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LAB_EXPERIMENTS_ON_PATH, LAB_EXPERIMENTS_PATH, type ProjectExperimentsState } from "../contract/lab.ts";
import { shownViews } from "../views/Project.tsx";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
};

async function open(hash: string, overHttp = false) {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={0} overHttp={overHttp}>
        <App />
      </SourceProvider>
    );
  });
  await settle();
}

async function go(hash: string) {
  window.location.hash = hash;
  await act(async () => void window.dispatchEvent(new HashChangeEvent("hashchange")));
  await settle();
}

async function press(el: Element | undefined) {
  expect(el, "the control is there").toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const main = () => document.querySelector("main")!;
const button = (name: RegExp) => [...main().querySelectorAll("button")].find((b) => name.test(b.textContent ?? ""));
const viewNames = () => [...document.querySelectorAll('.pane-map [role="tab"]')].map((t) => t.textContent);

describe("a project's Experiments have a place", () => {
  it("routes #/p/<slug>/experiments and one experiment's page there and back", () => {
    expect(parse("#/p/ppn/experiments")).toEqual({ name: "project", slug: "ppn", tab: "experiments", sheet: null, experiment: null });
    expect(parse("#/p/ppn/experiments/maze")).toEqual({ name: "project", slug: "ppn", tab: "experiments", sheet: null, experiment: "maze" });
    expect(href({ name: "project", slug: "ppn", tab: "experiments", sheet: null, experiment: "maze" })).toBe("#/p/ppn/experiments/maze");
    expect(href({ name: "project", slug: "ppn", tab: "experiments", sheet: null })).toBe("#/p/ppn/experiments");
    // Views shows Experiments only once on, or while a link has it open.
    expect(shownViews(false)).not.toContain("experiments");
    expect(shownViews(true)).toContain("experiments");
    expect(shownViews(false, "experiments")).toContain("experiments");
  });
});

describe("Settings → Experiments (criterion 1)", () => {
  it("is off until turned on; on adds the view; off hides it and deletes nothing", async () => {
    await open("#/p/ppn/settings");
    expect(viewNames()).not.toContain("Experiments");
    const row = document.getElementById("settings-row-experiments")!;
    expect(row.textContent).toContain("Off");
    await press(row.querySelector("button.settings-line")!);
    await press(button(/^Turn on Experiments$/));
    expect(main().textContent).toContain("Experiments are on.");
    expect(viewNames()).toContain("Experiments");

    // Try something new, from the project's own view.
    await go("#/p/ppn/experiments");
    const form = main().querySelector<HTMLFormElement>("form[aria-labelledby='lab-new-head']")!;
    expect(form).toBeTruthy();
    await type(form.querySelector("textarea")!, "A maze you tilt");
    await type(form.querySelector<HTMLInputElement>("input.field")!, "Maze");
    expect(form.textContent).toContain("on its own branch, experiment/maze, with a pull request");
    await press(button(/^Start it$/));
    const row1 = [...main().querySelectorAll(".lab-row a.lab-title")].find((a) => a.textContent?.startsWith("Maze"));
    expect(row1?.getAttribute("href")).toBe("#/p/ppn/experiments/maze");

    // Its page: Open it, the message box, Keep it and Make it a project.
    await go("#/p/ppn/experiments/maze");
    expect(main().querySelector(".project-experiments .t-title")?.textContent).toBe("Maze");
    expect(document.activeElement).toBe(main().querySelector(".project-experiments .t-title"));
    expect([...main().querySelectorAll("a")].some((a) => a.getAttribute("href") === "/lab/@ppn/maze/")).toBe(true);
    expect(main().textContent).toContain("Tell Rowan what to change");
    expect(button(/^Make it a project…$/)).toBeTruthy();
    await press(button(/^Keep it$/));
    expect(main().textContent).toContain("Kept.");
    expect(button(/^Keep it$/), "a second press can't start a second task").toBeUndefined();

    // Off: the view goes, a stale link explains, and the same experiment is back when on again.
    await go("#/p/ppn/settings");
    await press(document.querySelector("#settings-row-experiments button.settings-line")!);
    await press(button(/^Turn off Experiments$/));
    expect(main().textContent).toContain("Nothing was deleted");
    expect(viewNames()).not.toContain("Experiments");
    await go("#/p/ppn/experiments/maze");
    expect(main().textContent).toContain("Experiments are off for");
    expect(main().textContent).toContain("Nothing was deleted");
    await go("#/p/ppn/settings");
    await press(document.querySelector("#settings-row-experiments button.settings-line")!);
    await press(button(/^Turn on Experiments$/));
    await go("#/p/ppn/experiments");
    expect([...main().querySelectorAll(".lab-row a.lab-title")].map((a) => a.textContent)).toEqual(["Maze ›"]);
  });
});

/** A host whose state for the project is given; turning on answers as the host would. */
function host(state: ProjectExperimentsState, refuse?: string) {
  const posted: unknown[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes(`${OPERATOR_API_PREFIX}${LAB_EXPERIMENTS_ON_PATH}`)) {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return refuse ? new Response(JSON.stringify({ error: "conflict", message: `Experiments stay off: ${refuse}` }), { status: 409 }) : new Response(JSON.stringify({ ...state, on: true }), { status: 200 });
      }
      return new Response(JSON.stringify(state), { status: 200 });
    }
    if (url.includes(`${OPERATOR_API_PREFIX}${LAB_EXPERIMENTS_PATH}?`)) return new Response(JSON.stringify({ experiments: [] }), { status: 200 });
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  });
  return posted;
}

describe("refused, and public (criterion 2)", () => {
  it("says why it can't be on, keeps it off, and points to the Site settings", async () => {
    const why = "PPN's site publishes its whole folder, so experiments/ would go live with it.";
    host({ project: "ppn", title: "PPN", on: false, refused: why, visibility: "unknown", starters: [] }, why);
    await open("#/p/ppn/settings", true);
    const row = document.getElementById("settings-row-experiments")!;
    await press(row.querySelector("button.settings-line")!);
    const alert = row.querySelector("[role='alert']")!;
    expect(alert.textContent).toContain(why);
    expect(alert.querySelector("a")?.getAttribute("href")).toBe("#/p/ppn/site");
    expect((button(/^Turn on Experiments$/) as HTMLButtonElement).disabled).toBe(true);
    expect(row.querySelector(".settings-value")?.textContent).toBe("Off");
  });

  it("says, before the first one's fields, that anyone can read a public repository's experiment, and offers the project's starters", async () => {
    host({ project: "ppn", title: "PPN", on: true, refused: null, visibility: "public", starters: [{ id: "page", title: "A page" }, { id: "game", title: "A game 🎮" }, { id: "dsl-game", title: "A Web Game DSL game", own: true }] });
    await open("#/p/ppn/experiments", true);
    const form = main().querySelector("form[aria-labelledby='lab-new-head']")!;
    const note = form.querySelector(".lab-public")!;
    expect(note.textContent).toContain("repository is public");
    expect(note.textContent).toContain("Anyone can read");
    // Before any field.
    expect(note.compareDocumentPosition(form.querySelector("textarea")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...form.querySelectorAll(".lab-starters button")].map((b) => b.textContent)).toEqual(["A page", "A game 🎮", "A Web Game DSL game"]);
  });
});
