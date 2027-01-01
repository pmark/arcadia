/** A screen opened again is drawn at once from what its reads last said, and never acted on or shown after a change (client/data.tsx). */
import "../a11y/dom.ts";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import type { OperatorSource } from "../contract/operator.ts";
import { keptReads, SourceProvider, useAskAgain, useRead, useWrite } from "./data.tsx";

let clean = () => {};
afterEach(() => clean());

/** A host that answers only when told, with a count that goes up at each answer. */
function slowHost() {
  const waiting: (() => void)[] = [];
  let n = 0;
  const source = { portfolio: () => new Promise((done) => waiting.push(() => done(`answer ${++n}`))) } as unknown as OperatorSource;
  return { source, answer: () => act(async () => waiting.splice(0).forEach((done) => done())) };
}

async function app(source: OperatorSource) {
  let show!: (on: boolean) => void;
  let write!: () => Promise<unknown>;
  let again!: () => void;
  function Screen() {
    const read = useRead("portfolio", (s) => s.portfolio());
    return <p>{`${read.state}: ${String(read.data ?? "nothing")}`}</p>;
  }
  function App() {
    const [on, set] = useState(true);
    const { run } = useWrite();
    show = set;
    write = () => run(() => Promise.resolve(1));
    again = useAskAgain();
    return on ? <Screen /> : null;
  }
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  clean = () => { act(() => root.unmount()); el.remove(); };
  await act(async () => root.render(<SourceProvider source={source}><App /></SourceProvider>));
  return { said: () => el.textContent, show: (on: boolean) => act(async () => show(on)), write: () => act(async () => void (await write())), again: () => act(async () => again()) };
}

it("draws a screen opened again with what it last said, still reading until the host answers", async () => {
  const { source, answer } = slowHost();
  const { said, show } = await app(source);
  expect(said()).toBe("reading: nothing");
  await answer();
  expect(said()).toBe("ready: answer 1");
  await show(false);
  await show(true);
  expect(said()).toBe("reading: answer 1");
  await answer();
  expect(said()).toBe("ready: answer 2");
});

it("forgets what was said before a change, and keeps it through a plain retry", async () => {
  const { source, answer } = slowHost();
  const { said, show, write, again } = await app(source);
  await answer();
  await show(false);
  await again();
  await show(true);
  expect(said()).toBe("reading: answer 1");
  await answer();
  await show(false);
  await write();
  await show(true);
  expect(said()).toBe("reading: nothing");
});

it("never keeps an answer asked for before a change, and keeps only the newest reads", () => {
  const kept = keptReads(2);
  const asked = kept.age();
  kept.forget();
  kept.set("step", "before the change", asked);
  expect(kept.get("step")).toBeUndefined();
  for (const key of ["a", "b", "c"]) kept.set(key, key, kept.age());
  expect(["a", "b", "c"].map((key) => kept.get(key))).toEqual([undefined, "b", "c"]);
});
