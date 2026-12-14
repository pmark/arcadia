import { describe, expect, it } from "vitest";
import { href, parse } from "./router.ts";
import { deviceName, otherSide, sideOf } from "./pairing.ts";
import type { Pair } from "../contract/session.ts";

describe("pairing on the device", () => {
  it("routes to the pairing page and to a code's link", () => {
    expect(parse("#/pair")).toEqual({ name: "pair", code: null });
    expect(parse("#/pair/0471")).toEqual({ name: "pair", code: "0471" });
    // Only four digits make a code; anything else is home.
    expect(parse("#/pair/abcd").name).toBe("board");
    expect(href({ name: "pair", code: "0471" })).toBe("#/pair/0471");
    expect(href({ name: "pair", code: null })).toBe("#/pair");
  });

  it("names the device the way the other screen shows it", () => {
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(deviceName("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)")).toBe("iPad");
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("Mac");
    expect(deviceName("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile")).toBe("Android phone");
    expect(deviceName("")).toBe("This device");
  });

  it("knows which side of a pair it is", () => {
    const pair: Pair = { id: "pair-1", stage: { device: "mac", name: "Mac" }, remote: { device: "phone", name: "iPhone" }, since: "" };
    expect(sideOf(pair, "mac")).toBe("stage");
    expect(sideOf(pair, "phone")).toBe("remote");
    expect(sideOf(pair, "tv")).toBeNull();
    expect(otherSide(pair, "phone").name).toBe("Mac");
  });
});
