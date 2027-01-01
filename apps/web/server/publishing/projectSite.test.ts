// Any Project's site from Operator (projectSite.ts). Nothing here publishes: Wrangler and Cloudflare are
// stand-ins, and each project is a real git repository in a temp folder, built by a real shell command.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { OPERATOR_API_PREFIX, type OperatorSource } from "../../src/contract/operator.ts";
import { PROJECT_SITE_PATH } from "../../src/contract/projectSite.ts";
import { operatorAppHandler } from "../host.ts";
import { readReleaseRecord } from "../../../../src/loop/releases.ts";
import { readSitePublish, readSiteSettings, recordSitePublish } from "../../../../src/loop/sitePublish.ts";
import { BEACON_SRC, loadsBeacon, tagFor } from "../../../../src/loop/siteCounting.ts";
import type { CountingChoice, UsageSource } from "../../../../src/loop/productUsage.ts";
import type { FetchOptions } from "../publicFetch.ts";
import { createProjectSites, guessSite, type ProjectSitesOptions, type Run, runGroup } from "./projectSite.ts";
import type { Wrangler } from "./site.ts";
import { setExperimentsOn } from "../experimentsOn.ts";
import { LAB_SITE_PUBLISH_PATH } from "../../src/contract/labSite.ts";

const OLD = "11111111-1111-4111-8111-111111111111";
const NEW = "22222222-2222-4222-8222-222222222222";
const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=Site Test", "-c", "user.email=site@test.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();

/** A project whose site is built by a shell command into dist/, with a counting script on its front page. */
function project({ counted = true, ownConfig }: { counted?: boolean; ownConfig?: string } = {}) {
  const repo = mkdtempSync(join(tmpdir(), "project-site-repo-"));
  git(repo, "init", "-q", "-b", "main");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/index.html"), `<!doctype html><title>Rover</title><link rel="stylesheet" href="/site.css">${counted ? '<script src="https://count.example/c.js"></script>' : ""}`);
  writeFileSync(join(repo, "src/site.css"), "body{background:url(/sky.png)}");
  if (ownConfig) writeFileSync(join(repo, ownConfig), ownConfig.endsWith(".toml") ? 'name = "rover-own"\n[assets]\ndirectory = "./dist"\n' : '{ "name": "rover-own", "assets": { "directory": "./dist" } }');
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "First site");
  return repo;
}

function commit(repo: string, file: string, text: string, message: string) {
  writeFileSync(join(repo, file), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
}

function keysFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), "project-site-keys-")), "keys");
  writeFileSync(file, "CLOUDFLARE_API_TOKEN=fixture-token\n", { mode: 0o600 });
  return file;
}

/** Stand-ins for Wrangler and the public address; `answer: false` is a new version that never shows up. */
function cloud({ version = "none", answer = true, out = "dist" }: { version?: string; answer?: boolean; out?: string } = {}) {
  const at = { version, answer };
  let sent: Buffer | undefined;
  const wrangler = vi.fn<Wrangler>(async (args, dir) => {
    if (args[0] === "whoami") return { kind: "ok", output: "you" };
    if (args[0] === "deployments") return at.version === "none" ? { kind: "absent" } : { kind: "ok", output: JSON.stringify({ versions: [{ version_id: at.version, percentage: 100 }] }) };
    if (args[0] === "deploy") {
      at.version = NEW;
      sent = readFileSync(join(dir, out, "index.html"));
      return { kind: "ok", output: "uploaded" };
    }
    if (args[0] === "rollback") at.version = args[1];
    return { kind: "ok" };
  });
  const get = vi.fn<NonNullable<FetchOptions["get"]>>(async (url) => ({
    status: 200, type: "text/html", location: null, close: () => {},
    body: (async function* () { yield at.answer && sent && url.searchParams.has("build") ? sent : Buffer.from("old"); })()
  }));
  return { at, wrangler, network: { resolve: async () => ["93.184.216.34"], get } };
}

function sites(repo: string, fake: ReturnType<typeof cloud>, over: Partial<ProjectSitesOptions> = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), "project-site-state-"));
  const afterPublish = vi.fn(async () => ["DEPLOY-ROVER"]);
  // The Project's own settings, as the loop keeps them: its one counting choice and its usage sources.
  const loop: { counting: CountingChoice | null; usage: UsageSource[] } = { counting: null, usage: [] };
  const made = createProjectSites({
    stateDir,
    webState: join(stateDir, "web"),
    project: (slug) => (slug === "rover" ? { title: "Rover", repoPath: repo, counting: loop.counting, usage: loop.usage } : null),
    setCounting: (_slug, counting, usage) => {
      loop.counting = counting;
      if (usage) loop.usage = usage;
    },
    dailyJobs: () => [],
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ARCADIA_SECRETS_FILE: keysFile() },
    wrangler: fake.wrangler,
    fetch: fake.network,
    afterPublish,
    ...over
  });
  return { sites: made, stateDir, afterPublish, loop };
}

const SETTINGS = {
  build: "mkdir -p dist && cp src/index.html src/site.css dist/",
  out: "dist",
  address: "https://rover.example.com/",
  worker: "rover-site",
  must: [{ label: "Visitor counting", file: "index.html", text: "count.example/c.js" }],
  counting: { choice: "counted-elsewhere" as const, where: "count.example" }
};

function piecesSite(kind?: "arcadia-lab") {
  const repo = project({ counted: false });
  mkdirSync(join(repo, "site"));
  mkdirSync(join(repo, "experiments/maze"), { recursive: true });
  writeFileSync(join(repo, "site/site.json"), JSON.stringify({ name: "Rover's pieces", pieces: [{ id: "maze", shown: false }] }));
  writeFileSync(join(repo, "experiments/maze/index.html"), "<h1>Only the shown maze goes up</h1>");
  writeFileSync(join(repo, "experiments/maze/experiment.json"), '{"title":"Maze"}');
  if (kind) writeFileSync(join(repo, "lab.json"), JSON.stringify({ kind }));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Add the piece manifest");
  return repo;
}

const PIECE_SETTINGS = { ...SETTINGS, build: "", out: "public-site", must: [] };

