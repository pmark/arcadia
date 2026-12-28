import { describe, expect, it } from "vitest";
import { partsOf, projectSizes } from "./projectSize.ts";

const files = (folder: string, count: number, name = "ts") => Array.from({ length: count }, (_, i) => `${folder}/f${i}.${name}`);

describe("the parts of a project's code", () => {
  it("counts each folder of code once, biggest first, and looks inside what only holds others", () => {
    expect(partsOf([...files("src/billing", 9), ...files("src/mail", 4), ...files("apps/site/pages", 30), ...files("apps/site/parts", 12)])).toEqual([30, 12, 9, 4]);
  });

  it("leaves out what the project didn't write, its tests and its documents", () => {
    expect(partsOf([...files("src", 5), ...files("node_modules/x", 90), ...files("ios/Pods/y", 40), ...files("tests", 20), ...files("docs", 8), ...files("src/art", 20, "png"), "src/a.test.ts", ".github/run.sh"])).toEqual([5]);
  });

  it("reads a very large folder without holding up the app", () => {
    const started = performance.now();
    expect(partsOf(files("src/big", 60_000))).toEqual([60_000]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("knows a new project from an empty one", () => {
    expect(partsOf(["README.md"])).toEqual([]);
    expect(partsOf(["index.html"])).toEqual([1]);
  });
});

describe("reading it", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("never makes a screen wait, reads again only when it is old, and keeps what it knew when git fails", async () => {
    let at = 0;
    let answer: string[] | null = files("src", 4);
    let reads = 0;
    const sizeOf = projectSizes(async () => { reads += 1; return answer; }, () => at);
    expect(sizeOf("/a")).toBeNull();
    expect(sizeOf("/a")).toBeNull();
    await settle();
    expect(sizeOf("/a")).toEqual({ parts: [4] });
    expect(reads).toBe(1);
    answer = null;
    at = 16 * 60_000;
    sizeOf("/a");
    await settle();
    expect([sizeOf("/a"), reads]).toEqual([{ parts: [4] }, 2]);
  });

  it("says nothing of a folder that isn't a checkout", async () => {
    const sizeOf = projectSizes();
    sizeOf("/no/such/checkout");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sizeOf("/no/such/checkout")).toBeNull();
  });
});
