import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { checkSiteChange } from "../src/contract/labSite.ts";
import { copyTemplate, createLab } from "./lab.ts";
import { SHIPPED_FILES, deployRisk, pendingChanges, siteFiles, type Capture } from "./labSite.ts";
import type { Picture } from "./pictures.ts";

const template = fileURLToPath(new URL("../../../templates/lab/", import.meta.url));
const earlier = fileURLToPath(new URL("../../../tests/fixtures/lab-earlier/", import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

/**
 * A Lab made before sites: no site/ or site builder, and #3520's wrangler.jsonc, which served experiments/
 * (tests/fixtures/lab-earlier/), with a hand-written worker and two experiments.
 */
function earlierLab(): string {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), "lab-site-")));
  copyTemplate(template, lab);
  for (const gone of ["site", "scripts/site", "scripts/build-site.mjs", "scripts/serve-site.mjs"]) rmSync(join(lab, gone), { recursive: true, force: true });
  copyFileSync(join(earlier, "wrangler.jsonc"), join(lab, "wrangler.jsonc"));
  writeFileSync(join(lab, "worker/index.js"), "// My own worker, changed by hand.\nexport default { fetch: (r, env) => env.ASSETS.fetch(r) };\n");
  mkdirSync(join(lab, "experiments/kites"));
  writeFileSync(join(lab, "experiments/kites/index.html"), "<h1>Kites</h1>");
  writeFileSync(join(lab, "experiments/kites/experiment.json"), '{ "title": "Kites" }\n');
  git(lab, "init", "-q", "-b", "main");
  git(lab, "add", ".");
  git(lab, "commit", "-q", "-m", "An earlier Lab");
  return lab;
}

function labOn(path: string, opts: { capture?: Capture; site?: boolean; pictures?: Map<string, Picture> } = {}) {
  const source = { portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }), project: async () => ({ slug: "lab", title: "Lab", repoPath: path, tasks: [] }) } as unknown as OperatorSource;
  const stateDir = mkdtempSync(join(tmpdir(), "lab-site-state-"));
  return createLab({ source, stateDir, env: opts.site === false ? { ARCADIA_LAB_SITE: "0" } : {}, capture: opts.capture ?? (async () => PNG), pictures: opts.pictures && { held: (id) => opts.pictures!.get(id) ?? null } });
}
const site = (lab: string) => JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8")) as { pieces: { id: string; shown?: boolean }[]; pages?: Record<string, unknown>[] };
const subjects = (lab: string) => git(lab, "log", "--format=%s").split("\n");

describe("the template's site files", () => {
  it("are each on record as shipped, so a Lab holding this version is brought up to date by the next", () => {
    const template = fileURLToPath(new URL("../../../templates/lab", import.meta.url));
    const current = Object.fromEntries(siteFiles(template).map((t) => [t, createHash("sha256").update(readFileSync(join(template, t))).digest("hex").slice(0, 16)]));
    // Failing? You changed a template file: add its new hash at the end of its list in labSite.ts, and keep the others.
    expect(Object.fromEntries(Object.keys(current).map((t) => [t, SHIPPED_FILES[t]?.at(-1)]))).toEqual(current);
  });
});

