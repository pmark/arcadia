import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { App } from "../src/App.tsx";
import { SourceProvider } from "../src/client/data.tsx";
import { createHttpSource } from "../src/client/http.ts";
import { operatorAppHandler } from "./host.ts";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.unstubAllGlobals();
});

function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-daily-goal-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = new Date(2026, 11, 28, 18);
  const restart = () => new LoopApi(dir, {}, () => now);
  const api = restart();
  api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "studio", title: "Studio" }], steps: [
    { code: "ST-1", project: "studio", title: "Check the release notes", kind: "you" },
  ] });
  return { api, restart, dir, tomorrow: () => { now = new Date(2026, 11, 29, 9); } };
}

// Use the installed app's static/API handler and HTTP client with an in-process
// transport so this path is exercised even inside a worker that can't bind ports.
function connect(h: ReturnType<typeof host>) {
  const handle = operatorAppHandler({ source: createLoopSource(h.restart(), { conversationsDir: join(h.dir, "conversations") }) });
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => new Promise<Response>((resolve) => {
    const url = new URL(input, window.location.href);
    const headers = Object.fromEntries(new Headers(init?.headers));
    const body = typeof init?.body === "string" ? [Buffer.from(init.body)] : [];
    const req = Object.assign(Readable.from(body), {
      method: init?.method ?? "GET", url: url.pathname + url.search,
      headers: { ...headers, host: url.host, origin: url.origin },
    }) as unknown as IncomingMessage;
    const responseHeaders = new Headers();
    const res = {
      req,
      statusCode: 200,
      setHeader: (key: string, value: string) => responseHeaders.set(key, value),
      removeHeader: (key: string) => responseHeaders.delete(key),
      end(text?: string) { resolve(new Response(text ?? null, { status: this.statusCode, headers: responseHeaders })); },
    };
    handle(req, res as unknown as ServerResponse);
  }));
  return createHttpSource();
}

async function openFocus(h: ReturnType<typeof host>, path = "#/focus") {
  window.history.replaceState(null, "", "/" + path);
  const source = connect(h);
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const close = () => { act(() => root.unmount()); node.remove(); };
  cleanups.push(close);
  await act(async () => root.render(<SourceProvider source={source} overHttp><App /></SourceProvider>));
  const button = (label: string) => [...node.querySelectorAll("button")].find((entry) => entry.textContent === label);
  const click = async (label: string) => {
    expect(button(label), label).toBeDefined();
    await act(async () => button(label)!.click());
  };
  const type = async (kind: string, value: string) => {
    const input = node.querySelector<HTMLInputElement>(`input[type="${kind}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  return { node, button, click, type, source, close };
}

it("uses the installed app path to accept the host's real-work suggestion in one press and hold the app after completion", async () => {
  const h = host();
  const focus = await openFocus(h);
  expect(focus.node.textContent).toContain("Suggested goal · Check the release notes");
  await focus.click("Use suggested goal");
  const set = { day: "2026-12-28", state: "set", title: "Check the release notes", stopTime: null };
  expect(h.restart().dailyGoal()).toEqual(set);
  const { period } = await focus.source.beginFocus!({ kind: "step", project: "studio", id: "ST-1", minutes: 25, title: "" });
  focus.close();
  const protectedFocus = await openFocus(h);
  expect(protectedFocus.node.querySelector('[aria-label="Working record"]')).not.toBeNull();
  await protectedFocus.click("Mark goal met");
  expect(protectedFocus.node.querySelector("h1")?.textContent).toBe("Today's goal is met");
  expect(protectedFocus.node.textContent).not.toContain("Do this next");
  expect(protectedFocus.node.querySelectorAll("h1")).toHaveLength(1);
  expect(await protectedFocus.source.changeDailyGoal!({ day: set.day, action: "meet" })).toEqual({ ...set, state: "met" });
  protectedFocus.close();

  const reopened = await openFocus(h, "#/p/studio");
  expect(reopened.node.querySelector("h1")?.textContent).toBe("Today's goal is met");
  expect(reopened.node.querySelector("header.chrome")).toBeNull();
  await reopened.click("See more work today");
  expect(reopened.node.querySelector('[aria-label="Working record"]')).not.toBeNull();
  expect(h.restart().protectedFocus()?.period).toEqual(period);
  expect(h.restart().dailyGoal()).toEqual({ ...set, state: "continued" });
  expect(await reopened.source.changeDailyGoal!({ day: set.day, action: "meet" })).toEqual({ ...set, state: "continued" });
});

it("shows a live product outage on the quiet screen after the goal is met, and nothing else that waits", async () => {
  const h = host();
  const { day } = h.api.dailyGoal();
  h.api.changeDailyGoal({ day, action: "set", title: "Finish the draft" });
  h.api.changeDailyGoal({ day, action: "meet" });
  h.api.store.updateCards((file) => {
    const base = { project: "studio", taskId: null, body: "Customers are affected.", links: [], options: [], recommended: null };
    raiseCard(file, { ...base, kind: "product-outage", title: "Studio website is having a problem", questionKey: "outage" }, new Date());
    raiseCard(file, { ...base, kind: "needs-you", title: "Choose the wording", questionKey: "wording", options: ["Short", "Long"].map((label) => ({ id: label, label, consequence: "" })) }, new Date());
  });
  const rest = await openFocus(h);
  expect(rest.node.querySelector("[role='alert']")?.textContent).toMatch(/Needs you now.*Studio website is having a problem.*Customers are affected/);
  expect(rest.node.textContent).toContain("Other requests will wait.");
  expect(rest.node.textContent).not.toContain("Choose the wording");
  expect(rest.node.textContent).not.toContain("couldn't be refreshed");
  rest.close();
  const display = await openFocus(h, "#/display");
  expect(display.node.textContent).toContain("Check Operator. Something needs you now.");
  expect(display.node.textContent).not.toContain("Studio website");
});

it("keeps a skip across clients for the host day and accepts the operator's own goal and optional stop on a new day", async () => {
  const h = host();
  const focus = await openFocus(h);
  await focus.click("Skip today");
  expect(focus.button("Skip today")).toBeUndefined();
  focus.close();
  const sameDay = await openFocus(h);
  expect(sameDay.button("Use suggested goal")).toBeUndefined();
  expect(h.restart().dailyGoal().state).toBe("skipped");
  h.tomorrow();
  await expect(sameDay.source.changeDailyGoal!({ day: "2026-12-28", action: "skip" })).rejects.toThrow(/day changed/);
  sameDay.close();

  const nextDay = await openFocus(h);
  await nextDay.type("text", "Call the studio");
  await nextDay.type("time", "19:30");
  await nextDay.click("Set my goal");
  expect(nextDay.node.textContent).toContain("Stop by 19:30 (host time)");
  expect(h.restart().dailyGoal()).toEqual({ day: "2026-12-29", state: "set", title: "Call the studio", stopTime: "19:30" });
});
