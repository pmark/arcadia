// The phone app built from a Lab's site (templates/lab/scripts/build-app.mjs): what is in it,
// what is left out and why. Nothing here runs Capacitor or sends anything to a store.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APP_POLICY, asksInternet, buildApp, loadsFromInternet, pieceInApp } from "../templates/lab/scripts/build-app.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const PIECES = [
  { id: "rush", shown: true, type: "game", title: "Rush <b>" },
  { id: "cdn", shown: true },
  { id: "secret", shown: false },
  { id: "shop", kind: "link", shown: true, address: "https://shop.example/" },
  { id: "tide", kind: "borrowed", shown: true, address: "https://maker.example/tide/", site: "https://maker.example/", from: "tide" },
  { id: "hello", shown: true }
];
function lab(app: unknown = { version: 1, name: "Pocket Arcade", id: "com.example.arcade" }): { dir: string; put: (file: string, body: string) => void } {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-app-")), "lab");
  dirs.push(path.dirname(dir));
  cpSync(TEMPLATE, dir, { recursive: true });
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  put("site/site.json", JSON.stringify({ version: 1, name: "My Lab", look: "night", pieces: PIECES }));
  if (app) put("site/app.json", JSON.stringify(app));
  put("site/covers/rush.png", "png");
  for (const [id, html] of [["rush", '<!doctype html><head><title>Rush</title></head><a href="https://example.com/">Web</a>'], ["cdn", '<script src="https://cdn.example/phaser.js"></script>'], ["secret", "SECRET"]]) {
    put(`experiments/${id}/index.html`, html);
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title: id }));
  }
  put("experiments/rush/notes/plan.md", "NOTES");
  return { dir, put };
}
const read = (dir: string, file: string) => readFileSync(path.join(dir, "app", file), "utf8");

