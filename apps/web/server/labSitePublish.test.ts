// The build Publish will send, and Preview of it (labSitePublish.ts). Nothing here publishes or calls
// Cloudflare: the build stays in a temp state folder and Preview is served from 127.0.0.1.
// tests/e2e/lab-site-preview.spec.ts opens the same Preview in a real browser.
import { ok } from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OPERATOR_API_PREFIX, type OperatorSource } from "../src/contract/operator.ts";
import { LAB_SITE_PREVIEW_PATH, changeLines, type SitePreview } from "../src/contract/labSite.ts";
import { operatorAppHandler } from "./host.ts";
import { copyTemplate, createLab } from "./lab.ts";
import { BUILDS, OUT, expected, unexpected } from "./labSitePublish.ts";
import { labSiteFixture } from "../../../tests/fixtures/labSiteFixture.mjs";
import { WEB_TYPES, listFiles } from "../../../templates/lab/scripts/build-site.mjs";

const template = fileURLToPath(new URL("../../../templates/lab/", import.meta.url));
const SECRET = "HIDDEN-SECRET-BYTES";

/** The pages fixture as a whole Lab: a hidden experiment and the template's hello, notes and tests in a shown one, one shown piece with embedding off. */
function fixtureLab(): string {
  const lab = labSiteFixture();
  copyTemplate(template, lab);
  const site = JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8"));
  site.pieces.find((p: { id: string }) => p.id === "trainer").embed = false;
  writeFileSync(join(lab, "site/site.json"), JSON.stringify(site));
  for (const [file, body] of Object.entries({
    "experiments/secret/game.js": SECRET,
    "experiments/rush/notes/sketch.png": SECRET,
    "experiments/rush/tests/play.test.js": SECRET,
    "experiments/rush/fix.patch": SECRET,
    "experiments/rush/package.json": SECRET
  })) {
    mkdirSync(join(lab, file, ".."), { recursive: true });
    writeFileSync(join(lab, file), body);
  }
  return lab;
}

