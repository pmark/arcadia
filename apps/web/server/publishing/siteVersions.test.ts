import { describe, expect, it, vi } from "vitest";
import { liveVersion, servedAt, type SitePrint } from "./siteVersions.ts";

const prints = (all: Record<string, Record<string, string> | null>) => new Map<string, SitePrint>(Object.entries(all).map(([sha, files]) => [sha, { sha, how: "", files }]));
const live = (files: Record<string, string>) => vi.fn(async (path: string) => files[path] ?? null);

describe("which commit a site's files are", () => {
  it("tells commits with the same front page apart by a file that differs", async () => {
    const all = prints({ c: { "index.html": "1", "a.js": "3" }, b: { "index.html": "1", "a.js": "2" }, a: { "index.html": "1", "a.js": "1" } });
    const read = live({ "a.js": "2" });
    expect(await liveVersion(["c", "b", "a"], all, "1", read, 15)).toEqual({ settled: true, sha: "b" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("names the oldest of commits a visitor can't tell apart", async () => {
    const same = { "index.html": "1", _headers: "x" };
    expect(await liveVersion(["d", "c", "b", "a"], prints({ d: { "index.html": "2" }, c: { ...same, _headers: "y" }, b: same, a: { "index.html": "0" } }), "1", live({}), 15)).toEqual({ settled: true, sha: "b" });
  });

  it("asks for the commit before a match, so a match is never taken too early", async () => {
    expect(await liveVersion(["b", "a"], prints({ b: { "index.html": "1" } }), "1", live({}), 15)).toEqual({ settled: false, build: "a" });
    expect(await liveVersion(["b", "a"], prints({ b: { "index.html": "1" } }), "1", live({}), 1)).toEqual({ settled: true, sha: "b" });
  });

  it("knows a file that one commit has and the address doesn't", async () => {
    const all = prints({ b: { "index.html": "1", "new.js": "1" }, a: { "index.html": "1" } });
    expect(await liveVersion(["b", "a"], all, "1", live({}), 15)).toEqual({ settled: true, sha: "a" });
  });

  it("says none when nothing matches, passes over one that didn't build, and passes on an address that didn't answer", async () => {
    expect(await liveVersion(["b", "a"], prints({ b: null, a: { "index.html": "0" } }), "1", live({}), 15)).toEqual({ settled: true, sha: null });
    const all = prints({ b: { "index.html": "1", "a.js": "2" }, a: { "index.html": "1", "a.js": "1" } });
    await expect(liveVersion(["b", "a"], all, "1", () => Promise.reject(new Error("down")), 15)).rejects.toThrow("down");
  });

  it("reads only what a visitor gets under its own address", () => {
    expect(["index.html", "play/x/index.html", "about.html", "_headers", ".well-known/a", "a b.js"].map(servedAt)).toEqual(["", "play/x/", null, null, null, "a%20b.js"]);
  });
});
