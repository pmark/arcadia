import { describe, expect, it } from "vitest";
import { requestsInFlight, trackNetwork } from "./network.ts";

describe("trackNetwork", () => {
  it("counts a request until its response arrives, success or failure, and wraps once", async () => {
    let release!: () => void;
    let fail!: (e: Error) => void;
    const calls: Array<() => void> = [];
    const target = {
      fetch: ((url: string) =>
        new Promise<Response>((resolve, reject) => {
          if (url === "bad") fail = reject;
          else release = () => resolve(new Response("ok"));
          calls.push(() => {});
        })) as unknown as typeof fetch
    };
    trackNetwork(target);
    const wrapped = target.fetch;
    trackNetwork(target);
    expect(target.fetch).toBe(wrapped);

    const ok = target.fetch("good");
    const bad = target.fetch("bad").catch(() => "caught");
    expect(requestsInFlight()).toBe(2);
    release();
    await ok;
    expect(requestsInFlight()).toBe(1);
    fail(new Error("offline"));
    expect(await bad).toBe("caught");
    expect(requestsInFlight()).toBe(0);
    expect(calls).toHaveLength(2);
  });
});
