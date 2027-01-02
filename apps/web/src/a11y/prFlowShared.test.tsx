/**
 * A merge pressed on one screen is known on every screen at once (#3859):
 * every screen reading the PR flow now, one opened after the press, and the
 * app's other tabs. Without this, the calm screen kept showing the merge as
 * waiting until its own next poll, up to 30 seconds later.
 */
import "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PR_FLOW_OFF, type PrFlowView } from "../contract/prFlow.ts";
import type { PrFlowClient } from "../client/prFlow.ts";

/** The browser's channel between tabs of one origin (Node's own can't carry jsdom's events). */
class Tabs {
  static open = new Set<Tabs>();
  private heard = new Set<(event: MessageEvent) => void>();
  constructor(readonly name: string) {
    Tabs.open.add(this);
  }
  addEventListener(_: "message", fn: (event: MessageEvent) => void) {
    this.heard.add(fn);
  }
  postMessage(data: unknown) {
    for (const tab of Tabs.open) if (tab !== this && tab.name === this.name) tab.heard.forEach((fn) => fn({ data } as MessageEvent));
  }
  close() {
    Tabs.open.delete(this);
  }
}
(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = Tabs;

const { forgetPrFlow, previewPrFlow, usePrFlow } = await import("../client/prFlow.ts");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

const waiting: PrFlowView = { ...PR_FLOW_OFF, on: true, waiting: 1 };
const merged: PrFlowView = { ...PR_FLOW_OFF, on: true, waiting: 0, sweptAt: "2026-12-28T12:00:00Z" };
/** What the host has now. */
let host = waiting;
/** The host's answers to a read don't arrive while true. */
let slow = false;
const client: PrFlowClient = {
  view: () => (slow ? new Promise<PrFlowView>(() => {}) : Promise.resolve(host)),
  act: async () => {
    host = merged;
    return { ok: true, line: "Merged.", view: merged };
  }
};

let root: Root | null = null;
const presses: Record<string, (() => Promise<unknown>) | undefined> = {};

function Screen({ name }: { name: string }) {
  const { view, read, act: press } = usePrFlow();
  presses[name] = () => press({ move: "merge", repo: "pmark/arcadia", number: 1, headSha: "abc" });
  return <p data-screen={name}>{`${read}:${view.waiting}`}</p>;
}
const said = (name: string) => document.querySelector(`[data-screen="${name}"]`)?.textContent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function draw(names: string[]) {
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => {
    root!.render(<SourceProvider source={createFixtureSource({ latencyMs: 0 })}>{names.map((name) => <Screen key={name} name={name} />)}</SourceProvider>);
    await settle();
  });
}

beforeEach(() => {
  forgetPrFlow();
  previewPrFlow(client);
  host = waiting;
  slow = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

it("shows a merge pressed on one screen on every other screen at once, and on one opened after it", async () => {
  await draw(["calm", "sheet"]);
  expect([said("calm"), said("sheet")]).toEqual(["ready:1", "ready:1"]);
  await act(async () => {
    await presses.sheet!();
  });
  // No poll in between: the calm screen has the host's answer to the press.
  expect([said("calm"), said("sheet")]).toEqual(["ready:0", "ready:0"]);
  slow = true;
  await act(async () => {
    root!.render(<SourceProvider source={createFixtureSource({ latencyMs: 0 })}><Screen name="calm" /><Screen name="sheet" /><Screen name="later" /></SourceProvider>);
  });
  // Opened after the merge, it starts from what the merge brought back, not from "reading".
  expect(said("later")).toBe("ready:0");
});

it("tells the app's other tabs, which show the merge without waiting for their poll", async () => {
  await draw(["calm"]);
  expect(said("calm")).toBe("ready:1");
  // Another tab of the app pressed merge; its answer arrives over the tabs' channel.
  const otherTab = new Tabs("arcadia.pr-flow");
  try {
    await act(async () => {
      otherTab.postMessage({ view: merged });
      await settle();
    });
    expect(said("calm")).toBe("ready:0");
  } finally {
    otherTab.close();
  }
});

it("sends its own merge to the app's other tabs", async () => {
  const otherTab = new Tabs("arcadia.pr-flow");
  const heard: unknown[] = [];
  otherTab.addEventListener("message", (event) => heard.push(event.data));
  try {
    await draw(["sheet"]);
    await act(async () => {
      await presses.sheet!();
    });
    expect(heard).toEqual([{ view: merged }]);
  } finally {
    otherTab.close();
  }
});

it("keeps the newest answer when two reads overlap and the older one arrives last", async () => {
  const answers: ((view: PrFlowView) => void)[] = [];
  previewPrFlow({ ...client, view: () => new Promise((resolve) => answers.push(resolve)) });
  await draw(["calm", "sheet"]);
  expect(answers).toHaveLength(2);
  await act(async () => { answers[1](merged); await settle(); });
  expect([said("calm"), said("sheet")]).toEqual(["ready:0", "ready:0"]);
  await act(async () => { answers[0](waiting); await settle(); });
  expect([said("calm"), said("sheet")]).toEqual(["ready:0", "ready:0"]);
});
