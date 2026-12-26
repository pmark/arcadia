import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { checkSiteChange } from "../src/contract/labSite.ts";
import { copyTemplate, createLab } from "./lab.ts";
import { deployRisk, pendingChanges, type Capture } from "./labSite.ts";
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
  return createLab({ source, stateDir, env: opts.site === false ? {} : { ARCADIA_LAB_SITE: "1" }, capture: opts.capture ?? (async () => PNG), pictures: opts.pictures && { held: (id) => opts.pictures!.get(id) ?? null } });
}
const site = (lab: string) => JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8")) as { pieces: { id: string; shown?: boolean }[]; pages?: Record<string, unknown>[] };
const subjects = (lab: string) => git(lab, "log", "--format=%s").split("\n");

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
    expect(view.pages).toEqual([{ id: "front", title: "Front page", layout: "front", pieces: 0 }]);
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

  it("stays off without ARCADIA_LAB_SITE=1", async () => {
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
