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
