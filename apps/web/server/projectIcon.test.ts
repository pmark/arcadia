/**
 * A Project's own app icon (projectIcon.ts): found read-only in its checkout,
 * served only as an image file from inside it, size-capped, and chosen or
 * reset from Settings. Covers a Project with an icon, one with none and one
 * whose icon file is broken, through the real LoopApi, LoopSource and HTTP
 * handler.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { createOperatorHandler } from "./handler.ts";
import { createLoopSource } from "./loopSource.ts";
import { findProjectIcon, ICON_MAX_BYTES, iconCandidates, readProjectIcon } from "./projectIcon.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (bytes: number) => Buffer.concat([PNG, Buffer.alloc(bytes)]);
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function put(root: string, rel: string, body: string | Buffer) {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), body);
}

/** Three checkouts: an app with an icon set and a favicon, one with none, one whose only icon is broken. */
function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-icons-"));
  dirs.push(dir);
  const trek = join(dir, "trek");
  put(trek, "ios/App/App/Assets.xcassets/AppIcon.appiconset/mac-16@1x.png", png(10));
  put(trek, "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", png(4000));
  // Over the cap, so the set's biggest that fits is taken instead.
  put(trek, "ios/App/App/Assets.xcassets/AppIcon.appiconset/huge.png", png(ICON_MAX_BYTES + 1));
  put(trek, "public/favicon.svg", SVG);
  put(trek, "README.md", "# Trek");
  const plain = join(dir, "plain");
  put(plain, "README.md", "# Plain");
  const broken = join(dir, "broken");
  put(broken, "public/apple-touch-icon.png", "not a png at all");
  put(broken, "public/logo.svg", "<html>not an svg</html>");
  // Outside every checkout: never served, whatever points at it.
  put(dir, "secret.png", png(20));
  symlinkSync(join(dir, "secret.png"), join(plain, "icon.png"));
  mkdirSync(join(plain, "public"));
  symlinkSync(join(dir, "secret.png"), join(plain, "public", "favicon.png"));
  const state = join(dir, "state");
  const now = new Date("2026-12-24T12:00:00Z");
  const api = new LoopApi(state, {}, () => now);
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: trek });
  api.registerProject({ slug: "plain", title: "Plain", repoPath: plain });
  api.registerProject({ slug: "broken", title: "Broken", repoPath: broken });
  const source = createLoopSource(api, { conversationsDir: join(state, "conversations"), now: () => now, visitsFile: join(state, "visits.json") });
  return { dir, trek, plain, broken, api, source };
}

