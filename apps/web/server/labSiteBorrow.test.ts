// Borrowing another operator's pieces by address (docs/design/lab-site/README.md, section 7): the host reads the
// other site's /lab-site.json with the same guarded reading as a link and keeps only plain text and https: addresses
// on that site. A hostile list runs nothing and no read reaches a private address. Nothing is published.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { checkSiteChange } from "../src/contract/labSite.ts";
import { copyTemplate, createLab } from "./lab.ts";
import { findSite, listAddresses, readSiteList } from "./labSiteBorrow.ts";
import { publicAddress, type FetchOptions } from "./publicFetch.ts";

const template = fileURLToPath(new URL("../../../templates/lab/", import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const PUBLIC_IP = "93.184.216.34";

/** The maker's real list: a Lab with an embeddable game, one with embedding off and a hidden one, built. */
function makersList(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lab-maker-")));
  copyTemplate(template, dir);
  const put = (file: string, body: string) => (mkdirSync(join(dir, file, ".."), { recursive: true }), writeFileSync(join(dir, file), body));
  put("site/site.json", JSON.stringify({ version: 1, name: "Juniper's Lab", maker: "Juniper", pieces: [{ id: "comet", shown: true, type: "game" }, { id: "quiet", shown: true, embed: false }, { id: "secret", shown: false }] }));
  for (const [id, title] of [["comet", "Pocket Comet"], ["quiet", "Quiet"], ["secret", "Secret"]]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title, about: `About ${title}.` }));
    put(`experiments/${id}/index.html`, `<p>${title}</p>`);
  }
  put("site/covers/comet.png", "png");
  execFileSync(process.execPath, ["scripts/build-site.mjs"], { cwd: dir });
  return readFileSync(join(dir, "public-site/lab-site.json"), "utf8");
}

/** A stand-in internet: `pages` by address, each name resolved by `names`; every address connected to is recorded. */
function internet(pages: Record<string, { status?: number; location?: string; body?: string }>, names: Record<string, string[]>) {
  const asked: { url: string; ip: string }[] = [];
  const fetch: FetchOptions = {
    resolve: async (host) => names[host] ?? [],
    get: async (url, ip) => {
      asked.push({ url: url.href, ip });
      const page = pages[url.href] ?? { status: 404 };
      return { status: page.status ?? 200, location: page.location ?? null, type: "application/json", body: (async function* () { yield Buffer.from(page.body ?? ""); })(), close: () => undefined };
    }
  };
  return { fetch, asked };
}

