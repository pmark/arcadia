/** A moment's wait says nothing; a long one does, and it stops saying it at once (client/useLong.ts). */
import "../a11y/dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useLong } from "./useLong.ts";

it("speaks up only once the wait is long, and stops with it", async () => {
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const Wait = ({ on }: { on: boolean }) => <>{useLong(on, 1000) ? "long" : "quiet"}</>;
  const draw = (on: boolean) => act(async () => root.render(<Wait on={on} />));
  const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  try {
    await draw(true);
    await pass(900);
    expect(el.textContent).toBe("quiet");
    await pass(100);
    expect(el.textContent).toBe("long");
    await draw(false);
    expect(el.textContent).toBe("quiet");
    await draw(true);
    expect(el.textContent).toBe("quiet");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