describe("finding a Project's own icon, read-only", () => {
  it("takes a native app's own icon first: the biggest in its AppIcon set under the cap, then the web icons", () => {
    const h = host();
    expect(iconCandidates(h.trek).map((f) => f.path)).toEqual(["ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", "public/favicon.svg"]);
    expect(findProjectIcon(h.trek)).toMatchObject({ path: "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", type: "image/png" });
    expect(findProjectIcon(h.trek, "public/favicon.svg")).toMatchObject({ type: "image/svg+xml" });
    expect(findProjectIcon(h.trek, "none")).toBeNull();
  });

  it("finds none where there is none, and never follows a link out of the folder", () => {
    const h = host();
    expect(iconCandidates(h.plain)).toEqual([]);
    expect(findProjectIcon(h.plain)).toBeNull();
    expect(findProjectIcon(h.plain, "icon.png")).toBeNull();
    expect(readProjectIcon(h.plain, null, "public/favicon.png")).toBeNull();
  });

  it("a file that isn't the image its name says is no icon", () => {
    const h = host();
    expect(iconCandidates(h.broken)).toEqual([]);
    expect(findProjectIcon(h.broken, "public/apple-touch-icon.png")).toBeNull();
    expect(findProjectIcon(h.broken, "public/logo.svg")).toBeNull();
  });

  it("takes an SVG whose <svg> comes after a long prolog, comment or metadata block", () => {
    const h = host();
    const long = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${"made by a drawing app; ".repeat(200)} -->\n<!DOCTYPE svg>\n${SVG}`;
    expect(long.indexOf("<svg")).toBeGreaterThan(4096);
    put(h.plain, "public/icon.svg", long);
    expect(iconCandidates(h.plain, { fresh: true }).map((f) => f.path)).toEqual(["public/icon.svg"]);
    expect(findProjectIcon(h.plain, "public/icon.svg")).toMatchObject({ type: "image/svg+xml" });
    expect(readProjectIcon(h.plain, null, "public/icon.svg")?.bytes.toString()).toBe(long);
    // A long file that never holds an <svg> is still no icon.
    put(h.broken, "public/long.svg", `<html>${" ".repeat(8000)}</html>`);
    expect(findProjectIcon(h.broken, "public/long.svg")).toBeNull();
  });

  it("reads only image files inside the folder, at most the cap", () => {
    const h = host();
    for (const bad of ["../secret.png", "/etc/hosts", "README.md", "ios/App/App/Assets.xcassets/AppIcon.appiconset/huge.png", "public/../../secret.png", "missing.png"])
      expect(readProjectIcon(h.trek, null, bad), bad).toBeNull();
    const ok = readProjectIcon(h.trek, null, "public/favicon.svg");
    expect(ok?.type).toBe("image/svg+xml");
    expect(ok?.bytes.toString()).toBe(SVG);
  });

  it("never writes to the checkout", () => {
    const h = host();
    const before = readFileSync(join(h.trek, "README.md"), "utf8");
    iconCandidates(h.trek);
    readProjectIcon(h.trek);
    expect(readFileSync(join(h.trek, "README.md"), "utf8")).toBe(before);
  });
});

describe("the rooms and Settings", () => {
  it("the portfolio and the Project page carry an icon address only for the Project that has one", async () => {
    const h = host();
    const portfolio = await h.source.portfolio();
    const icon = (slug: string) => portfolio.projects.find((p) => p.slug === slug)?.icon;
    expect(icon("trek")).toMatch(new RegExp(`^${OPERATOR_API_PREFIX}/projects/trek/icon\\?v=[0-9a-f]{12}$`));
    expect(icon("plain")).toBeNull();
    expect(icon("broken")).toBeNull();
    expect((await h.source.project("trek")).icon).toBe(icon("trek"));
    expect((await h.source.project("plain")).icon).toBeNull();
  });

  it("Settings lists what was found, picks another, resets to automatic, or turns it off", async () => {
    const h = host();
    const icons = await h.source.projectIcons!("trek");
    expect(icons.choice).toBe("auto");
    expect(icons.found.map((f) => f.path)).toEqual(["ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", "public/favicon.svg"]);
    expect(icons.found[1].url).toContain("path=public%2Ffavicon.svg");

    const call = (body: unknown) => Promise.resolve().then(() => ROUTES.updateSettings.call(h.source, { slug: "trek" }, new URLSearchParams(), body));
    await call({ icon: "public/favicon.svg" });
    expect((await h.source.projectIcons!("trek")).current?.path).toBe("public/favicon.svg");
    await call({ icon: "none" });
    expect((await h.source.portfolio()).projects.find((p) => p.slug === "trek")?.icon).toBeNull();
    await call({ icon: "auto" });
    expect((await h.source.projectIcons!("trek")).current?.path).toBe("ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png");

    // Only an image file inside the folder is kept; nothing changes on a refusal.
    await expect(call({ icon: "../secret.png" })).rejects.toThrow(/inside the project's folder/);
    await expect(call({ icon: "README.md" })).rejects.toThrow(/\.png/);
    await expect(call({ icon: "ios/App/App/Assets.xcassets/AppIcon.appiconset/huge.png" })).rejects.toThrow(/256 KB/);
    await expect(Promise.resolve().then(() => ROUTES.updateSettings.call(h.source, { slug: "plain" }, new URLSearchParams(), { icon: "icon.png" }))).rejects.toThrow(/isn't an image inside/);
    expect(h.api.getProject("trek").settings.icon).toBe("auto");
  });
});

describe("over HTTP", () => {
  it("serves the icon with the picture guards, and nothing for a Project with none or a path outside", async () => {
    const h = host();
    const handle = createOperatorHandler(h.source);
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const url = (await h.source.portfolio()).projects.find((p) => p.slug === "trek")!.icon!;
      const res = await fetch(`${base}${url}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(res.headers.get("content-security-policy")).toContain("sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 8)).toEqual(PNG);

      const svg = await fetch(`${base}${OPERATOR_API_PREFIX}/projects/trek/icon?path=public%2Ffavicon.svg`);
      expect(svg.headers.get("content-type")).toBe("image/svg+xml");
      for (const bad of ["/projects/plain/icon", "/projects/broken/icon", "/projects/trek/icon?path=..%2Fsecret.png", "/projects/trek/icon?path=README.md", "/projects/plain/icon?path=public%2Ffavicon.png", "/projects/nobody/icon"])
        expect((await fetch(`${base}${OPERATOR_API_PREFIX}${bad}`)).status, bad).toBe(404);
    } finally {
      server.close();
    }
  });
});
