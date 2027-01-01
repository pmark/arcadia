import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { NextSteps } from "../../../src/loop/nextStep.ts";
import { NEXT_AT, nextStepState } from "../../../tests/e2e/fixtures/nextStep.ts";
import { resetPendingLaunchesForTests } from "../src/client/launchProgress.ts";
import { SourceProvider } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { ASK_CARD_PREFIX, OperatorError, type DecisionCard } from "../src/contract/operator.ts";
import { NextStepPage } from "../src/views/NextStep.tsx";
import { World } from "../src/views/World.tsx";
import { Zen } from "../src/views/Zen.tsx";
import { createLoopSource, type BoardLauncher } from "./loopSource.ts";
import { calculatePriority } from "./priority.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  sessionStorage.clear();
  localStorage.clear();
  resetPendingLaunchesForTests();
});

const LAUNCH = { on: true, reason: null, launch: async () => { throw new Error("Not in this test"); } } as unknown as BoardLauncher;

async function open(node: ReactNode = <NextStepPage />, only?: (next: NextSteps) => NextSteps, startSteps = true, opened?: string) {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-next-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const { api } = nextStepState(dir);
  if (opened) api.rememberStep(opened, api.board().steps.find(({ code }) => code === opened)!.project);
  if (!startSteps) api.updatePortfolioSettings({ startSteps });
  const source = createLoopSource(api, { now: () => NEXT_AT, conversationsDir: join(dir, "conversations"), launch: LAUNCH });
  if (only) {
    const answer = calculatePriority(api, true)!;
    source.workPriority = async () => ({ ...answer, ranked: [], next: only(answer.next!) });
  }
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  cleanups.push(() => { act(() => root.unmount()); el.remove(); });
  await act(async () => root.render(<SourceProvider source={source}><TalkProvider>{node}</TalkProvider></SourceProvider>));
  await settle();
  const find = (name: string | RegExp) => [...el.querySelectorAll<HTMLElement>("a, button, summary")].find(({ textContent }) => typeof name === "string" ? textContent?.trim() === name : name.test(textContent ?? ""));
  const press = async (name: string | RegExp) => {
    const target = find(name);
    if (!target) throw new Error(`No ${name} in: ${el.textContent}`);
    await act(async () => target.click());
    await settle();
  };
  return { api, source, el, find, press, title: () => el.querySelector("h1")?.textContent };
}
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

it("Zen leads with one button to the next step, and names the step that screen opens on", async () => {
  const { el, find } = await open(<Zen />);
  expect(find("My next best step")?.getAttribute("href")).toBe("#/zen/next");
  expect(find("My next best step")?.classList.contains("btn-primary")).toBe(true);
  expect(find("Show me")).toBeUndefined();
  expect(el.textContent).toContain("Choose the home page copy");
  expect(el.textContent).toContain("It has waited 6 days. 2 later steps start after it.");
});

it("leads the list Operator can open on with the same step, and a way on for the rest", async () => {
  localStorage.setItem("arcadia.world.list", "1");
  const { api, el, press, find } = await open(<World />);
  const step = () => el.querySelector(".world-next #next-title")?.textContent;
  expect([el.querySelectorAll("h1").length, step()]).toEqual([1, "Choose the home page copy"]);
  expect(el.querySelector(".world-next .project-name")?.textContent).toContain("Garden Planner");
  expect(find("3 things can leave your list first")?.getAttribute("href")).toBe("#/zen/next");
  expect(find("Today's brief")?.getAttribute("href")).toBe("#/brief");
  await press("Show me another");
  expect(step()).toBe("Pick the store pictures");
  await press("I'm not doing this");
  expect(api.board().steps.find(({ code }) => code === "PT-1")!.letGo).toBeTruthy();
  await press("Undo");
  // Every project that needs the operator has its logo, and a request is never just "It needs you".
  for (const name of ["Garden Planner", "Pocket Tuner", "Corner Bakery"]) expect([...el.querySelectorAll(".world-projects > li")].find((row) => row.querySelector(".t-heading")?.textContent === name)?.querySelector("summary .mark"), name).toBeTruthy();
  expect(el.querySelector(".world-requests")!.textContent).not.toContain("It needs you.");
  expect(el.textContent).toContain("Play the tuner on a real phone");
});

