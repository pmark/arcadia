import { expect, it, vi } from "vitest";
import { watchStalls } from "./stalls.ts";

function holdTheThread(ms: number) {
  const until = performance.now() + ms;
  while (performance.now() < until) JSON.parse("[1,2,3]");
}

it("says the app was held up, and names what held it the second time", async () => {
  const log = vi.fn();
  const stop = watchStalls(log, { heldMs: 300, logEveryMs: 0 });
  try {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 600));
    await wait();
    expect(log).not.toHaveBeenCalled();
    holdTheThread(1_200);
    await vi.waitFor(() => expect(log).toHaveBeenCalled(), { timeout: 3_000 });
    expect(log.mock.calls[0][0]).toMatch(/^The app answered nothing for \d+\.\d s \(load \d+\)\.$/);
    await wait();
    holdTheThread(1_200);
    await vi.waitFor(() => expect(log.mock.calls.some(([line]) => /Mostly in .*holdTheThread \(stalls\.test\.ts\)/.test(line))).toBe(true), { timeout: 3_000 });
  } finally {
    stop();
  }
});
