/** Everything: one list across the projects, with the home screen's own count. */
import axe from "axe-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./dom.ts";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import type { OperatorSource, RankedWork, WorkPriority } from "../contract/operator.ts";
import { forgetPrFlow, previewPrFlow } from "../client/prFlow.ts";
import { PR_FLOW_OFF, type PrFlowView } from "../contract/prFlow.ts";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import { lately, everythingWords } from "../design/everything.ts";
import { adoptOneScreenLink } from "../client/oneScreen.ts";
import { onwards } from "../views/Ask.tsx";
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
beforeEach(() => { localStorage.clear(); flowIs(createFixturePrFlow().view); });
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.replaceChildren(); localStorage.clear(); });

/** The finished changes, as the next reads will have them. */
const flowIs = (view: () => Promise<PrFlowView>) => { forgetPrFlow(); previewPrFlow({ ...createFixturePrFlow(), view }); };
/** The host's own order, with these in it; the other open requests are held back. */
const ordered = (ranked: Partial<RankedWork>[]): WorkPriority => ({ revision: "r", ranked: ranked as RankedWork[], rotationAvailable: false, statuses: [] });
const row = () => document.querySelector(".needs-row")?.textContent;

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
  // A request opens by itself, ready to answer, and answering it leads back here.
  const asked = document.querySelector<HTMLAnchorElement>('[aria-labelledby=everything-needs] a[href^="#/ask/"]')!;
  const put = `card:${asked.getAttribute("href")!.slice("#/ask/".length)}`;
  expect(onwards({ name: "everything" })).toEqual({ name: "everything" });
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

it("offers each way back once on a wide screen", async () => {
  await draw("#/everything");
  const places = document.querySelector(".places")!;
  // Back would go to Projects, which stands beside it.
  expect(places.querySelector(".back-button")).toBeNull();
  expect(places.querySelectorAll(".zen-back")).toHaveLength(1);
  expect([...places.querySelectorAll(".seg-item")].map(({ textContent }) => textContent!.replace(/\s*\d+$/, ""))).toEqual(["Everything", "Projects"]);
  await draw("#/releases");
  expect(document.querySelector(".places .back-button")).not.toBeNull();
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
  expect(everythingWords(1, 0, "Nothing needs you.")).toBe("1 thing needs you. Nothing is moving right now.");
  expect(everythingWords(0, 2, "Nothing needs you yet.")).toBe("Nothing needs you yet. 2 tasks are moving.");
});

it("never says nothing needs the operator while it can't know, on Everything or on Projects", async () => {
  const base = createFixtureSource({ latencyMs: 0 });
  const quiet = { ...base, cards: async () => [] };
  flowIs(async () => PR_FLOW_OFF);
  await draw("#/everything", quiet);
  expect(line()).toMatch(/^Nothing needs you\. /);

  // The host's order can't be read: a step of theirs may be in it.
  const broken = { ...quiet, workPriority: () => Promise.reject(new Error("503")) };
  await draw("#/everything", broken);
  expect(line()).toMatch(/^Arcadia couldn't check everything\. /);
  await draw("#/projects", broken);
  expect(document.querySelector("main")?.textContent).not.toContain("Nothing needs you");

  // A project can't be read.
  const portfolio = await base.portfolio();
  await draw("#/everything", { ...quiet, portfolio: async () => ({ ...portfolio, projects: portfolio.projects.map((project, i) => (i ? project : { ...project, unavailable: "moved" })) }) });
  expect(line()).toMatch(/^One project can't be read right now\. /);

  // The finished changes haven't been read yet.
  flowIs(() => new Promise(() => {}));
  await draw("#/everything", quiet);
  expect(line()).toMatch(/^Checking what needs you\. /);
});

it("says what the host holds back or the operator put off is waiting, and lists it", async () => {
  flowIs(async () => PR_FLOW_OFF);
  const source = { ...createFixtureSource({ latencyMs: 0 }), workPriority: async () => ordered([]) };
  await draw("#/everything", source);
  expect(line()).toMatch(/^Nothing needs you yet\. /);
  expect(document.querySelector("[aria-labelledby=everything-needs]")?.textContent).toMatch(/\d+ wait for something else first/);
  await draw("#/projects", source);
  expect(row()).toMatch(/Nothing needs you yet\. \d+ are waiting or put off\.$/);
  expect(document.querySelector(".nav-badge")).toBeNull();

  // With a project it can't read, it isn't sure: not amber, and not calm.
  const portfolio = await source.portfolio();
  await draw("#/projects", { ...source, portfolio: async () => ({ ...portfolio, projects: portfolio.projects.map((project, i) => (i ? project : { ...project, unavailable: "moved" })) }) });
  expect(row()).toMatch(/Arcadia can't tell yet whether anything needs you\. \d+ are waiting or put off\.$/);
  expect(document.querySelector('.needs-row [data-status="attention"]')).toBeNull();
});

it("keeps the header's number and the page's the same when finished changes arrive", async () => {
  let waiting = 2;
  const shown = await createFixturePrFlow().view();
  flowIs(async () => ({ ...shown, waiting }));
  await draw("#/projects");
  const before = badge();
  waiting = 5;
  await act(async () => { window.location.hash = "#/everything"; });
  await settle(); await settle();
  expect(number(line())).toBe(before + 3);
  expect(badge()).toBe(before + 3);
});

it("opens several requests with one cause as one, answered together, and puts them off together", async () => {
  const source = createFixtureSource({ latencyMs: 0 });
  const [one] = await source.cards({ open: true });
  const stopped = ["a", "b"].map((id) => ({ ...one, id: `bill-${id}`, kind: "failed" as const, title: `Ship part ${id}`, body: "The job was not started because recent account payments have failed.", answer: null, options: [{ id: "unblocked", label: "Try again", consequence: "" }, { id: "set-aside", label: "Set aside", consequence: "" }] }));
  await draw("#/everything", { ...source, cards: () => Promise.resolve(stopped), workPriority: () => Promise.resolve(ordered([])) });
  const fold = [...document.querySelectorAll<HTMLDetailsElement>("[aria-labelledby=everything-needs] details")].find(({ textContent }) => textContent?.includes("GitHub needs a payment"))!;
  expect(fold.textContent).toContain("2 things are waiting on this");
  expect(fold.querySelector('a[href="https://github.com/settings/billing"]')).not.toBeNull();
  const before = badge();
  const press = (words: string) => act(async () => [...fold.querySelectorAll("button")].find(({ textContent }) => textContent === words)!.click());
  expect([...fold.querySelectorAll("button")].map(({ textContent }) => textContent)).toEqual(["It's fixed", "Not now"]);
  await press("Not now");
  await settle();
  expect(badge()).toBe(before - 1);
  expect(document.querySelector(".everything")?.textContent).toContain("You put off 1");
});
