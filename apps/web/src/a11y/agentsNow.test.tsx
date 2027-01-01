import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SourceProvider } from "../client/data.tsx";
import { href, parse } from "../client/router.ts";
import { AgentsNow } from "../components/AgentsNow.tsx";
import type { OperatorSource, SessionGlance, SessionsNow } from "../contract/operator.ts";
import { ROUTES } from "../contract/routes.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { SessionsPage } from "../views/Sessions.tsx";
import { Zen } from "../views/Zen.tsx";

afterEach(() => { vi.useRealTimers(); });

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function draw(source: OperatorSource, view: React.ReactNode) {
  vi.useFakeTimers();
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  await act(async () => { root.render(<SourceProvider source={source}>{view}</SourceProvider>); });
  await settle(10);
  return { div, done: () => { act(() => root.unmount()); div.remove(); } };
}
const glance = (id: string, title: string, over: Partial<SessionGlance> = {}): SessionGlance => ({ id, title, kind: "worker", state: "working", project: "ppn", at: new Date(Date.now() - 300_000).toISOString(), ...over });
const answering = (answer: () => Promise<SessionsNow>): OperatorSource => ({ ...createFixtureSource(), sessionsNow: answer });

it("is on Zen's home, and each row leads to that session", async () => {
  const { div, done } = await draw(createFixtureSource(), <Zen />);
  try {
    await settle(50);
    const part = div.querySelector('section[aria-labelledby="agents-now"]')!;
    expect(part.querySelector("h2")!.textContent).toBe("1 agent is working now");
    expect([...part.querySelectorAll(".agents-row")].map((a) => a.getAttribute("href"))).toContain(`#/sessions/list/${encodeURIComponent("worker:a3")}`);
    expect(part.querySelectorAll("button")).toHaveLength(0);
  } finally { done(); }
});

it("follows along by itself, says when it can't, and keeps the last it knew", async () => {
  let answer: () => Promise<SessionsNow> = async () => ({ working: 6, now: [1, 2, 3, 4, 5, 6].map((n) => glance(`w${n}`, `Page ${n}`)), recent: [] });
  const { div, done } = await draw(answering(() => answer()), <AgentsNow projects={[]} />);
  try {
    expect(div.querySelector("h2")!.textContent).toBe("6 agents are working now");
    expect(div.querySelectorAll(".agents-row")).toHaveLength(4);
    expect(div.textContent).toContain("2 more at work");
    expect(div.textContent).toContain("Working for 5 min");
    answer = async () => ({ working: 0, now: [], recent: [glance("w1", "Page 1", { state: "done" })] });
    await settle(5_000);
    expect(div.querySelector("h2")!.textContent).toBe("No agent is working right now");
    expect(div.textContent).toContain("Finished 5 min ago");
    answer = async () => { throw new Error("gone"); };
    await settle(5_000);
    expect(div.querySelector('[role="status"]')!.textContent).toContain("from its last look");
    expect(div.textContent).toContain("Page 1");
  } finally { done(); }
});

it("uses plain words only, and isn't there on a host that can't read sessions", async () => {
  const one = await draw(answering(async () => ({ working: 1, now: [glance("w1", "Fix src/loop/api.ts for #4018", { kind: "review" })], recent: [] })), <AgentsNow projects={[]} />);
  try {
    expect(one.div.querySelector(".agents-title")!.textContent).toBe("Checking a change");
  } finally { one.done(); }
  const source = createFixtureSource();
  delete source.sessionsNow;
  const none = await draw(source, <AgentsNow projects={[]} />);
  try { expect(none.div.textContent).toBe(""); } finally { none.done(); }
  expect(() => ROUTES.sessionsNow.call(source, {}, new URLSearchParams())).toThrow("Update Arcadia");
});

it("opens the list on the session a link names", async () => {
  const place = { name: "sessions", tab: "list", open: "review:demo/ppn#41@a b" } as const;
  expect(parse(href(place))).toEqual(place);
  Element.prototype.scrollIntoView = () => {};
  const { div, done } = await draw(createFixtureSource(), <SessionsPage tab="list" open="worker:b1" />);
  try {
    expect(div.querySelector('.sessions-open[aria-expanded="true"]')!.textContent).toContain("App Store");
  } finally { done(); }
});