it("says a sitting is finished in the list too, before offering more", async () => {
  localStorage.setItem("arcadia.world.list", "1");
  sessionStorage.setItem("arcadia.next-step", JSON.stringify({ skipped: [], run: { ids: ["gone"], minutes: 5 }, at: Date.now() }));
  const { el, press } = await open(<World />);
  expect(el.querySelector(".world-next h2")?.textContent).toContain("That's your 5 minutes.");
  // The operator is home already: no way back to where they are.
  expect([...el.querySelectorAll(".world-next .zen-panel a, .world-next .zen-panel button")].map(({ textContent }) => textContent)).toEqual(["Keep going"]);
  await press("Keep going");
  expect(el.querySelector(".world-next #next-title")?.textContent).toBe("Choose the home page copy");
});

it("offers the step opened last under its project, unless it is the one shown", async () => {
  localStorage.setItem("arcadia.world.list", "1");
  const shown = await open(<World />, undefined, true, "GP-1");
  expect(shown.el.textContent).not.toContain("You had this open");
  const other = await open(<World />, undefined, true, "PT-1");
  expect(other.find(/You had this open in Pocket Tuner/)?.textContent).toContain("Pick the store pictures");
});

it("shows one step, offers another, and comes round without losing any", async () => {
  const { title, press, el } = await open();
  expect(title()).toBe("Choose the home page copy");
  expect(el.textContent).toContain("3 things can leave your list first");
  await press("Show me another");
  expect(title()).toBe("Pick the store pictures");
  await press("Show me another");
  await press("Show me another");
  expect(title()).toBe("Choose the home page copy");
});

it("puts a step off or lets it go, and Undo puts it back", async () => {
  const { api, title, press, find } = await open();
  const row = (code: string) => api.board().steps.find((step) => step.code === code)!;
  await press(/^Bring it back/);
  expect(row("GP-1").parked?.wake.kind).toBe("date");
  expect(title()).toBe("Pick the store pictures");
  await press("Undo");
  expect(row("GP-1").parked ?? null).toBeNull();
  expect(title()).toBe("Choose the home page copy");
  await press("I'm not doing this");
  expect(row("GP-1").letGo).toBeTruthy();
  await press("Undo");
  expect(row("GP-1").doneAt ?? null).toBeNull();
  expect(find("Undo")).toBeUndefined();
});

it("asks nothing about an agent's step that starts by itself, and says what it is", async () => {
  const { el, press, find } = await open();
  expect(el.textContent).toContain("One agent's step starts by itself when an agent is free.");
  expect(find("Crop the seed photos")?.getAttribute("href")).toContain("GP-4");
  expect(find("Change this in Settings")?.getAttribute("href")).toBe("#/settings/starts");
  await press("Look at them");
  expect(find("Start this one")).toBeDefined();
  expect(el.querySelector(".next-shorter")?.textContent).not.toContain("Crop the seed photos");
});

it("puts a project's logo and name on every step it lists", async () => {
  const { el, press } = await open();
  await press("Look at them");
  const rows = [...el.querySelectorAll(".next-title, .next-name")];
  expect(rows.length).toBeGreaterThan(6);
  for (const row of rows) expect(row.closest(".project-group")?.querySelector(".project-name .mark"), row.textContent ?? "").toBeTruthy();
  await press("15 min");
  for (const row of el.querySelectorAll(".next-fits")) expect(row.querySelector(".mark") && row.querySelector(".next-where")?.textContent).toBeTruthy();
  const zen = await open(<Zen />);
  expect(zen.el.querySelector(".zen-step")?.textContent).toContain("Garden Planner");
  expect(zen.el.querySelector(".zen-step .mark")).toBeTruthy();
});