describe("a project's Your site", () => {
  it("opens on the manifest alone, leaves Experiments off and preserves the Lab's original route", async () => {
    const repo = piecesSite();
    const fake = cloud({ out: "public-site" });
    const { sites: made, stateDir } = sites(repo, fake);
    expect(await made.open("rover")).toMatchObject({ pieces: true, guess: { build: "", out: "public-site" } });
    expect((await made.openPieces("rover")).pieces).toMatchObject([{ id: "maze", shown: false }]);
    expect(existsSync(join(stateDir, "web", "experiments-on.json"))).toBe(false);
    const plain = sites(project(), fake).sites;
    expect((await plain.open("rover")).pieces).toBeUndefined();
    await expect(plain.openPieces("rover")).rejects.toThrow(/no Your site editor/);
    const lab = sites(piecesSite("arcadia-lab"), fake).sites;
    expect(await lab.open("rover")).toMatchObject({ lab: true, preview: null });
    await expect(lab.openPieces("rover")).rejects.toThrow(/in the Lab/);
    await expect(lab.preview("rover")).rejects.toThrow(/in the Lab/);
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("builds a retained arrangement from merged main and sends only a fresh core preview", async () => {
    const repo = piecesSite();
    const fake = cloud({ out: "public-site" });
    const { sites: made, stateDir } = sites(repo, fake);
    await made.save("rover", PIECE_SETTINGS);
    const before = (await made.preview("rover")).preview!;
    expect((await fetchPreview(made, `${before.href}play/maze/`)).status).toBe(404);
    await made.changePieces("rover", { op: "show", piece: "maze", shown: true });
    await made.changePieces("rover", { op: "arrange", page: "front", places: [{ piece: "maze", size: "large" }] });
    expect(await made.openPieces("rover")).toMatchObject({ draft: true, pages: [{ places: [{ piece: "maze", size: "large" }] }] });
    expect(readFileSync(join(repo, "site/site.json"), "utf8")).toContain('"shown":false');
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect((await made.open("rover")).preview).toBeNull();
    await expect(made.publish("rover", { build: before.id, press: before.press! })).rejects.toThrow(/pieces changed/);
    const preview = (await made.preview("rover")).preview!;
    expect((await fetchPreview(made, `${preview.href}play/maze/`)).status).toBe(200);
    expect((await fetchPreview(made, `${preview.href}experiments/maze/`)).status).toBe(404);
    expect(fake.wrangler).not.toHaveBeenCalled();
    await made.publish("rover", { build: preview.id, press: preview.press! });
    expect(readSitePublish(stateDir, "rover")).toMatchObject({ piecePlays: true, pieces: { pieces: [{ id: "maze", shown: true }] } });
    expect(fake.wrangler.mock.calls.filter(([args]) => args[0] === "deploy")).toHaveLength(1);
  });

  it("keeps a draft private if merged main changed its manifest and lets the operator restore that version", async () => {
    const repo = piecesSite();
    const fake = cloud({ out: "public-site" });
    const { sites: made } = sites(repo, fake);
    await made.save("rover", PIECE_SETTINGS);
    await made.changePieces("rover", { op: "show", piece: "maze", shown: true });
    commit(repo, "site/site.json", '{"name":"A new name on main"}', "Rename upstream");
    expect((await made.openPieces("rover")).risk).toMatch(/repository's site settings changed/);
    await expect(made.preview("rover")).rejects.toThrow(/differ from merged main/);
    expect((await made.resetPieces("rover")).draft).toBe(false);
    expect((await made.preview("rover")).preview?.press).toBeTruthy();
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("refuses to send a project's build to the Lab's address or Worker", async () => {
    const fake = cloud({ out: "public-site" });
    const labDestination = async () => ({ address: "https://lab.example.com/", worker: "lab-site" });
    const { sites: made } = sites(piecesSite(), fake, { labDestination });
    for (const patch of [{ address: "https://lab.example.com/" }, { worker: "lab-site" }]) {
      await made.save("rover", { ...PIECE_SETTINGS, ...patch });
      const preview = (await made.preview("rover")).preview!;
      await expect(made.publish("rover", { build: preview.id, press: preview.press! })).rejects.toThrow(/belongs to the Lab/);
    }
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("reads play totals only at each project's last confirmed address with a project-specific key", async () => {
    const fake = cloud();
    const repos = { rover: piecesSite(), kite: piecesSite() };
    const { sites: made, stateDir } = sites(repos.rover, fake, {
      project: (slug) => slug === "rover" || slug === "kite" ? { title: slug, repoPath: repos[slug] } : null
    });
    for (const [slug, count] of [["rover", 18], ["kite", 3]] as const) {
      const address = `https://${slug}.example.com/`;
      recordSitePublish(stateDir, slug, { address, worker: slug, sha: "1".repeat(40), buildId: "a".repeat(12), at: "2026-12-31", hashes: {}, piecePlays: true });
      fake.network.get.mockImplementationOnce(async () => ({ status: 200, type: "application/json", location: null, close: () => {},
        body: (async function* () { yield Buffer.from(JSON.stringify([{ piece: "maze", host: `${slug}.example.com`, plays: count, seconds: 0 }])); })() }));
      expect((await made.openPieces(slug)).plays).toMatchObject([{ piece: "maze", plays: count }]);
    }
    const [rover, kite] = fake.network.get.mock.calls;
    expect([rover[0].href, kite[0].href]).toEqual(["https://rover.example.com/_lab/plays", "https://kite.example.com/_lab/plays"]);
    expect(rover[3]).toMatch(/^Bearer /);
    expect(kite[3]).toMatch(/^Bearer /);
    expect(rover[3]).not.toBe(kite[3]);
  });

  it("refuses a piece site's own Wrangler config if it serves a different folder than Preview", async () => {
    const repo = piecesSite();
    commit(repo, "wrangler.jsonc", '{"name":"rover-site","assets":{"directory":"./experiments"}}', "Point at experiment sources");
    const fake = cloud({ out: "public-site" });
    const { sites: made } = sites(repo, fake);
    await made.save("rover", PIECE_SETTINGS);
    await expect(made.preview("rover")).rejects.toThrow(/must serve the Site page's built folder, public-site/);
    expect(fake.wrangler).not.toHaveBeenCalled();
  });
});

/** What a preview serves at `href`, through the module's own handler. */
async function fetchPreview(made: ReturnType<typeof createProjectSites>, href: string, headers: Record<string, string> = {}) {
  let body = "";
  const set: Record<string, string> = {};
  const res = { statusCode: 0, setHeader: (k: string, v: string) => (set[k] = v), end: (b: Buffer | string) => (body = String(b ?? "")) } as unknown as import("node:http").ServerResponse;
  await made.serve({ method: "GET", headers } as import("node:http").IncomingMessage, res, href);
  return { status: (res as unknown as { statusCode: number }).statusCode, body, headers: set };
}

describe("a project's site settings (criterion 1)", () => {
  it("guesses the build, its folder and its own Cloudflare config from the checkout", () => {
    const repo = project({ ownConfig: "wrangler.toml" });
    writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
    writeFileSync(join(repo, "package-lock.json"), "{}");
    const { guess, ownConfig } = guessSite(repo, "rover");
    expect(ownConfig).toBe("wrangler.toml");
    expect(guess.build).toBe("npm ci && npm run build");
    expect(guess.out).toBe("dist");
    expect(guess.worker).toBe("rover-own");
  });

  it("keeps the build, folder, address and what must appear in the host's settings, and refuses what isn't valid", async () => {
    const repo = project();
    const { sites: made, stateDir, loop } = sites(repo, cloud());
    expect((await made.open("rover")).settings).toBeNull();
    const view = await made.save("rover", SETTINGS);
    expect(view.settings).toEqual(SETTINGS);
    // The counting choice is the Project's own setting, the one list Releases → Counting reads.
    const { counting, ...stored } = SETTINGS;
    expect(readSiteSettings(stateDir).rover).toEqual(stored);
    expect(loop.counting).toEqual(counting);
    expect((readFileSync(join(stateDir, "sites.json")).length)).toBeGreaterThan(0);
    await expect(made.save("rover", { ...SETTINGS, out: "../elsewhere" })).rejects.toThrow(/folder inside the repository/);
    await expect(made.save("rover", { ...SETTINGS, address: "http://rover.example.com/" })).rejects.toThrow(/https/);
    await expect(made.save("rover", { ...SETTINGS, must: [{ label: "", file: "index.html" }] })).rejects.toThrow(/short name/);
  });
});

describe("Preview (criterion 2)", () => {
  it("builds merged main in a clean copy, serves that exact build and leaves the working folder's changes out", async () => {
    const repo = project();
    writeFileSync(join(repo, "src/index.html"), "<p>not committed</p>");
    const { sites: made } = sites(repo, cloud());
    await made.save("rover", SETTINGS);
    const view = await made.preview("rover");
    const preview = view.preview!;
    expect(preview.sha).toBe(git(repo, "rev-parse", "main"));
    expect(preview.missing).toEqual([]);
    expect(preview.press).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(preview.changes.first).toBe(true);
    const page = await fetchPreview(made, preview.href);
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>Rover</title>");
    expect(page.body).not.toContain("not committed");
    // Root-relative links point into the preview, and the page runs in an opaque origin.
    expect(page.body).toContain(`href="${preview.href}site.css"`);
    expect(page.headers["content-security-policy"]).toMatch(/^sandbox /);
    const css = await fetchPreview(made, `${preview.href}site.css`);
    expect(css.body).toContain(`url(${preview.href}sky.png)`);
    expect((await fetchPreview(made, preview.href.replace(/\.[^./]+\/$/, ".wrongtokenwrongtokenwrongtokenwrongtokenxyz/"))).status).toBe(404);
  });

  it("refuses a build holding experiments/ while the project's Experiments are on, and builds it as before while off", async () => {
    const repo = project();
    mkdirSync(join(repo, "experiments/maze"), { recursive: true });
    commit(repo, "experiments/maze/index.html", "<p>a trial</p>", "Start the maze");
    const { sites: made, stateDir } = sites(repo, cloud());
    // A build that copies everything, experiments/ included.
    await made.save("rover", { ...SETTINGS, build: "mkdir -p dist && cp src/index.html src/site.css dist/ && cp -R experiments dist/" });
    expect((await made.preview("rover")).preview!.missing).toEqual([]);
    setExperimentsOn(join(stateDir, "web"), "rover", true);
    await expect(made.preview("rover")).rejects.toThrow(/experiments\/maze\/index.html.*never go live by themselves/);
  });

  it("gives each page storage of its own where the browser refuses it, and leaves the real one alone", async () => {
    const repo = project();
    const { sites: made } = sites(repo, cloud());
    await made.save("rover", SETTINGS);
    const { body } = await fetchPreview(made, (await made.preview("rover")).preview!.href);
    expect(body).toMatch(/^<!doctype html><script>/);
    const script = /<script>([\s\S]*?)<\/script>/.exec(body)![1];
    // An opaque origin: reading either one throws.
    const refused = { configurable: true, get: () => { throw new Error("SecurityError"); } };
    const window = Object.defineProperties({}, { localStorage: refused, sessionStorage: refused }) as { localStorage: Storage; sessionStorage: Storage };
    runInNewContext(script, { window });
    const { localStorage } = window;
    localStorage.setItem("who", "fox");
    localStorage.setItem("n", 1 as unknown as string);
    expect([localStorage.getItem("who"), localStorage.getItem("n"), localStorage.getItem("toString"), localStorage.length]).toEqual(["fox", "1", null, 2]);
    expect(Object.keys(localStorage)).toEqual(["who", "n"]);
    localStorage.removeItem("who");
    expect(localStorage.key(0)).toBe("n");
    localStorage.clear();
    expect(localStorage.length).toBe(0);
    expect(window.sessionStorage).not.toBe(localStorage);
    const own = { localStorage: "real", sessionStorage: "real" };
    runInNewContext(script, { window: own });
    expect(own).toEqual({ localStorage: "real", sessionStorage: "real" });
  });

  it("says what changed since the live version", async () => {
    const repo = project();
    const fake = cloud();
    const { sites: made } = sites(repo, fake);
    await made.save("rover", SETTINGS);
    const first = (await made.preview("rover")).preview!;
    await made.publish("rover", { build: first.id, press: first.press! });
    commit(repo, "src/site.css", "body{color:red}", "Make the sky red");
    const second = (await made.preview("rover")).preview!;
    expect(second.changes.first).toBe(false);
    expect(second.changes.commits).toEqual([expect.stringMatching(/^[0-9a-f]{7,} Make the sky red$/)]);
    expect(second.changes.changed).toEqual(["site.css"]);
    expect(second.changes.added).toEqual([]);
  });

  it("refuses Publish, saying what, when something that must appear is missing", async () => {
    const repo = project({ counted: false });
    const fake = cloud();
    const { sites: made } = sites(repo, fake);
    await made.save("rover", { ...SETTINGS, must: [...SETTINGS.must, { label: "The feed", file: "feed.xml" }] });
    const preview = (await made.preview("rover")).preview!;
    expect(preview.missing).toEqual(["Visitor counting: index.html doesn't contain “count.example/c.js”", "The feed: the build has no feed.xml"]);
    expect(preview.press).toBeNull();
    await expect(made.publish("rover", { build: preview.id, press: "anything" })).rejects.toThrow(/Publish is refused: Visitor counting: index.html doesn't contain .*The feed: the build has no feed.xml/);
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("says why when the build fails, and keeps nothing", async () => {
    const repo = project();
    const { sites: made } = sites(repo, cloud());
    await made.save("rover", { ...SETTINGS, build: "echo broke-here >&2; exit 3" });
    await expect(made.preview("rover")).rejects.toThrow(/build failed.*broke-here/);
    expect((await made.open("rover")).preview).toBeNull();
  });
});

describe("Publish (criteria 3 and 4)", () => {
  it("sends only on the press the preview carries, once, and a newer build needs a new press", async () => {
    const repo = project();
    const fake = cloud();
    const { sites: made } = sites(repo, fake);
    await made.save("rover", SETTINGS);
    const first = (await made.preview("rover")).preview!;
    await expect(made.publish("rover", { build: first.id, press: "not-the-press" })).rejects.toThrow(/your press on this exact preview/);
    const second = (await made.preview("rover")).preview!;
    // The first preview's press doesn't publish the newer build, and the older build is gone.
    await expect(made.publish("rover", { build: first.id, press: first.press! })).rejects.toThrow(/isn't the latest/);
    await expect(made.publish("rover", { build: second.id, press: first.press! })).rejects.toThrow(/your press on this exact preview/);
    expect(fake.wrangler).not.toHaveBeenCalled();
    const done = await made.publish("rover", { build: second.id, press: second.press! });
    expect(done.view.live?.buildId).toBe(second.id);
    expect(done.view.preview?.press).toBeNull();
    // The same press again publishes nothing.
    await expect(made.publish("rover", { build: second.id, press: second.press! })).rejects.toThrow(/your press on this exact preview/);
    expect(fake.wrangler.mock.calls.filter(([args]) => args[0] === "deploy")).toHaveLength(1);
  });

  it("refuses a preview whose saved files changed on the host", async () => {
    const repo = project();
    const fake = cloud();
    const { sites: made, stateDir } = sites(repo, fake);
    await made.save("rover", SETTINGS);
    const preview = (await made.preview("rover")).preview!;
    writeFileSync(join(stateDir, "web/site-builds/rover", preview.id, "copy/dist/site.css"), "tampered");
    await expect(made.publish("rover", { build: preview.id, press: preview.press! })).rejects.toThrow(/saved preview changed/);
    expect(fake.wrangler.mock.calls.some(([args]) => args[0] === "deploy")).toBe(false);
  });

  it("confirms the new version at its address, records the release and lets the deploy step close", async () => {
    const repo = project();
    const fake = cloud();
    const { sites: made, stateDir, afterPublish } = sites(repo, fake);
    await made.save("rover", SETTINGS);
    const preview = (await made.preview("rover")).preview!;
    const done = await made.publish("rover", { build: preview.id, press: preview.press! });
    expect(fake.network.get.mock.calls.at(-1)![0].href).toBe(`https://rover.example.com/?build=${preview.id}`);
    expect(done.said[0]).toBe(`The new version (${preview.sha.slice(0, 7)}) answers at https://rover.example.com/.`);
    expect(done.said).toContain(`Recorded as release ${preview.sha.slice(0, 12)} on the Releases page.`);
    expect(done.said).toContain("The waiting deploy step closed by itself (1 step).");
    expect(afterPublish).toHaveBeenCalledTimes(1);
    expect(readSitePublish(stateDir, "rover")).toMatchObject({ sha: preview.sha, buildId: preview.id, address: "https://rover.example.com/", worker: "rover-site" });
    const [entry] = readReleaseRecord(stateDir);
    expect(entry).toMatchObject({ kind: "release", project: "rover", product: "Rover", channel: "site:https://rover.example.com/", version: preview.sha.slice(0, 12), previous: null, link: "https://rover.example.com/" });
    expect(entry.firstUsableAt).not.toBeNull();
    // Without its own config, the site's folder is what goes: the written config serves dist.
    const written = JSON.parse(readFileSync(join(stateDir, "web/site-builds/rover", preview.id, "copy/wrangler.jsonc"), "utf8"));
    expect(written).toMatchObject({ name: "rover-site", assets: { directory: "./dist" }, routes: [{ pattern: "rover.example.com", custom_domain: true }] });
  });

  it("puts the old version back and says so when the new one doesn't answer, recording no release", async () => {
    const repo = project();
    const fake = cloud({ version: OLD, answer: false });
    const { sites: made, stateDir, afterPublish } = sites(repo, fake);
    await made.save("rover", SETTINGS);
    const preview = (await made.preview("rover")).preview!;
    await expect(made.publish("rover", { build: preview.id, press: preview.press! })).rejects.toThrow(/didn't answer at the chosen address\. Arcadia put the old site back\./);
    expect(fake.at.version).toBe(OLD);
    expect(readReleaseRecord(stateDir)).toEqual([]);
    expect(readSitePublish(stateDir, "rover")).toBeNull();
    expect(afterPublish).not.toHaveBeenCalled();
    // Trying again is a new press on the same preview.
    const again = (await made.open("rover")).preview!;
    expect(again.id).toBe(preview.id);
    expect(again.press).not.toBe(preview.press);
  }, 20_000);

  it("keeps a site's own Cloudflare config and deploys with it as it is", async () => {
    const repo = project({ ownConfig: "wrangler.toml" });
    const fake = cloud();
    const { sites: made, stateDir } = sites(repo, fake);
    await made.save("rover", { ...SETTINGS, worker: undefined });
    const view = await made.preview("rover");
    expect(view.ownConfig).toBe("wrangler.toml");
    const preview = view.preview!;
    await made.publish("rover", { build: preview.id, press: preview.press! });
    const copy = join(stateDir, "web/site-builds/rover", preview.id, "copy");
    expect(fake.wrangler.mock.calls.find(([args]) => args[0] === "deploy")![0]).toEqual(["deploy", "--config", "wrangler.toml"]);
    expect(fake.wrangler.mock.calls.find(([args]) => args[0] === "deployments")![0]).toContain("rover-own");
    expect(readFileSync(join(copy, "wrangler.toml"), "utf8")).toBe(readFileSync(join(repo, "wrangler.toml"), "utf8"));
    expect(existsSync(join(copy, "wrangler.jsonc"))).toBe(false);
  });

  it("refuses an existing Worker it can't tell is this site's, until the settings name it", async () => {
    const repo = project();
    const fake = cloud({ version: OLD });
    const { sites: made } = sites(repo, fake);
    await made.save("rover", { ...SETTINGS, worker: undefined });
    const preview = (await made.preview("rover")).preview!;
    await expect(made.publish("rover", { build: preview.id, press: preview.press! })).rejects.toThrow(/already live in Cloudflare at another address.*name the Worker in the site's settings/);
    expect(fake.wrangler.mock.calls.some(([args]) => args[0] === "deploy")).toBe(false);
  });
});

describe("only the verified operator's press, in the app (criterion 3)", () => {
  async function app(repo: string, fake: ReturnType<typeof cloud>) {
    const { sites: made, stateDir } = sites(repo, fake);
    const source = { portfolio: async () => ({ projects: [] }) } as unknown as OperatorSource;
    const server = createServer(operatorAppHandler({ source, sites: made, authenticateActivation: (req) => req.headers["x-fixture-operator"] === "yes", distDir: mkdtempSync(join(tmpdir(), "site-dist-")) }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async (body: unknown, who: "operator" | "agent" | "other-site" = "operator", path = PROJECT_SITE_PATH) => {
      const headers: Record<string, string> = who === "operator" ? { origin: url, "sec-fetch-site": "same-origin", "x-fixture-operator": "yes" }
        // A worker or script on the host: no verified operator, whatever it sends.
        : who === "agent" ? {} : { origin: url, "sec-fetch-site": "same-origin" };
      const res = await fetch(`${url}${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    };
    return { url, stateDir, post, close: () => (server.closeAllConnections(), server.close()) };
  }

  it("reads for anyone, but saves, previews and publishes only for the verified operator in the app", async () => {
    const repo = project();
    const fake = cloud();
    const h = await app(repo, fake);
    try {
      expect((await h.post({ op: "open", project: "rover" }, "agent")).status).toBe(200);
      for (const who of ["agent", "other-site"] as const) {
        expect((await h.post({ op: "save", project: "rover", settings: SETTINGS }, who)).status).toBe(403);
        expect((await h.post({ op: "preview", project: "rover" }, who)).status).toBe(403);
      }
      expect((await h.post({ op: "save", project: "rover", settings: SETTINGS })).status).toBe(200);
      const preview = (await h.post({ op: "preview", project: "rover" })).body.preview;
      // The preview opens from the app's own server, sandboxed.
      const page = await fetch(`${h.url}${preview.href}`);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-security-policy")).toMatch(/^sandbox /);
      expect(await page.text()).toContain("<title>Rover</title>");
      // Holding the exact press isn't enough without the operator.
      const press = { op: "publish", project: "rover", build: preview.id, press: preview.press };
      expect((await h.post(press, "agent")).status).toBe(403);
      expect((await h.post(press, "other-site")).status).toBe(403);
      expect(fake.wrangler).not.toHaveBeenCalled();
      const done = await h.post(press);
      expect(done.status).toBe(200);
      expect(done.body.view.live.buildId).toBe(preview.id);
      expect((await h.post(press)).status).toBe(409);
    } finally {
      h.close();
    }
  });

  it("has one verified press route for a project made of pieces", async () => {
    const fake = cloud({ out: "public-site" });
    const h = await app(piecesSite(), fake);
    try {
      expect((await h.post({ op: "open-pieces", project: "rover" })).status).toBe(200);
      const toggle = { op: "change-pieces", project: "rover", change: { op: "show", piece: "maze", shown: true } };
      expect((await h.post(toggle, "agent")).status).toBe(403);
      expect((await h.post(toggle)).status).toBe(200);
      expect((await h.post({ op: "save", project: "rover", settings: PIECE_SETTINGS })).status).toBe(200);
      const preview = (await h.post({ op: "preview", project: "rover" })).body.preview;
      const press = { op: "publish", project: "rover", build: preview.id, press: preview.press };
      expect((await h.post(press, "agent")).status).toBe(403);
      expect((await h.post(press, "operator", LAB_SITE_PUBLISH_PATH)).status).toBe(503);
      expect(fake.wrangler).not.toHaveBeenCalled();
      expect((await h.post(press)).status).toBe(200);
      expect((await h.post(press)).status).toBe(409);
    } finally {
      h.close();
    }
  });
});

// Counting a new site from its first Publish. The daily report's config is a made-up one in a temp folder;
// the tags are made up too, and nothing reads a key or calls Cloudflare.
const ACCOUNT = "a".repeat(32);
const ROVER_TAG = "b".repeat(32);
const SHARED_TAG = "c".repeat(32);
const TOKEN = "d".repeat(32);

/** A site that is its folder as it is (site/), with a games folder, and what else `files` adds. */
function plainSite(files: Record<string, string> = {}) {
  const repo = mkdtempSync(join(tmpdir(), "project-site-count-"));
  git(repo, "init", "-q", "-b", "main");
  const all: Record<string, string> = {
    "site/index.html": "<!doctype html><title>Rover</title><body><h1>Rover</h1></body>",
    "site/about/index.html": "<!doctype html><title>About</title><body><p>About</p></body>",
    "site/games/index.html": "<!doctype html><title>Games</title><body><p>Play</p></body>",
    ...files
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    writeFileSync(join(repo, file), text);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Site");
  return repo;
}

/** The daily report's config, with its account, email, key name and a hand-made entry. */
function reportConfig(sites: unknown[] = [{ key: "martianrover", name: "martianrover.com", url: "https://martianrover.com/", siteTag: SHARED_TAG, host: ["martianrover.com", "www.martianrover.com"], events: true }]) {
  const file = join(mkdtempSync(join(tmpdir(), "project-site-report-")), "sites.json");
  const config = { accountTag: ACCOUNT, dataset: "site_events", tokenKeychainService: "example.site-analytics", email: { from: "Reports <r@example.com>", to: "you@example.com", keychainService: "example.resend" }, sites };
  writeFileSync(file, `${JSON.stringify(config, null, "\t")}\n`, { mode: 0o600 });
  return { file, config };
}

const COUNTED = (over: Record<string, unknown> = {}) => ({
  build: "", out: "site", address: "https://rover.example.com/", worker: "rover-site", must: [],
  counting: { choice: "counted" as const, token: TOKEN, siteTag: ROVER_TAG, hosts: ["rover.example.com"], skip: ["games"], ...over }
});

describe("finding the Cloudflare beacon in site scripts", () => {
  it.each([
    ["a var initializer", `var url = "${BEACON_SRC}"; tag.src = url;`],
    ["a let initializer", `let url = "${BEACON_SRC}"; tag.setAttribute("src", url);`],
    ["concatenation", 'const host = "https://static.cloudflareinsights.com"; tag.src = host + "/beacon.min.js";'],
    ["template interpolation", 'const host = "static.cloudflareinsights.com"; const url = `https://${host}/beacon.min.js`; tag.src = url;']
  ])("recognizes %s", (_name, script) => {
    expect(loadsBeacon(script)).toBe(true);
  });

  it("ignores a beacon URL in a comment, example string or unused initializer", () => {
    expect(loadsBeacon(`/* tag.src = "${BEACON_SRC}"; */ const example = 'tag.src = "${BEACON_SRC}"'; const unused = "${BEACON_SRC}"; tag.src = "/icon.svg";`)).toBe(false);
  });
});

describe("counting a new site from its first Publish", () => {
  it("asks for the counting choice in setup, and refuses settings without one", async () => {
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }));
    const { counting: _none, ...without } = COUNTED();
    await expect(made.save("rover", without)).rejects.toThrow(/whether the site's visits are counted/);
    await expect(made.save("rover", { ...without, counting: { choice: "not-counted", reason: " " } })).rejects.toThrow(/reason/);
    await expect(made.save("rover", COUNTED({ hosts: [] }))).rejects.toThrow(/address filter/);
    await expect(made.save("rover", COUNTED({ token: "not-a-token" }))).rejects.toThrow(/public token/);
    expect((await made.open("rover")).counting.label).toBe("Needs a choice");
  });

  it("writes a counted site into the daily report's config and keeps its account, email, key name and hand-made entries", async () => {
    const { file, config } = reportConfig();
    const out = mkdtempSync(join(tmpdir(), "project-site-reports-"));
    const { sites: made, loop, stateDir } = sites(plainSite(), cloud({ out: "site" }), { dailyJobs: () => [{ config: file, out }] });
    const view = await made.save("rover", COUNTED({ config: file }));
    expect(view.counting).toMatchObject({ choice: "counted", label: "Visits are counted", report: { state: "written" }, step: null });
    const after = JSON.parse(readFileSync(file, "utf8"));
    const { sites: before, ...top } = config;
    expect(after).toMatchObject(top);
    expect(Object.keys(after)).toEqual(Object.keys(config));
    expect(after.sites[0]).toEqual(before[0]);
    expect(after.sites[1]).toEqual({ events: false, key: "rover", name: "Rover", url: "https://rover.example.com/", siteTag: ROVER_TAG, host: "rover.example.com", ownHosts: ["rover.example.com"], addedBy: "arcadia" });
    expect(readFileSync(file, "utf8")).toContain('\n\t"accountTag"');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // The choice is the Project's, and its daily source is added so Customers and Releases check it.
    expect(loop.counting).toEqual({ choice: "counted" });
    expect(loop.usage).toEqual([{ kind: "site-analytics", report: join(out, "latest.json"), site: "rover" }]);
    // The token and the tag are public; the host's settings keep them, owner-only.
    expect(readSiteSettings(stateDir).rover.counting).toEqual({ token: TOKEN, siteTag: ROVER_TAG, hosts: ["rover.example.com"], skip: ["games"], config: file });
    // Saving again changes nothing; choosing not counted takes only Arcadia's own entry out.
    await made.save("rover", COUNTED({ config: file }));
    expect(JSON.parse(readFileSync(file, "utf8")).sites).toHaveLength(2);
    const off = await made.save("rover", { ...COUNTED(), counting: { choice: "not-counted", reason: "It promises no tracking", config: file } });
    expect(off.counting).toMatchObject({ label: "Not counted", words: "It promises no tracking", report: { state: "removed" } });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(config);
  });

  it("leaves a bad config alone and names it, and keeps a hand-made entry of the same key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "project-site-bad-"));
    const bad = join(dir, "sites.json");
    writeFileSync(bad, "{ not json");
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }));
    const view = await made.save("rover", COUNTED({ config: bad }));
    expect(view.counting.report).toEqual({ state: "bad", words: `The daily report's config, ${bad}, can't be used: it isn't readable JSON. It was left as it is.` });
    expect(readFileSync(bad, "utf8")).toBe("{ not json");
    const { file } = reportConfig([{ key: "rover", name: "Rover by hand", siteTag: ROVER_TAG, events: false }]);
    const before = readFileSync(file, "utf8");
    expect((await made.save("rover", COUNTED({ config: file }))).counting.report?.state).toBe("hand-made");
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("adds Cloudflare's public tag to every page but the folders left out, before the files are fixed, and leaves it out of the preview", async () => {
    const fake = cloud({ out: "site" });
    const { sites: made } = sites(plainSite(), fake);
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    expect(preview.tag).toEqual({ added: 2, own: false, skip: ["games"] });
    expect(preview.refused).toEqual([]);
    expect(preview.press).toBeTruthy();
    const shown = await fetchPreview(made, preview.href);
    expect(shown.body).not.toContain("cloudflareinsights");
    expect(shown.body).toContain("left out of the preview");
    await made.publish("rover", { build: preview.id, press: preview.press! });
    const sent = String(readFileSync(join(fake.wrangler.mock.calls.find(([args]) => args[0] === "deploy")![1], "site", "index.html")));
    expect(sent).toContain(`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${TOKEN}"}'></script></body>`);
    const dir = fake.wrangler.mock.calls.find(([args]) => args[0] === "deploy")![1];
    expect(readFileSync(join(dir, "site", "about", "index.html"), "utf8")).toContain("cloudflareinsights");
    expect(readFileSync(join(dir, "site", "games", "index.html"), "utf8")).not.toContain("cloudflareinsights");
  });

  it("never counts a site twice: a build that counts itself is left as it is", async () => {
    const own = '<script defer src="/analytics.js" data-token="x"></script>';
    const repo = plainSite({
      "site/index.html": `<!doctype html><body><h1>Rover</h1>${own}</body>`,
      "site/about/index.html": `<!doctype html><body><p>About</p>${own}</body>`,
      "site/analytics.js": "const b=document.createElement('script');b.src='https://static.cloudflareinsights.com/beacon.min.js';"
    });
    const { sites: made } = sites(repo, cloud({ out: "site" }));
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    expect(preview.tag).toEqual({ added: 0, own: true, skip: ["games"] });
    expect(preview.refused).toEqual([]);
    expect(preview.press).toBeTruthy();
  });

  it("allows Preview and Publish with duplicate tags in skipped folders", async () => {
    const doubled = tagFor(TOKEN).repeat(2);
    const fake = cloud({ out: "site" });
    const { sites: made } = sites(plainSite({
      "site/games/index.html": doubled,
      "site/embed/rover/index.html": doubled
    }), fake);
    await made.save("rover", COUNTED({ skip: ["games", "embed/rover"] }));

    const preview = (await made.preview("rover")).preview!;
    expect(preview.refused).toEqual([]);
    expect(preview.tag).toEqual({ added: 2, own: false, skip: ["games", "embed/rover"] });
    expect(preview.press).toBeTruthy();
    await made.publish("rover", { build: preview.id, press: preview.press! });
    expect(fake.wrangler.mock.calls.some(([args]) => args[0] === "deploy")).toBe(true);
  });

  const loader = "games/chunks/[slug]+@.js";
  const fromLoader = `the Cloudflare script tag and ${loader}`;
  it.each([
    { second: `<script src=//static.cloudflareinsights.com/beacon.min.js/v123></script>`, from: "the Cloudflare script tag" },
    { second: `<script src="../${loader}?v=2" defer></script>`, from: fromLoader },
    { second: '<script src="../games/chunks/%5bslug%5d%2b%40.js?v=2" defer></script>', from: fromLoader }
  ])("names a doubled page at Preview and refuses Publish before Wrangler ($second)", async ({ second, from }) => {
    const fake = cloud({ out: "site" });
    const { sites: made } = sites(plainSite({
      "site/index.html": tagFor(TOKEN),
      "site/about/index.html": tagFor(TOKEN) + second,
      [`site/${loader}`]: `const beaconURL = "${BEACON_SRC}"; const tag = document.createElement("script"); tag.src = beaconURL; document.body.append(tag);`
    }), fake);
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    const warning = `about/index.html loads Cloudflare's counting tag more than once (from ${from}). Take out the extra tag or the script that adds it, so the page counts visits once`;
    expect(preview.refused).toEqual([warning]);
    expect(preview.tag?.added).toBe(0);
    expect(preview.press).toBeNull();
    await expect(made.publish("rover", { build: preview.id, press: "x" })).rejects.toThrow(warning);
    expect(fake.network.get).not.toHaveBeenCalled();
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("lets a fixed build publish even when the live page still loads two tags", async () => {
    const tag = tagFor(TOKEN);
    const fake = cloud({ out: "site" });
    fake.network.get.mockImplementationOnce(async () => ({
      status: 200, type: "text/html", location: null, close: () => {},
      body: (async function* () { yield Buffer.from(tag + tag); })()
    }));
    const { sites: made } = sites(plainSite({
      "site/index.html": `<!-- ${tag} --><template>${tag}</template><script>// example.src = "${BEACON_SRC}";\nconst x = "/logo.png"; document.querySelector("img").src = x;</script>${tag}`,
      "site/about/index.html": `<script>const tag = document.createElement("script"); tag.src = "${BEACON_SRC}"; document.body.append(tag);</script>`
    }), fake);
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    expect(preview.refused).toEqual([]);
    expect(preview.tag).toMatchObject({ own: true, added: 0 });
    expect(preview.press).toBeTruthy();
    await made.publish("rover", { build: preview.id, press: preview.press! });
    expect(fake.wrangler.mock.calls.some(([args]) => args[0] === "deploy")).toBe(true);
  });

  it("refuses a doubled build saved by an older Preview", async () => {
    const fake = cloud({ out: "site" });
    const { sites: made, stateDir } = sites(plainSite({ "site/index.html": tagFor(TOKEN).repeat(2) }), fake);
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    const file = join(stateDir, "web", "site-builds", "rover", preview.id, "build.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...record, refused: [], press: "older-press" }));
    await expect(made.publish("rover", { build: preview.id, press: "older-press" })).rejects.toThrow(
      "index.html loads Cloudflare's counting tag more than once"
    );
    expect(fake.wrangler).not.toHaveBeenCalled();
  });

  it("lets a build that counts itself leave frames uncounted, with their own strict policy, and still wants its front page counted", async () => {
    const own = '<script defer src="/analytics.js" data-token="x"></script>';
    const files = {
      "site/index.html": `<!doctype html><body><h1>Rover</h1>${own}</body>`,
      "site/about/index.html": `<!doctype html><body><p>About</p>${own}</body>`,
      "site/embed/rover/index.html": "<!doctype html><body>A frame for other sites</body>",
      "site/analytics.js": "const b=document.createElement('script');b.src='https://static.cloudflareinsights.com/beacon.min.js';",
      "site/_headers": "/*\n  Content-Security-Policy: frame-ancestors 'self'\n/embed/*\n  ! Content-Security-Policy\n  Content-Security-Policy: default-src 'none'; script-src 'self'\n"
    };
    const { sites: made } = sites(plainSite(files), cloud({ out: "site" }));
    await made.save("rover", COUNTED());
    const preview = (await made.preview("rover")).preview!;
    expect(preview.tag).toEqual({ added: 0, own: true, uncounted: 1, skip: ["games"] });
    expect(preview.refused).toEqual([]);
    expect(preview.press).toBeTruthy();

    const blocked = sites(plainSite({ ...files, "site/_headers": "/about/\n  Content-Security-Policy: default-src 'self'\n" }), cloud({ out: "site" })).sites;
    await blocked.save("rover", COUNTED());
    expect((await blocked.preview("rover")).preview!.refused).toEqual([expect.stringContaining("The site's security policy in _headers blocks Cloudflare's tag")]);
    const front = sites(plainSite({ ...files, "site/index.html": "<!doctype html><body>Uncounted</body>" }), cloud({ out: "site" })).sites;
    await front.save("rover", COUNTED());
    expect((await front.preview("rover")).preview!.refused).toEqual([expect.stringContaining("Visits are counted, but index.html has no Cloudflare tag")]);
  });

  it("is active from a Preview's press until its build ends, so the app's own restart waits for it", async () => {
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }));
    await made.save("rover", COUNTED());
    expect(made.active()).toBe(false);
    const building = made.preview("rover");
    expect(made.active()).toBe(true);
    await building;
    expect(made.active()).toBe(false);
    await expect(made.publish("rover", { build: "000000000000", press: "x" })).rejects.toThrow();
    expect(made.active()).toBe(false);
  });

  it("refuses Publish, with the reason, when a counted site lacks the tag, its security policy blocks it, or an uncounted site has one", async () => {
    const fake = cloud({ out: "site" });
    const { sites: made } = sites(plainSite(), fake);
    await made.save("rover", COUNTED({ token: undefined }));
    const none = (await made.preview("rover")).preview!;
    expect(none.refused).toEqual(["Visits are counted, but the build has no Cloudflare tag and no public token to add one. Add the token in the site's settings"]);
    expect(none.press).toBeNull();
    await expect(made.publish("rover", { build: none.id, press: "x" })).rejects.toThrow(/Publish is refused: Visits are counted, but the build has no Cloudflare tag/);

    const strict = sites(plainSite({ "site/_headers": "/*\n  Content-Security-Policy: default-src 'self'\n" }), fake).sites;
    await strict.save("rover", COUNTED());
    expect((await strict.preview("rover")).preview!.refused).toEqual([
      "The site's security policy in _headers blocks Cloudflare's tag: its scripts must allow https://static.cloudflareinsights.com, and its connections must allow https://cloudflareinsights.com"
    ]);
    const meta = sites(plainSite({ "site/index.html": `<!doctype html><head><meta http-equiv="Content-Security-Policy" content="script-src 'self' https://static.cloudflareinsights.com; connect-src 'self'"></head><body>Hi</body>` }), fake).sites;
    await meta.save("rover", COUNTED());
    expect((await meta.preview("rover")).preview!.refused).toEqual(["The site's security policy in index.html blocks Cloudflare's tag: its connections must allow https://cloudflareinsights.com"]);

    const uncounted = sites(plainSite({ "site/about/index.html": `<body><script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${TOKEN}"}'></script></body>` }), fake).sites;
    await uncounted.save("rover", { ...COUNTED(), counting: { choice: "not-counted", reason: "No tracking promised" } });
    const tagged = (await uncounted.preview("rover")).preview!;
    expect(tagged.tag).toBeNull();
    expect(tagged.refused).toEqual(["This site is marked not counted, but Cloudflare's counting tag is in about/index.html. Take it out, or choose counted"]);
    expect(fake.wrangler.mock.calls.filter(([args]) => args[0] === "deploy")).toHaveLength(0);
  });

  it("refuses Publish of a site set up before the choice was asked, until one is made", async () => {
    const { sites: made, stateDir } = sites(plainSite(), cloud({ out: "site" }));
    writeFileSync(join(stateDir, "sites.json"), JSON.stringify({ rover: { build: "", out: "site", address: "https://rover.example.com/", must: [] } }));
    const view = await made.preview("rover");
    expect(view.counting.label).toBe("Needs a choice");
    expect(view.preview!.refused).toEqual(["Choose whether this site's visits are counted, in its settings"]);
    expect(view.preview!.press).toBeNull();
  });

  it("says on the site's page that visits are counted", async () => {
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }));
    const view = await made.save("rover", COUNTED());
    expect(view.counting.label).toBe("Visits are counted");
    expect(view.counting.words).toBe("With Cloudflare Web Analytics. When the build has no counting of its own, Preview adds Cloudflare's public tag to its pages, leaving games out.");
  });

  it("needs each site sharing a tag to have its own address filter", async () => {
    const { file } = reportConfig([{ key: "martianrover", name: "martianrover.com", url: "https://martianrover.com/", siteTag: SHARED_TAG, events: false }]);
    const before = readFileSync(file, "utf8");
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }));
    const view = await made.save("rover", COUNTED({ siteTag: SHARED_TAG, config: file }));
    expect(view.counting.report).toEqual({ state: "bad", words: "martianrover shares this Cloudflare tag and has no address filter in the daily report's config, so its numbers would include this site's. Give it a host there; nothing was written." });
    expect(readFileSync(file, "utf8")).toBe(before);
    const overlap = reportConfig().file;
    expect((await made.save("rover", COUNTED({ siteTag: SHARED_TAG, hosts: ["www.martianrover.com"], config: overlap }))).counting.report?.words).toMatch(/already filters on www\.martianrover\.com/);
    const filtered = reportConfig().file;
    expect((await made.save("rover", COUNTED({ siteTag: SHARED_TAG, hosts: ["arcade.martianrover.com"], config: filtered }))).counting.report?.state).toBe("written");
  });

  it("gives a new domain one prepared step for its Cloudflare tag, and a domain already counted its tag", async () => {
    const { file } = reportConfig();
    const { sites: made } = sites(plainSite(), cloud({ out: "site" }), { dailyJobs: () => [{ config: file, out: "/nowhere" }] });
    const fresh = await made.save("rover", COUNTED({ token: undefined, siteTag: undefined, config: file }));
    expect(fresh.counting.step).toEqual({
      page: `https://dash.cloudflare.com/${ACCOUNT}/web-analytics`,
      access: "Add rover.example.com as a site, choose Enable with JS Snippet installation, then open Manage site",
      keyPlace: "the public token (after \"token\" in the snippet) and the site tag go in this site's counting settings; neither is a secret",
      minutes: 5
    });
    expect(fresh.counting.report).toMatchObject({ state: "waiting" });
    const sibling = await made.save("rover", { ...COUNTED({ token: undefined, siteTag: undefined, config: file, hosts: ["arcade.martianrover.com"] }), address: "https://arcade.martianrover.com/" });
    expect(sibling.counting.guess.siteTag).toBe(SHARED_TAG);
  });
});

describe("the newest merge, built by itself", () => {
  const EVERY = 1e8;
  /** A site that watches for merges, and the sites it said were ready. */
  async function watched(repo = project(), fake = cloud(), over: Partial<ProjectSitesOptions> = {}) {
    const ready: string[] = [];
    const made = sites(repo, fake, { onReady: (site) => void ready.push(site.title), ...over });
    await made.sites.save("rover", SETTINGS);
    made.sites.watch(EVERY);
    await made.sites.look("rover");
    return { ...made, repo, fake, ready };
  }
  const publishNow = async (made: ReturnType<typeof sites>["sites"]) => {
    const preview = (await made.open("rover")).preview!;
    return made.publish("rover", { build: preview.id, press: preview.press! });
  };

  it("builds a merge's preview, says how far behind live is, and publishes nothing", async () => {
    const { sites: made, repo, fake, ready } = await watched();
    expect((await made.open("rover")).latest).toMatchObject({ state: "ready", liveBehind: null, previewBehind: 0 });
    expect(ready).toEqual(["Rover's newest version is ready to look at and publish."]);
    expect((await publishNow(made)).view.latest).toMatchObject({ state: "live", liveBehind: 0 });
    expect(made.waiting()).toEqual([]);
    const sends = fake.wrangler.mock.calls.length;
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    commit(repo, "src/site.css", "body{color:blue}", "Make it blue");
    await made.look("rover");
    const view = await made.open("rover");
    expect(view.latest).toMatchObject({ state: "ready", liveBehind: 2, previewBehind: 0, liveElsewhere: false });
    expect(view.preview).toMatchObject({ sha: git(repo, "rev-parse", "main"), changes: { changed: ["site.css"] } });
    expect(made.waiting()).toMatchObject([{ project: "rover", state: "ready", changes: 2, title: "Rover has 2 new changes ready to look at and publish." }]);
    expect(fake.wrangler.mock.calls.length).toBe(sends);
    // Merges close together ring once; the page always shows the newest.
    expect(ready).toHaveLength(1);
  });

  it("asks for nothing when a merge changes nothing a visitor gets", async () => {
    const { sites: made, repo } = await watched();
    await publishNow(made);
    commit(repo, "NOTES.md", "notes", "Write notes");
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "same", liveBehind: 1 });
    expect(made.waiting()).toEqual([]);
  });

  it("still asks when only the site's own Worker changed", async () => {
    const repo = project({ ownConfig: "wrangler.toml" });
    const { sites: made } = await watched(repo);
    await publishNow(made);
    commit(repo, "worker.js", "export default {}", "Change the Worker");
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "ready", liveBehind: 1 });
  });

  it("reads what is live from the site itself when it was published another way", async () => {
    let at = Date.now();
    const fake = cloud();
    const { sites: made, repo } = await watched(project(), fake, { now: () => new Date(at) });
    await publishNow(made);
    const first = git(repo, "rev-parse", "main");
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    const other = git(repo, "rev-parse", "main");
    commit(repo, "src/site.css", "body{color:blue}", "Make it blue");
    const serve = (html: string) => fake.network.get.mockImplementation(async () => ({ status: 200, type: "text/html", location: null, close: () => {}, body: (async function* () { yield Buffer.from(html); })() }));
    serve(`<title>Rover</title><!-- arcadia-site-commit:${other} -->`);
    at += 10 * 60_000;
    await made.look("rover");
    await made.look("rover");
    let view = await made.open("rover");
    expect(view.latest).toMatchObject({ state: "ready", liveElsewhere: true, liveSha: other, liveBehind: 1 });
    expect(view.preview!.changes.commits).toHaveLength(1);
    // With no mark at all it says that it can't tell, never an old number.
    serve("<title>Rover</title>");
    at += 10 * 60_000;
    await made.look("rover");
    await made.look("rover");
    view = await made.open("rover");
    expect(view.live!.sha).toBe(first);
    expect(view.latest).toMatchObject({ state: "ready", liveElsewhere: true, liveSha: null, liveBehind: null });
    expect(view.preview!.changes).toMatchObject({ unknown: true, commits: [] });
    expect(made.waiting()).toMatchObject([{ changes: null }]);
  });

  it("tries a failed build once more by itself, then says why until a newer merge", async () => {
    const repo = project();
    const { sites: made } = await watched(repo);
    git(repo, "mv", "src/index.html", "src/home.html");
    git(repo, "commit", "-q", "-m", "Lose the front page");
    await made.look("rover");
    expect(made.waiting()).toEqual([]);
    await made.look("rover");
    expect(made.waiting()).toMatchObject([{ state: "failed", title: "Rover's newest version didn't build." }]);
    expect((await made.open("rover")).latest!.why).toMatch(/build failed/);
    git(repo, "mv", "src/home.html", "src/index.html");
    git(repo, "commit", "-q", "-m", "Bring it back");
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "ready", why: null });
  });

  it("keeps serving the preview someone has open when a newer one is built, but publishes only the newest", async () => {
    const { sites: made, repo } = await watched();
    const open = (await made.open("rover")).preview!;
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    await made.look("rover");
    expect((await fetchPreview(made, open.href)).status).toBe(200);
    await expect(made.publish("rover", { build: open.id, press: open.press! })).rejects.toThrow(/isn't the latest/);
  });

  it("keeps a ping held for the night until it is taken, then says it once", async () => {
    let quiet = true;
    const said: string[] = [];
    const { sites: made } = await watched(project(), cloud(), { onReady: (site) => (quiet ? false : void said.push(site.title)) });
    await made.look("rover");
    expect(said).toEqual([]);
    quiet = false;
    await made.look("rover");
    await made.look("rover");
    expect(said).toEqual(["Rover's newest version is ready to look at and publish."]);
  });

  it("refuses a Publish at once while a newer version is being built, and sends nothing", async () => {
    const { sites: made, repo, fake } = await watched();
    const open = (await made.open("rover")).preview!;
    const sends = fake.wrangler.mock.calls.length;
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    const building = made.look("rover");
    await vi.waitFor(async () => expect((await made.open("rover")).latest!.state).toBe("building"), { interval: 2 });
    await expect(made.publish("rover", { build: open.id, press: open.press! })).rejects.toThrow(/newer version is being built/);
    await building;
    expect(fake.wrangler.mock.calls.length).toBe(sends);
  });

  it("says the project's folder is gone instead of looking forever", async () => {
    const repo = project();
    const { sites: made } = sites(repo, cloud());
    await made.save("rover", SETTINGS);
    rmSync(repo, { recursive: true });
    made.watch(EVERY);
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "checking", problem: expect.stringMatching(/folder isn't on this host/) as string });
  });

  it("leaves nothing of a build running when its time is up", async () => {
    const built = await runGroup("/bin/sh", ["-c", "sleep 60 & echo $!; wait"], { cwd: tmpdir(), env: { PATH: process.env.PATH }, timeoutMs: 500 });
    expect(built.ok).toBe(false);
    expect(built.out).toMatch(/so it was stopped/);
    const pid = Number(built.out.split("\n")[0]);
    // Ended, though a container may keep its name until something collects it.
    await vi.waitFor(() => expect(() => {
      if (/^State:\s+Z/m.test(existsSync(`/proc/${pid}/status`) ? readFileSync(`/proc/${pid}/status`, "utf8") : "")) throw new Error("ended");
      process.kill(pid, 0);
    }).toThrow());
  });

  it.skipIf(process.platform !== "linux")("ends a build's turn even when a helper that left its group holds the output", async () => {
    const from = Date.now();
    expect((await runGroup("/bin/sh", ["-c", "setsid sleep 4 & echo built; wait"], { cwd: tmpdir(), env: { PATH: process.env.PATH }, timeoutMs: 500 })).ok).toBe(false);
    expect(Date.now() - from).toBeLessThan(3000);
  });

  it("names a version published another way by its files, even when its front page didn't change", async () => {
    let at = Date.now();
    const fake = cloud();
    const { sites: made, repo } = await watched(project(), fake, { now: () => new Date(at) });
    await publishNow(made);
    const front = readFileSync(join(repo, "src/index.html"));
    for (const color of ["red", "blue", "green"]) commit(repo, "src/site.css", `body{color:${color}}`, `Make it ${color}`);
    const blue = git(repo, "rev-parse", "main~1");
    const sends = fake.wrangler.mock.calls.length;
    fake.network.get.mockImplementation(async (url) => ({
      status: url.pathname === "/" || url.pathname === "/site.css" ? 200 : 404, type: "text/html", location: null, close: () => {},
      body: (async function* () { yield url.pathname === "/" ? front : Buffer.from("body{color:blue}"); })()
    }));
    at += 10 * 60_000;
    await made.look("rover");
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ liveElsewhere: true, liveSha: null, liveNaming: true });
    for (let i = 0; i < 4; i++) await made.look("rover");
    const view = await made.open("rover");
    expect(view.latest).toMatchObject({ state: "ready", liveElsewhere: true, liveSha: blue, liveBehind: 1, previewBehind: 0 });
    expect(view.latest!.liveNaming).toBeUndefined();
    expect(view.preview!.changes.commits).toHaveLength(1);
    expect(fake.wrangler.mock.calls.length).toBe(sends);
  });

  it("keeps Publish for a newest version that is only known to be live by its files", async () => {
    let at = Date.now();
    const fake = cloud();
    const { sites: made, repo } = await watched(project(), fake, { now: () => new Date(at) });
    await publishNow(made);
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    const front = readFileSync(join(repo, "src/index.html"));
    fake.network.get.mockImplementation(async (url) => ({
      status: 200, type: "text/html", location: null, close: () => {},
      body: (async function* () { yield url.pathname === "/" ? front : Buffer.from("body{color:red}"); })()
    }));
    at += 10 * 60_000;
    for (let i = 0; i < 4; i++) await made.look("rover");
    const view = await made.open("rover");
    expect(view.latest).toMatchObject({ state: "same", liveElsewhere: true, liveBehind: 0 });
    expect(view.preview!.press).toBeTruthy();
    expect(made.waiting()).toEqual([]);
  });

  it("builds a site whose Worker is made only when it is published", async () => {
    const repo = project({ ownConfig: "wrangler.jsonc" });
    commit(repo, "wrangler.jsonc", '{ "name": "rover-own", "main": "build/worker/shim.mjs", "assets": { "directory": "./dist" } }', "Add a Worker");
    const { sites: made } = await watched(repo);
    expect((await made.open("rover")).latest).toMatchObject({ state: "ready", why: null });
  });

  it("keeps what it read of a live version's files while one of them won't answer", async () => {
    let at = Date.now();
    const fake = cloud();
    const repo = project();
    const { sites: made } = sites(repo, fake, { now: () => new Date(at) });
    await made.save("rover", { ...SETTINGS, build: "mkdir -p dist && cp src/* dist/" });
    made.watch(EVERY);
    await made.look("rover");
    await publishNow(made);
    for (let i = 1; i < 30; i++) writeFileSync(join(repo, `src/f${i}.txt`), `${i}`);
    commit(repo, "src/f0.txt", "0", "Add thirty files");
    const front = readFileSync(join(repo, "src/index.html"));
    const asked: string[] = [];
    fake.network.get.mockImplementation(async (url) => {
      asked.push(url.pathname);
      const path = url.pathname.slice(1);
      const down = path === "site.css";
      return {
        status: down ? 500 : 200, type: "text/html", location: null, close: () => {},
        body: (async function* () { yield path === "" ? front : down ? Buffer.from("down") : readFileSync(join(repo, "src", path)); })()
      };
    });
    at += 10 * 60_000;
    for (let i = 0; i < 12; i++) await made.look("rover");
    // Each of the thirty once; only the one that is down is asked for again.
    expect(asked.filter((path) => /^\/f\d/.test(path))).toHaveLength(30);
    expect(asked.filter((path) => path === "/site.css").length).toBeGreaterThan(1);
  });

  it("doesn't take one old page from a cache for another publish", async () => {
    let at = Date.now();
    const fake = cloud();
    const { sites: made } = await watched(project(), fake, { now: () => new Date(at) });
    await publishNow(made);
    fake.network.get.mockImplementationOnce(async () => ({ status: 200, type: "text/html", location: null, close: () => {}, body: (async function* () { yield Buffer.from("<title>Old</title>"); })() }));
    at += 10 * 60_000;
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "live", liveElsewhere: false });
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "live", liveElsewhere: false });
  });

  it("says it can't get the newest merge when the fetch fails, and builds it once it can", async () => {
    let down = false;
    const repo = project();
    const real: Run = (file, args, opts) => new Promise((resolve) => execFile(file, args, { cwd: opts.cwd, env: opts.env }, (error, out, err) => resolve({ ok: !error, out: `${out}${err}`.trim() })));
    const flaky: Run = (file, args, opts) => (down && args.includes("rev-parse") ? Promise.resolve({ ok: false, out: "" }) : real(file, args, opts));
    const { sites: made } = await watched(repo, cloud(), { run: flaky });
    await publishNow(made);
    commit(repo, "src/site.css", "body{color:red}", "Make it red");
    down = true;
    await made.look("rover");
    expect((await made.open("rover")).latest!.problem).toMatch(/keeps trying/);
    down = false;
    await made.look("rover");
    expect((await made.open("rover")).latest).toMatchObject({ state: "ready", problem: null });
  });

  it("builds nothing by itself until it is told to watch", async () => {
    const { sites: made } = sites(project(), cloud());
    await made.save("rover", SETTINGS);
    expect(await made.open("rover")).toMatchObject({ latest: null, preview: null });
    expect(made.waiting()).toEqual([]);
    expect(made.active()).toBe(false);
  });
});
