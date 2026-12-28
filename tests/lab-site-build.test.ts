// The Lab's public-site builder (templates/lab/scripts/build-site.mjs): only
// switched-on pieces leave, and the template's deploy files can't publish
// experiments/. Nothing here publishes or calls Cloudflare.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildSite, listFiles, readPost, readSite } from "../templates/lab/scripts/build-site.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");
const EMPTY = ["_headers", "embed.js", "feed.xml", "fonts/OFL.txt", "fonts/public-sans.woff2", "hot.json", "index.html", "lab-site.json", "site.css", "site.js"];
const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lab-site-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      chmodSync(path.join(dir, "lab", "experiments", "locked", "more"), 0o755);
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

function put(root: string, files: Record<string, string>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  }
}

/** A made-up Lab with one shown game full of things that must stay home, and hidden pieces of every kind. */
function fixtureLab(): { lab: string; outside: string } {
  const root = scratch();
  const lab = path.join(root, "lab");
  const outside = path.join(root, "outside-secret.js");
  writeFileSync(outside, "OUTSIDE-SECRET");
  put(lab, {
    "site/site.json": JSON.stringify({
      version: 1,
      name: "Mark's <Lab>",
      future: { kept: true },
      pieces: [
        { id: "game", kind: "experiment", shown: true, type: "game", glow: "kept" },
        { id: "secret", kind: "experiment", shown: false },
        { id: "broken", kind: "experiment", shown: true },
        { id: "ghost", kind: "experiment", shown: true },
        { id: "locked", kind: "experiment", shown: true },
        { id: "away", kind: "experiment", shown: true },
        { id: "kites", kind: "post", shown: true },
        { id: "draft", kind: "post", shown: false },
        { id: "bad-post", kind: "post", shown: true },
        { id: "shop", kind: "link", shown: true, address: "https://example.com/shop", title: "My shop" },
        { id: "evil", kind: "link", shown: true, address: "javascript:alert(1)" },
        { id: "game", kind: "experiment", shown: true },
        { kind: "experiment", shown: true },
        { id: "play", shown: true },
        "not an object"
      ]
    }),
    "site/posts/kites.md": "---\ntitle: Kites <b>are</b> back\ndate: 2026-12-20\nmood: windy\n---\nFirst words.\n\n<script>alert(1)</script>\n",
    "site/posts/draft.md": "---\ndate: 2026-12-21\n---\nDRAFT-SECRET\n",
    "site/posts/bad-post.md": "---\ntitle: No date\n---\nWords\n",
    "experiments/_lab/lab.js": "// lab",
    "experiments/_lab/sound.js": "// sound",
    "experiments/_lab/unused.js": "UNUSED-LAB",
    "experiments/game/index.html": '<script src="../_lab/lab.js"></script><script src="../_lab/missing.js"></script><link rel="stylesheet" href="./style.css">',
    "experiments/game/experiment.json": '{ "title": "Star game", "about": "Catch stars." }',
    "experiments/game/style.css": "body{}",
    "experiments/game/scenes/play.js": 'import "../../_lab/sound.js";',
    "experiments/game/art/star.png": "png",
    "experiments/game/levels.json": "[]",
    "experiments/game/notes/idea.md": "NOTES-SECRET",
    "experiments/game/notes/picture.png": "NOTES-PICTURE",
    "experiments/game/tests/game.test.js": "TEST-SECRET",
    "experiments/game/game.test.js": "TEST-SECRET",
    "experiments/game/game.spec.mjs": "TEST-SECRET",
    "experiments/game/check.mjs": "CHECK-SECRET",
    "experiments/game/check-levels.js": "CHECK-SECRET",
    "experiments/game/package.json": "{}",
    "experiments/game/package-lock.json": "{}",
    "experiments/game/tsconfig.json": "{}",
    "experiments/game/node_modules/x/index.js": "DEP",
    "experiments/game/fix.patch": "PATCH-SECRET",
    "experiments/game/README.md": "README-SECRET",
    "experiments/game/GAME.md": "README-SECRET",
    "experiments/game/.env": "DOT-SECRET",
    "experiments/game/.hidden/x.js": "DOT-SECRET",
    "experiments/game/main.ts": "SOURCE",
    "experiments/game/main.js.map": "MAP",
    "experiments/secret/index.html": "HIDDEN-SECRET",
    "experiments/secret/experiment.json": '{ "title": "Secret" }',
    "experiments/unlisted/index.html": "UNLISTED-SECRET",
    "experiments/unlisted/experiment.json": '{ "title": "Unlisted" }',
    "experiments/broken/index.html": "BROKEN-SECRET",
    "experiments/broken/experiment.json": "{ not json",
    "experiments/locked/index.html": "LOCKED-SECRET",
    "experiments/locked/experiment.json": '{ "title": "Locked" }',
    "experiments/locked/more/page.html": "LOCKED-SECRET"
  });
  symlinkSync(outside, path.join(lab, "experiments/game/outside.js"));
  symlinkSync(path.dirname(outside), path.join(lab, "experiments/game/up"));
  linkSync(outside, path.join(lab, "experiments/game/hard.js"));
  put(root, { "away/index.html": "AWAY-SECRET", "away/experiment.json": '{ "title": "Away" }' });
  symlinkSync(path.join(root, "away"), path.join(lab, "experiments/away"));
  chmodSync(path.join(lab, "experiments/locked/more"), 0o000);
  return { lab, outside };
}

