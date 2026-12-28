// A piece borrowed from another Arcadia site, as templates/lab/scripts/build-site.mjs builds it: on every layout
// and at every size it is held hidden, names its maker with a link, and points only at the maker's own
// /embed/<piece>/<size>/ for site.js to frame once the maker's /lab-site.json still offers it. Nothing of it is
// copied, it is never offered again in this site's own list, and hostile values from the other site run nothing.
// tests/e2e/lab-site-borrow.spec.ts runs it in a real browser. Nothing is published.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSite } from "../templates/lab/scripts/build-site.mjs";

const COMET = { id: "comet", kind: "borrowed", shown: true, address: "https://juniper.example/comet/", site: "https://juniper.example/", from: "comet", title: "Pocket Comet", maker: "Juniper", type: "game", picture: "https://juniper.example/covers/comet.png" };

function build(pieces: Record<string, unknown>[], pages: Record<string, unknown>[]) {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-borrow-")), "lab");
  mkdirSync(path.join(dir, "site"), { recursive: true });
  mkdirSync(path.join(dir, "experiments/own"), { recursive: true });
  writeFileSync(path.join(dir, "experiments/own/experiment.json"), JSON.stringify({ title: "Own" }));
  writeFileSync(path.join(dir, "experiments/own/index.html"), "<p>own</p>");
  writeFileSync(path.join(dir, "site/site.json"), JSON.stringify({ version: 1, name: "Rowan's Lab", pages, pieces: [{ id: "own", shown: true }, ...pieces] }));
  const report = buildSite(dir);
  const read = (file: string) => readFileSync(path.join(report.out, file), "utf8");
  return { report, read };
}
const borrowedIn = (html: string) => [...html.matchAll(/<(article|a)\b[^>]*data-borrow="[^"]*"[^>]*>/g)].map((m) => m[0]);

describe("a borrowed piece", () => {
  it("runs only from its maker's site, with the maker's name and link, in every layout and size", () => {
    const places = ["small", "medium", "large"].map((size) => ({ piece: "comet", size }));
    const layouts = ["front", "feed", "wall", "gallery"];
    const { report, read } = build([COMET], layouts.map((layout, i) => ({ id: i ? layout : "home", layout, places: layout === "front" || layout === "wall" ? places : [{ piece: "comet", size: "small" }] })));
    expect(report.shown).toEqual(["own", "comet"]);
    const pages = ["index.html", "feed/index.html", "wall/index.html", "wall/game/index.html", "gallery/index.html", "gallery/comet/index.html"];
    let cards = 0;
    for (const file of pages) {
      const html = read(file);
      const tags = borrowedIn(html);
      expect(tags.length, file).toBeGreaterThan(0);
      for (const tag of tags) {
        expect(tag).toContain('data-borrow="https://juniper.example/lab-site.json"');
        expect(tag).toContain('data-frame="https://juniper.example/embed/comet/player/"');
        expect(tag).toMatch(/ hidden>$/);
        if (tag.startsWith("<article")) cards++;
      }
      expect(html).toContain('<p class="from">From <a href="https://juniper.example/">Juniper</a></p>');
      // The page itself holds no frame of it: site.js adds the maker's, and only once the maker's list offers it.
      expect(html).not.toMatch(/<iframe[^>]*juniper/);
      for (const src of html.matchAll(/\b(?:src|href)="(https?:\/\/[^"]+)"/g)) expect(new URL(src[1]).origin, file).toBe("https://juniper.example");
    }
    // Front 3, feed 1, wall 3 and its game filter 3, gallery 1 and its stop 1.
    expect(cards).toBe(12);
    for (const size of ["small", "medium", "large"]) expect(read("index.html")).toMatch(new RegExp(`class="piece size-${size} type-game kind-borrowed"`));
    // Never copied, never offered again: no page, embed or file of its own here.
    expect(report.files.filter((f) => f.includes("comet"))).toEqual(["gallery/comet/index.html"]);
    expect(JSON.parse(read("lab-site.json")).pieces.map((p: { id: string }) => p.id)).toEqual(["own"]);
  });

  it("is switched off in one tap: a hidden borrowed piece is on no page", () => {
    const { report, read } = build([{ ...COMET, shown: false }], [{ id: "home", layout: "front", places: [{ piece: "comet", size: "large" }, { piece: "own", size: "small" }] }]);
    expect(report.shown).toEqual(["own"]);
    expect(read("index.html")).not.toContain("juniper");
  });

  it("written before borrowing by address (no site, no from) still goes up as the plain card it was", () => {
    const { site: _site, from: _from, ...old } = COMET;
    const { report, read } = build(
      [old, { ...old, id: "half", from: "comet" }],
      [{ id: "home", layout: "front", places: [{ piece: "comet", size: "large" }] }]
    );
    expect(report.shown).toEqual(["own", "comet"]);
    expect(report.left).toContain("site.json piece 3 (half) needs its maker's site address and its name there, on the site of its address; skipped");
    const html = read("index.html");
    expect(borrowedIn(html)).toEqual([]);
    expect(html).toMatch(/<article class="piece size-large type-game kind-borrowed" data-piece="comet" data-size="large" data-place="\d+">/);
    expect(html).toContain('<p class="from">From Juniper</p>');
    expect(html).toContain('<a class="button play" href="https://juniper.example/comet/">Play on juniper.example</a>');
    expect(html).toContain("https://juniper.example/covers/comet.png");
    expect(html).not.toContain("data-frame");
  });

  it("runs nothing from hostile values and asks no other host", () => {
    const { report, read } = build(
      [
        { ...COMET, id: "evil", title: '<script>alert(1)</script>', maker: '"><img src=x onerror=alert(1)>', line: "</p><script>alert(2)</script>", picture: "https://10.0.0.1/a.png", show: "javascript:alert(1)" },
        { ...COMET, id: "elsewhere", site: "https://evil.example/" },
        { ...COMET, id: "plain-http", site: "http://juniper.example/" },
        { ...COMET, id: "script-url", site: "javascript:alert(1)//" },
        { ...COMET, id: "no-from", from: "../../play" }
      ],
      [{ id: "home", layout: "feed" }]
    );
    expect(report.shown).toEqual(["own", "evil"]);
    for (const id of ["elsewhere", "plain-http", "script-url", "no-from"]) expect(report.left).toContain(`site.json piece ${["elsewhere", "plain-http", "script-url", "no-from"].indexOf(id) + 3} (${id}) needs its maker's site address and its name there, on the site of its address; skipped`);
    const html = read("index.html");
    expect(html).not.toMatch(/<script>alert|<img src=x|javascript:|10\.0\.0\.1|evil\.example/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('data-by="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).toContain('data-frame="https://juniper.example/embed/comet/player/"');
    expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual(['<script src="site.js" defer>']);
  });
});