describe("Your site", () => {
  it.each([["show", "shown"], ["embed", "embed"]])("requires a boolean for %s", (op, key) => {
    const change = { op, piece: "hello" };
    for (const value of [true, false]) {
      const body = { ...change, [key]: value };
      expect(checkSiteChange(body)).toEqual(body);
    }
    expect(checkSiteChange({ ...change, [key]: "false" })).toMatch(/^Send /);
    expect(checkSiteChange(change)).toMatch(/^Send /);
  });

  it("brings a Lab made earlier up to date on opening: site files added, every experiment hidden, a hand-changed file left and named", async () => {
    const lab = earlierLab();
    const view = await labOn(lab).site();
    expect(site(lab).pieces).toEqual([
      { id: "hello", kind: "experiment", shown: false },
      { id: "kites", kind: "experiment", shown: false }
    ]);
    expect(readFileSync(join(lab, "wrangler.jsonc"), "utf8")).toBe(readFileSync(join(template, "wrangler.jsonc"), "utf8"));
    expect(existsSync(join(lab, "scripts/build-site.mjs")) && existsSync(join(lab, "scripts/site/shell.js"))).toBe(true);
    expect(readFileSync(join(lab, "worker/index.js"), "utf8")).toMatch(/changed by hand/);
    expect(view.did.join(" ")).toMatch(/Left worker\/index\.js as it is: it was changed by hand/);
    expect(view.pieces.map((p) => [p.id, p.shown, p.status])).toEqual([
      ["hello", false, "you"],
      ["kites", false, "you"]
    ]);
    expect(view.pages).toEqual([{ id: "front", title: "Front page", layout: "front", pieces: 0, places: [] }]);
    expect(view.risk).toBeNull();
    expect(subjects(lab)[0]).toBe("Add the files for the Lab's own site");
    expect(git(lab, "status", "--porcelain")).toBe("");
    // Opening again adds nothing and still names the hand-changed file.
    const again = await labOn(lab).site();
    expect(subjects(lab)).toHaveLength(2);
    expect(again.did).toEqual(["Left worker/index.js as it is: it was changed by hand."]);
  });

  it("names the file while the Lab's own deploy files could still publish experiments/", async () => {
    const lab = earlierLab();
    writeFileSync(join(lab, "wrangler.jsonc"), readFileSync(join(lab, "wrangler.jsonc"), "utf8").replace('"lab"', '"my-lab"'));
    git(lab, "commit", "-q", "-am", "Rename the worker by hand");
    const view = await labOn(lab).site();
    expect(view.risk).toMatch(/^wrangler\.jsonc doesn't serve only public-site\/ and could still publish every experiment/);
    expect(view.did.join(" ")).toMatch(/Left wrangler\.jsonc/);

    const fresh = realpathSync(mkdtempSync(join(tmpdir(), "lab-risk-")));
    copyTemplate(template, fresh);
    expect(deployRisk(fresh)).toBeNull();
    writeFileSync(join(fresh, ".github/workflows/ship.yml"), "jobs:\n  ship:\n    steps:\n      - run: npx --yes wrangler@4 deploy\n");
    expect(deployRisk(fresh)).toMatch(/^\.github\/workflows\/ship\.yml deploys the Lab on a push/);
    writeFileSync(join(fresh, ".github/workflows/ship.yml"), "# never: npx wrangler deploy\njobs: {}\n");
    expect(deployRisk(fresh)).toBeNull();
    writeFileSync(join(fresh, "wrangler.toml"), 'name = "lab"\n');
    expect(deployRisk(fresh)).toMatch(/^wrangler\.toml /);
  });

  it("saves and commits each change; two changes at the same moment both survive", async () => {
    const lab = earlierLab();
    const host = labOn(lab);
    await host.site();
    const [a, b] = await Promise.all([host.changeSite({ op: "show", piece: "hello", shown: true }), host.changeSite({ op: "show", piece: "kites", shown: true })]);
    expect(a.did[0]).toBe("hello goes up when you publish.");
    expect(b.view.pieces.filter((p) => p.shown).map((p) => p.id)).toEqual(["hello", "kites"]);
    expect(site(lab).pieces.filter((p) => p.shown).map((p) => p.id)).toEqual(["hello", "kites"]);
    expect(b.view.pending).toBe(2);
    const quiet = await host.changeSite({ op: "hot", hot: false });
    expect([b.view.hot, quiet.view.hot, quiet.view.pending, (site(lab) as { hot?: boolean }).hot]).toEqual([true, false, 3, false]);
    await host.changeSite({ op: "embed", piece: "kites", embed: false });
    expect(subjects(lab)).toEqual(expect.arrayContaining(["Site: hello goes up when you publish", "Site: kites goes up when you publish", "Site: Others can't put kites on their sites"]));
    expect(git(lab, "status", "--porcelain")).toBe("");
  });

  it("adds, renames, lays out and removes a page, and Undo brings it back", async () => {
    const lab = earlierLab();
    const host = labOn(lab);
    await host.site();
    await host.changeSite({ op: "add-page", title: "Games", layout: "gallery" });
    await host.changeSite({ op: "rename-page", page: "games", title: "My games" });
    const laid = await host.changeSite({ op: "layout", page: "games", layout: "wall" });
    expect(laid.view.pages.map((p) => [p.id, p.title, p.layout])).toEqual([
      ["front", "Front page", "front"],
      ["games", "My games", "wall"]
    ]);
    await expect(host.changeSite({ op: "add-page", title: "Kites", layout: "feed" })).rejects.toThrow(/"kites" is already an experiment's address\. Try "kites-2"/);
    await expect(host.changeSite({ op: "add-page", title: "Play", layout: "feed" })).rejects.toThrow(/kept for the site itself/);
    const removed = await host.changeSite({ op: "remove-page", page: "front" });
    expect(removed.view.pages.map((p) => p.id)).toEqual(["games"]);
    await expect(host.changeSite({ op: "remove-page", page: "games" })).rejects.toThrow(/at least one page/);
    const back = await host.changeSite(removed.undo!);
    expect(back.view.pages.map((p) => p.id)).toEqual(["front", "games"]);
    expect(site(lab).pages).toEqual([{ id: "front", layout: "front" }, { id: "games", title: "My games", layout: "wall" }]);
    expect(checkSiteChange(JSON.parse(JSON.stringify(removed.undo)))).toEqual(removed.undo);
  });

  it("captures a piece's picture on this host, lets the operator replace it, and a failed capture leaves the title card", async () => {
    const lab = earlierLab();
    const seen: string[] = [];
    let fail = true;
    const host = labOn(lab, {
      capture: async (experiments, name) => {
        seen.push(join(experiments, name));
        if (fail) throw new Error("Chromium isn't installed");
        return PNG;
      },
      pictures: new Map([["pic1", { id: "pic1", type: "image/webp", bytes: Buffer.from("RIFF0000WEBP") } as unknown as Picture]])
    });
    await host.site();
    const shown = await host.changeSite({ op: "show", piece: "hello", shown: true });
    expect(shown.did.join(" ")).toMatch(/Taking hello's picture on this computer; until then it shows its title card/);
    // Switching on attempts an automatic capture, and the operator can retry explicitly.
    const failed = await host.changeSite({ op: "capture", piece: "hello" });
    expect(seen).toEqual([join(lab, "experiments/hello"), join(lab, "experiments/hello")]);
    expect(failed.did[0]).toBe("Couldn't take hello's picture (Chromium isn't installed); it keeps its title card.");
    expect(failed.view.pieces[0].cover).toBeNull();
    fail = false;
    const took = await host.changeSite({ op: "capture", piece: "hello" });
    expect(readFileSync(join(lab, "site/covers/hello.png"))).toEqual(PNG);
    expect(took.view.pieces[0].cover).toMatch(/^\/api\/v1\/lab\/site\/cover\/hello\?v=\d+$/);
    expect((await host.siteCover("hello"))?.type).toBe("image/png");
    const mine = await host.changeSite({ op: "cover", piece: "hello", picture: "pic1" });
    expect(mine.did[0]).toBe("hello has your picture now.");
    expect(existsSync(join(lab, "site/covers/hello.png"))).toBe(false);
    expect(readFileSync(join(lab, "site/covers/hello.webp"), "utf8")).toBe("RIFF0000WEBP");
    expect(subjects(lab).slice(0, 2)).toEqual(["Use the operator's picture for hello", "Take a picture of hello for the site"]);
    expect(git(lab, "status", "--porcelain")).toBe("");
  });

  it("automatically saves a picture for a newly shown experiment on main", async () => {
    const lab = earlierLab();
    const host = labOn(lab);
    await host.site();
    await host.changeSite({ op: "show", piece: "hello", shown: true });
    await vi.waitFor(async () => {
      expect((await host.site()).did).toContain("Took hello's picture from it running.");
    });
    expect((await host.siteCover("hello"))?.bytes).toEqual(PNG);
    expect(subjects(lab)[0]).toBe("Take a picture of hello for the site");
  });

  it("keeps site changes moving during automatic capture and refuses to save on another branch", async () => {
    const lab = earlierLab();
    let releasePicture!: () => void;
    const picture = new Promise<Buffer>((resolve) => {
      releasePicture = () => resolve(PNG);
    });
    const capture = vi.fn(() => picture);
    const host = labOn(lab, { capture });
    await host.site();
    await host.changeSite({ op: "show", piece: "hello", shown: true });
    expect(capture).toHaveBeenCalledOnce();
    try {
      await host.changeSite({ op: "add-page", title: "Games", layout: "gallery" });
      git(lab, "checkout", "-qb", "draft");
    } finally {
      releasePicture();
    }
    const head = git(lab, "rev-parse", "HEAD");
    await vi.waitFor(async () => {
      expect((await host.site()).did.join(" ")).toContain("The Lab's folder is on branch draft");
    });
    expect(git(lab, "rev-parse", "HEAD")).toBe(head);
    expect(await host.siteCover("hello")).toBeNull();
    expect(git(lab, "status", "--porcelain")).toBe("");
  });

  it("is available by default and stays off with ARCADIA_LAB_SITE=0", async () => {
    const lab = earlierLab();
    const host = labOn(lab, { site: false });
    await expect(host.site()).rejects.toThrow(/Your site is off/);
    expect((await host.view()).site).toBeUndefined();
    expect(existsSync(join(lab, "site"))).toBe(false);
    expect((await labOn(lab).view()).site).toBe(true);
  });

  it("counts the changes only the operator can see against the last publish", () => {
    const doc = { pieces: [{ id: "a", shown: true }, { id: "b", shown: false }, { id: "c", shown: true }], pages: [{ id: "front", layout: "front" }] };
    expect(pendingChanges(doc, null)).toBe(3);
    expect(pendingChanges(doc, structuredClone(doc))).toBe(0);
    expect(pendingChanges({ ...doc, look: "night", pieces: [{ id: "a", shown: false }, { id: "c", shown: true }] }, doc)).toBe(2);
  });
});

describe("Arrange a page and Add to your site", () => {
  const html = '<title>Ignored</title><meta property="og:title" content="Kite shop"><meta name="description" content="Kites for every wind"><meta property="og:image" content="/k.png">';
  const fetch = {
    resolve: async (host: string) => (host === "kites.example" ? ["93.184.216.34"] : host === "inside.example" ? ["192.168.1.9"] : []),
    get: async (url: URL) => ({ status: 200, location: null, type: url.pathname.endsWith(".png") ? "image/png" : "text/html", body: (async function* () { yield url.pathname.endsWith(".png") ? PNG : Buffer.from(html); })(), close: () => undefined })
  };
  async function opened(siteIris?: (prompt: string) => Promise<string>) {
    const lab = earlierLab();
    const source = { portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }), project: async () => ({ slug: "lab", title: "Lab", repoPath: lab, tasks: [] }) } as unknown as OperatorSource;
    const l = createLab({ source, stateDir: mkdtempSync(join(tmpdir(), "lab-site-state-")), env: { ARCADIA_LAB_SITE: "1" }, capture: async () => PNG, fetch, siteIris });
    await l.site();
    await l.changeSite({ op: "show", piece: "hello", shown: true });
    await l.changeSite({ op: "show", piece: "kites", shown: true });
    return { lab, l };
  }

  it("arranges a page by its places, refuses an unknown piece, and Undo puts the places back", async () => {
    const { lab, l } = await opened();
    expect((await l.site()).pages[0].places).toEqual([{ piece: "hello", size: "small" }, { piece: "kites", size: "small" }]);
    const report = await l.changeSite({ op: "arrange", page: "front", places: [{ piece: "kites", size: "large" }, { piece: "hello", size: "small" }] });
    expect(site(lab).pages?.[0]).toEqual({ id: "front", layout: "front", places: [{ piece: "kites", size: "large" }, { piece: "hello", size: "small" }] });
    expect(report.undo).toEqual({ op: "arrange", page: "front", places: null });
    await l.changeSite(report.undo!);
    expect(site(lab).pages?.[0]).toEqual({ id: "front", layout: "front" });
    await expect(l.changeSite({ op: "arrange", page: "front", places: [{ piece: "nope", size: "small" }] })).rejects.toThrow(/no piece called nope/);
    expect(checkSiteChange({ op: "arrange", page: "front", places: [{ piece: "hello", size: "huge" }] })).toMatch(/^Send /);
  });

  it("sends words to Iris and applies only her arrangement and look, checked, as a change with Undo", async () => {
    const prompts: string[] = [];
    const iris = async (prompt: string) => (prompts.push(prompt), JSON.stringify({ say: "Kites first, big, in a sunset.", places: [{ piece: "kites", size: "large" }, { piece: "ghost", size: "large" }, { piece: "hello", size: "medium" }], look: { label: "Sunset", base: "newsprint", scheme: "light", colors: { paper: "#ffffff", ink: "#eeeeee", accent: "#ff7a00" } }, pieces: [{ id: "hello", shown: false }], name: "Hacked" }));
    const { lab, l } = await opened(iris);
    const before = site(lab);
    const report = await l.changeSite({ op: "ask", page: "front", words: "Kites first and big, with a sunset look" });
    expect(prompts[0]).toContain('"Kites first and big, with a sunset look"');
    const after = site(lab) as ReturnType<typeof site> & { name: string; look: { label: string; colors: Record<string, string> } };
    expect(after.pages?.[0].places).toEqual([{ piece: "kites", size: "large" }, { piece: "hello", size: "medium" }]);
    expect(after.pieces).toEqual(before.pieces);
    expect(after.name).toBe("Lab");
    expect(after.look.label).toBe("Sunset");
    const { contrast } = await import("./labSite.ts");
    expect(contrast(after.look.colors.ink, after.look.colors.paper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", after.look.colors.accent)).toBeGreaterThanOrEqual(4.5);
    expect(report.did.join(" ")).toMatch(/Iris: Kites first[\s\S]*Left out 1 place[\s\S]*the words were too faint to read \(1\.2:1\), so they are darker now[\s\S]*Undo puts it back/);
    expect(report.view.look).toMatchObject({ label: "Sunset", made: true });
    await l.changeSite(report.undo!);
    // Back as it was: the one front page (now written out) without places, and no look of its own.
    expect(site(lab)).toEqual({ ...before, pages: [{ id: "front", layout: "front" }] });
  });

  it("refuses a look that isn't colours with a plain reason, and keeps the words when Iris can't answer", async () => {
    const { lab, l } = await opened(async () => JSON.stringify({ look: { colors: { ink: "dark blue" } } }));
    const refused = await l.changeSite({ op: "ask", page: "front", words: "dark blue words" });
    expect(refused.did).toEqual(['Iris gave ink as "dark blue", which isn\'t a colour, so the look stays as it was.', "Nothing on the page or in the look changed."]);
    expect(refused.undo).toBeUndefined();
    expect((site(lab) as { look?: unknown }).look).toBeUndefined();
    await l.changeSite({ op: "arrange", look: { label: "Pale", base: "newsprint", scheme: "light", colors: { ink: "#fbf2e0" } } });
    const { contrast } = await import("./labSite.ts");
    expect(contrast((site(lab) as unknown as { look: { colors: { ink: string } } }).look.colors.ink, "#fbf2e1")).toBeGreaterThanOrEqual(4.5);
    const down = await opened(async () => Promise.reject(new Error("she took too long.")));
    await expect(down.l.changeSite({ op: "ask", page: "front", words: "bigger" })).rejects.toThrow("Iris couldn't answer (she took too long.). Your words are kept, and tapping still works.");
    const none = await opened();
    await expect(none.l.changeSite({ op: "ask", page: "front", words: "bigger" })).rejects.toThrow(/Iris isn't on this host[\s\S]*tapping still works/);
    await none.l.changeSite({ op: "arrange", page: "front", places: [{ piece: "hello", size: "large" }] });
    expect(site(none.lab).pages?.[0].places).toEqual([{ piece: "hello", size: "large" }]);
  });

  it("turns an https: address into a shown link with its title, line and picture, which the operator can change", async () => {
    const { lab, l } = await opened();
    const report = await l.changeSite({ op: "add-link", address: "https://kites.example/shop" });
    const link = report.view.pieces.find((p) => p.kind === "link")!;
    expect(link).toMatchObject({ id: "kites-example", title: "Kite shop", line: "Kites for every wind", address: "https://kites.example/shop", shown: true, status: "up" });
    expect(readFileSync(join(lab, "site/covers/kites-example.png"))).toEqual(PNG);
    const edited = await l.changeSite({ op: "edit-piece", piece: "kites-example", title: "My kites", line: "" });
    expect(edited.view.pieces.find((p) => p.id === "kites-example")).toMatchObject({ title: "My kites", line: null });
    await l.changeSite(edited.undo!);
    expect(site(lab).pieces.find((p) => p.id === "kites-example")).toMatchObject({ title: "Kite shop", line: "Kites for every wind" });
    await expect(l.changeSite({ op: "add-link", address: "https://10.0.0.1/" })).rejects.toThrow(/public https: addresses\. 10\.0\.0\.1 is this computer or a private network/);
    const inside = await l.changeSite({ op: "add-link", address: "https://inside.example/" });
    expect(inside.did.join(" ")).toMatch(/Couldn't read inside\.example \(inside\.example points at 192\.168\.1\.9/);
    expect(existsSync(join(lab, "site/covers/inside-example.png"))).toBe(false);
  });

  it("keeps a post as one dated file in site/posts/, edits and removes it with Undo, and lists the feed newest first", async () => {
    const { lab, l } = await opened();
    const made = await l.changeSite({ op: "add-post", title: "Kites are back", words: "The wind is up.\n\nCome and fly." });
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    expect(readFileSync(join(lab, "site/posts/kites-are-back.md"), "utf8")).toBe(`---\ntitle: Kites are back\ndate: ${today}\n---\nThe wind is up.\n\nCome and fly.\n`);
    expect(made.view.pieces.find((p) => p.id === "kites-are-back")).toMatchObject({ kind: "post", shown: true, date: today, words: "The wind is up.\n\nCome and fly." });
    const edited = await l.changeSite({ op: "edit-post", piece: "kites-are-back", title: "Kites are back", words: "Calm today." });
    expect(readFileSync(join(lab, "site/posts/kites-are-back.md"), "utf8")).toContain(`date: ${today}\n---\nCalm today.`);
    await l.changeSite(edited.undo!);
    expect(readFileSync(join(lab, "site/posts/kites-are-back.md"), "utf8")).toContain("The wind is up.");
    await l.changeSite({ op: "add-page", title: "Kite wall", layout: "wall" });
    const front = [{ piece: "hello", size: "small" }, { piece: "kites-are-back", size: "large" }] as const;
    const wall = [{ piece: "kites-are-back", size: "medium" }] as const;
    await l.changeSite({ op: "arrange", page: "front", places: [...front] });
    await l.changeSite({ op: "arrange", page: "kite-wall", places: [...wall] });
    const gone = await l.changeSite({ op: "remove-piece", piece: "kites-are-back" });
    expect(existsSync(join(lab, "site/posts/kites-are-back.md"))).toBe(false);
    expect(git(lab, "status", "--porcelain")).toBe("");
    const remaining = gone.view.pages.find((p) => p.id === "front")!.places;
    const rearranged = await l.changeSite({ op: "arrange", page: "front", places: remaining.map((p) => ({ ...p, size: "medium" })) });
    expect(rearranged.view.pages.find((p) => p.id === "front")?.places).toEqual([{ piece: "hello", size: "medium" }]);
    expect(gone.view.pages.find((p) => p.id === "kite-wall")?.places).toEqual([]);
    const undo = checkSiteChange(JSON.parse(JSON.stringify(gone.undo)));
    if (typeof undo === "string") throw new Error(undo);
    await l.changeSite(undo);
    expect(site(lab).pages?.map((p) => p.places)).toEqual([
      [{ piece: "hello", size: "medium" }, front[1]],
      wall,
    ]);
    expect(readFileSync(join(lab, "site/posts/kites-are-back.md"), "utf8")).toContain("The wind is up.");
    expect(subjects(lab)[0]).toMatch(/^Site: Brought kites-are-back back/);
    // Each post carries its file's date, which the feed sorts by, newest first.
    writeFileSync(join(lab, "site/posts/old.md"), "---\ndate: 2020-01-01\n---\nLong ago.\n");
    writeFileSync(join(lab, "site/site.json"), JSON.stringify({ ...site(lab), pieces: [...site(lab).pieces, { id: "old", kind: "post", shown: true }] }));
    expect((await l.site()).pieces.filter((p) => p.kind === "post").map((p) => p.date)).toEqual([today, "2020-01-01"]);
  });
});
