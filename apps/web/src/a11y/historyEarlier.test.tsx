/** A long conversation opens on its newest messages; earlier ones are a press away, and Find still looks through all of them. */
import "./dom.ts";
import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { HISTORY_PAGE } from "../views/Conversation.tsx";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

const TOTAL = HISTORY_PAGE * 2 + 5;
const long: ConversationMessage[] = Array.from({ length: TOTAL }, (_, i) => ({
  id: `long-${i}`,
  from: { kind: "operator" },
  at: new Date(Date.UTC(2026, 11, 1, 12, i)).toISOString(),
  parts: [{ kind: "text", text: `message number ${i}.` }]
}) as ConversationMessage);

async function until(ok: () => boolean) {
  const end = performance.now() + 10_000;
  while (!ok()) {
    if (performance.now() > end) throw new Error("Timed out.");
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
  }
}

it("draws the newest messages, brings earlier ones on a press, and finds an old one", async () => {
  const source: OperatorSource = { ...createFixtureSource(), conversation: async () => long };
  location.hash = "#/p/ppn/history";
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  act(() => root!.render(<SourceProvider source={source}><App /></SourceProvider>));
  const drawn = () => [...el.querySelectorAll<HTMLElement>(".history .msg")];
  const earlier = () => [...el.querySelectorAll<HTMLButtonElement>(".history button")].find((b) => b.textContent === "Show earlier messages");
  await until(() => drawn().length > 0);

  expect(drawn()).toHaveLength(HISTORY_PAGE);
  expect(drawn().at(-1)!.id).toBe(`msg-long-${TOTAL - 1}`);
  const first = drawn()[0].id;
  act(() => earlier()!.click());
  expect(drawn()).toHaveLength(HISTORY_PAGE * 2);
  expect(document.activeElement?.id).toBe(first); // the reader stays at the message they were on
  act(() => earlier()!.click());
  expect(drawn()).toHaveLength(TOTAL);
  expect(earlier()).toBeUndefined();

  const find = el.querySelector<HTMLInputElement>(".history-find input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(find, "number 0.");
    find.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(drawn().some((m) => m.id === "msg-long-0")).toBe(true);
});