it("starts only the ticked agent work, one press each, and keeps a refusal beside its step", async () => {
  const { source, el, press } = await open(undefined, undefined, false);
  const launchStep = vi.fn(async (code: string) => {
    if (code === "PT-3") throw new OperatorError("conflict", "Pocket Tuner can't start another worker: 2 of 2 workers running.");
    return (await source.board()).steps.find((step) => step.code === code)!;
  });
  source.launchStep = launchStep;
  await press("Look at them");
  expect(el.textContent).toContain("Put 3 finished changes live");
  expect(el.textContent).toContain("Going live still asks you first");
  await press("Start these 2");
  expect(launchStep.mock.calls.map(([code]) => code).sort()).toEqual(["GP-4", "PT-3"]);
  expect(launchStep.mock.calls.every((call) => typeof (call as unknown[])[1] === "string")).toBe(true);
  expect(el.textContent).toContain("One agent started. One couldn't start yet. The reason is beside it.");
  expect(el.querySelector(".project-groups")?.textContent).toContain("2 of 2 workers running");
});

it("closes a finished step, and answers \"still yours?\" once, with its way back", async () => {
  const { api, el, press } = await open();
  await press("Look at them");
  await press("Yes, it's done");
  expect(api.board().steps.find(({ code }) => code === "CB-2")!.doneAt).toBeTruthy();
  await press("Set them aside");
  expect(api.board().steps.some(({ code }) => code === "GP-1")).toBe(false);
  expect(el.textContent).toContain("Nothing is deleted.");
  await press("Undo");
  expect(api.board().steps.some(({ code }) => code === "GP-1")).toBe(true);
  await press("Keep it");
  expect(el.textContent).not.toContain("Store page");
});

it("fills the time there is, goes through it, and says when it is over", async () => {
  const { api, el, press, title } = await open();
  await press("5 min");
  expect(el.querySelector(".next-list")?.textContent).toBe("PPlay the tuner on a real phonePocket Tuner5 min");
  await press("Start with this");
  expect(title()).toBe("Play the tuner on a real phone");
  expect(el.textContent).toContain("Step 1 of 1 in your 5 minutes");
  api.markBoardStep("PT-2", { done: true });
  await act(async () => { window.dispatchEvent(new Event("online")); });
  // Any write rereads the list; this one is the operator's own on another part of the screen.
  await press("Look at them");
  await press("Yes, it's done");
  expect(title()).toBe("DoneThat's your 5 minutes.");
  // Said once: the next visit starts from the best step again.
  expect(JSON.parse(sessionStorage.getItem("arcadia.next-step")!).run).toBeNull();
});

it("leaves the order alone when the next step can't be worked out", () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-next-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const { api } = nextStepState(dir);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  cleanups.push(() => quiet.mockRestore());
  vi.spyOn(api, "nextSteps").mockImplementation(() => { throw new Error("no"); });
  const answer = calculatePriority(api, true)!;
  expect(answer.next).toBeUndefined();
  expect(answer.ranked.length).toBeGreaterThan(0);
});

it("starts a step only as it reads on screen, and leaves what the operator put off unticked", async () => {
  const { source, el, press, api } = await open(undefined, undefined, false);
  const launchStep = vi.fn();
  source.launchStep = launchStep;
  const answer = calculatePriority(api, true)!;
  const [first, ...rest] = answer.next!.hand;
  source.workPriority = async () => ({ ...answer, next: { ...answer.next!, hand: [{ ...first, revision: "older words" }, ...rest.map((step) => ({ ...step, held: true as const }))] } });
  await press(/^Show me another/);
  await press("Look at them");
  // Any write rereads the list.
  await press("Yes, it's done");
  await press("Close");
  await press(/^Look at/);
  expect(el.textContent).toContain("You left this for now.");
  await press("Start this one");
  expect(launchStep).not.toHaveBeenCalled();
  expect(el.textContent).toContain("One changed since you looked, so it waits. Look again and press once more.");
});

