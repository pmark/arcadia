// Any Project's site from Operator (projectSite.ts). Nothing here publishes: Wrangler and Cloudflare are
// stand-ins, and each project is a real git repository in a temp folder, built by a real shell command.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { OPERATOR_API_PREFIX, type OperatorSource } from "../../src/contract/operator.ts";
import { PROJECT_SITE_PATH } from "../../src/contract/projectSite.ts";
import { operatorAppHandler } from "../host.ts";
import { readReleaseRecord } from "../../../../src/loop/releases.ts";
import { readSitePublish, readSiteSettings } from "../../../../src/loop/sitePublish.ts";
import type { FetchOptions } from "../publicFetch.ts";
import { createProjectSites, guessSite, type ProjectSitesOptions } from "./projectSite.ts";
import type { Wrangler } from "./site.ts";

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
  const made = createProjectSites({
    stateDir,
    webState: join(stateDir, "web"),
    project: (slug) => (slug === "rover" ? { title: "Rover", repoPath: repo } : null),
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ARCADIA_SECRETS_FILE: keysFile() },
    wrangler: fake.wrangler,
    fetch: fake.network,
    afterPublish,
    ...over
  });
  return { sites: made, stateDir, afterPublish };
}

const SETTINGS = {
  build: "mkdir -p dist && cp src/index.html src/site.css dist/",
  out: "dist",
  address: "https://rover.example.com/",
  worker: "rover-site",
  must: [{ label: "Visitor counting", file: "index.html", text: "count.example/c.js" }]
};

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
    const { sites: made, stateDir } = sites(repo, cloud());
    expect((await made.open("rover")).settings).toBeNull();
    const view = await made.save("rover", SETTINGS);
    expect(view.settings).toEqual(SETTINGS);
    expect(readSiteSettings(stateDir).rover).toEqual(SETTINGS);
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
    const post = async (body: unknown, who: "operator" | "agent" | "other-site" = "operator") => {
      const headers: Record<string, string> = who === "operator" ? { origin: url, "sec-fetch-site": "same-origin", "x-fixture-operator": "yes" }
        // A worker or script on the host: no verified operator, whatever it sends.
        : who === "agent" ? {} : { origin: url, "sec-fetch-site": "same-origin" };
      const res = await fetch(`${url}${OPERATOR_API_PREFIX}${PROJECT_SITE_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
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
});
