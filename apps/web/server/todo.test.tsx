import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NEXT_AT, nextStepState } from "../../../tests/e2e/fixtures/nextStep.ts";
import { SourceProvider } from "../src/client/data.tsx";
import { keptToday } from "../src/client/todoDay.ts";
import { OperatorError, type OperatorSource } from "../src/contract/operator.ts";
import { dayWords, halves, todosOf, type Todo } from "../src/design/todo.ts";
import { TodoPage, TodoView } from "../src/views/Todo.tsx";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NEXT_AT }));
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  vi.useRealTimers();
  localStorage.clear();
});
const settle = (ms = 30) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

async function open(node = <TodoPage />, patch?: (source: OperatorSource) => void) {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-todo-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const { api } = nextStepState(dir);
  const source = createLoopSource(api, { now: () => NEXT_AT, conversationsDir: join(dir, "conversations") });
  patch?.(source);
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  cleanups.push(() => { act(() => root.unmount()); el.remove(); });
  await act(async () => root.render(<SourceProvider source={source}>{node}</SourceProvider>));
  await settle();
  const press = async (name: string) => {
    const target = [...el.querySelectorAll<HTMLElement>("a, button")].find(({ textContent }) => textContent?.trim() === name);
    if (!target) throw new Error(`No ${name} in: ${el.textContent}`);
    await act(async () => target.click());
    // The card leaves before the next one takes its place.
    await settle(250);
  };
  return { api, el, press, card: () => el.querySelector(".swipe-card h2")?.textContent, title: () => el.querySelector("h1")?.textContent, parked: (code: string) => api.board().steps.find((step) => step.code === code)?.parked };
}

it("sorts one card at a time: not now puts it off until the day it named, keep leaves it for today, and both can be undone", async () => {
  const { el, press, card, title, parked } = await open();
  expect(title()).toBe("What can wait?");
  expect(card()).toBe("Choose the home page copy");
  // Later steps start after it, so it comes back in two days, and says so first.
  expect(el.textContent).toContain("“Not now” brings it back on Wednesday. Other work waits for it.");
  await press("Not now");
  expect(new Date((parked("GP-1")!.wake as { on: string }).on).getDate()).toBe(30);
  expect(el.textContent).toContain("“Choose the home page copy” comes back on Wednesday.");
  expect(card()).toBe("Pick the store pictures");
  await press("Undo");
  expect(parked("GP-1")).toBeUndefined();
  expect(card()).toBe("Choose the home page copy");
  await press("Keep for today");
  expect(parked("GP-1")).toBeUndefined();
  expect(keptToday()).toHaveLength(1);
  await press("Undo");
  expect(keptToday()).toEqual([]);
});

it("ends on today's list: what was kept, under its project, with one place to start", async () => {
  const { el, press, title } = await open();
  while (title() === "What can wait?") await press(title() && el.querySelector(".swipe-card h2")?.textContent === "Pick the store pictures" ? "Not now" : "Keep for today");
  expect(title()).toBe("3 things for today.");
  expect([...el.querySelectorAll(".project-name")].map(({ textContent }) => textContent)).toEqual(["GGarden Planner", "PPocket Tuner", "CCorner Bakery"].map((name) => expect.stringContaining(name.slice(1))));
  expect(el.querySelectorAll(".btn-primary")).toHaveLength(1);
  expect(el.textContent).not.toContain("Nothing left");
  await press("Sort them again");
  expect(title()).toBe("What can wait?");
});