it("says so when everything left waits its turn, rather than calling it calm", async () => {
  const only = (next: NextSteps): NextSteps => ({ order: [], hand: [], prepare: [], finished: [], still: [], behind: [{ ...next.order[0], code: next.order[0].target.id, after: "AN-EARLIER-ONE" }] });
  const zen = await open(<Zen />, only);
  expect(zen.title()).not.toContain("All calm");
  expect(zen.find("See what's next")?.getAttribute("href")).toBe("#/zen/next");
  const page = await open(<NextStepPage />, only);
  expect(page.find("One later step waits its turn")).toBeDefined();
});

it("Zen names the step its button opens on after one was passed over", async () => {
  const page = await open();
  const first = page.title();
  await page.press(/^Show me another/);
  const second = page.title()!;
  expect(second).not.toBe(first);
  const zen = await open(<Zen />);
  expect(zen.el.textContent).toContain(second);
  expect(zen.el.textContent).not.toContain(first);
});

it("asks a lost start again with its own key, and refuses to drop a step that was reworded", async () => {
  const { api, source, el, press } = await open();
  const keys: string[] = [];
  source.launchStep = async (_code, _revision, key) => { keys.push(key!); throw new Error("lost"); };
  await press("Look at them");
  for (const box of [...el.querySelectorAll<HTMLInputElement>(".next-pick input")].slice(1)) await act(async () => box.click());
  await press("Start this one");
  await press("Start this one");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  const marked = vi.spyOn(api, "markBoardStep");
  const shown = calculatePriority(api, true)!.next!.order[0];
  await press("I'm not doing this");
  expect(marked.mock.calls[0]?.[1]).toMatchObject({ expectedRevision: shown.revision });
});

it("turns down only the ticked old requests, one at a time, and keeps a refusal beside its own", async () => {
  const { source, el, find, press } = await open();
  const cards = source.cards.bind(source);
  const ask = (id: string, at: string): DecisionCard => ({ id: `${ASK_CARD_PREFIX}${id}`, project: "garden", taskId: null, kind: "needs-you", questionKey: id, title: `Request ${id}`, body: "", links: [], options: [{ id: "accept", label: "Accept", consequence: "" }, { id: "reject", label: "Reject", consequence: "" }], recommended: null, createdAt: at, batchId: null, answer: null });
  const waiting = [ask("new", new Date().toISOString()), ask("b", "2026-12-02T00:00:00Z"), ask("a", "2026-12-01T00:00:00Z"), ask("c", "2026-12-03T00:00:00Z")];
  source.cards = async (query) => [...await cards(query), ...waiting];
  const answered = vi.fn(async (id: string) => {
    if (id.endsWith("b")) throw new OperatorError("conflict", "It was settled elsewhere.");
    return waiting.splice(waiting.findIndex((card) => card.id === id), 1)[0];
  });
  source.answerCard = answered;
  await press("Look at them");
  // Any write rereads the list.
  await press("Yes, it's done");
  const boxes = () => [...el.querySelectorAll<HTMLLabelElement>("label.next-pick")].filter(({ textContent }) => textContent?.startsWith("Request"));
  expect(boxes().map(({ textContent }) => textContent?.slice(0, 9))).toEqual(["Request a", "Request b", "Request c"]);
  expect((find("Turn down what I tick") as HTMLButtonElement).disabled).toBe(true);
  for (const box of boxes().slice(0, 2)) await act(async () => box.querySelector("input")!.click());
  await press("Turn down these 2");
  expect(answered.mock.calls.map(([id, input]: unknown[]) => [id, (input as { optionId: string }).optionId])).toEqual([["agentask:a", "reject"], ["agentask:b", "reject"]]);
  expect(el.textContent).toContain("One request turned down. One didn't go through. The reason is beside it.");
  expect(el.textContent).toContain("It was settled elsewhere.");
  expect(boxes().map(({ textContent }) => textContent?.slice(0, 9))).toEqual(["Request b", "Request c"]);
});
