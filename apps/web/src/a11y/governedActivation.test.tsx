import "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GovernedActivations } from "../views/GovernedActivations.tsx";
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(async () => {
 if (root) await act(async () => { root?.unmount(); });
 root = undefined; container?.remove(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/");
});
async function mount() {
 container = document.createElement("div"); document.body.append(container); root = createRoot(container);
 await act(async () => { root?.render(<GovernedActivations />); });
}
describe("optional governed approvals on Focus", () => {
 it("never fetches live approvals while viewing fixture projects", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  window.history.replaceState(null, "", "/?source=fixtures");
  await mount(); expect(fetcher).not.toHaveBeenCalled(); expect(container.textContent).toBe("");
 });
 it.each([404, 503])("keeps Focus quiet when an older host returns %s", async (status) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status, ok: false }));
  await mount(); expect(container.textContent).toBe("");
 });
 it("keeps Focus quiet while the host is offline", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await mount(); expect(container.textContent).toBe("");
 });
});
const card = (over: Record<string, unknown> = {}) => ({ id: "plan-a", digest: "a".repeat(64), title: "Approve activation of the sample Plan", project: "sample", plan: "plan-a", revision: "abc", action: "A1", model: "m", effort: "high", actions: ["A1"], effect: "Activates the sample Plan.", does: ["one"], never: ["two"], receipt: null, ...over });
const live = (view: unknown) => vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => view });
describe("existing Plan approval card", () => {
 afterEach(() => window.localStorage.clear());
 it("says in plain words why Approve is off and keeps the record folded", async () => {
  vi.stubGlobal("fetch", live({ items: [card()], canApprove: false, unavailable: "Approve is off on this Mac." }));
  await mount();
  expect(container.textContent).toContain("Approve is off on this Mac.");
  expect(container.querySelector("details")?.open).toBe(false);
  expect(container.querySelector<HTMLButtonElement>("button.btn:not(.btn-quiet)")?.disabled).toBe(true);
 });
 it("shrinks a succeeded approval to one line that Got it clears", async () => {
  vi.stubGlobal("fetch", live({ items: [card({ receipt: { status: "succeeded", reason: "done", message: "ok", next: "Open a Project PR." } })], canApprove: true, unavailable: null }));
  await mount();
  expect(container.querySelector("article")).toBeNull();
  expect(container.textContent).toContain("Approved: Approve activation of the sample Plan. Open a Project PR.");
  const gotIt = [...container.querySelectorAll("button")].find((b) => b.textContent === "Got it");
  await act(async () => { gotIt?.click(); });
  expect(container.textContent).toBe("");
 });
 it("lets a run that stopped mid-way be approved again", async () => {
  vi.stubGlobal("fetch", live({ items: [card({ receipt: { status: "running", reason: "STARTED", message: "m", next: "Wait for the durable result.", stale: true } })], canApprove: true, unavailable: null }));
  await mount();
  expect(container.textContent).toContain("The last approval run stopped before it finished.");
  expect(container.querySelector<HTMLButtonElement>("button.btn:not(.btn-quiet)")?.disabled).toBe(false);
 });
 it("keeps a live run's Approve off", async () => {
  vi.stubGlobal("fetch", live({ items: [card({ receipt: { status: "running", reason: "STARTED", message: "m", next: "Wait." } })], canApprove: true, unavailable: null }));
  await mount();
  expect(container.querySelector<HTMLButtonElement>("button.btn:not(.btn-quiet)")?.disabled).toBe(true);
 });
 it("names a card file that can't be shown instead of dropping it", async () => {
  vi.stubGlobal("fetch", live({ items: [], problems: [{ id: "plan-x", message: "Existing receipt belongs to different descriptor bytes" }], canApprove: true, unavailable: null }));
  await mount();
  expect(container.textContent).toContain("A Plan approval (plan-x) can't be shown: Existing receipt belongs to different descriptor bytes");
 });
 it("can be set aside, and comes back when its descriptor changes", async () => {
  vi.stubGlobal("fetch", live({ items: [card()], canApprove: true, unavailable: null }));
  await mount();
  const notNow = [...container.querySelectorAll("button")].find((b) => b.textContent === "Not now");
  await act(async () => { notNow?.click(); });
  expect(container.querySelector("section")).toBeNull();
  expect(container.textContent).toContain("1 Plan approval set aside.");
  await act(async () => { root?.unmount(); }); root = undefined; container.remove();
  vi.stubGlobal("fetch", live({ items: [card({ digest: "b".repeat(64) })], canApprove: true, unavailable: null }));
  await mount(); expect(container.querySelector("section")).not.toBeNull();
 });
});
describe("existing Plan approval card, review fixes", () => {
 afterEach(() => window.localStorage.clear());
 const press = async (label: string) => {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  await act(async () => { button?.click(); });
 };
 it("restores every set-aside card with one Show", async () => {
  vi.stubGlobal("fetch", live({ items: [card(), card({ id: "plan-b", digest: "b".repeat(64), title: "Second" })], canApprove: true, unavailable: null }));
  await mount();
  await press("Not now"); await press("Not now");
  expect(container.textContent).toContain("2 Plan approvals set aside.");
  await press("Show");
  expect(container.querySelectorAll("article")).toHaveLength(2);
  expect(JSON.parse(window.localStorage.getItem("arcadia.activations.aside") ?? "[]")).toEqual([]);
 });
 it("drops an approved card even when the list can't be read again", async () => {
  const succeeded = card({ receipt: { status: "succeeded", reason: "done", message: "ok", next: "" } });
  const fetcher = vi.fn()
   .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ items: [card()], canApprove: true, unavailable: null }) })
   .mockResolvedValueOnce({ status: 200, ok: true, json: async () => succeeded })
   .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  await mount();
  await press("Approve existing Plan for local review");
  expect(container.querySelector("article")).toBeNull();
  expect(container.textContent).toContain("Approval recorded, but the list couldn't be read again.");
  expect(container.textContent).toContain("Approved: Approve activation of the sample Plan.");
 });
});
