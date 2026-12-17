import { describe, expect, it } from "vitest";
import { allLinks, checkPlaceLinks, DETECT_SOURCE_ID, detectionStatus, guessKind, hostOf, macOnly, placeLabel, withScheme, type FoundLink, type PlaceLink, type PlacesDetection } from "./places.ts";
import { checkSettingsPatch } from "./routes.ts";
import { OperatorError } from "./operator.ts";

describe("where it runs: a link's facts", () => {
  it("guesses the kind from the address", () => {
    expect(guessKind("numbertrek.com")).toBe("live");
    expect(guessKind("http://localhost:5173")).toBe("dev");
    expect(guessKind("http://[::1]:5173")).toBe("dev");
    expect(guessKind("mac.local:3000")).toBe("dev");
    expect(guessKind("https://testflight.apple.com/join/abc")).toBe("preview");
    expect(guessKind("https://staging.numbertrek.com")).toBe("preview");
    expect(guessKind("https://pr-12.numbertrek.pages.dev")).toBe("preview");
    expect(guessKind("https://github.com/pmark/arcadia")).toBe("tool");
    expect(guessKind("https://dash.cloudflare.com/abc")).toBe("tool");
    expect(guessKind("https://play.google.com/console/u/0/developers")).toBe("tool");
    expect(guessKind("https://play.google.com/store/apps/details?id=x")).toBe("live");
  });

  it("adds a scheme to a bare host: https, or http for this machine", () => {
    expect(withScheme("numbertrek.com")).toBe("https://numbertrek.com");
    expect(withScheme("localhost:5173/app")).toBe("http://localhost:5173/app");
    expect(withScheme("127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(withScheme("[::1]:5173")).toBe("http://[::1]:5173");
    expect(withScheme("http://example.com")).toBe("http://example.com");
  });

  it("shows the host, and a GitHub repo's path", () => {
    expect(hostOf("https://www.numbertrek.com/play")).toBe("numbertrek.com");
    expect(hostOf("http://localhost:5173/")).toBe("localhost:5173");
    expect(hostOf("https://github.com/pmark/arcadia/")).toBe("github.com/pmark/arcadia");
  });

  it("says where a loopback link opens", () => {
    const dev: PlaceLink = { kind: "dev", name: "Vite", url: "http://[::1]:5173/" };
    expect(macOnly(dev.url)).toBe(true);
    expect(placeLabel(dev, true)).toBe("Vite, dev server, [::1]:5173, opens only on the Mac.");
    expect(placeLabel(dev, false)).toBe("Vite, dev server, [::1]:5173, opens in a new tab.");
    expect(placeLabel({ kind: "live", name: "Site", url: "https://numbertrek.com/" }, true)).toBe("Site, live, numbertrek.com, opens in a new tab.");
  });

  it("groups by kind, found links first, and an operator link replaces a found one at the same address", () => {
    const found: FoundLink[] = [{ kind: "tool", name: "GitHub repository", url: "https://github.com/a/b", found: true }];
    const own: PlaceLink[] = [
      { kind: "tool", name: "Cloudflare", url: "https://dash.cloudflare.com/x" },
      { kind: "live", name: "Site", url: "https://numbertrek.com/" }
    ];
    expect(allLinks(own, found).map((l) => l.name)).toEqual(["Site", "GitHub repository", "Cloudflare"]);
    expect(allLinks([{ kind: "tool", name: "Repo", url: "https://github.com/a/b" }], found).map((l) => l.name)).toEqual(["Repo"]);
    expect(allLinks(undefined, undefined)).toEqual([]);
  });

  it("checks a list as the loop does", () => {
    expect(checkPlaceLinks([{ kind: "live", name: " Site ", url: "https://numbertrek.com" }])).toEqual([{ kind: "live", name: "Site", url: "https://numbertrek.com/" }]);
    expect(() => checkPlaceLinks([{ kind: "live", name: "Site", url: "data:text/html,hi" }])).toThrow(/https:\/\/ or http:\/\//);
  });

  it("lets a Settings save carry links, and refuses a bad one as invalid", () => {
    expect(checkSettingsPatch({ links: [{ kind: "dev", name: "Vite", url: "http://localhost:5173" }] })).toEqual({ links: [{ kind: "dev", name: "Vite", url: "http://localhost:5173/" }] });
    expect(() => checkSettingsPatch({ links: [{ kind: "dev", name: "Vite", url: "javascript:x" }] })).toThrow(OperatorError);
    expect(() => checkSettingsPatch({ links: "https://numbertrek.com" })).toThrow(/links must be a list/);
  });
});

describe("where it runs: Detect services in the app", () => {
  const detected: PlaceLink = {
    kind: "dev",
    name: "Web · Development",
    url: "http://127.0.0.1:4321/",
    service: "web",
    env: "development",
    detected: { at: "2026-12-16T18:00:00.000Z", verified: false, evidence: "astro config" },
    launch: { command: "pnpm --filter web dev", cwd: ".", port: 4321 }
  };

  it("keeps a detected link's service, environment, mark and launch through a save, and refuses a launch with a shell operator", () => {
    expect(checkSettingsPatch({ links: [detected] })).toEqual({ links: [detected] });
    expect(() => checkSettingsPatch({ links: [{ ...detected, launch: { command: "pnpm dev; rm -rf /", cwd: ".", port: 1 } }] })).toThrow(OperatorError);
    expect(() => checkPlaceLinks([{ ...detected, env: "qa" }])).toThrow(/environment must be one of/);
    // The detection summary is the loop's to write, never a Settings save's.
    expect(() => checkSettingsPatch({ placesDetection: { at: "x" } })).toThrow(OperatorError);
  });

  it("names an unverified link as such, on screen and to a screen reader", () => {
    expect(placeLabel(detected, false)).toBe("Web · Development, dev server, 127.0.0.1:4321, not verified, opens in a new tab.");
    expect(placeLabel({ ...detected, detected: { ...detected.detected!, verified: true } }, false)).not.toContain("not verified");
  });

  it("says where a run stands: running, waiting, stopped, or its summary", () => {
    const summary: PlacesDetection = { at: "2026-12-16T18:00:00.000Z", taskId: "t1", configured: ["web · Production", "web · Development"], kept: [], unverified: ["web · Development"], missing: ["web · Staging"], conflicts: [], previews: 2, problems: [] };
    expect(detectionStatus([], undefined)).toEqual({ state: "idle" });
    expect(detectionStatus([{ id: "t1", sourceId: DETECT_SOURCE_ID, status: "running" }], undefined).state).toBe("running");
    expect(detectionStatus([{ id: "t1", sourceId: DETECT_SOURCE_ID, status: "needs-you" }], summary)).toMatchObject({ state: "waiting", line: expect.stringContaining("Nothing was changed") });
    expect(detectionStatus([{ id: "t2", sourceId: DETECT_SOURCE_ID, status: "skipped" }], summary).state).toBe("stopped");
    expect(detectionStatus([{ id: "t1", sourceId: DETECT_SOURCE_ID, status: "done" }], summary)).toEqual({
      state: "done",
      line: "Detected: 2 configured, 1 not verified, 1 missing, 2 branch previews left out.",
      summary
    });
    // Other work in the room never reads as a detection.
    expect(detectionStatus([{ id: "t9", sourceId: null, status: "running" }], undefined)).toEqual({ state: "idle" });
  });
});