describe("building a Lab's public site", () => {
  it("holds only the shown pieces' web files and the _lab files they use: every output file listed", () => {
    const { lab } = fixtureLab();
    const report = buildSite(lab);
    const out = path.join(lab, "public-site");
    const embeds = (id: string) => ["banner", "button", "card", "player"].map((show) => `embed/${id}/${show}/index.html`);
    expect(listFiles(out)).toEqual([
      "_headers",
      "embed.js",
      ...embeds("game"),
      ...embeds("kites"),
      ...embeds("shop"),
      "feed.xml",
      "fonts/OFL.txt",
      "fonts/public-sans.woff2",
      "game/index.html",
      "hot.json",
      "index.html",
      "kites/index.html",
      "lab-site.json",
      "pieces/_lab/lab.js",
      "pieces/_lab/sound.js",
      "pieces/game/art/star.png",
      "pieces/game/experiment.json",
      "pieces/game/index.html",
      "pieces/game/levels.json",
      "pieces/game/scenes/play.js",
      "pieces/game/style.css",
      "play/game/index.html",
      "play/shell.css",
      "play/shell.js",
      "shop/index.html",
      "site.css",
      "site.js"
    ]);
    expect(report.shown).toEqual(["game", "kites", "shop"]);
    // Only shown experiments, and nothing about plays in Preview or before the Worker adds them.
    expect(JSON.parse(readFileSync(path.join(out, "hot.json"), "utf8")).pieces.map((p: { id: string }) => p.id)).toEqual(["game"]);
    const everything = listFiles(out).filter((f) => !f.startsWith("fonts/")).map((f) => readFileSync(path.join(out, f), "utf8")).join("\n");
    for (const word of ["SECRET", "UNUSED-LAB", "DEP", "SOURCE", "MAP", "Secret", "Unlisted", "Locked", "Away", "javascript:"]) expect(everything).not.toContain(word);
    const left = report.left.join("\n");
    expect(left).toContain("_lab/missing.js is used by a shown piece but isn't a plain web file in experiments/_lab/; missing");
    expect(left).toContain("broken has no readable experiment.json; hidden");
    expect(left).toContain("ghost isn't in experiments/; hidden");
    expect(left).toContain("locked couldn't be read whole; hidden");
    expect(left).toContain("away is a link, not a folder of experiments/; hidden");
    expect(left).toContain("post bad-post has no date as YYYY-MM-DD; hidden");
    expect(left).toContain("piece 11 (evil) needs an https: address; skipped");
    expect(left).toContain("piece 12 (game) repeats an id; skipped");
    expect(left).toContain("piece 13 has no id");
    expect(left).toContain('piece 14 (play) "play" is a name the site keeps for itself; skipped');
    expect(left).toContain("piece 15 isn't an object; skipped");
    expect(left).toContain("game/outside.js: a link, so left out");
    expect(left).toContain("game/up: a link, so left out");
    expect(left).toContain("game/hard.js: a hard link, so left out");
  });

  it("links only relatively, and shows others' words as plain text", () => {
    const { lab } = fixtureLab();
    buildSite(lab);
    const out = path.join(lab, "public-site");
    const front = readFileSync(path.join(out, "index.html"), "utf8");
    const post = readFileSync(path.join(out, "kites/index.html"), "utf8");
    for (const html of [front, post]) expect(html).not.toMatch(/(href|src)="\/|(href|src)="[a-z]+:\/\/(?!example\.com)/);
    expect(front).toContain('href="play/game/"');
    expect(front).toContain('href="kites/"');
    expect(front).toContain('href="https://example.com/shop"');
    expect(front).toContain("Mark&#39;s &lt;Lab&gt;");
    expect(post).toContain('href="../site.css"');
    expect(post).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(post).not.toContain("<script>");
  });

  it("keeps linked metadata, posts and covers and shared notes out of public files", () => {
    const { lab } = fixtureLab();
    const hidden = path.join(lab, "experiments/secret");
    put(hidden, {
      "experiment.json": '{"title":"PRIVATE-FIXTURE"}',
      "shop.png": "PRIVATE-FIXTURE",
      "kites.md": "---\ndate: 2026-12-20\n---\nPRIVATE-FIXTURE"
    });
    put(lab, {
      "experiments/game/index.html": '<img src="../_lab/notes/picture.png">',
      "experiments/_lab/notes/picture.png": "PRIVATE-FIXTURE"
    });
    rmSync(path.join(lab, "experiments/broken/experiment.json"));
    linkSync(path.join(hidden, "experiment.json"), path.join(lab, "experiments/broken/experiment.json"));
    rmSync(path.join(lab, "site/posts"), { recursive: true });
    symlinkSync(hidden, path.join(lab, "site/posts"));
    symlinkSync(hidden, path.join(lab, "site/covers"));

    const report = buildSite(lab);
    expect(report.shown).toEqual(["game", "shop"]);
    for (const file of report.files) {
      expect(file).not.toMatch(/^(covers\/|kites\/|pieces\/_lab\/notes\/|pieces\/broken\/)/);
      expect(readFileSync(path.join(report.out, file)).includes("PRIVATE-FIXTURE")).toBe(false);
    }
  });

  it("builds fresh each time, so a piece switched off is gone", () => {
    const { lab } = fixtureLab();
    buildSite(lab);
    writeFileSync(path.join(lab, "public-site/stale.html"), "old");
    const site = JSON.parse(readFileSync(path.join(lab, "site/site.json"), "utf8"));
    site.pieces[0].shown = false;
    writeFileSync(path.join(lab, "site/site.json"), JSON.stringify(site));
    buildSite(lab);
    const files = listFiles(path.join(lab, "public-site"));
    expect(files).not.toContain("stale.html");
    expect(files.some((f) => f.startsWith("game/") || f.startsWith("pieces/"))).toBe(false);
    expect(existsSync(path.join(lab, `.public-site-${process.pid}`))).toBe(false);
  });

  it("shows nothing when site.json is missing, isn't JSON, or is newer than the builder", () => {
    for (const body of [null, "{ nope", JSON.stringify({ version: 2, pieces: [{ id: "game", shown: true }] })]) {
      const { lab } = fixtureLab();
      if (body === null) rmSync(path.join(lab, "site/site.json"));
      else writeFileSync(path.join(lab, "site/site.json"), body);
      const report = buildSite(lab);
      expect(listFiles(path.join(lab, "public-site"))).toEqual(EMPTY);
      expect(report.left.join("\n")).toMatch(/nothing is shown/);
    }
  });
});

