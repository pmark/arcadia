import { describe, expect, it } from "vitest";
import { requestsInFlight, trackNetwork } from "./network.ts";

describe("trackNetwork", () => {
  it("counts a request until its response arrives, success or failure, and wraps once", async () => {
    let release!: () => void;
    let fail!: (e: Error) => void;
    const target = {
      fetch: ((url: string) =>
        new Promise<Response>((resolve, reject) => {
          if (url === "bad") fail = reject;
          else release = () => resolve(new Response("ok"));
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
  });
});

describe("hostReachable", () => {
  it("turns false when a request can't reach anything, and true at the next answer", async () => {
    const { hostReachable } = await import("./network.ts");
    let ok = false;
    const target = {
      fetch: (() => (ok ? Promise.resolve(new Response("ok")) : Promise.reject(new TypeError("Failed to fetch")))) as unknown as typeof fetch
    };
    trackNetwork(target);
    await target.fetch("x").catch(() => undefined);
    expect(hostReachable()).toBe(false);
    ok = true;
    await target.fetch("x");
    expect(hostReachable()).toBe(true);
  });
});
