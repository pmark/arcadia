// Any shown piece on any web page: /embed.js and the four sizes it makes
// (/embed/<piece>/<size>/), "Put it on your site" on the piece's own page, and
// /lab-site.json, the public list of the pieces others may embed. Built by
// templates/lab/scripts/build-site.mjs; tests/e2e/lab-site-embed.spec.ts runs
// them on another address in a real browser. Nothing is published.
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSite, listFiles, MAX_HEADER_RULES } from "../templates/lab/scripts/build-site.mjs";
import { readHeaders, siteServer } from "../templates/lab/scripts/serve-site.mjs";
import { EMBED_SHOWS } from "../templates/lab/scripts/site/pages.mjs";
import { labSiteFixture } from "./fixtures/labSiteFixture.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");

function lab(off: number): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-embed-")), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  const quiet = Array.from({ length: off }, (_, i) => `quiet-${i + 1}`);
  put("site/site.json", JSON.stringify({ version: 1, name: "Lab", pieces: [{ id: "game", shown: true }, { id: "hidden", shown: false }, ...quiet.map((id) => ({ id, shown: true, embed: false }))] }));
  for (const id of ["game", "hidden", ...quiet]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title: id }));
    put(`experiments/${id}/index.html`, "<p>piece</p>");
  }
  return dir;
}

