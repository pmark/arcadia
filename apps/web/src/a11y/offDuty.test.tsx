import "./dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LoopApi } from "../../../../src/loop/api.js";
import { raiseCard } from "../../../../src/loop/cards.js";
import { createLoopSource } from "../../server/loopSource.ts";
import { ROUTES } from "../contract/routes.ts";
import { PR_FLOW_OFF } from "../contract/prFlow.ts";

vi.mock("../client/prFlow.ts", async (real) => ({ ...(await real<object>()), usePrFlow: () => ({ view: PR_FLOW_OFF, read: "ready", act: vi.fn() }) }));
vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(), unlockedPlayer: vi.fn() }));
const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

it("starts in one press from the live closing summary and shows one catch-up after a reload", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-off-duty-view-"));
  const host = document.createElement("div");
  document.body.append(host);
  let root: Root | undefined;
  const now = new Date(2030, 11, 28, 18);
  const morning = new Date(2030, 11, 29, 7);
  vi.useFakeTimers();
  vi.setSystemTime(now);
  history.replaceState(null, "", "?world=0#/focus");
  try {
    const api = new LoopApi(dir, {}, () => new Date());
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: dir, settings: {} });
    api.store.updateCards((file) => raiseCard(file, {
      project: "arcadia", taskId: null, kind: "needs-you", questionKey: "check", title: "Review the release notes",
      body: "The release waits for your approval.", recommended: null,
      options: [{ id: "yes", label: "Yes", consequence: "Approve" }, { id: "no", label: "No", consequence: "Wait" }]
    }, now));
    const loop = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
    const query = new URLSearchParams();
    expect(() => ROUTES.changeOffDuty.call(loop, {}, query, { returnAt: morning.toISOString(), exceptions: ["ordinary"] })).toThrow(/exceptions/);
    const save = vi.fn((change: Parameters<NonNullable<typeof loop.changeOffDuty>>[0]) => loop.changeOffDuty!(change));
    const source = {
      ...createFixtureSource({ latencyMs: 0 }),
      offDuty: () => ROUTES.offDuty.call(loop),
      changeOffDuty: (change: Parameters<NonNullable<typeof loop.changeOffDuty>>[0]) =>
        ROUTES.changeOffDuty.call({ ...loop, changeOffDuty: save }, {}, query, change)
    };
    const draw = async () => {
      root = createRoot(host);
      await act(async () => root!.render(<SourceProvider source={source}><App /></SourceProvider>));
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    };
    const press = (name: string) => act(async () => {
      const button = [...host.querySelectorAll("button")].find((element) => element.textContent?.trim() === name);
      expect(button, name).toBeDefined();
      button!.click();
      await vi.advanceTimersByTimeAsync(100);
    });
    await draw();
    await press("Off duty");
    expect(host.textContent).toContain("The release waits for your approval.");
    expect(host.textContent).toContain("Running workers can continue while the Mac is awake.");
    expect(host.textContent).toContain("Arcadia can't check products or send exceptions from this Mac while it sleeps.");
    expect(host.textContent).toContain("Exceptions can't reach you right now.");
    expect(host.textContent).toContain("Arcadia's watch isn't running, and no earlier run is recorded.");
    expect(host.textContent).toContain("No notification channel can take a ping.");
    expect(host.querySelector("input[type=datetime-local]")).toBeTruthy();
    expect([...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map(({ checked }) => checked)).toEqual([false, false]);
    await press("Go off duty");
    expect(save).toHaveBeenCalledExactlyOnceWith({ returnAt: morning.toISOString(), exceptions: [] });
    expect(host.querySelector("h1")?.textContent).toBe("You're off duty");
    expect(host.querySelector(".chrome")).toBeNull();

    await act(async () => root?.unmount());
    vi.setSystemTime(morning);
    await draw();
    expect(host.querySelector("h1")?.textContent).toBe("While you were off duty");
    expect([...host.querySelectorAll("h2")].map((element) => element.textContent)).toEqual([
      "Needs you now", "Finished", "Exception pings", "Expired requests", "Gaps in coverage"
    ]);
    expect(host.textContent).toContain("worker watch unverified");
    await press("Back to work");
    expect(host.textContent).not.toContain("While you were off duty");
    expect(api.offDuty().period).toBeNull();
  } finally {
    await act(async () => root?.unmount());
    host.remove();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, "", "/");
    rmSync(dir, { recursive: true, force: true });
  }
});
