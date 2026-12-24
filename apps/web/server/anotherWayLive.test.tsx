/** "Write it for me" with a live coordinator: the sheet only claims what came back (components/AnotherWay.tsx). */
import "../src/a11y/dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { CoordinatorEvent } from "../src/contract/coordinator.ts";
import type { BoardStep, ConversationMessage } from "../src/contract/operator.ts";

const live = vi.hoisted(() => ({ turns: 0, take: null as null | (() => void), finish: null as null | ((how: "reply" | "error") => void) }));
vi.mock("../src/client/coordinator.ts", () => ({
  coordinatorStatus: () => Promise.resolve({ live: true, persona: "rowan" }),
  useCoordinatorStatus: () => ({ live: true, persona: "rowan" }),
  async *streamTurn(): AsyncGenerator<CoordinatorEvent> {
    live.turns += 1;
    const message = (id: string) => ({ id, at: "2026-12-24T00:00:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "words" }] }) as unknown as ConversationMessage;
    await new Promise<void>((resolve) => (live.take = resolve));
    const how = new Promise<"reply" | "error">((resolve) => (live.finish = resolve));
    yield { kind: "said", message: message("m1") };
    if ((await how) === "error") throw new Error("The coordinator stopped.");
    yield { kind: "reply", message: message("m2") };
  }
}));

const { SourceProvider } = await import("../src/client/data.tsx");
const { TalkProvider, useTalk } = await import("../src/client/talk.tsx");
const { createFixtureSource } = await import("../src/fixtures/source.ts");
const { AnotherWayOffer } = await import("../src/components/AnotherWay.tsx");

const roots: (() => void)[] = [];
afterEach(() => roots.splice(0).forEach((stop) => stop()));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));

/** The step's own "Ask about this", with a question that isn't the offer's. */
function OtherQuestion() {
  const { send } = useTalk();
  return <button type="button" onClick={() => void send("ppn", "What is this for?", { about: { kind: "step", code: "PPN-2" } })}>Other question</button>;
}

async function offer() {
  const step = { code: "PPN-2", project: "ppn", kind: "you" } as BoardStep;
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  roots.push(() => (act(() => root.unmount()), el.remove()));
  // `look` counts visits: a new key is the sheet closed and opened again.
  const show = (look: number) =>
    act(async () => root.render(<SourceProvider source={createFixtureSource()} pollMs={0}><TalkProvider><OtherQuestion /><AnotherWayOffer key={look} step={step} at={0} way="write" busy={false} later={null} onNotDoing={() => {}} /></TalkProvider></SourceProvider>));
  await show(1);
  await settle();
  const button = (label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label);
  return { el, show, button };
}

it("says it is being written once the host has it, even after the step is closed and opened again, and asks only once", async () => {
  const { el, show, button } = await offer();
  live.turns = 0;
  await act(async () => button("Write it for me")!.click());
  await settle();
  expect(el.textContent).toContain("Asking now.");
  await act(async () => live.take!());
  await settle();
  expect(el.textContent).toContain("Being written now.");
  await show(2);
  await settle();
  expect(el.textContent).toContain("Being written now.");
  expect(button("Write it for me")).toBeUndefined();
  expect(live.turns).toBe(1);
});

it("claims an answer only when one came back", async () => {
  for (const [how, words] of [["reply", "There's an answer in the conversation."], ["error", "No answer came back yet."]] as const) {
    const { el, button } = await offer();
    await act(async () => button("Write it for me")!.click());
    await settle();
    await act(async () => live.take!());
    await settle();
    await act(async () => live.finish!(how));
    await settle();
    expect(el.textContent).toContain(words);
    expect(button("Open the conversation")).toBeDefined();
  }
});

it("doesn't take another question about the same step for its own", async () => {
  const { el, button } = await offer();
  await act(async () => button("Other question")!.click());
  await settle();
  await act(async () => live.take!());
  await settle();
  expect(el.textContent).not.toContain("Being written now.");
  expect(button("Write it for me")).toBeDefined();
});
