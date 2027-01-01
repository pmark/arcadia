import { describe, expect, it, vi } from "vitest";
import { liveVersion, servedAt, type SitePrint, workerPaths } from "./siteVersions.ts";

const prints = (all: Record<string, Record<string, string> | null>) => new Map<string, SitePrint>(Object.entries(all).map(([sha, files]) => [sha, { sha, how: "", files }]));
const live = (files: Record<string, string>) => vi.fn(async (path: string) => files[path] ?? null);

describe("which commit a site's files are", () => {
  it("tells commits with the same front page apart by a file that differs", async () => {
    const all = prints({ c: { "index.html": "1", "a.js": "3" }, b: { "index.html": "1", "a.js": "2" }, a: { "index.html": "1", "a.js": "1" } });
    const read = live({ "a.js": "2" });
    expect(await liveVersion(["c", "b", "a"], all, "1", read, 15)).toEqual({ settled: true, sha: "b" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("names the newest of commits with the same files, and builds no further than that", async () => {
    const same = { "index.html": "1", _headers: "x" };
    expect(await liveVersion(["d", "c", "b", "a"], prints({ d: { "index.html": "2" }, c: { ...same, _headers: "y" }, b: same }), "1", live({}), 15)).toEqual({ settled: true, sha: "c" });
  });

  it("asks for a commit to be built before it goes past it, as far as it may", async () => {
    expect(await liveVersion(["b", "a"], prints({ b: { "index.html": "2" } }), "1", live({}), 15)).toEqual({ settled: false, build: "a" });
    expect(await liveVersion(["b", "a"], prints({ b: { "index.html": "2" } }), "1", live({}), 1)).toEqual({ settled: true, sha: null });
  });

  it("knows a file that one commit has and the address doesn't", async () => {
    const all = prints({ b: { "index.html": "1", "new.js": "1" }, a: { "index.html": "1" } });
    expect(await liveVersion(["b", "a"], all, "1", live({}), 15)).toEqual({ settled: true, sha: "a" });
    // A host that answers an unknown address with its front page has no such file either.
    expect(await liveVersion(["b", "a"], prints({ b: { "index.html": "1", "new.js": "2" }, a: { "index.html": "1" } }), "1", async () => "1", 15)).toEqual({ settled: true, sha: "a" });
  });

  it("says none when nothing matches, passes over one that didn't build, and passes on an address that didn't answer", async () => {
    expect(await liveVersion(["b", "a"], prints({ b: null, a: { "index.html": "0" } }), "1", live({}), 15)).toEqual({ settled: true, sha: null });
    const all = prints({ b: { "index.html": "1", "a.js": "2" }, a: { "index.html": "1", "a.js": "1" } });
    await expect(liveVersion(["b", "a"], all, "1", () => Promise.reject(new Error("down")), 15)).rejects.toThrow("down");
  });

  it("names no commit whose own files aren't all there, whatever the commits around it can't say", async () => {
    // The live one didn't build; the newest matches the front page and the file that is known to differ.
    const all = prints({ h: { "index.html": "1", "a.js": "2", "b.js": "2" }, m: null, r: { "index.html": "1", "a.js": "1", "b.js": "2" } });
    expect(await liveVersion(["h", "m", "r"], all, "1", live({ "a.js": "2", "b.js": "1" }), 15)).toEqual({ settled: true, sha: null });
    // Never merged: one file is nobody's.
    expect(await liveVersion(["a"], prints({ a: { "index.html": "1", "site.css": "1" } }), "1", live({ "site.css": "9" }), 15)).toEqual({ settled: true, sha: null });
  });

  it("reads only where commits differ once a commit's every file was checked", async () => {
    const all = prints({ b: { "index.html": "1", "a.js": "2", "same.js": "1" }, a: { "index.html": "1", "a.js": "1", "same.js": "1" } });
    const read = live({ "a.js": "2", "same.js": "1" });
    expect(await liveVersion(["b", "a"], all, "1", read, 15, "b")).toEqual({ settled: true, sha: "b" });
    expect(read.mock.calls).toEqual([["a.js"]]);
  });

  it("goes by the files alone where the address says something else, or its Worker answers", async () => {
    const one = new Map<string, SitePrint>([["a", { sha: "a", how: "", files: { "index.html": "1", "hot.json": "1", "x/y.json": "1", "gone.js": "1" }, worker: ["/hot.json", "/x/*"] }]]);
    expect(await liveVersion(["a"], one, "1", async (path) => (path === "gone.js" ? undefined : "other"), 15)).toEqual({ settled: true, sha: "a" });
    expect(workerPaths('{ "assets": { "run_worker_first": ["/hot.json", "/x/*", "!/y"] } }')).toEqual(["/hot.json", "/x/*"]);
    expect(workerPaths('run_worker_first = true')).toEqual([]);
  });

  it("reads only what a visitor gets under its own address", () => {
    expect(["index.html", "play/x/index.html", "about.html", "_headers", ".well-known/a", "a b.js"].map(servedAt)).toEqual(["", "play/x/", null, null, null, "a%20b.js"]);
  });
});
