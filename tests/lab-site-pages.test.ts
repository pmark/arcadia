// The Lab site's pages (templates/lab/scripts/site/pages.mjs, built by
// scripts/build-site.mjs): four layouts and a page per piece as plain HTML with
// relative links, two looks that are only data, drawn title cards, an Atom
// feed, and operator text escaped everywhere. Nothing here publishes.
// tests/e2e/lab-site-pages.spec.ts checks the same build in a real browser.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { buildSite, listFiles, readPost } from "../templates/lab/scripts/build-site.mjs";
import { LAYOUTS, readLook, siteCss } from "../templates/lab/scripts/site/pages.mjs";
import { writePostFile } from "../apps/web/server/labSite.ts";
import { labSiteFixture } from "./fixtures/labSiteFixture.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");

function build(options?: { look?: string; frontLayout?: string }) {
  const lab = labSiteFixture(options);
  const report = buildSite(lab);
  const out = path.join(lab, "public-site");
  const read = (f: string) => readFileSync(path.join(out, f), "utf8");
  const html = listFiles(out).filter((f: string) => f.endsWith(".html") && !f.startsWith("pieces/") && !f.startsWith("play/") && !f.startsWith("embed/"));
  const embeds = listFiles(out).filter((f: string) => f.startsWith("embed/"));
  return { lab, out, report, read, html, embeds, files: listFiles(out) as string[] };
}
const doc = (html: string) => new JSDOM(html).window.document;
/** Each drawn piece on a page: its name, size, place and words. */
const pieces = (html: string) =>
  [...doc(html).querySelectorAll("[data-piece]")].map((el) => ({
    piece: el.getAttribute("data-piece"),
    size: el.getAttribute("data-size"),
    place: el.getAttribute("data-place"),
    title: el.querySelector("h1, h2")?.textContent,
    line: el.querySelector(".line")?.textContent ?? null
  }));

