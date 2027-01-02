/** One request by itself (views/Ask.tsx): every "Answer it" lands here, not on the Focus Board. */
import "./dom.ts";
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { askHref, priorityHref } from "../components/WorkPriority.tsx";
import { SourceProvider } from "../client/data.tsx";
import { parse } from "../client/router.ts";
import type { OperatorSource, RankedWork } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { onwards } from "../views/Ask.tsx";
import { loadLater } from "../views/oneFacts.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.useRealTimers();
});
const tick = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function draw(source: OperatorSource, hash: string) {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(<SourceProvider source={source} pollMs={0}><App /></SourceProvider>));
  for (let i = 0; i < 6; i++) await tick();
}
const main = () => document.querySelector("main")!;
const button = (words: string) => [...main().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(words));
const press = async (words: string) => {
  const b = button(words);
  expect(b, words).toBeTruthy();
  await act(async () => b!.click());
  await tick();
};

it("has an address that Answer it uses, for a request of any id", () => {
  expect(askHref("a/b c")).toBe("#/ask/a%2Fb%20c");
  expect(parse(askHref("a/b c"))).toEqual({ name: "ask", card: "a/b c" });
  expect(priorityHref({ target: { kind: "card", id: "one" }, project: "ppn" } as RankedWork)).toBe("#/ask/one");
  expect(onwards({ name: "todo" })).toEqual({ name: "todo" });
  expect(onwards({ name: "board", step: null })).toEqual({ name: "next" });
});

it("shows the one question, and the whole request in the same place", async () => {
  const source = createFixtureSource();
  const card = (await source.cards({ open: true })).find(({ id }) => id === "card-ppn-icons")!;
  await draw(source, askHref(card.id));
  expect(main().querySelectorAll("h1")).toHaveLength(1);
  expect(button("Not now")).toBeTruthy();
  expect(main().querySelector(".focus-board, .corner")).toBeNull();
  await press(card.options.length > 2 ? "More choices" : "Read all of it");
  for (const option of card.options.slice(0, 3)) expect(main().textContent).toContain(option.label);
  await press("Show the short version");
  expect(window.location.hash).toBe(askHref(card.id));
});

it("puts the request off on Not now, as the home screen does", async () => {
  await draw(createFixtureSource(), askHref("card-ppn-icons"));
  await press("Not now");
  expect([...loadLater().later]).toEqual(["card:card-ppn-icons"]);
  expect(window.location.hash).not.toBe(askHref("card-ppn-icons"));
});

it("says so when the request is no longer open, with a way on", async () => {
  await draw(createFixtureSource(), askHref("nothing-here"));
  expect(main().querySelector("h1")?.textContent).toBe("That request is no longer open.");
  expect([...main().querySelectorAll("a")].find((a) => a.textContent === "What's next")?.getAttribute("href")).toBe("#/zen/next");
});

it("keeps the result after the answer went, then leads on", async () => {
  const source = createFixtureSource();
  const answer = vi.spyOn(source, "answerCard");
  await draw(source, askHref("card-ppn-icons"));
  await act(async () => main().querySelector<HTMLButtonElement>(".zen-choices .btn-primary")!.click());
  await tick();
  expect(button("Undo")).toBeTruthy();
  expect(answer).not.toHaveBeenCalled();
  await tick(5300);
  expect(answer).toHaveBeenCalledTimes(1);
  expect(main().querySelector("h1")?.textContent).not.toBe("That request is no longer open.");
  expect([...main().querySelectorAll("a")].some((a) => a.textContent === "What's next")).toBe(true);
}, 15_000);

it("says what the suggested answer does and why the work stopped, without leaving the page", async () => {
  const source = createFixtureSource();
  const base = (await source.cards({ open: true })).find(({ id }) => id === "card-ppn-icons")!;
  const stuck = { ...base, id: "stuck", kind: "failed", questionKey: "blocked:x", title: "Blocked: Check the gains", body: "Work is on hold. Escalate the problem.\nNo samples were recorded.", recommended: "escalate", options: [
    { id: "escalate", label: "Escalate the blocker", consequence: "Arcadia puts a fresh worker on the blocker itself." },
    { id: "unblocked", label: "Try again", consequence: "The task goes back in the queue." }
  ] } as typeof base;
  await draw({ ...source, cards: async () => [stuck] }, askHref("stuck"));
  expect(main().querySelector(".zen-line")?.textContent).toBe("Arcadia puts a fresh agent on the blocker itself.");
  expect(main().querySelector(".zen-does")).toBeNull(); // said once, not under the button too
  const details = main().querySelector<HTMLDetailsElement>("details.zen-rest")!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain("No samples were recorded.");
});