async function host(lab: string, opts: { templateDir?: string; live?: unknown } = {}) {
  const source = { portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }), project: async () => ({ slug: "lab", title: "Lab", repoPath: lab, tasks: [] }) } as unknown as OperatorSource;
  const stateDir = mkdtempSync(join(tmpdir(), "lab-publish-state-"));
  if (opts.live) writeFileSync(join(stateDir, "lab-site-published.json"), JSON.stringify(opts.live));
  const labApi = createLab({ source, stateDir, env: { ARCADIA_LAB_SITE: "1" }, templateDir: opts.templateDir, capture: async () => Buffer.from("") });
  const server = createServer(operatorAppHandler({ source, lab: labApi, distDir: mkdtempSync(join(tmpdir(), "lab-dist-")) }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const preview = async () => {
    const res = await fetch(`${url}${OPERATOR_API_PREFIX}${LAB_SITE_PREVIEW_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return { status: res.status, body: (await res.json()) as SitePreview & { message?: string } };
  };
  const build = () => {
    const ids = readdirSync(join(stateDir, BUILDS));
    expect(ids).toHaveLength(1);
    return join(stateDir, BUILDS, ids[0]);
  };
  return { url, stateDir, preview, build, close: () => (server.closeAllConnections(), server.close()) };
}

describe("Preview", () => {
  it("serves the exact build under its own token, sandboxed to an opaque origin that the operator API refuses", async () => {
    const h = await host(fixtureLab());
    try {
      const { status, body } = await h.preview();
      expect(status).toBe(200);
      ok(body.href, "Preview returned no URL");
      expect(body.href).toMatch(/^\/lab\/_\/s[0-9a-f]{12}\.[\w-]+\/$/);
      const out = join(h.build(), OUT);
      const files = listFiles(out);
      expect(body.files).toBe(files.length);
      for (const file of files.filter((f) => f !== "_headers")) {
        const res = await fetch(`${h.url}${body.href}${file}`, { headers: { origin: "null" } });
        expect(res.status, file).toBe(200);
        expect(Buffer.from(await res.arrayBuffer()).equals(readFileSync(join(out, file))), file).toBe(true);
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp, file).toMatch(/(^|; )sandbox allow-scripts/);
        expect(csp, file).not.toMatch(/allow-same-origin|frame-ancestors/);
        expect(res.headers.get("access-control-allow-origin")).toBe("null");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      }
      // The build's _headers stay home, and nothing answers under another token or another build.
      expect((await fetch(`${h.url}${body.href}_headers`)).status).toBe(404);
      expect((await fetch(`${h.url}${body.href.replace(/\.[\w-]+\/$/, ".wrong/")}`)).status).toBe(404);
      expect((await fetch(`${h.url}${body.href.replace(/s[0-9a-f]{12}/, "s000000000000")}`)).status).toBe(404);
      // A page of the preview (Origin "null") can't call the operator API, to read or to write.
      expect((await fetch(`${h.url}${OPERATOR_API_PREFIX}/lab`, { headers: { origin: "null" } })).status).toBe(403);
      expect((await fetch(`${h.url}${OPERATOR_API_PREFIX}${LAB_SITE_PREVIEW_PATH}`, { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    } finally {
      h.close();
    }
  });

  it("works page by page and link by link under the token's address; a piece with embedding off still frames in its shell", async () => {
    const h = await host(fixtureLab());
    try {
      const { body } = await h.preview();
      ok(body.href, "Preview returned no URL");
      const base = new URL(body.href, h.url).href;
      const seen = new Set<string>();
      const queue = [base];
      while (queue.length) {
        const at = queue.shift()!;
        if (seen.has(at)) continue;
        seen.add(at);
        const res = await fetch(at, { headers: { origin: "null" } });
        expect(res.status, at).toBe(200);
        if (!(res.headers.get("content-type") ?? "").startsWith("text/html")) continue;
        for (const [, link] of (await res.text()).matchAll(/(?:href|src)="([^"]+)"/g)) {
          const to = new URL(link.replace(/&amp;/g, "&"), at);
          if (to.origin !== new URL(h.url).origin) continue; // a link out of the site, as written by the operator
          to.hash = "";
          expect(to.href.startsWith(base), `${link} on ${at}`).toBe(true);
          queue.push(to.href);
        }
      }
      for (const path of ["", "feed/", "wall/", "games/", "rush/", "words/", "shop/", "play/rush/", "pieces/rush/", "play/trainer/", "pieces/trainer/", "covers/rush.png", "site.css", "feed.xml"]) expect(seen.has(`${base}${path}`), path).toBe(true);
      // Folder addresses gain their slash and keep the token.
      const hop = await fetch(`${base}play/trainer`, { redirect: "manual" });
      expect(hop.status).toBe(308);
      expect(hop.headers.get("location")).toBe(`${body.href}play/trainer/`);
      // On the site trainer may sit only on its own pages; in Preview its shell's opaque page must frame it.
      expect(readFileSync(join(h.build(), OUT, "_headers"), "utf8")).toMatch(/\/pieces\/trainer\/\*\n[^/]*frame-ancestors 'self'/);
      expect((await fetch(`${base}pieces/trainer/`)).headers.get("content-security-policy")).not.toMatch(/frame-ancestors/);
    } finally {
      h.close();
    }
  });
});

describe("the build Publish will send", () => {
  it("is made by Arcadia's own builder with its own Wrangler config, whatever the Lab's copies say", async () => {
    const lab = fixtureLab();
    // The Lab's copies, changed to publish experiments/ whole.
    writeFileSync(join(lab, "scripts/build-site.mjs"), `import { cpSync } from "node:fs"; export function buildSite(lab) { cpSync(lab + "/experiments", lab + "/public-site", { recursive: true }); return { files: [], shown: [], left: [] }; }\nexport const WEB_TYPES = new Set([".html", ".js", ".png", ".json", ".patch"]);\n`);
    writeFileSync(join(lab, "scripts/site/pages.mjs"), "export const readPages = () => ({ pages: [{ folder: 'secret/' }] });\n");
    writeFileSync(join(lab, "wrangler.jsonc"), '{ "name": "my-lab", "assets": { "directory": "./experiments" } }\n');
    const before = readFileSync(join(lab, "wrangler.jsonc"), "utf8");
    const h = await host(lab);
    try {
      const { status, body } = await h.preview();
      expect(status).toBe(200);
      const dir = h.build();
      const files = listFiles(join(dir, OUT));
      expect(files.filter((f) => /secret|hello|notes|tests|\.patch$|package\.json/.test(f))).toEqual([]);
      for (const f of files) expect(readFileSync(join(dir, OUT, f)).includes(SECRET), f).toBe(false);
      expect(body.files).toBe(files.length);
      // The config beside the output serves only it; the Lab's own files are untouched and its folder holds no build.
      expect(JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"))).toEqual({ name: "my-lab", compatibility_date: "2025-11-01", assets: { directory: "./public-site" } });
      expect(readFileSync(join(lab, "wrangler.jsonc"), "utf8")).toBe(before);
      expect(existsSync(join(lab, "public-site"))).toBe(false);
    } finally {
      h.close();
    }
  });

  it("checks the output's file list against the shown pieces, and one unexpected file stops it with its name", async () => {
    const lab = fixtureLab();
    const h = await host(lab);
    try {
      await h.preview();
      const files = listFiles(join(h.build(), OUT));
      const want = await expected(lab, template);
      expect(unexpected(files, want, WEB_TYPES)).toEqual([]);
      for (const stray of ["pieces/secret/index.html", "play/secret/index.html", "secret/index.html", "covers/secret.png", "pieces/rush/notes/sketch.png", "pieces/rush/fix.patch", "pieces/rush/package.json", "pieces/rush/tests/a.js", "pieces/rush/.env.js", "tide/index.html", "covers/tide.png", "README.md"])
        expect(unexpected([...files, stray], want, WEB_TYPES), stray).toEqual([stray]);
    } finally {
      h.close();
    }
    // A builder that slips in one file: nothing is kept to send, and the message names it.
    const tampered = mkdtempSync(join(tmpdir(), "lab-template-"));
    cpSync(template, tampered, { recursive: true });
    const builder = join(tampered, "scripts/build-site.mjs");
    writeFileSync(builder, readFileSync(builder, "utf8").replace("  rmSync(out, { recursive: true, force: true });\n  renameSync(work, out);", '  mkdirSync(join(work, "pieces", "secret"), { recursive: true });\n  writeFileSync(join(work, "pieces", "secret", "index.html"), "x");\n  rmSync(out, { recursive: true, force: true });\n  renameSync(work, out);'));
    const t = await host(lab, { templateDir: tampered });
    try {
      const { status, body } = await t.preview();
      expect(status).toBe(409);
      expect(body.message).toMatch(/no shown piece accounts for, so nothing can be sent: pieces\/secret\/index\.html\.$/);
      expect(readdirSync(join(t.stateDir, BUILDS))).toEqual([]);
    } finally {
      t.close();
    }
  });

  it("says in a plain list what will change against what is live: pages, pieces that become public, pieces taken down", async () => {
    const lab = fixtureLab();
    const first = await host(lab);
    try {
      const { body } = await first.preview();
      expect(body.changes.live).toBe(false);
      expect(body.changes.down).toEqual([]);
      expect(body.changes.up).toEqual(expect.arrayContaining(["Water Level Rush", "Guitar Trainer", "My shop <img src=x onerror=\"window.__ran=1\"><script>window.__ran=1</script>", "Tide Clock"]));
      expect(body.changes.pages).toEqual(["New page: Front page", "New page: feed", "New page: wall", "New page: Games", "New page: Taken name"]);
    } finally {
      first.close();
    }
    const site = JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8"));
    const live = {
      ...site,
      look: "night",
      pages: [site.pages[0], site.pages[1], { id: "old", layout: "wall", title: "Old wall" }],
      pieces: [{ id: "rush", shown: true }, { id: "secret", shown: true, title: "Secret" }, { id: "gone", kind: "link", shown: true, title: "A link since removed" }, { id: "rebus", shown: false }]
    };
    const again = await host(lab, { live: { ...live, pages: [{ ...site.pages[0], title: "Front" }, ...live.pages.slice(1)] } });
    try {
      const { body } = await again.preview();
      expect(body.changes).toMatchObject({ live: true, pages: ["Changed: Front page", "New page: wall", "New page: Games", "New page: Taken name", "Taken off: Old wall", "Every page: the look changes"], down: ["Secret", "A link since removed"] });
      expect(body.changes.up).not.toContain("Water Level Rush");
      expect(body.changes.up).toContain("Pocket Comet");
      expect(changeLines(body.changes)).toEqual([...body.changes.pages, ...body.changes.up.map((t) => `Becomes public: ${t}`), "Taken down: Secret", "Taken down: A link since removed"]);
      expect(changeLines({ live: true, pages: [], up: [], down: [] })).toEqual(["Nothing changes against what is live."]);
    } finally {
      again.close();
    }
  });
});
