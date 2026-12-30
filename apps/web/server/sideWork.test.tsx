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
  vi.restoreAllMocks();
  localStorage.clear();
});

function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-side-work-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = new Date(2026, 11, 29, 14);
  const restart = () => new LoopApi(dir, {}, () => now);
  const api = restart();
  api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "studio", title: "Studio" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "ST-1", project: "studio", title: "Approve the store listing", kind: "you", instructions: [{ text: "Press approve on the listing", minutes: 2 }] },
    { code: "NT-1", project: "trek", title: "Sketch the comet level", kind: "you" },
  ] });
  return { api, restart, dir, advance: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); } };
}

// The installed app's handler and HTTP client, with an in-process transport, on isolated host records.
function connect(h: ReturnType<typeof host>) {
  const api = h.restart();
  const handle = operatorAppHandler({ source: createLoopSource(api, { conversationsDir: join(h.dir, "conversations") }), drafts: api.drafts });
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

async function openApp(h: ReturnType<typeof host>) {
  window.history.replaceState(null, "", "/#/focus");
  const source = connect(h);
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  cleanups.push(() => { act(() => root.unmount()); node.remove(); });
  await act(async () => root.render(<SourceProvider source={source} overHttp><App /></SourceProvider>));
  const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  await settle();
  const button = (label: string) => [...node.querySelectorAll("button")].find((entry) => entry.textContent === label);
  const click = async (label: string) => {
    expect(button(label), label).toBeDefined();
    await act(async () => button(label)!.click());
    await settle();
  };
  const choose = async (label: string) => {
    const select = [...node.querySelectorAll("label")].find((entry) => entry.textContent?.startsWith("What you're turning to"))!.querySelector("select")!;
    const option = [...select.options].find((entry) => entry.textContent === label)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, option.value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const radio = async (label: string) => {
    await act(async () => [...node.querySelectorAll("label")].find((entry) => entry.textContent?.trim() === label)!.querySelector("input")!.click());
  };
  const type = async (value: string) => {
    const box = node.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const statuses = () => [...node.querySelectorAll('[role="status"]')].map((entry) => entry.textContent).join(" | ");
  const input = async (selector: string, value: string) => {
    const box = node.querySelector<HTMLInputElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  return { node, button, click, choose, radio, type, input, statuses, settle };
}

it("reserves a suggested creative block on the installed path and opens it with the host's declared vision", async () => {
  const h = host();
  const scope = { kind: "project" as const, slug: "studio" };
  h.api.drafts.setConsent("studio", "operator", "on", "cli");
  h.api.visions.declare(scope, { requestId: "studio-vision-1", text: "Make room for playful sketches.", by: { surface: "operator" } });
  const app = await openApp(h);
  await app.click("Use suggestion");
  await app.input('input[type="datetime-local"]', "2026-12-29T14:15");
  await app.click("Reserve block");
  const reserved = h.restart().protectedFocus()!;
  expect(reserved).toMatchObject({ scheduled: true, vision: "Make room for playful sketches.", period: {
    kind: "creative", project: "studio", title: "Explore ideas for Studio", vision: { scope: "project", revision: 1 },
  } });
  expect(app.node.textContent).toContain("Creative block reserved");
  expect(app.node.textContent).toContain("Approve the store listing");
  h.api.visions.revise(scope, { requestId: "studio-vision-2", baseRevision: 1, text: "Make games together.", by: { surface: "operator" } });
  h.advance(15);
  localStorage.clear();
  const reopened = await openApp(h);
  expect(reopened.node.querySelector("h1")?.textContent).toBe("Explore ideas for Studio");
  const record = reopened.node.querySelector('[aria-label="Working record"]');
  expect(record?.querySelector("p strong")?.textContent).toBe("Explore ideas for Studio");
  expect(reopened.node.textContent).toContain("Make room for playful sketches.");
  expect([...reopened.node.querySelectorAll("button")].filter((button) => button.textContent === "Keep an idea")).toHaveLength(1);
  await reopened.click("End focus");
  expect(reopened.node.querySelector("h1")?.textContent).toBe("Back from focus");
  expect(h.restart().protectedFocus()).toBeNull();
  expect(h.api.visions.view(scope).current?.text).toBe("Make games together.");
});

it("reserves a hand-written block without a vision and lets the operator correct or hold a recorded interruption", async () => {
  const h = host();
  const plan = h.api.addPlan("trek", { title: "Reviews", outcome: "Review completed" });
  const task = h.api.addTask("trek", { planId: plan.id, title: "Review the build", acceptance: ["Reviewed"] });
  h.api.setPlanStatus("trek", plan.id, "approved");
  const at = new Date(2026, 11, 29, 14);
  h.api.importBoard({ title: "Focus", projects: [{ slug: "trek", title: "Number Trek" }], steps: [
    { code: "NT-2", project: "trek", kind: "agent", title: "Review the build", consequenceAt: new Date(2026, 11, 29, 14, 30).toISOString(), waitingCost: "The review slot is lost." },
  ] });
  const card = h.api.store.updateCards((file) => raiseCard(file, {
    project: "trek", taskId: task.id, kind: "needs-you", title: "Review the build?", questionKey: "review-build",
    body: "", options: [{ id: "yes", label: "Review", consequence: "Review the build" }, { id: "no", label: "Wait", consequence: "Leave the build as it is" }], recommended: null, links: [],
  }, at).card);
  h.api.store.updateProject("trek", (project) => Object.assign(project.tasks.find(({ id }) => id === task.id)!,
    { status: "needs-you", boardCode: "NT-2", openCardId: card.id }), at);
  const app = await openApp(h);
  await app.input('input[maxlength="200"]', "Try a different way to teach fractions");
  await app.click("Reserve block");
  expect(app.node.querySelector("h1")?.textContent).toBe("Try a different way to teach fractions");
  expect(app.node.textContent).toContain("No vision was declared for this block.");
  expect(app.node.textContent).toContain("The review slot is lost.");
  await app.click("Change reason");
  await app.input('input[maxlength="200"]', "The store review moves to next month.");
  await app.click("Save reason");
  expect(h.restart().protectedFocus()?.alert?.waitingCost).toBe("The store review moves to next month.");
  expect(app.node.textContent).toContain("The store review moves to next month.");
  await app.click("Hold for this block");
  expect(h.restart().protectedFocus()).toMatchObject({ alert: null, dismissed: [card.id] });
  await app.click("Check status");
  expect(app.node.textContent).toContain("Held for this block by your choice");
  await app.click("End focus");
  expect(app.node.querySelector("main")?.textContent).toContain("Review the build?");
  expect(h.restart().listCards().find(({ id }) => id === card.id)?.answer).toBeNull();
  expect(h.restart().visions.view({ kind: "portfolio" }).current).toBeNull();
});

it("switches to another step on the installed app path, keeps the displaced step's working record and brings it back when the focus ends", async () => {
  const h = host();
  const { period } = h.api.beginFocus({ kind: "step", project: "studio", id: "ST-1", minutes: 90, title: "" });
  const returnAt = new Date(new Date(period.since).getTime() + 5 * 60_000).toISOString();
  h.api.changeOffDuty({ returnAt, exceptions: [] });
  h.advance(5);
  const app = await openApp(h);
  await app.click("Back to work");
  expect(app.node.querySelector("h1")?.textContent).toBe("Approve the store listing");
  expect(app.node.textContent).toContain("Pick up here");
  await app.click("Back on it");
  // The protected view has kept this step's working record on the device.
  const kept = JSON.parse(localStorage.getItem("arcadia.focus.record")!);
  expect(kept.focus).toEqual({ kind: "step", id: "ST-1", project: "studio" });
  expect(kept.record.nextAction.text).toBe("Instruction 1: Press approve on the listing");

  await app.click("Turn to something else");
  await app.choose("NT-1 · Sketch the comet level · Number Trek");
  // One line on what it would displace, then two choices; nothing asks why.
  expect(app.statuses()).toContain("Switching now sets aside “Approve the store listing” in Studio, protected until");
  expect(app.button("Keep it for later")).toBeDefined();
  expect(app.button("Switch now")).toBeDefined();
  const aside = [...app.node.querySelectorAll("section")].find((entry) => entry.querySelector("h2")?.textContent === "Turn to something else")!;
  expect(aside.textContent).not.toMatch(/\bwhy\b|reason|distract|are you sure/i);
  await app.radio("When this focus ends");
  await app.click("Switch now");

  expect(h.restart().protectedFocus()?.period).toMatchObject({ kind: "step", id: "NT-1", project: "trek", since: period.since });
  expect(app.node.querySelector("h1")?.textContent).toBe("Sketch the comet level");
  expect(app.node.textContent).not.toContain("Pick up here");
  expect(app.button("Turn to something else")).toBeDefined();
  expect(app.button("Off duty")).toBeDefined();
  const waiting = app.node.querySelector('[aria-label="Waiting with its return"]')!.textContent;
  expect(waiting).toContain("Approve the store listing · comes back when this focus ends · set aside for “Sketch the comet level”. Its working record is kept: next action “Instruction 1: Press approve on the listing”.");
  const parked = h.restart().board().steps.find((step) => step.code === "ST-1")!.parked;
  expect(parked?.why).toBe("Set aside for “Sketch the comet level” by your choice. Comes back when that focus ends.");

  h.advance(40);
  await app.click("End focus");
  expect(app.node.querySelector("h1")?.textContent).toBe("Back from focus");
  const back = app.node.querySelector('[aria-label="Back as you asked"]')!;
  expect(back.textContent).toContain("Approve the store listing · set aside");
  expect(back.textContent).toContain("Its working record is kept. Next action when you left: Instruction 1: Press approve on the listing");
  expect(h.restart().board().steps.find((step) => step.code === "ST-1")!.parked).toBeUndefined();

  // Pick it up after a while away: the protected view opens on its kept record.
  const real = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(real + 40 * 60_000);
  await app.click("Pick it up");
  expect(h.restart().protectedFocus()?.period).toMatchObject({ kind: "step", id: "ST-1", project: "studio" });
  expect(app.node.querySelector("h1")?.textContent).toBe("Approve the store listing");
  expect(app.node.textContent).toContain("Pick up here");
  expect(h.restart().sideWork()).toEqual({ waiting: [], back: [] });
});

it("keeps an idea for later on the installed app path, word for word, with the event that brings it back, and the focus stays", async () => {
  const h = host();
  h.api.drafts.setConsent("studio", "operator", "on", "test");
  const { period } = h.api.beginFocus({ kind: "step", project: "studio", id: "ST-1", minutes: 90, title: "" });
  const app = await openApp(h);
  await app.click("Turn to something else");
  await app.choose("An idea, in my words");
  const words = "A short video for the listing";
  await app.type(words);
  expect(app.statuses()).toContain("Switching now sets aside “Approve the store listing” in Studio");
  await app.radio("When this focus ends");
  // Switching to an idea ends the protection, so the step can't wait for that end.
  expect(app.button("Switch now")!.disabled).toBe(true);
  await app.click("Keep it for later");
  expect(app.statuses()).toContain(`Kept for later: ${words}. It comes back when this focus ends. “Approve the store listing” is still protected.`);
  expect(h.restart().protectedFocus()?.period).toMatchObject({ id: "ST-1", since: period.since });
  expect(h.restart().drafts.context("studio").design.items.find((item) => item.kind === "idea")?.text).toBe(words);
  expect(app.node.querySelector('[aria-label="Waiting with its return"]')!.textContent).toContain(`${words} · comes back when this focus ends · kept for later.`);

  await app.click("End focus");
  const back = app.node.querySelector('[aria-label="Back as you asked"]')!;
  expect(back.textContent).toContain(words);
  expect(back.textContent).toContain("It is on its project's back burner, word for word.");
  await app.click("Put it away");
  expect(h.restart().sideWork().back).toHaveLength(0);
});

it("switches to an idea for a time: the focus ends with its recap and the displaced step says when it returns", async () => {
  const h = host();
  h.api.drafts.setConsent("studio", "operator", "on", "test");
  h.api.beginFocus({ kind: "step", project: "studio", id: "ST-1", minutes: 90, title: "" });
  const app = await openApp(h);
  await app.click("Turn to something else");
  await app.choose("An idea, in my words");
  await app.type("Try the listing in Spanish");
  await app.radio("Tomorrow at 9:00");
  await app.click("Switch now");
  expect(app.node.querySelector("h1")?.textContent).toBe("Back from focus");
  expect(h.restart().protectedFocus()).toBeNull();
  const waiting = h.restart().sideWork().waiting;
  expect(waiting).toHaveLength(1);
  expect(waiting[0]).toMatchObject({ role: "displaced", work: { id: "ST-1" }, beside: "Try the listing in Spanish", returns: { kind: "at" } });
  expect(waiting[0].record).toMatchObject({ focus: { id: "ST-1" } });
  expect(h.restart().board().steps.find((step) => step.code === "ST-1")!.parked?.wake.kind).toBe("date");
});
