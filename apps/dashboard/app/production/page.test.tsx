// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ConsoleQueuePart } from "../../lib/production-console";
import ProductionPage from "./page";

vi.mock("next/navigation", () => ({ useSearchParams: () => null }));
vi.mock("../../components/sidebar", () => ({ Sidebar: () => null }));

it("keeps the last queue after failed reads and restores Launch on recovery", async () => {
  const firstStamp = "2026-12-17T07:00:00Z";
  const nextStamp = "2026-12-17T07:05:00Z";
  const snapshot: ConsoleQueuePart = {
    generatedAt: nextStamp, queueGeneratedAt: firstStamp, queueError: null, batch: null, batchError: null,
    queue: {
      revision: 7, orderValid: true, unpositionedCount: 0, nextActionKey: "arcadia/check",
      entries: [{
        key: "arcadia/check", position: 1, projectId: "arcadia-id", projectSlug: "arcadia", projectName: "Arcadia", planSlug: "review",
        actionId: "check", title: "Check the intake", state: "ready", attentionKind: null, pointerAuthorized: true,
        responsibility: "agent", status: "ready", reason: "Ready", dependencies: [], blocker: null, tokenImpact: null
      }]
    }
  };
  let queueResult = () => Response.json(snapshot);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string) => url.includes("part=queue") ? queueResult() : Response.json({ error: "Unavailable" }, { status: 503 }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const click = (button: HTMLButtonElement) => act(async () => { button.click(); });
  const queue = () => container.querySelector('section[aria-label="Queue"]')!;
  const orientation = () => container.querySelector('section[aria-labelledby="queue-orientation-title"]')!;
  const refresh = () => click(container.querySelector<HTMLButtonElement>('button[aria-label="Refresh everything"]')!);

  try {
    await act(async () => { root.render(<ProductionPage />); });
    await click([...queue().querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((button) => button.textContent === "Queue order")!);
    await click(orientation().querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[1]);
    expect(queue().textContent).toContain("Launch…");
    expect(orientation().querySelector("time")?.dateTime).toBe(firstStamp);

    queueResult = () => Response.json({ ...snapshot, queue: null, queueError: "Queue read failed." });
    await refresh();
    expect(queue().textContent).toContain("Queue read failed.");
    expect(queue().textContent).toContain("Check the intake");
    expect(queue().textContent).not.toContain("Launch…");
    expect(orientation().textContent).toContain("Check the intake");
    expect(orientation().querySelector("time")?.dateTime).toBe(firstStamp);

    queueResult = () => { throw new Error("Connection lost."); };
    await refresh();
    expect(queue().textContent).toContain("Connection lost.");
    expect(queue().textContent).toContain("Check the intake");
    expect(queue().textContent).not.toContain("Launch…");
    expect(orientation().querySelector("time")?.dateTime).toBe(firstStamp);

    queueResult = () => Response.json({ ...snapshot, queueGeneratedAt: nextStamp });
    await refresh();
    expect(queue().textContent).not.toContain("Queue refresh failed");
    expect(queue().textContent).toContain("Launch…");
    expect(orientation().querySelector("time")?.dateTime).toBe(nextStamp);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
