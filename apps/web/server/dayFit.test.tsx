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
  const dir = mkdtempSync(join(tmpdir(), "arcadia-day-fit-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = new Date(2026, 11, 28, 18);
  const restart = () => new LoopApi(dir, {}, () => now);
  const api = restart();
  api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "studio", title: "Studio" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "ST-1", project: "studio", title: "Rotate the signing key", kind: "you", instructions: [{ text: "Run the rotation", command: "arcadia keys rotate", minutes: 3 }] },
    { code: "ST-2", project: "studio", title: "Approve the store listing", kind: "you", instructions: [{ text: "Open the listing", link: "https://example.com/listing", minutes: 4 }] },
    { code: "NT-1", project: "trek", title: "Write the release note", kind: "you", minutes: 40 },
    { code: "NT-2", project: "trek", title: "Call the studio", kind: "you" },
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

const radio = (node: HTMLElement, label: string) => [...node.querySelectorAll("label")].find((entry) => entry.textContent?.trim() === label)!.querySelector("input")!;

it("uses the installed app path to fit five minutes on a phone, shorten the day with a smaller goal, and undo it", async () => {
  const h = host();
  const { day } = h.api.dailyGoal();
  h.api.changeDailyGoal({ day, action: "set", title: "Ship the release" });
  const focus = await openFocus(h);
  expect(focus.node.textContent).toContain("How long do you have?");
  await act(async () => radio(focus.node, "A phone").click());
  const fold = () => focus.node.querySelector<HTMLDetailsElement>("details.tool-fold:has(h2)")!;
  await act(async () => { fold().open = true; fold().dispatchEvent(new Event("toggle")); });
  await focus.click("5 minutes");
  // Asking again keeps the panel, open, with the answer in view.
  expect(fold().open).toBe(true);
  const panel = () => focus.node.querySelector<HTMLElement>("summary + .stack > fieldset")!.parentElement!.textContent;
  expect(panel()).toContain("Fits 5 minutes on a phone · Approve the store listing");
  expect(panel()).toContain("About 4 minutes");
  expect(panel()).toContain("Not offered: 1 take longer, 1 need the Mac, 1 with minutes unknown.");

  await focus.click("Shorten today with a smaller goal: Approve the store listing");
  expect(h.restart().dailyGoal()).toMatchObject({ state: "set", title: "Approve the store listing" });
  const moved = [...focus.node.querySelectorAll('[aria-label="Today, shortened"] li')].map((li) => li.textContent);
  expect(moved).toEqual([
    "ST-1 · Rotate the signing key. Comes back Tuesday, December 29 at 12:00 AM (host time).",
    "NT-1 · Write the release note. Comes back Tuesday, December 29 at 12:00 AM (host time).",
    "NT-2 · Call the studio. Comes back Tuesday, December 29 at 12:00 AM (host time).",
  ]);
  expect(panel()).toContain("Goal: Approve the store listing (was: Ship the release)");
  const parked = h.restart().board().steps.filter((step) => step.parked).map((step) => step.code);
  expect(parked).toEqual(["ST-1", "NT-1", "NT-2"]);
  focus.close();

  // Another device sees the same shortened day from the host's records, and undoes it.
  const desk = await openFocus(h);
  expect(desk.node.querySelector('[aria-label="Today, shortened"]')).not.toBeNull();
  await desk.click("Undo shortening");
  expect([...desk.node.querySelectorAll("[role=\"status\"]")].map((entry) => entry.textContent).join(" | ")).toContain("Today is back as it was: ST-1, NT-1, NT-2 back on today, and the goal is restored.");
  expect(h.restart().board().steps.some((step) => step.parked)).toBe(false);
  expect(h.restart().dailyGoal()).toMatchObject({ state: "set", title: "Ship the release" });
});

it("shows unknown minutes as unknown when nothing is known to fit", async () => {
  const h = host();
  const focus = await openFocus(h);
  await act(async () => radio(focus.node, "A phone").click());
  await focus.type("number", "2");
  await focus.click("Fit");
  expect(focus.node.textContent).toContain("Nothing of yours is known to fit 2 minutes. This one's minutes are unknown · Call the studio");
  expect(focus.node.textContent).toContain("Minutes unknown");
  await expect(focus.source.dayFit!({ minutes: 0, device: "phone" })).rejects.toThrow(/how many minutes/);
});

it("replans on the installed app path when only the energy changes, and keeps what moved with its return time", async () => {
  const h = host();
  const { day } = h.api.dailyGoal();
  h.api.changeDailyGoal({ day, action: "set", title: "Write the release note" });
  const focus = await openFocus(h);
  const panel = () => focus.node.querySelector<HTMLElement>("summary + .stack > fieldset")!.parentElement!;
  await act(async () => radio(panel(), "The desk (Mac)").click());
  await focus.click("1 hour");
  expect(panel().textContent).toContain("Fits 1 hour at the desk · Write the release note");
  await focus.click("Shorten today and keep my goal: Write the release note");

  await act(async () => radio(panel(), "Low").click());
  expect(panel().textContent).toContain("Fits 1 hour at the desk · Rotate the signing key");
  expect(panel().textContent).toContain("Your energy is low, so this comes first because it's the lightest. With your usual energy it would be Write the release note, about 40 minutes.");
  await focus.click("Shorten today with a smaller goal: Rotate the signing key");
  expect(panel().textContent).toContain("Today is shortened to 1 hour, with low energy");
  const moved = [...focus.node.querySelectorAll('[aria-label="Today, shortened"] li')].map((li) => li.textContent);
  expect(moved).toContain("NT-1 · Write the release note. Comes back Tuesday, December 29 at 12:00 AM (host time).");
  expect(h.restart().board().steps.filter((step) => step.parked).map((step) => step.code)).toEqual(["ST-2", "NT-1", "NT-2"]);

  await focus.click("15 minutes");
  expect(panel().textContent).toContain("This stays with low energy: it's already the lightest of yours that fits.");
  await focus.click("Undo shortening");
  expect(h.restart().board().steps.some((step) => step.parked)).toBe(false);
  await expect(focus.source.dayFit!({ minutes: 5, device: "phone", energy: "high" as "low" })).rejects.toThrow(/usual or low/);
});