describe("reading the site's files tolerantly", () => {
  it("keeps unknown fields on the site and on each piece, and skips a broken entry by name", () => {
    const { lab } = fixtureLab();
    const { site, pieces, problems } = readSite(lab);
    expect(site.future).toEqual({ kept: true });
    expect(pieces[0]).toMatchObject({ id: "game", glow: "kept", embed: true, type: "game" });
    expect(pieces.map((p: { id: string }) => p.id)).not.toContain("evil");
    expect(problems.some((p: string) => p.includes("(evil)"))).toBe(true);
  });

  it("reads a post's front matter, keeping unknown fields, and refuses one it can't read", () => {
    expect(readPost("---\ndate: 2026-12-20\nmood: windy\n---\nHi").post).toMatchObject({ date: "2026-12-20", mood: "windy", words: "Hi", title: undefined });
    expect(readPost("no front matter").problem).toMatch(/front matter/);
    expect(readPost("---\ndate: 2026-12-20\nversion: 9\n---\nHi").problem).toMatch(/version 9/);
    expect(readPost("---\ndate: 2026-12-20\n---\n").problem).toMatch(/no words/);
  });
});

describe("the Lab template", () => {
  it("builds with its own script into a Git-ignored public-site that holds no hidden experiment", () => {
    const lab = path.join(scratch(), "lab");
    cpSync(TEMPLATE, lab, { recursive: true });
    const said = execFileSync(process.execPath, [path.join(lab, "scripts/build-site.mjs")], { encoding: "utf8" });
    expect(said).toContain("Nothing was published.");
    expect(listFiles(path.join(lab, "public-site"))).toEqual(EMPTY);
    expect(readFileSync(path.join(TEMPLATE, "_gitignore"), "utf8").split("\n")).toContain("/public-site/");
  });

  it("serves public-site and never experiments/ from wrangler.jsonc", () => {
    const text = readFileSync(path.join(TEMPLATE, "wrangler.jsonc"), "utf8");
    const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
    expect(config.assets.directory).toBe("./public-site");
    expect(JSON.stringify(config)).not.toContain("experiments");
    expect(config.site).toBeUndefined();
  });

  it("has a workflow that only checks and never deploys", () => {
    const text = readFileSync(path.join(TEMPLATE, "_github/workflows/deploy.yml"), "utf8");
    const code = text.replace(/^\s*#.*$/gm, "");
    expect(code).not.toMatch(/wrangler|deploy|publish|cloudflare|secrets\.|pages-action/i);
    expect(code).toContain("node scripts/check.mjs");
    expect(code).toContain("node scripts/build-site.mjs");
  });
});
