/** Everything: one list across the projects, with the home screen's own count. */
import axe from "axe-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./dom.ts";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import type { OperatorSource } from "../contract/operator.ts";
import { lately, everythingWords } from "../design/everything.ts";
import { adoptOneScreenLink } from "../client/oneScreen.ts";
import { createFixtureSource } from "../fixtures/source.ts";

vi.mock("../world/scene.ts", () => ({ createScene: () => null, canDraw: () => false }));

let root: Root | null = null;
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
async function draw(hash: string, source: OperatorSource = createFixtureSource({ latencyMs: 0 })) {
  await act(async () => root?.unmount());
  document.body.replaceChildren(document.createElement("div"));
  window.history.replaceState(null, "", hash);
  root = createRoot(document.body.firstElementChild!);
  await act(async () => root!.render(<SourceProvider source={source} pollMs={0}><App labs={false} /></SourceProvider>));
  for (let i = 0; i < 4; i += 1) await settle();
}
beforeEach(() => localStorage.clear());
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.replaceChildren(); localStorage.clear(); });

const number = (words: string | null | undefined) => Number(/(\d+) things? needs? you/.exec(words ?? "")?.[1] ?? 0);
const line = () => document.querySelector(".everything .zen-line")?.textContent;
const badge = () => Number(document.querySelector(".nav-badge")?.textContent ?? 0);

it("counts what needs the operator as the home list does, in its sentence and in the header", async () => {
  adoptOneScreenLink("?world=1");
  localStorage.setItem("arcadia.world.list", "1");
  await draw("#/");
  const home = number(document.querySelector("[aria-labelledby=world-today] p")?.textContent);
  expect(home).toBeGreaterThan(1);
  await draw("#/everything");
  expect([number(line()), badge()]).toEqual([home, home]);
  const keys = ["card:card-ppn-icons", ...[...document.querySelectorAll<HTMLAnchorElement>("[aria-labelledby=everything-needs] a")].map((a) => a.getAttribute("href")!.replace("#/focus/card/", "card:"))];
  const put = keys.find((key) => key.startsWith("card:") && keys.indexOf(key) > 0)!;
  localStorage.setItem("arcadia.one.later", JSON.stringify({ later: [put], missed: [] }));
  await draw("#/everything");
  expect([number(line()), badge()]).toEqual([home - 1, home - 1]);
  expect(document.querySelector(".everything")?.textContent).toContain("You put off 1");
});

it("shows what is moving by project, links to every detailed screen, and has no accessibility faults", async () => {
  await draw("#/everything");
  expect([...document.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Everything"]);
  const moving = document.querySelector("[aria-labelledby=everything-moving]")!;
  expect(moving.querySelectorAll(".project-name").length).toBeGreaterThan(0);
  expect(moving.querySelector("a")?.getAttribute("href")).toMatch(/^#\/p\/.+\/task\//);
  expect([...document.querySelectorAll('[aria-label="More detail"] a')].map((a) => a.getAttribute("href"))).toEqual(["#/focus", "#/sessions", "#/activity", "#/releases", "#/velocity", "#/brief"]);
  // What is over waits behind one row.
  expect(document.querySelector<HTMLDetailsElement>('[aria-label="Finished lately"] > details')?.open).toBe(false);
  const found = await axe.run(document.querySelector(".everything")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(found.violations.map(({ id }) => id)).toEqual([]);
});

it("says plainly when the projects can't be read, and never that nothing needs the operator", async () => {
  const source = createFixtureSource({ latencyMs: 0 });
  await draw("#/everything", { ...source, portfolio: () => Promise.reject(new Error("The Mac is asleep.")) });
  expect(document.querySelector("main")?.textContent).toContain("The Mac is asleep.");
  expect(document.querySelector("main")?.textContent).not.toContain("Nothing needs you");
});

it("lists a week's releases and finished tasks, newest first, and words each count", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const release = (version: string, firstUsableAt: string) => ({ version, channel: "site:a.example", link: "https://a.example", firstUsableAt, changes: null });
  const view = { weeks: [{ from: "", to: "", count: 2, products: [{ slug: "a", title: "A", releases: [release("c41f9e2", "2026-12-31T12:00:00Z"), release("1", "2026-12-20T12:00:00Z")] }] }] } as unknown as Parameters<typeof lately>[1];
  const task = (id: string, outcome: string, endedAt: string) => ({ id, title: id, persona: "ellis", outcome, startedAt: endedAt, endedAt, summary: null, links: [], session: false });
  const projects = [{ slug: "b", recentTasks: [task("t1", "done", "2027-01-01T11:00:00Z"), task("t2", "failed", "2027-01-01T11:30:00Z")] }] as unknown as Parameters<typeof lately>[0];
  expect(lately(projects, view, now).map(({ title }) => title)).toEqual(["t1", "A, new version"]);
  expect(everythingWords(1, 0)).toBe("1 thing needs you. Nothing is moving right now.");
  expect(everythingWords(0, 2)).toBe("Nothing needs you. 2 tasks are moving.");
});
