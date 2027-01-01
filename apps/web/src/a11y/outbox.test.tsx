/**
 * Offline capture, slice 2 (docs/proposals/offline-capture.md): a message
 * sent with no connection waits on the device and goes, in order, when the
 * host is back; a refusal stays for the operator; two tabs don't both send.
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const net = vi.hoisted(() => ({ reachable: true, sent: [] as string[], fail: false, listeners: new Set<() => void>() }));
vi.mock("../client/network.ts", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    hostReachable: () => net.reachable,
    useHostReachable: () =>
      useSyncExternalStore(
        (fn: () => void) => {
          net.listeners.add(fn);
          return () => net.listeners.delete(fn);
        },
        () => net.reachable
      )
  };
});
const talk = vi.hoisted(() => ({ pending: {} }));
vi.mock("../client/data.tsx", () => ({ useOverHttp: () => true, useSource: () => ({ portfolio: () => Promise.resolve({ projects: [] }) }) }));
vi.mock("../client/talk.tsx", () => {
  const send = async (_slug: string, words: string) => {
    if (net.fail || !net.reachable) return false;
    net.sent.push(words);
    return { said: {}, storedOnly: false };
  };
  return { useTalk: () => ({ send, pending: talk.pending }) };
});

const { OutboxRunner, claimOutbox, dropQueued, queueMessage, queued } = await import("../client/outbox.ts");
const { OutboxList } = await import("../components/Outbox.tsx");

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const settle = (ms = 250) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const setReachable = (v: boolean) =>
  act(() => {
    net.reachable = v;
    net.listeners.forEach((fn) => fn());
  });

beforeEach(() => {
  localStorage.clear();
  Object.assign(net, { reachable: true, sent: [], fail: false });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe("the outbox", () => {
  it("keeps queued messages on the device, in order", () => {
    const a = queueMessage({ slug: "arcadia", words: "first" }, 1)!;
    queueMessage({ slug: "lab", words: "second", about: { kind: "task", id: "t1" } }, 2);
    expect(queued().map((q) => q.words)).toEqual(["first", "second"]);
    expect(JSON.parse(localStorage.getItem("arcadia:outbox")!)[1].about).toEqual({ kind: "task", id: "t1" });
    dropQueued(a.id);
    expect(queued().map((q) => q.words)).toEqual(["second"]);
  });

  it("sends everything, oldest first, once the host is back, and shows what waits meanwhile", async () => {
    net.reachable = false;
    queueMessage({ slug: "arcadia", words: "one" }, 1);
    queueMessage({ slug: "arcadia", words: "two\nmore" }, 2);
    act(() =>
      root!.render(
        <>
          <OutboxRunner />
          <OutboxList slug="arcadia" />
        </>
      )
    );
    await settle();
    expect(net.sent).toEqual([]);
    expect(document.body.textContent).toContain("2 messages are saved on this device. They send by themselves when the host is back.");
    expect([...document.querySelectorAll(".outbox-words")].map((e) => e.textContent)).toEqual(["one", "two"]);
    setReachable(true);
    await settle();
    expect(net.sent).toEqual(["one", "two\nmore"]);
    expect(queued()).toEqual([]);
    expect(document.querySelector(".outbox")).toBeNull();
  });

  it("shows each message under one composer: the one it was written in, else its own Project's", () => {
    queueMessage({ slug: "arcadia", words: "for here" }, 1);
    queueMessage({ slug: "lab", words: "routed to the lab", from: "arcadia" }, 2);
    queueMessage({ slug: "nt", words: "from elsewhere", from: "lab" }, 3);
    act(() =>
      root!.render(
        <>
          <div id="a"><OutboxList slug="arcadia" /></div>
          <div id="b"><OutboxList slug="lab" /></div>
        </>
      )
    );
    const a = document.getElementById("a")!.textContent;
    const b = document.getElementById("b")!.textContent;
    expect(a).toContain("for here");
    expect(a).toContain("routed to the lab");
    expect(a).toContain("to lab");
    expect(a).not.toContain("from elsewhere");
    expect(b).not.toContain("routed to the lab");
    expect(b).toContain("from elsewhere");
    expect(b).not.toContain("for here");
  });

  it("retries a failed send while the host answers, counting tries", async () => {
    net.fail = true;
    queueMessage({ slug: "arcadia", words: "flaky" }, 1);
    act(() => root!.render(<OutboxRunner />));
    await settle(200);
    expect(queued()[0].tries).toBe(1);
    expect(queued()[0].refused).toBeUndefined();
  });

  it("keeps a message the host keeps refusing, without retrying it, until the operator sends it again", async () => {
    net.fail = true;
    queueMessage({ slug: "arcadia", words: "refused" }, 1);
    localStorage.setItem("arcadia:outbox", JSON.stringify(queued().map((q) => ({ ...q, tries: 2 }))));
    act(() =>
      root!.render(
        <>
          <OutboxRunner />
          <OutboxList slug="arcadia" />
        </>
      )
    );
    await settle();
    expect(queued()[0].refused).toBeTruthy();
    expect(document.body.textContent).toContain("The host didn't take this.");
    net.fail = false;
    const again = [...document.querySelectorAll("button")].find((b) => b.textContent === "Send again")!;
    act(() => again.click());
    await settle();
    expect(net.sent).toEqual(["refused"]);
    expect(queued()).toEqual([]);
  });

  it("waits while the operator's own turn for that Project is in flight", async () => {
    talk.pending = { arcadia: {} };
    queueMessage({ slug: "arcadia", words: "later" }, 1);
    act(() => root!.render(<OutboxRunner />));
    await settle();
    expect(net.sent).toEqual([]);
    talk.pending = {};
  });

  it("doesn't count a finished turn kept on screen as one in flight", async () => {
    talk.pending = { arcadia: { reply: {} } };
    queueMessage({ slug: "arcadia", words: "goes" }, 1);
    act(() => root!.render(<OutboxRunner />));
    await settle();
    expect(net.sent).toEqual(["goes"]);
    talk.pending = {};
  });

  it("lets only one tab send at a time", () => {
    localStorage.setItem("arcadia:outbox-claim", JSON.stringify({ page: "other-tab", at: 1000 }));
    expect(claimOutbox(2000)).toBe(false);
    expect(claimOutbox(1000 + 16_000)).toBe(true);
  });
});