it("adds something of the operator's own to today's list, for the project they pick, and takes it back", async () => {
  const { api, el, press } = await open();
  await press("Add something to my list");
  const set = (sel: string, value: string) => act(async () => {
    const field = el.querySelector<HTMLInputElement | HTMLSelectElement>(sel)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  const button = () => el.querySelector<HTMLButtonElement>(".todo-add [type=submit]")!;
  expect(button().disabled).toBe(true);
  await set(".todo-add input", "Call the seed shop");
  // Arcadia doesn't guess whose it is.
  expect(button().disabled).toBe(true);
  await set(".todo-add select", "bakery");
  await act(async () => button().click());
  await settle();
  const own = () => api.board().steps.find((step) => step.own);
  expect(own()).toMatchObject({ project: "bakery", title: "Call the seed shop", kind: "you" });
  expect(keptToday()).toEqual([`step:bakery:${own()!.code}`]);
  expect(el.textContent).toContain("“Call the seed shop” is on today's list.");
  expect(el.querySelector(".todo-add")).toBeNull();
  await press("Undo");
  expect(own()!.letGo).toBeTruthy();
});

it("puts the card back and says why when the host refuses", async () => {
  const { el, press, card } = await open(undefined, (source) => {
    source.markStep = async () => { throw new OperatorError("conflict", "That step changed. Look again."); };
  });
  await press("Not now");
  expect(el.querySelector("[role=alert]")?.textContent).toContain("That step changed. Look again.");
  expect(el.textContent).not.toContain("comes back on Wednesday.Undo");
  expect(card()).toBe("Choose the home page copy");
});

const todo = (id: string, more: Partial<Todo> = {}): Todo => ({ id, project: "p", title: id, target: { kind: "step", id }, why: "", minutes: null, desk: false, back: { days: 7, why: "Nothing waits for it." }, ...more });

it("swipes: a long pull goes, a short one springs back, and up or down is left to the page", async () => {
  const { el, card } = await open(<TodoView todos={[todo("One"), todo("Two"), todo("Three")]} projects={[]} live />);
  const pull = async (x: number, y = 0) => {
    const target = el.querySelector<HTMLElement>(".swipe-card")!;
    Object.defineProperty(target, "offsetWidth", { value: 300, configurable: true });
    const send = (type: string, left: number, top: number, at: number) => {
      const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: left, clientY: top, button: 0 }), { pointerId: 1, isPrimary: true });
      Object.defineProperty(event, "timeStamp", { value: at });
      target.dispatchEvent(event);
    };
    await act(async () => { send("pointerdown", 150, 100, 1000); send("pointermove", 150 + x / 2, 100 + y / 2, 1500); send("pointermove", 150 + x, 100 + y, 2000); });
    const said = el.querySelector(".swipe-says")?.textContent;
    await act(async () => send("pointerup", 150 + x, 100 + y, 2000));
    await settle(250);
    return said;
  };
  expect(await pull(60)).toBe("Keep");
  expect(card()).toBe("One");
  expect(await pull(30, 200)).toBeUndefined();
  expect(card()).toBe("One");
  expect(await pull(140)).toBe("Keep");
  expect(card()).toBe("Two");
  await act(async () => void el.querySelector(".swipe-card")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  await settle(250);
  expect(card()).toBe("Three");
});

it("never offers to put off a question or a step an older host names no day for, and counts merges apart", async () => {
  const asked = todo("Which name?", { target: { kind: "card", id: "c" }, back: null });
  expect(halves([asked, todo("A"), todo("B")], ["A"], new Set(["B"]))).toMatchObject({ deck: [], today: [{ id: "Which name?" }, { id: "A" }] });
  const { el, title } = await open(<TodoView todos={[]} merges={2} projects={[]} live />);
  expect(title()).toBe("Nothing left for today.");
  expect(el.querySelector('a[href="#/merge"]')?.textContent).toContain("2 finished changes wait for your OK");
});

it("keeps only for the day, and names days as a person would", () => {
  localStorage.setItem("arcadia.todo.kept", JSON.stringify({ day: "2026-12-27", ids: ["A"] }));
  expect(keptToday(NEXT_AT)).toEqual([]);
  expect([1, 2, 7].map((days) => dayWords(days, new Date(2026, 11, 28)))).toEqual(["tomorrow", "on Wednesday", "on January 4"]);
  expect(todosOf({ order: [], prepare: [{ code: "X", project: "p", title: "Bare" }] })[0]).toMatchObject({ id: "step:p:X", back: null });
});

it("still puts a step off when the page is left while its card is on the way out", async () => {
  const { el, parked } = await open();
  const gone = [...el.querySelectorAll("button")].find(({ textContent }) => textContent === "Not now")!;
  await act(async () => gone.click());
  expect(parked("GP-1")).toBeUndefined();
  cleanups.pop()!();
  await settle();
  expect(parked("GP-1")).toBeTruthy();
});

it("keeps what is being typed when the last card is sorted", async () => {
  const { el, press, title } = await open(<TodoView todos={[todo("One")]} projects={[{ slug: "p", title: "Shop" } as never]} live />);
  await press("Add something to my list");
  const field = el.querySelector<HTMLInputElement>(".todo-add input")!;
  await press("Keep for today");
  expect(title()).toBe("One thing for today.");
  expect(el.querySelector(".todo-add input")).toBe(field);
});