describe("reading another Arcadia site", () => {
  it("lists the pieces its /lab-site.json offers others, with addresses on that site, read beside the address or at its root", async () => {
    expect(listAddresses("https://juniper.example/")).toEqual(["https://juniper.example/lab-site.json"]);
    expect(listAddresses("https://juniper.example/lab/?x=1#top")).toEqual(["https://juniper.example/lab/lab-site.json", "https://juniper.example/lab-site.json"]);
    const net = internet({ "https://juniper.example/lab-site.json": { body: makersList() } }, { "juniper.example": [PUBLIC_IP] });
    const site = await findSite("https://juniper.example/comet", net.fetch);
    expect(site).toEqual({
      address: "https://juniper.example/",
      name: "Juniper's Lab",
      maker: "Juniper",
      pieces: [{ id: "comet", kind: "experiment", type: "game", title: "Pocket Comet", line: "About Pocket Comet.", maker: "Juniper", page: "https://juniper.example/comet/", picture: "https://juniper.example/covers/comet.png" }]
    });
    expect(net.asked.map((a) => a.url)).toEqual(["https://juniper.example/comet/lab-site.json", "https://juniper.example/lab-site.json"]);
    // A public site that isn't an Arcadia one is a plain reason, so the app adds it as a link.
    const plain = internet({ "https://shop.example/lab-site.json": { body: "<!doctype html><p>Shop</p>" } }, { "shop.example": [PUBLIC_IP] });
    expect(await findSite("https://shop.example/", plain.fetch)).toBe("it has no Arcadia site list");
    // A name that can't be found is a reason too, so a mistyped address is still offered as a link.
    expect(await findSite("https://nowhere.example/", plain.fetch)).toBe("nowhere.example couldn't be found.");
  });

  it("keeps hostile words as plain text and only https: addresses on the maker's own site", () => {
    const hostile = JSON.stringify({
      version: 1,
      name: "<script>alert(1)</script>",
      maker: "Mallory‮\u0000<img src=x onerror=alert(1)>",
      address: "https://elsewhere.example/",
      pieces: [
        { id: "comet", kind: "experiment", title: "<b onmouseover=alert(1)>Comet</b>", line: "x".repeat(500), page: "javascript:alert(1)", picture: "http://juniper.example/a.png", embed: { player: "embed/comet/player/" } },
        { id: "far", kind: "experiment", page: "https://10.0.0.1/", picture: "https://169.254.169.254/latest", embed: { player: "x" } },
        { id: "card", kind: "post", picture: "//evil.example/a.png", page: "data:text/html,<script>1</script>", embed: { card: "x" } },
        { id: "no-embed", kind: "experiment" },
        { id: "../../etc", kind: "experiment", embed: { player: "x" } },
        { id: "odd", kind: "script", embed: { player: "x" } },
        { id: "comet", kind: "experiment", embed: { player: "x" } }
      ]
    });
    const site = readSiteList(hostile, "https://juniper.example/lab-site.json");
    if (typeof site === "string") throw new Error(site);
    expect(site.address).toBe("https://juniper.example/");
    expect(site.name).toBe("<script>alert(1)</script>");
    expect(site.maker).toBe("Mallory <img src=x onerror=alert(1)>");
    expect(site.pieces.map((p) => p.id)).toEqual(["comet", "far", "card"]);
    expect(site.pieces[0]).toMatchObject({ title: "<b onmouseover=alert(1)>Comet</b>", page: "https://juniper.example/comet/", picture: null });
    expect(site.pieces[0].line).toHaveLength(160);
    expect(site.pieces[1]).toMatchObject({ page: "https://juniper.example/far/", picture: null });
    expect(site.pieces[2]).toMatchObject({ page: "https://juniper.example/card/", picture: null });
    for (const p of site.pieces) for (const at of [p.page, p.picture].filter(Boolean)) expect(new URL(at!).origin).toBe("https://juniper.example");
    expect(readSiteList("{\"version\":2,\"pieces\":[]}", "https://juniper.example/lab-site.json")).toMatch(/no Arcadia site list this version reads/);
  });

  it("reaches no private address: not pasted, not by name, not by redirect", async () => {
    const net = internet(
      {
        "https://hop.example/lab-site.json": { status: 302, location: "https://127.0.0.1/lab-site.json" },
        "https://hop2.example/lab-site.json": { status: 301, location: "https://inside.example/lab-site.json" }
      },
      { "inside.example": ["192.168.1.9"], "hop.example": [PUBLIC_IP], "hop2.example": [PUBLIC_IP], "mixed.example": [PUBLIC_IP, "10.0.0.7"] }
    );
    await expect(findSite("https://10.0.0.1/", net.fetch)).rejects.toThrow(/this computer or a private network/);
    await expect(findSite("https://lab.local/", net.fetch)).rejects.toThrow(/isn't a public name/);
    await expect(findSite("https://inside.example/", net.fetch)).rejects.toThrow(/points at 192\.168\.1\.9/);
    await expect(findSite("https://mixed.example/", net.fetch)).rejects.toThrow(/points at 10\.0\.0\.7/);
    await expect(findSite("https://hop.example/", net.fetch)).rejects.toThrow(/127\.0\.0\.1 is this computer/);
    await expect(findSite("https://hop2.example/", net.fetch)).rejects.toThrow(/points at 192\.168\.1\.9/);
    expect(net.asked.length).toBeGreaterThan(0);
    for (const a of net.asked) expect(publicAddress(a.ip), a.url).toBe(true);
  });
});

describe("borrowing in Your site", () => {
  async function opened(pages: Record<string, { status?: number; location?: string; body?: string }>) {
    const lab = realpathSync(mkdtempSync(join(tmpdir(), "lab-borrow-")));
    copyTemplate(template, lab);
    git(lab, "init", "-q", "-b", "main");
    git(lab, "add", ".");
    git(lab, "commit", "-q", "-m", "A Lab");
    const net = internet(pages, { "juniper.example": [PUBLIC_IP], "inside.example": ["10.1.2.3"] });
    const source = { portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }), project: async () => ({ slug: "lab", title: "Lab", repoPath: lab, tasks: [] }) } as unknown as OperatorSource;
    const l = createLab({ source, stateDir: mkdtempSync(join(tmpdir(), "lab-borrow-state-")), env: { ARCADIA_LAB_SITE: "1" }, capture: async () => Buffer.alloc(0), fetch: net.fetch });
    await l.site();
    return { lab, l, net };
  }
  const entries = (lab: string) => (JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8")) as { pieces: Record<string, unknown>[] }).pieces;

  it("lists the other site's pieces, adds one read again from its maker, hides it in one tap and takes it off with Undo", async () => {
    const { lab, l, net } = await opened({ "https://juniper.example/lab-site.json": { body: makersList() } });
    for (const op of [{ op: "read-site", address: "https://juniper.example/" }, { op: "borrow", address: "https://juniper.example/", piece: "comet" }]) expect(checkSiteChange(op)).toEqual(op);
    expect(checkSiteChange({ op: "borrow", address: "http://juniper.example/", piece: "comet" })).toMatch(/https: address/);
    const read = await l.changeSite({ op: "read-site", address: "https://juniper.example/" });
    expect(read.found?.pieces.map((p) => p.id)).toEqual(["comet"]);
    expect(read.did).toEqual(["Juniper's Lab by Juniper lets others put 1 piece on their sites."]);
    expect(entries(lab).some((p) => p.kind === "borrowed")).toBe(false);

    const added = await l.changeSite({ op: "borrow", address: "https://juniper.example/", piece: "comet" });
    expect(entries(lab).find((p) => p.kind === "borrowed")).toEqual({ id: "comet", kind: "borrowed", shown: true, address: "https://juniper.example/comet/", site: "https://juniper.example/", from: "comet", show: "player", title: "Pocket Comet", line: "About Pocket Comet.", maker: "Juniper", type: "game", picture: "https://juniper.example/covers/comet.png" });
    expect(added.did[0]).toBe("Added Pocket Comet by Juniper. It keeps running from juniper.example; it goes up when you publish, and leaves by itself if Juniper takes it down.");
    expect(added.view.pieces.find((p) => p.kind === "borrowed")).toMatchObject({ id: "comet", title: "Pocket Comet", maker: "Juniper", shown: true, status: "up" });
    expect(git(lab, "status", "--porcelain")).toBe("");
    expect(net.asked.every((a) => a.ip === PUBLIC_IP)).toBe(true);

    const hidden = await l.changeSite({ op: "show", piece: "comet", shown: false });
    expect(hidden.view.pieces.find((p) => p.id === "comet")).toMatchObject({ shown: false, status: "you" });
    await l.changeSite({ op: "show", piece: "comet", shown: true });
    const gone = await l.changeSite({ op: "remove-piece", piece: "comet" });
    expect(entries(lab).some((p) => p.id === "comet")).toBe(false);
    await l.changeSite(gone.undo!);
    expect(entries(lab).find((p) => p.id === "comet")).toMatchObject({ kind: "borrowed", from: "comet" });

    await expect(l.changeSite({ op: "borrow", address: "https://juniper.example/", piece: "quiet" })).rejects.toThrow(/doesn't offer quiet for other sites now/);
    await expect(l.changeSite({ op: "read-site", address: "https://inside.example/" })).rejects.toThrow(/public https: addresses\. inside\.example points at 10\.1\.2\.3/);
  });
});