async function serve(dir: string) {
  const server = siteServer(path.join(dir, "public-site"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

describe("/embed.js", () => {
  const source = readFileSync(path.join(TEMPLATE, "scripts/site/embed.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("reads nothing from the host page beyond its own tag", () => {
    // The page's document is touched only to find its own tag and make its frame.
    expect([...source.matchAll(/document\.(\w+)/g)].map((m) => m[1]).sort()).toEqual(["createElement", "currentScript"]);
    expect(source).toContain('frame.setAttribute("referrerpolicy", "origin")');
    for (const reach of ["location", "cookie", "localStorage", "sessionStorage", "indexedDB", "querySelector", "getElementsBy", "getElementById", "innerHTML", "document.referrer", "top.", "opener", "fetch", "XMLHttpRequest", "sendBeacon", "navigator"])
      expect(source, reach).not.toContain(reach);
    expect(source).not.toMatch(/\bparent\b(?!Node)/);
    // Of its own tag: its address and the two data attributes.
    expect([...new Set([...source.matchAll(/tag\.(\w+)/g)].map((m) => m[1]))].sort()).toEqual(["getAttribute", "nextSibling", "parentNode", "src"]);
    expect([...source.matchAll(/getAttribute\("([^"]+)"\)/g)].map((m) => m[1])).toEqual(["data-piece", "data-show"]);
  });

  it("is built with the four sizes, which are the ones the piece's page offers", () => {
    const dir = path.join(labSiteFixture(), "public-site");
    buildSite(path.dirname(dir));
    const built = readFileSync(path.join(dir, "embed.js"), "utf8");
    const sizes = JSON.parse(/var SIZES = (\{.*\});/.exec(built)![1]);
    expect(Object.keys(sizes)).toEqual(["player", "card", "banner", "button"]);
    expect(EMBED_SHOWS).toEqual(Object.keys(sizes));
    const own = readFileSync(path.join(dir, "comet/index.html"), "utf8");
    for (const show of EMBED_SHOWS) {
      expect(own).toContain(`&lt;script src=&quot;https://lab.example/embed.js&quot; data-piece=&quot;comet&quot; data-show=&quot;${show}&quot; async&gt;&lt;/script&gt;`);
      expect(own).toContain(`&lt;iframe src=&quot;https://lab.example/embed/comet/${show}/&quot;`);
      expect(own).toContain(`<iframe src="../embed/comet/${show}/"`);
    }
    expect(own).toContain('<h2 id="put-title">Put it on your site</h2>');
    expect(own.match(/type="radio" name="put-show"/g)).toHaveLength(4);
  });
});

describe("the four sizes and /lab-site.json", () => {
  it("makes all four sizes of each own piece others may embed, and lists only those, with no notes, hidden piece or borrowed one", () => {
    const dir = labSiteFixture();
    // The fixture: rush, rebus, trainer, comet (experiments), words (post), shop (link), tide (borrowed), secret (hidden).
    const doc = JSON.parse(readFileSync(path.join(dir, "site/site.json"), "utf8"));
    doc.pieces.find((p: { id: string }) => p.id === "trainer").embed = false;
    writeFileSync(path.join(dir, "site/site.json"), JSON.stringify(doc));
    const { files } = buildSite(dir);
    const embeds = files.filter((f) => f.startsWith("embed/"));
    const want = ["comet", "rebus", "rush", "shop", "words"];
    expect(embeds).toEqual(want.flatMap((id) => ["banner", "button", "card", "player"].map((s) => `embed/${id}/${s}/index.html`)));
    const list = JSON.parse(readFileSync(path.join(dir, "public-site/lab-site.json"), "utf8"));
    expect(list).toMatchObject({ version: 1, name: "Juniper's <b>Lab</b>", address: "https://lab.example/", script: "embed.js" });
    expect(list.pieces.map((p: { id: string }) => p.id).sort()).toEqual(want);
    expect(list.pieces.find((p: { id: string }) => p.id === "rush")).toMatchObject({ kind: "experiment", type: "game", page: "rush/", picture: "covers/rush.png", embed: { player: "embed/rush/player/", button: "embed/rush/button/" } });
    // Operator text stays text in the embeds too.
    const card = readFileSync(path.join(dir, "public-site/embed/rebus/card/index.html"), "utf8");
    expect(card).not.toContain("<script>window.__ran");
    expect(card).toContain('<base target="_blank" />');
    // The trainer has no embed and its page offers none.
    expect(readFileSync(path.join(dir, "public-site/trainer/index.html"), "utf8")).not.toContain("Put it on your site");
  });

  it("with over 100 pieces with embedding off, builds, keeps them all from other addresses and out of /lab-site.json", async () => {
    const dir = lab(120);
    const { shown } = buildSite(dir);
    expect(shown).toHaveLength(121);
    const rules = readHeaders(readFileSync(path.join(dir, "public-site/_headers"), "utf8"));
    expect(rules.length).toBeLessThanOrEqual(MAX_HEADER_RULES);
    expect(listFiles(path.join(dir, "public-site")).filter((f) => f.startsWith("embed/") && !f.startsWith("embed/game/"))).toEqual([]);
    const s = await serve(dir);
    try {
      const list = await fetch(`${s.url}/lab-site.json`);
      expect(list.headers.get("access-control-allow-origin")).toBe("*");
      expect((await list.json()).pieces.map((p: { id: string }) => p.id)).toEqual(["game"]);
      for (let i = 1; i <= 120; i++)
        for (const address of [`/play/quiet-${i}/`, `/pieces/quiet-${i}/`, `/quiet-${i}/`]) {
          const csp = (await fetch(`${s.url}${address}`)).headers.get("content-security-policy") ?? "";
          expect(csp, address).toMatch(/frame-ancestors 'self'$/);
          expect(csp, address).not.toContain(", ");
        }
      for (const address of ["/play/game/", "/pieces/game/", ...EMBED_SHOWS.map((show) => `/embed/game/${show}/`)]) {
        const answer = await fetch(`${s.url}${address}`);
        expect(answer.status, address).toBe(200);
        expect(answer.headers.get("content-security-policy"), address).not.toMatch(/frame-ancestors/);
      }
      // The piece's own page and every other page stay home.
      expect((await fetch(`${s.url}/game/`)).headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
      expect((await fetch(`${s.url}/embed/quiet-1/card/`)).status).toBe(404);
    } finally {
      s.close();
    }
  });

  it("still names the limit on pieces others may embed, which Cloudflare's rule count sets", () => {
    const dir = lab(0);
    const doc = JSON.parse(readFileSync(path.join(dir, "site/site.json"), "utf8"));
    for (let i = 0; i < 46; i++) {
      doc.pieces.push({ id: `open-${i}`, shown: true });
      mkdirSync(path.join(dir, `experiments/open-${i}`), { recursive: true });
      writeFileSync(path.join(dir, `experiments/open-${i}/experiment.json`), JSON.stringify({ title: "Open" }));
      writeFileSync(path.join(dir, `experiments/open-${i}/index.html`), "<p>open</p>");
    }
    writeFileSync(path.join(dir, "site/site.json"), JSON.stringify(doc));
    expect(() => buildSite(dir)).toThrow(/let others embed up to 46 experiments/);
    expect(existsSync(path.join(dir, "public-site"))).toBe(false);
  });
});
