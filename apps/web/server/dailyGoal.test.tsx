import { goalWords } from "../src/views/DailyGoal.tsx";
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
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { App } from "../src/App.tsx";
import { SourceProvider } from "../src/client/data.tsx";
import { createHttpSource } from "../src/client/http.ts";
import { href } from "../src/client/router.ts";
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
  const choose = async (label: string, value: string) => {
    const select = [...node.querySelectorAll("label")].find((entry) => entry.textContent?.startsWith(label))?.querySelector("select");
    expect(select, label).toBeDefined();
    const details = select!.closest("details");
    if (details && !details.open) details.querySelector("summary")!.click();
    await act(async () => {
      select!.value = value;
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const type = async (kind: string, value: string) => {
    const input = node.querySelector<HTMLInputElement>(`input[type="${kind}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  return { node, button, click, choose, type, source, close };
}

it("opens live Focus with recorded reasons and keeps a changed choice through a host and client restart", async () => {
  const h = host();
  h.api.registerProject({ slug: "workshop", title: "Workshop", repoPath: h.dir });
  const plan = h.api.addPlan("studio", { title: "Winter release", outcome: "Customers receive the release" });
  const review = h.api.addTask("studio", {
    planId: plan.id, title: "Check the release notes", acceptance: ["Release notes approved"],
    owner: "operator", instructions: [{ text: "Check the notes", minutes: 30 }],
  });
  h.api.addTask("studio", {
    planId: plan.id, title: "Ship the winter release", acceptance: ["Customers receive the release"], dependsOn: [review.id],
  });
  h.api.setPlanStatus("studio", plan.id, "approved");
  h.api.syncOperatorSteps();
  const code = operatorStepCode(review.id);
  const reviewStep = {
    code, project: "studio", title: "Check the release notes", kind: "you", minutes: 30,
    waitingCost: "Delay misses the customer review window.", impactAt: "2026-12-30T16:00:00Z",
  };
  const quickStep = { code: "WS-1", project: "workshop", title: "Check the footer", kind: "you", minutes: 5 };
  const projects = [{ slug: "studio", title: "Studio" }, { slug: "workshop", title: "Workshop" }];
  const setBoard = (steps: object[]) => h.api.importBoard({ title: "Focus", projects, steps });
  setBoard([reviewStep, quickStep]);
  const focus = await openFocus(h);
  const section = () => focus.node.querySelector('[aria-label="Do this next"]')!;
  const fact = (label: string) => [...section().querySelectorAll("dt")].find((dt) => dt.textContent === label)?.nextElementSibling?.textContent;
  expect(section().querySelector(".shared-top a")?.textContent).toBe(reviewStep.title);
  expect(fact("Customer harm")).toBeUndefined();
  expect(section().textContent).toContain("No record for customer harm.");
  expect(fact("Commitments")).toBe("Winter release");
  expect(fact("Cost of waiting")).toBe(reviewStep.waitingCost);
  expect(fact("When it lands")).toBe(new Date(reviewStep.impactAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }));
  expect(fact("What it unlocks")).toContain("Ship the winter release");
  expect(fact("Only you can do it")).toBe("Yes");
  const energy = () => [...section().querySelectorAll("select")].find((select) => select.labels?.[0].textContent?.startsWith("Available energy"))!;
  expect(energy().selectedOptions[0].textContent).toBe("Unknown");
  await focus.choose("Available energy", "low");
  expect(section().querySelector(".shared-top a")?.textContent).toBe(quickStep.title);
  expect(section().textContent).toContain("Low energy changes the recommendation to “Check the footer”");
  const usual = [...focus.node.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((radio) => radio.labels?.[0].textContent?.trim() === "Usual")!;
  const low = [...focus.node.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((radio) => radio.labels?.[0].textContent?.trim() === "Low")!;
  expect(low.checked).toBe(true);
  await act(async () => usual.click());
  expect(energy().value).toBe("usual");
  expect(section().querySelector(".shared-top a")?.textContent).toBe(reviewStep.title);
  await focus.choose("Time available", "60");
  expect(section().textContent).toContain("stays first");
  await focus.choose("Time available", "15");
  expect(section().textContent).toContain("The recommendation changes to “Check the footer”");
  expect(section().textContent).toContain("needs more than 15 minutes");
  await focus.choose("Available energy", "low");
  expect(section().textContent).toContain("The recommendation holds at low or usual energy.");
  expect(fact("When it lands")).toBeUndefined();
  expect(fact("Commitments")).toBeUndefined();
  expect(section().textContent).toContain("No record for customer harm, commitments, cost of waiting, when it lands");
  expect(h.restart().focusChoice()).toBeNull();
  const quickId = "step:workshop:WS-1";
  await expect(focus.source.setFocusChoice!("removed")).rejects.toThrow(/no longer available/);
  await focus.choose("Your first step", `task:studio:${review.id}`);
  await focus.click("Keep my choice first");
  expect(section().querySelector(".shared-top a")?.textContent).toBe(reviewStep.title);
  await focus.choose("Available energy", "usual");
  expect(section().querySelector(".shared-top a")?.textContent).toBe(reviewStep.title);
  expect(section().textContent).toContain("Your choice's recorded estimate exceeds this time budget.");
  await focus.choose("Your first step", quickId);
  await focus.click("Keep my choice first");
  expect(h.restart().focusChoice()).toEqual({ id: quickId, title: quickStep.title });
  const { period } = await focus.source.beginFocus!({ kind: "step", project: "workshop", id: "WS-1", minutes: 15, title: "" });
  focus.close();
  const protectedFocus = await openFocus(h);
  expect(protectedFocus.node.querySelector('[aria-label="Working record"]')).not.toBeNull();
  expect(h.restart().focusChoice()?.id).toBe(quickId);
  await protectedFocus.source.endFocus!(period.since);
  protectedFocus.close();

  setBoard([{ ...reviewStep, customerHarm: "Customers are receiving misleading release notes." }, quickStep]);
  const reopened = await openFocus(h);
  expect(reopened.node.querySelector(".shared-top a")?.textContent).toBe(quickStep.title);
  expect(reopened.node.textContent).toContain("Customers are receiving misleading release notes.");
  await reopened.choose("Time available", "5");
  expect(reopened.node.textContent).toContain("Customer harm records put “Check the release notes” ahead (Customers are receiving misleading release notes.), with “Check the footer” next (no record).");
  expect(reopened.node.querySelector(".shared-top a")?.textContent).toBe(quickStep.title);
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", cancelable: true })));
  expect(window.location.hash).toBe(href({ name: "board", step: quickStep.code }));
  reopened.close();

  setBoard([reviewStep]);
  const unavailable = await openFocus(h);
  expect(unavailable.node.textContent).toContain("is still saved. It isn't available in Focus right now.");
  expect(h.restart().focusChoice()?.id).toBe(quickId);
  await unavailable.click("Release my choice");
  expect(h.restart().focusChoice()).toBeNull();
  expect(unavailable.node.querySelector(".shared-top a")?.textContent).toBe(reviewStep.title);
  await unavailable.choose("Time available", "15");
  expect(unavailable.node.textContent).toContain("Every recorded estimate exceeds 15 minutes");
  expect(unavailable.node.querySelector(".shared-top a")).toBeNull();
  unavailable.close();

  h.api.store.updateCards((file) => raiseCard(file, {
    kind: "product-outage", project: "studio", taskId: null, title: "Live studio outage",
    questionKey: "outage", body: "The live site is returning errors.", links: [], options: [], recommended: null,
  }, new Date(2026, 11, 28, 18)));
  const outage = await openFocus(h);
  const first = (await outage.source.workPriority!())!.ranked.find((entry) => entry.title === "Live studio outage");
  expect(first?.customerHarm).toBeUndefined();
  expect(outage.node.querySelector(".shared-top a")?.textContent).toBe("Live studio outage");
  expect(outage.node.textContent).toContain("The live site is returning errors.");
});

it("uses the installed app path to accept the host's real-work suggestion in one press and hold the app after completion", async () => {
  const h = host();
  const focus = await openFocus(h);
  expect(focus.node.textContent).toContain("Suggested Check the release notes");
  await focus.click("Use this goal");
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
  expect(sameDay.button("Use this goal")).toBeUndefined();
  expect(h.restart().dailyGoal().state).toBe("skipped");
  h.tomorrow();
  await expect(sameDay.source.changeDailyGoal!({ day: "2026-12-28", action: "skip" })).rejects.toThrow(/day changed/);
  sameDay.close();

  const nextDay = await openFocus(h);
  await nextDay.type("text", "Call the studio");
  await nextDay.type("time", "19:30");
  await nextDay.click("Set goal");
  expect(nextDay.node.textContent).toContain("Stop by 19:30 (host time)");
  expect(h.restart().dailyGoal()).toEqual({ day: "2026-12-29", state: "set", title: "Call the studio", stopTime: "19:30" });
});

it("offers a stopped deploy as a goal in plain words", () => {
  expect(goalWords("Blocked: DEPLOY-D691B90DE9: Deploy: Build the directory experiment")).toBe("Put live: Build the directory experiment");
  expect(goalWords("Reply to the two new clients")).toBe("Reply to the two new clients");
});