describe("the phone app", () => {
  it("holds only the shown experiments that need no internet, and names what it left out", () => {
    const { dir } = lab();
    const { pieces, files, left } = buildApp(dir);
    expect(pieces).toEqual(["rush", "hello"]);
    expect(files).toEqual(["app.css", "app.js", "covers/rush.png", "fonts/OFL.txt", "fonts/public-sans.woff2", "index.html", "pieces/_lab/lab.js", "pieces/hello/experiment.json", "pieces/hello/index.html", "pieces/rush/experiment.json", "pieces/rush/index.html", "shell.js"]);
    expect(left.join("\n")).toMatch(/cdn loads https:\/\/cdn\.example\/phaser\.js from the internet \(in index\.html\)/);
    expect(left.join("\n")).toMatch(/app-icon\.png .* is missing/);
    expect(read(dir, "www/index.html")).toContain("Rush &lt;b&gt;");
    expect(read(dir, "www/index.html")).not.toMatch(/secret|shop|tide/);
    expect(read(dir, "www/pieces/rush/index.html")).toMatch(/^<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/);
    expect(JSON.parse(read(dir, "capacitor.config.json"))).toMatchObject({ appId: "com.example.arcade", appName: "Pocket Arcade", webDir: "www" });
  });

  it("takes the order and the choice from app.json, and never a hidden experiment", () => {
    const { dir } = lab({ name: "A", id: "com.example.a", pieces: ["hello", "secret", "rush", "hello"] });
    const { pieces, left } = buildApp(dir);
    expect(pieces).toEqual(["hello", "rush"]);
    expect(left.join("\n")).toMatch(/secret is in site\/app\.json but isn't an experiment shown on the site/);
  });

  it("builds again over the last one, and keeps a package.json changed by hand", () => {
    const { dir, put } = lab();
    buildApp(dir);
    put("app/package.json", '{"mine":true}');
    put("app/www/stale.js", "old");
    buildApp(dir);
    expect(read(dir, "package.json")).toBe('{"mine":true}');
    expect(existsSync(path.join(dir, "app/www/stale.js"))).toBe(false);
  });

  it("keeps Capacitor settings added by hand, and follows no link in or out of the Lab", () => {
    const { dir, put } = lab();
    buildApp(dir);
    const config = JSON.parse(read(dir, "capacitor.config.json"));
    put("app/capacitor.config.json", JSON.stringify({ ...config, appName: "Old", ios: { ...config.ios, scheme: "Mine" }, plugins: { SplashScreen: { launchAutoHide: false } } }));
    buildApp(dir);
    expect(JSON.parse(read(dir, "capacitor.config.json"))).toMatchObject({ appName: "Pocket Arcade", ios: { scheme: "Mine", contentInset: "never" }, plugins: { SplashScreen: { launchAutoHide: false }, SystemBars: { style: "DARK" } } });
    const outside = path.join(dir, "../outside");
    writeFileSync(outside, "OUTSIDE");
    symlinkSync(outside, path.join(dir, "site/app-icon.png"));
    expect(buildApp(dir).left.join("\n")).toMatch(/app-icon\.png is a link/);
    expect(existsSync(path.join(dir, "app/assets/icon.png"))).toBe(false);
    rmSync(path.join(dir, "app/capacitor.config.json"));
    symlinkSync(outside, path.join(dir, "app/capacitor.config.json"));
    expect(() => buildApp(dir)).toThrow(/capacitor\.config\.json is a link/);
    expect(readFileSync(outside, "utf8")).toBe("OUTSIDE");
  });

  it("refuses, with a reason, a missing or unusable app.json, an empty app and an id its project wasn't made for", () => {
    expect(() => buildApp(lab(null).dir)).toThrow(/There is no site\/app\.json yet/);
    for (const id of [undefined, "arcade", "com.my-app.x", "com.9lives.x"]) expect(() => buildApp(lab({ name: "A", id }).dir)).toThrow(/needs an "id"/);
    expect(() => buildApp(lab({ id: "com.example.a" }).dir)).toThrow(/needs a "name"/);
    expect(() => buildApp(lab({ name: "A", id: "com.example.a", pieces: ["cdn"] }).dir)).toThrow(/nothing to put in the app[^]*cdn loads/);
    const { dir, put } = lab();
    buildApp(dir);
    const before = read(dir, "www/index.html");
    put("app/ios/App/App.xcodeproj/project.pbxproj", "PRODUCT_BUNDLE_IDENTIFIER = com.example.other;");
    expect(() => buildApp(dir)).toThrow(/was made for another id than com\.example\.arcade/);
    expect(read(dir, "www/index.html")).toBe(before);
    rmSync(path.join(dir, "app/ios"), { recursive: true });
    put("app/capacitor.config.json", "// mine");
    expect(() => buildApp(dir)).toThrow(/capacitor\.config\.json isn't JSON/);
  });

  it("knows code and styles from the internet apart from a link to a page", () => {
    for (const loads of [
      `<script async src='//cdn.example/a.js'></script>`,
      `<link href="https://fonts.example/css" rel="stylesheet">`,
      `<script type="importmap">{"imports":{"three":"https://cdn.example/three.js"}}</script>`,
      `import * as THREE from "https://cdn.example/three.js";`,
      `const p = await import("https://cdn.example/p.js")`,
      `@import url("https://fonts.example/css");`,
      "await import(`https://cdn.example/p.js`)",
      `new Worker("https://cdn.example/w.js")`
    ])
      expect(loadsFromInternet(loads), loads).toMatch(/example/);
    for (const fine of [`<a href="https://example.com">x</a>`, `<link rel="canonical" href="https://example.com/">`, `<svg xmlns="http://www.w3.org/2000/svg">`, `<script src="./a.js"></script>`, `<!-- <script src="https://cdn.example/a.js"></script> -->`, `import "./a.js"; // see https://example.com`]) expect(loadsFromInternet(fine), fine).toBeUndefined();
  });

  it("puts the policy first in a page with no head of its own", () => {
    expect(pieceInApp("<!doctype html><p>Hi", "a")).toMatch(/^<!doctype html><meta charset="utf-8"><meta http-equiv/);
    expect(pieceInApp("<p>Hi", "a")).toMatch(/^<meta charset="utf-8"><meta http-equiv/);
    expect(pieceInApp("<!doctype html><!-- <head> --><html><head><p>Hi", "a")).toMatch(/^<!doctype html><meta charset="utf-8"><meta http-equiv/);
  });

  it("leaves out a piece that opens a page shared by several, whose saves it couldn't keep apart", () => {
    const { dir, put } = lab();
    put("experiments/_lab/widget.html", "<script>localStorage.clear()</script>");
    put("experiments/rush/index.html", '<!doctype html><iframe src="../_lab/widget.html"></iframe>');
    const { pieces, left } = buildApp(dir);
    expect(pieces).toEqual(["hello"]);
    expect(left.join("\n")).toMatch(/rush opens the shared page _lab\/widget\.html/);
  });

  it("reads past comments in code, and text in a script that looks like a tag", () => {
    expect(loadsFromInternet('// import "https://cdn.example/old.js";\n  /* @import "https://cdn.example/old.css"; */')).toBeUndefined();
    expect(loadsFromInternet('const a = "image/*";\nimport "https://cdn.example/new.js"; /* x */')).toBe("https://cdn.example/new.js");
    const script = '<script>const t="<head>";</script>';
    expect(pieceInApp('<?xml version="1.0"?>\n<!DOCTYPE html><p>', "a")).toMatch(/^<\?xml version="1\.0"\?>\n<!DOCTYPE html><meta/);
    for (const body of [script, '<style>i::before{content:"<head>"}</style>', "<script src=a.js></script><head></head>"]) {
      expect(pieceInApp(`<!-- a --><!doctype html>${body}`, "a")).toMatch(/^<!-- a --><!doctype html><meta charset="utf-8">/);
      expect(pieceInApp(`<!doctype html>${body}`, "a").endsWith(body)).toBe(true);
    }
  });

  it("refuses an id Android can't use", () => {
    expect(() => buildApp(lab({ name: "A", id: "com.new.arcade" }).dir)).toThrow(/can't have "new"/);
  });

  it("holds the wall to the pieces' policy, and carries no shared page", () => {
    const { dir, put } = lab();
    put("experiments/_lab/widget.html", "shared");
    put("experiments/rush/index.html", '<!doctype html><iframe src="../_lab/%77idget.html"></iframe><!-- ../_lab/widget.html -->');
    put("experiments/hello/index.html", '<!doctype html><script src="../_lab/lab.js"></script>');
    expect(buildApp(dir).files).not.toContain("pieces/_lab/widget.html");
    expect(read(dir, "www/index.html")).toContain(`content="${APP_POLICY}"`);
  });

  it("names a piece that asks the internet for a picture, a sound or data, and keeps it", () => {
    const { dir, put } = lab();
    put("experiments/rush/index.html", '<!doctype html><img src="https://pics.example/a.png">');
    const { pieces, left } = buildApp(dir);
    expect(pieces).toContain("rush");
    expect(left.join("\n")).toMatch(/rush asks the internet for https:\/\/pics\.example\/a\.png \(in index\.html\)/);
    for (const source of ['a{background:url("https://x.example/a.png")}', "fetch('https://x.example/s')", 'new WebSocket("wss://x.example/")', 'x.open("GET", "https://x.example/")', "img.src = '//x.example/a.png'", 'this.load.image("sky", "https://x.example/sky.png")', 'this.load.setBaseURL("https://x.example")']) expect(asksInternet(source)).toMatch(/x\.example/);
    for (const source of ['<a href="https://x.example/">x</a>', 'fetch("./a.json")', `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E")`]) expect(asksInternet(source)).toBeUndefined();
  });
});
