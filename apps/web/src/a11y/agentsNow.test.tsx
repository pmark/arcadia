import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SourceProvider, useBump } from "../client/data.tsx";
import { createHttpSource } from "../client/http.ts";
import { hostReachable, trackNetwork } from "../client/network.ts";
import { href, parse } from "../client/router.ts";
import { AgentsNow } from "../components/AgentsNow.tsx";
import type { OperatorSource, SessionGlance, SessionsNow } from "../contract/operator.ts";
import { ROUTES } from "../contract/routes.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { SessionsPage } from "../views/Sessions.tsx";
import { Zen } from "../views/Zen.tsx";

afterEach(() => { vi.useRealTimers(); });

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let bump = () => {};
function Bump() { bump = useBump(); return null; }
async function draw(source: OperatorSource, view: React.ReactNode) {
  vi.useFakeTimers();
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  await act(async () => { root.render(<SourceProvider source={source}><Bump />{view}</SourceProvider>); });
  await settle(10);
  return { div, bump: () => bump(), done: () => { act(() => root.unmount()); div.remove(); } };
}
const glance = (id: string, title: string, over: Partial<SessionGlance> = {}): SessionGlance => ({ id, title, kind: "worker", state: "working", project: "ppn", at: new Date(Date.now() - 300_000).toISOString(), ...over });
const answering = (answer: () => Promise<SessionsNow>): OperatorSource => ({ ...createFixtureSource(), sessionsNow: answer });

it("is on Zen's home, and each row leads to that session", async () => {
  const { div, done } = await draw(createFixtureSource(), <Zen />);
  try {
    await settle(50);
    const part = div.querySelector('.agents-now')!;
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
    expect(div.querySelector("h2")!.textContent).toBe("No agent was working");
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
  expect(() => ROUTES.sessionsNow.call(source)).toThrow("Update Arcadia");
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

it("finds a linked session far down a busy day, a review that has since ended, and says when it's gone; a filter never takes the operator back to it", async () => {
  Element.prototype.scrollIntoView = () => {};
  const source = createFixtureSource();
  const view = await source.allSessions!(24);
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const same = Array.from({ length: 60 }, (_, i) => ({ ...view.sessions[1], id: `worker:x${i}`, title: "Same work", startedAt: ago(1), endedAt: ago(0.5) }));
  const busy: OperatorSource = { ...source, allSessions: async (hours) => ({ ...view, hours, sessions: [...same, ...view.sessions] }) };
  const opened = (div: HTMLElement) => div.querySelector('.sessions-open[aria-expanded="true"]');
  const far = await draw(busy, <SessionsPage tab="list" open="worker:b1" />);
  try {
    expect(opened(far.div)!.textContent).toContain("App Store");
    expect(document.activeElement).toBe(opened(far.div));
    const period = [...far.div.querySelectorAll("label")].find((l) => l.textContent.startsWith("Period"))!.querySelector("select")!;
    period.focus();
    await act(async () => { period.value = "168"; period.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(10);
    expect(opened(far.div)).not.toBeNull();
    expect(document.activeElement).toBe(period);
  } finally { far.done(); }
  const review = await draw(busy, <SessionsPage tab="list" open="review:demo/ppn#41@abc" />);
  try { expect(opened(review.div)!.textContent).toContain("Let clients pick a time"); } finally { review.done(); }
  let late = { ...view };
  const coming = await draw({ ...source, allSessions: async () => late }, <SessionsPage tab="list" open="worker:new" />);
  try {
    expect(opened(coming.div)).toBeNull();
    late = { ...view, sessions: [{ ...view.sessions[0], id: "worker:new", title: "Just begun" }, ...view.sessions] };
    await act(async () => { coming.bump(); });
    await settle(10);
    expect(opened(coming.div)!.textContent).toContain("Just begun");
    expect(coming.div.textContent).not.toContain("isn't in this time");
  } finally { coming.done(); }
  const gone = await draw(busy, <SessionsPage tab="list" open="worker:gone" />);
  try { expect(gone.div.textContent).toContain("isn't in this time"); } finally { gone.done(); }
});

it("asks a host without this only now and then, and a failed look says nothing about the home's own reads", async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: "not_found", message: "No such route" }), { status: 404 }));
  const target = { fetch: fetcher as typeof fetch };
  trackNetwork(target);
  vi.stubGlobal("fetch", target.fetch);
  const old = await draw(createHttpSource(), <AgentsNow projects={[]} />);
  try {
    await settle(20_000);
    expect(old.div.textContent).toBe("");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await settle(45_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockRejectedValue(new TypeError("gone"));
    await expect(target.fetch("/api/v1/sessions/now")).rejects.toThrow("gone");
    expect(hostReachable()).toBe(true);
  } finally { old.done(); vi.unstubAllGlobals(); }
});