describe("the site's pages", () => {
  it("builds the default front page when every configured page is skipped", () => {
    const lab = labSiteFixture();
    const config = path.join(lab, "site/site.json");
    const { pages: [front], ...site } = JSON.parse(readFileSync(config, "utf8"));
    const index = path.join(lab, "public-site/index.html");
    writeFileSync(config, JSON.stringify(site));
    buildSite(lab);
    const defaultFront = readFileSync(index, "utf8");
    expect(pieces(defaultFront).map((p) => p.piece)).toEqual(["rush", "rebus", "trainer", "words", "shop", "tide", "comet"]);

    const invalidPages = [{ id: "Invalid", layout: "front" }, { id: "bad-layout", layout: "unknown" }];
    writeFileSync(config, JSON.stringify({ ...site, pages: invalidPages }));
    const report = buildSite(lab);
    expect(report.left).toEqual(expect.arrayContaining([
      "site.json page 1 (Invalid) has no id of small letters, numbers and dashes; skipped",
      'site.json page 2 (bad-layout) has layout "unknown", not front, feed, wall, gallery; skipped'
    ]));
    expect(readFileSync(index, "utf8")).toBe(defaultFront);

    writeFileSync(config, JSON.stringify({ ...site, pages: [...invalidPages, front] }));
    buildSite(lab);
    expect(pieces(readFileSync(index, "utf8"))).toEqual(pieces(build().read("index.html")));
  });

  it("ignores invalid dates and reads words and images only from supported sources", () => {
    const lab = labSiteFixture();
    const config = path.join(lab, "site/site.json");
    const site = JSON.parse(readFileSync(config, "utf8"));
    const strayImage = "https://elsewhere.example/stray.png";
    Object.assign(site.pieces.find((p: { id: string }) => p.id === "rebus"), {
      date: '" data-stray="yes', words: 42, picture: strayImage
    });
    Object.assign(site.pieces.find((p: { id: string }) => p.id === "tide"), { cover: strayImage });
    writeFileSync(config, JSON.stringify(site));
    buildSite(lab);
    const read = (file: string) => readFileSync(path.join(lab, "public-site", file), "utf8");
    expect(doc(read("rebus/index.html")).querySelector("time, .words, img.art")).toBeNull();
    expect(doc(read("rush/index.html")).querySelector("time")?.dateTime).toBe("2026-12-10");
    expect(doc(read("index.html")).querySelector('[data-piece="tide"] img')?.getAttribute("src")).toBe("https://maker.example/tide.png");
    const feed = new JSDOM(read("feed.xml"), { contentType: "application/xml" }).window.document;
    expect([...feed.querySelectorAll("entry updated")].every((date) => /^\d{4}-\d{2}-\d{2}T00:00:00Z$/.test(date.textContent ?? ""))).toBe(true);
  });

  it("draws the four layouts and each own piece's page as plain HTML, with relative links and only the site's own script", () => {
    const { html, read, report, files } = build();
    expect(html).toEqual([
      "feed/index.html",
      "games/comet/index.html",
      "games/index.html",
      "games/rush/index.html",
      "games/tide/index.html",
      "index.html",
      "rebus-2/index.html",
      "rebus-2/game/index.html",
      "rebus-2/music/index.html",
      "rebus-2/other/index.html",
      "rebus-2/puzzle/index.html",
      "rebus-2/tool/index.html",
      "rebus/index.html",
      "rush/index.html",
      "shop/index.html",
      "trainer/index.html",
      "wall/game/index.html",
      "wall/index.html",
      "wall/music/index.html",
      "wall/other/index.html",
      "wall/puzzle/index.html",
      "wall/tool/index.html",
      "comet/index.html",
      "words/index.html"
    ].sort());
    expect(report.left.join("\n")).toContain('page 5 (rebus): "rebus" is already an experiment\'s, a piece\'s or the site\'s own name, so the page is at rebus-2/');
    for (const file of html) {
      const page = read(file);
      // Only site.js, which starts a player when pressed and copies a line; every page reads without it.
      expect([...page.matchAll(/<script[^>]*>/gi)].map((m) => m[0]), file).toEqual([`<script src="${"../".repeat(file.split("/").length - 1)}site.js" defer>`]);
      // Every address is relative, or one of the pieces' own https: addresses.
      for (const [, url] of page.matchAll(/(?:href|src)="([^"]*)"/g)) expect(url, file).toMatch(/^(?![a-z]+:|\/)|^https:\/\/(shop|maker)\.example\//);
      // Every relative address names a file in the build.
      const at = path.posix.dirname(file);
      for (const [, url] of page.matchAll(/(?:href|src)="((?![a-z]+:)[^"]*)"/g)) {
        const target = path.posix.normalize(path.posix.join(at, url)).replace(/^\.\/?$/, "").replace(/\/$/, "");
        expect(files, `${file} -> ${url}`).toContain(url.endsWith("/") ? `${target ? `${target}/` : ""}index.html` : target);
      }
    }
    const front = read("index.html");
    expect(pieces(front).map((p) => [p.piece, p.size, p.place])).toEqual([
      ["rush", "large", "0"],
      ["rebus", "medium", "1"],
      ["trainer", "small", "2"],
      ["words", "small", "3"],
      ["shop", "small", "4"],
      ["tide", "small", "6"]
    ]);
    expect(front).not.toContain("Secret");
    // Newest first in the feed; the gallery holds only games, one large with a strip to browse.
    expect(pieces(read("feed/index.html")).map((p) => p.piece)).toEqual(["words", "rush", "rebus", "trainer", "shop", "tide", "comet"]);
    expect(pieces(read("games/index.html")).map((p) => p.piece)).toEqual(["rush"]);
    expect([...doc(read("games/index.html")).querySelectorAll(".strip a")].map((a) => a.getAttribute("href"))).toEqual(["../games/rush/", "../games/tide/", "../games/comet/"]);
    expect(doc(read("games/tide/index.html")).querySelector(".acts")?.textContent).toContain("PreviousNext");
    expect(pieces(read("wall/puzzle/index.html")).map((p) => p.piece)).toEqual(["rebus"]);
    // A piece's own page: an experiment plays from its shell; a post shows its words.
    expect(read("rush/index.html")).toContain('href="../play/rush/"');
    expect(doc(read("words/index.html")).querySelectorAll(".words p")).toHaveLength(2);
  });

  it("draws every page the same with either look, and keeps each piece's size, place and text when the layout changes", () => {
    const newsprint = build({ look: "newsprint" });
    const night = build({ look: "night" });
    expect(night.files).toEqual(newsprint.files);
    for (const file of newsprint.files.filter((f) => !["site.css", "fonts/public-sans.woff2"].includes(f))) expect(night.read(file), file).toBe(newsprint.read(file));
    expect(night.read("site.css")).not.toBe(newsprint.read("site.css"));
    expect(night.read("site.css")).toContain("color-scheme: dark");
    // The first page, with its gallery stops or wall filters (in front/), each piece once.
    const byPiece = (b: ReturnType<typeof build>) => {
      const seen = new Map<string, ReturnType<typeof pieces>[number]>();
      for (const f of b.html.filter((f) => f === "index.html" || f.startsWith("front/"))) for (const p of pieces(b.read(f))) seen.set(p.piece, p);
      return [...seen.values()].sort((x, y) => Number(x.place) - Number(y.place));
    };
    const placed = byPiece(newsprint);
    for (const layout of LAYOUTS) {
      const switched = build({ frontLayout: layout });
      expect(byPiece(switched).map(({ piece, size, place, title }) => ({ piece, size, place, title })), layout).toEqual(placed.map(({ piece, size, place, title }) => ({ piece, size, place, title })));
      for (const p of byPiece(switched)) expect(p.line, `${layout} ${p.piece}`).toBe(placed.find((q) => q.piece === p.piece)?.line);
      for (const own of ["rush", "words", "shop"]) expect(switched.read(`${own}/index.html`), layout).toBe(newsprint.read(`${own}/index.html`));
      expect(readFileSync(path.join(switched.lab, "site/site.json"), "utf8")).toContain(`"layout":"${layout}"`);
    }
    // A look that isn't shipped falls back to newsprint, named.
    expect(build({ look: "neon" }).report.left.join("\n")).toContain('look "neon" isn\'t one of newsprint, night; newsprint is used');
  });

  it("gives a piece without a picture a drawn title card, and serves its fonts with their licence", () => {
    const { read, files } = build();
    const front = doc(read("index.html"));
    const art = (id: string) => front.querySelector(`[data-piece="${id}"] .art`)!;
    expect(art("rush").getAttribute("src")).toBe("covers/rush.png");
    expect(files).toContain("covers/rush.png");
    expect(art("tide").getAttribute("src")).toBe("https://maker.example/tide.png");
    for (const id of ["rebus", "trainer", "words", "shop"]) {
      expect(art(id).tagName, id).toBe("DIV");
      expect(art(id).textContent, id).toBe(front.querySelector(`[data-piece="${id}"] h2`)!.textContent);
    }
    // No picture points at a file that isn't there.
    for (const img of front.querySelectorAll("img")) {
      const src = img.getAttribute("src")!;
      if (!src.startsWith("https://")) expect(files).toContain(src);
    }
    expect(files).toEqual(expect.arrayContaining(["fonts/public-sans.woff2", "fonts/OFL.txt"]));
    expect(read("fonts/OFL.txt")).toContain("SIL Open Font License, Version 1.1");
    expect(read("site.css")).toContain('url("fonts/public-sans.woff2")');
    expect(read("fonts/OFL.txt")).toBe(readFileSync(path.join(TEMPLATE, "scripts/site/fonts/OFL.txt"), "utf8"));
  });

  it("publishes the feed at feed.xml as valid Atom", () => {
    const { read } = build();
    const xml = new JSDOM(read("feed.xml"), { contentType: "application/xml" }).window.document;
    expect(xml.querySelector("parsererror")).toBeNull();
    const feed = xml.documentElement;
    expect(feed.localName).toBe("feed");
    expect(feed.namespaceURI).toBe("http://www.w3.org/2005/Atom");
    const child = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name);
    const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
    // RFC 4287: a feed has exactly one id, title and updated, an author (here on the feed), and each entry the same.
    for (const name of ["id", "title", "updated", "author"]) expect(child(feed, name), name).toHaveLength(1);
    expect(child(feed, "updated")[0].textContent).toMatch(rfc3339);
    expect(child(feed, "id")[0].textContent).toBe("https://lab.example/");
    expect(child(feed, "title")[0].textContent).toBe("Juniper's <b>Lab</b>");
    const entries = child(feed, "entry");
    expect(entries.map((e) => child(e, "title")[0].textContent)).toEqual(["A post <img src=x onerror=\"window.__ran=1\"><script>window.__ran=1</script>", "Water Level Rush", expect.stringContaining("Rebus"), "Guitar Trainer", expect.stringContaining("My shop"), "Tide Clock", "Pocket Comet"]);
    const ids = new Set<string>();
    for (const e of entries) {
      for (const name of ["id", "title", "updated"]) expect(child(e, name), name).toHaveLength(1);
      expect(child(e, "updated")[0].textContent).toMatch(rfc3339);
      const id = child(e, "id")[0].textContent;
      expect(id).toMatch(/^https:\/\//);
      ids.add(id);
      expect(child(e, "link").find((l) => (l.getAttribute("rel") ?? "alternate") === "alternate")?.getAttribute("href")).toMatch(/^https:\/\//);
      for (const t of [...child(e, "title"), ...child(e, "content"), ...child(e, "summary")]) expect(t.getAttribute("type")).toBe("text");
    }
    expect(ids.size).toBe(entries.length);
    expect(child(feed, "link").find((l) => l.getAttribute("rel") === "self")?.getAttribute("href")).toBe("https://lab.example/feed.xml");
  });

  it("escapes operator text everywhere: markup in a title, a post and a link is only text", () => {
    const { read, html, embeds } = build();
    for (const file of [...html, ...embeds, "feed.xml"]) {
      const page = read(file);
      expect(page, file).not.toContain("<img src=x");
      expect(page, file).not.toContain("<script>");
      expect(page, file).not.toContain("<b>Lab</b>");
    }
    const front = doc(read("index.html"));
    expect(front.querySelector('[data-piece="rebus"] h2')?.textContent).toContain('<img src=x onerror="window.__ran=1">');
    expect(front.querySelector(".masthead")?.textContent).toBe("Juniper's <b>Lab</b>");
    expect(front.querySelector('[data-piece="shop"] .button')?.getAttribute("href")).toBe("https://shop.example/a?b=1&c=2");
    expect(doc(read("words/index.html")).querySelector(".words")?.textContent).toContain("<script>window.__ran=1</script>");
    expect(front.querySelectorAll('img[onerror], script:not([src="site.js"])')).toHaveLength(0);
  });

  it("reads a post the Operator app wrote, and draws a look made from words on a shipped look's shape", () => {
    const lab = labSiteFixture();
    writePostFile(lab, "kites", { title: "Kites: back", date: "2026-12-20", words: "Up.\n\nAway." });
    expect(readPost(readFileSync(path.join(lab, "site/posts/kites.md"), "utf8")).post).toMatchObject({ title: "Kites: back", date: "2026-12-20", words: "Up.\n\nAway." });
    const css = siteCss(readLook({ label: "Sunset", base: "night", scheme: "dark", colors: { paper: "#331100", ink: "#fff5e0", accent: "bad" } }).look);
    expect(css).toContain("--c-paper: #331100;");
    expect(css).toContain("--c-ink: #fff5e0;");
    expect(css).toContain("--c-accent: #ffd84a;");
    expect(css).toContain("color-scheme: dark;");
  });
});
