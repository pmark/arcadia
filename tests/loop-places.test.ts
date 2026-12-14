/**
 * Where it runs (docs/design/library/where-it-runs.md): a project's links,
 * checked by updateSettings and quoted in every worker's brief.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { checkPlaceLinks, isLoopbackHost, placesBrief } from "../src/loop/places.js";
import { LINKS_MAX, type PlaceLink } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-places-")));
  temporary.push(dir);
  return dir;
}
function setup() {
  const root = tempDir();
  const repo = path.join(root, "numbertrek");
  mkdirSync(repo);
  const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-14T12:00:00Z"));
  api.registerProject({ slug: "numbertrek", title: "Number Trek", repoPath: repo });
  return { api };
}

const site: PlaceLink = { kind: "live", name: "Number Trek site", url: "https://numbertrek.com" };

describe("a project's links in its settings", () => {
  it("keeps them tidied: names on one line, addresses as URL writes them", () => {
    const { api } = setup();
    const saved = api.updateSettings("numbertrek", { links: [{ ...site, name: "  Number   Trek site " }, { kind: "dev", name: "Vite", url: "http://localhost:5173" }] }).links;
    expect(saved).toEqual([
      { kind: "live", name: "Number Trek site", url: "https://numbertrek.com/" },
      { kind: "dev", name: "Vite", url: "http://localhost:5173/" }
    ]);
    expect(api.getProject("numbertrek").settings.links).toEqual(saved);
    expect(api.updateSettings("numbertrek", { links: [] }).links).toEqual([]);
  });

  it("refuses what isn't a web link, a link with a password, a kind it doesn't know, a repeat or too many", () => {
    const { api } = setup();
    expect(() => api.updateSettings("numbertrek", { links: [{ ...site, url: "javascript:alert(1)" }] })).toThrow(/https:\/\/ or http:\/\//);
    expect(() => api.updateSettings("numbertrek", { links: [{ ...site, url: "numbertrek.com" }] })).toThrow(/isn't a web address/);
    expect(() => api.updateSettings("numbertrek", { links: [{ ...site, url: "https://me:pw@numbertrek.com" }] })).toThrow(/user name or password/);
    expect(() => api.updateSettings("numbertrek", { links: [{ ...site, kind: "prod" as PlaceLink["kind"] }] })).toThrow(/kind must be one of/);
    expect(() => api.updateSettings("numbertrek", { links: [{ ...site, name: " " }] })).toThrow(/needs a name/);
    expect(() => api.updateSettings("numbertrek", { links: [site, { ...site, url: "https://numbertrek.com/" }] })).toThrow(/listed twice/);
    const many = Array.from({ length: LINKS_MAX + 1 }, (_, i) => ({ ...site, url: `https://numbertrek.com/${i}` }));
    expect(() => api.updateSettings("numbertrek", { links: many })).toThrow(/at most 30 links/);
    expect(api.getProject("numbertrek").settings.links).toBeUndefined();
  });

  it("knows loopback hosts, IPv6 included", () => {
    for (const host of ["localhost", "app.localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]) expect(isLoopbackHost(host)).toBe(true);
    for (const host of ["numbertrek.com", "192.168.1.5", "arcadia-1.example.ts.net"]) expect(isLoopbackHost(host)).toBe(false);
    expect(checkPlaceLinks([{ kind: "dev", name: "v6", url: "http://[::1]:5173" }])[0].url).toBe("http://[::1]:5173/");
  });
});

describe("links in the worker brief", () => {
  it("lists them under their own heading only when set, and marks the Mac-only ones", () => {
    const { api } = setup();
    const plan = api.addPlan("numbertrek", { title: "Launch", outcome: "The game is live." });
    api.addQuickTask("numbertrek", "Check the landing page");
    const project = () => api.getProject("numbertrek");
    const brief = () => buildPersonaBrief({ project: project(), plan, task: { ...project().tasks[0], planId: plan.id }, attemptId: "att_1", memoryIndex: null, skills: [] });
    expect(brief()).not.toContain("Where this project runs");
    api.updateSettings("numbertrek", { links: [site, { kind: "dev", name: "Vite", url: "http://localhost:5173" }] });
    expect(brief()).toContain(
      "## Where this project runs, as the operator listed it\nAddresses to check your work against. Listing one doesn't allow deploying to it.\n- Live: Number Trek site <https://numbertrek.com/>\n- Dev server: Vite <http://localhost:5173/> (on the operator's Mac)\n"
    );
    expect(placesBrief([])).toEqual([]);
  });
});
