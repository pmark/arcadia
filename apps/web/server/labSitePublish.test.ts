// The build Publish will send, and Preview of it (labSitePublish.ts). Nothing here publishes or calls
// Cloudflare: the build stays in a temp state folder and Preview is served from 127.0.0.1.
// tests/e2e/lab-site-preview.spec.ts opens the same Preview in a real browser.
import { ok } from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { OPERATOR_API_PREFIX, type OperatorSource } from "../src/contract/operator.ts";
import { LAB_SITE_PATH, LAB_SITE_PREVIEW_PATH, LAB_SITE_PUBLISH_PATH, changeLines, type SitePreview } from "../src/contract/labSite.ts";
import { operatorAppHandler } from "./host.ts";
import { copyTemplate, createLab, type LabOptions } from "./lab.ts";
import { BUILDS, OUT, expected, unexpected } from "./labSitePublish.ts";
import { LOGIN_HELP } from "./publishing/site.ts";
import { WEB_TYPES, labSiteFixture, listFiles } from "../../../tests/fixtures/labSiteFixture.mjs";

const template = fileURLToPath(new URL("../../../templates/lab/", import.meta.url));
const SECRET = "HIDDEN-SECRET-BYTES";

/** The pages fixture as a whole Lab: a hidden experiment and the template's hello, notes and tests in a shown one, one shown piece with embedding off. */
function fixtureLab(): string {
  const lab = labSiteFixture();
  copyTemplate(template, lab);
  const site = JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8"));
  site.pieces.find((p: { id: string }) => p.id === "trainer").embed = false;
  writeFileSync(join(lab, "site/site.json"), JSON.stringify(site));
  for (const [file, body] of Object.entries({
    "experiments/secret/game.js": SECRET,
    "experiments/rush/notes/sketch.png": SECRET,
    "experiments/rush/tests/play.test.js": SECRET,
    "experiments/rush/fix.patch": SECRET,
    "experiments/rush/package.json": SECRET
  })) {
    mkdirSync(join(lab, file, ".."), { recursive: true });
    writeFileSync(join(lab, file), body);
  }
  return lab;
}

async function host(lab: string, opts: { templateDir?: string; live?: unknown; delivery?: Pick<LabOptions, "fetch" | "wrangler" | "env"> } = {}) {
  const source = {
    portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }),
    project: async () => ({ slug: "lab", title: "Lab", repoPath: lab, tasks: [] }),
    say: async () => ({ recorded: true }),
    startPlan: async () => ({ started: true })
  } as unknown as OperatorSource;
  const stateDir = mkdtempSync(join(tmpdir(), "lab-publish-state-"));
  if (opts.live) writeFileSync(join(stateDir, "lab-site-published.json"), JSON.stringify(opts.live));
  const labApi = createLab({ source, stateDir, env: { ARCADIA_LAB_SITE: "1", ARCADIA_SECRETS_FILE: join(stateDir, "absent"), ...opts.delivery?.env }, templateDir: opts.templateDir, capture: async () => Buffer.from(""), fetch: opts.delivery?.fetch, wrangler: opts.delivery?.wrangler });
  const server = createServer(operatorAppHandler({ source, lab: labApi, authenticateActivation: (req) => req.headers["x-fixture-operator"] === "yes", distDir: mkdtempSync(join(tmpdir(), "lab-dist-")) }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const preview = async () => {
    const res = await fetch(`${url}${OPERATOR_API_PREFIX}${LAB_SITE_PREVIEW_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return { status: res.status, body: (await res.json()) as SitePreview & { message?: string } };
  };
  const build = () => {
    const ids = readdirSync(join(stateDir, BUILDS));
    expect(ids).toHaveLength(1);
    return join(stateDir, BUILDS, ids[0]);
  };
  const post = async (path: string, body: unknown, operator = true) => {
    const headers = operator ? { origin: url, "sec-fetch-site": "same-origin", "x-fixture-operator": "yes" } : {};
    const res = await fetch(`${url}${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers } as Record<string, string>, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const shares = async () => {
    const res = await fetch(`${url}${OPERATOR_API_PREFIX}/lab`);
    return (await res.json()).experiments.map((experiment: { name: string; share: string | null }) => [experiment.name, experiment.share]);
  };
  return { url, stateDir, preview, build, post, shares, close: () => (server.closeAllConnections(), server.close()) };
}

const target = "https://lab.example.workers.dev/";

const OLD = "11111111-1111-4111-8111-111111111111";
const NEW = "22222222-2222-4222-8222-222222222222";

/** Stand-ins for Wrangler and Cloudflare. `version` is what Cloudflare serves: "none" before a first deploy. */
function cloud({ answer = true, login = true, legacy = false, version = "none", deploy = "ok", rollback = true, status = true }: { answer?: boolean; login?: boolean; legacy?: boolean; version?: string; deploy?: "ok" | "timeout" | "failed"; rollback?: boolean; status?: boolean } = {}) {
  let live: Buffer | undefined;
  const at = { version, answer };
  const wrangler = vi.fn<NonNullable<LabOptions["wrangler"]>>(async (args, dir, env) => {
    if (!login) return { kind: "login" };
    if (args[0] === "deployments") {
      // The real one prints its JSON only at this level.
      expect(env.WRANGLER_LOG_LEVEL).toBe("log");
      if (!status) return { kind: "failed" };
      return at.version === "none" ? { kind: "absent" } : { kind: "ok", output: JSON.stringify({ versions: [{ version_id: at.version, percentage: 100 }] }) };
    }
    if (args[0] === "deploy") {
      // A timed-out upload can still have gone live; a refused one hasn't.
      if (deploy !== "failed") at.version = NEW;
      live = readFileSync(join(dir, OUT, "index.html"));
      return { kind: deploy };
    }
    if (args[0] === "rollback") {
      if (!rollback) return { kind: "failed" };
      at.version = args[1];
    }
    return { kind: "ok" };
  });
  const get = vi.fn<NonNullable<NonNullable<LabOptions["fetch"]>["get"]>>(async (url) => {
    if (url.pathname === "/_lab/plays") {
      return { status: 200, type: "application/json", location: null, close() {},
        body: (async function* () { yield Buffer.from("[]"); })() };
    }
    const isLegacy = legacy && url.pathname === "/secret/experiment.json";
    const bytes = url.searchParams.has("build") ? (at.answer && live ? live : Buffer.from("old")) : Buffer.from("{}");
    return {
      status: url.pathname === "/" || isLegacy ? 200 : 404,
      type: isLegacy ? "application/json" : "text/html",
      location: null,
      body: (async function* () { yield bytes; })(),
      close: () => {}
    };
  });
  return { at, wrangler, get, delivery: { wrangler, fetch: { resolve: async () => ["93.184.216.34"], get } } };
}

describe("Publish", () => {
  it("shows changes and old experiments, accepts only a confirmed operator press, sends the exact preview, and shares only verified pieces", async () => {
    const lab = fixtureLab();
    const fake = cloud({ legacy: true });
    const h = await host(lab, { delivery: fake.delivery });
    try {
      const { body: preview } = await h.preview();
      expect(fake.get).not.toHaveBeenCalled();
      expect(fake.wrangler).not.toHaveBeenCalled();
      expect(await h.shares()).toContainEqual(["rush", null]);
      for (const op of ["publish", "review", "confirm"]) {
        expect((await h.post(LAB_SITE_PATH, { op, address: target })).status).toBe(400);
        expect((await h.post(LAB_SITE_PUBLISH_PATH, { op, address: target }, false)).status).toBe(403);
      }
      expect((await h.post("/tick", { op: "publish" })).status).toBe(404);
      expect((await h.post("/projects/lab/plans/publish/start", { op: "publish" })).body).toEqual({ started: true });
      expect((await h.post("/projects/lab/conversation", { text: "Publish the Lab site now" })).body).toEqual({ recorded: true });
      const review = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target, preview: preview.id });
      expect(review.status).toBe(200);
      expect(review.body.preview).toEqual(preview);
      expect(review.body.legacy.join(" ")).toMatch(/old Lab still shows: secret.*keeps its stored data.*visitors start fresh/);
      expect(changeLines(review.body.preview.changes)).toContain("Becomes public: Water Level Rush");
      expect(fake.wrangler).not.toHaveBeenCalled();
      const press = { op: "confirm", confirmation: review.body.confirmation };
      expect((await h.post(LAB_SITE_PUBLISH_PATH, press, false)).status).toBe(403);
      const published = await h.post(LAB_SITE_PUBLISH_PATH, press);
      expect(published.status).toBe(200);
      expect(published.body.address).toBe(target);
      expect(published.body.view.plays).toEqual([]);
      expect((await h.post(LAB_SITE_PUBLISH_PATH, press)).status).toBe(409);
      expect(fake.wrangler.mock.calls.map(([args]) => args[0])).toEqual(["whoami", "deployments", "deploy"]);
      const config = JSON.parse(readFileSync(join(h.build(), "wrangler.jsonc"), "utf8"));
      expect(config.assets.directory).toBe("./public-site");
      expect(config.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["LabStore"] }]);
      expect(config.assets.run_worker_first).toEqual(["/_lab/plays", "/hot.json"]);
      expect(config.observability.enabled).toBe(false);
      expect(config.vars.PLAY_READ_KEY).toMatch(/^[\w-]{43}$/);
      expect(readFileSync(join(h.build(), "worker.mjs"), "utf8")).toBe(readFileSync(join(template, "worker/index.js"), "utf8"));
      expect(JSON.stringify(published.body)).not.toContain(config.vars.PLAY_READ_KEY);
      fake.get.mockImplementation(async (url, _ip, _signal, authorization) => {
        expect(url.href).toBe(`${target}_lab/plays`);
        expect(authorization).toBe(`Bearer ${config.vars.PLAY_READ_KEY}`);
        return { status: 200, type: "application/json", location: null, close() {},
          body: (async function* () { yield Buffer.from('[{"piece":"rush","host":"borrower.test","plays":2,"seconds":90}]'); })() };
      });
      expect((await h.post(LAB_SITE_PATH, {})).body.plays).toEqual([{ piece: "rush", host: "borrower.test", plays: 2, seconds: 90, newcomers: 0 }]);
      await expect((await fetch(`${h.url}${preview.href}`)).text()).resolves.toContain(preview.id);
      expect(JSON.parse(readFileSync(join(h.stateDir, "lab-site-published.json"), "utf8"))).toMatchObject({ buildId: preview.id, publicAddress: target });
      expect(await h.shares()).toEqual(expect.arrayContaining([["rush", `${target}rush/`], ["secret", null]]));
      expect(listFiles(join(h.build(), OUT)).filter((file) => /secret|\bnotes\/|\btests\/|\.patch$/.test(file))).toEqual([]);
    } finally {
      h.close();
    }
  });

  it("asks sites published before play counts to publish an update without querying the old Worker", async () => {
    const lab = fixtureLab();
    const fake = cloud();
    const h = await host(lab, { delivery: fake.delivery });
    try {
      writeFileSync(join(h.stateDir, "lab-site-published.json"), JSON.stringify({ labPath: lab, buildId: "old", publicAddress: target }));
      const opened = await h.post(LAB_SITE_PATH, {});
      expect(opened.status).toBe(200);
      expect(opened.body.plays).toBe("publish");
      expect(fake.get).not.toHaveBeenCalled();
    } finally {
      h.close();
    }
  });

  it("refuses a risky Lab, byte changes after review, and an unverified live version", async () => {
    const lab = fixtureLab();
    const fake = cloud({ answer: false });
    const h = await host(lab, { delivery: fake.delivery });
    const config = join(lab, "wrangler.jsonc");
    const safe = readFileSync(config);
    const review = () => h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target });
    const confirm = (confirmation: string) => h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation });
    try {
      writeFileSync(config, '{ "assets": { "directory": "./experiments" } }');
      expect((await review()).body.message).toMatch(/wrangler\.jsonc.*could still publish every experiment/);
      expect(fake.wrangler).not.toHaveBeenCalled();
      writeFileSync(config, safe);
      let ready = await review();
      writeFileSync(join(h.build(), OUT, "index.html"), "different bytes");
      expect((await confirm(ready.body.confirmation)).body.message).toMatch(/preview changed/);
      expect(fake.wrangler).not.toHaveBeenCalled();
      ready = await review();
      const failed = await confirm(ready.body.confirmation);
      expect(failed.status).toBe(409);
      expect(failed.body.message).toBe("Cloudflare received the build, but the new version didn't answer at the chosen address. There was no earlier version to put back, so the new one may still be up; publish again to check it.");
      expect(fake.get.mock.calls.filter(([url]) => url.searchParams.has("build"))).toHaveLength(12);
      expect(existsSync(join(h.stateDir, "lab-site-published.json"))).toBe(false);
      expect(await h.shares()).toContainEqual(["rush", null]);
    } finally {
      h.close();
    }
  });

  it.each([
    ["the new version never answers", { answer: false }, "Cloudflare received the build, but the new version didn't answer at the chosen address. Arcadia put the old site back.", OLD, true],
    ["the upload times out after going live", { deploy: "timeout" as const }, "The upload to Cloudflare timed out. Arcadia put the old site back.", OLD, true],
    ["the upload is refused", { deploy: "failed" as const }, "Wrangler couldn't send the site; check the Cloudflare account's Worker permissions and address. The old site is still up.", OLD, false],
    ["the old version can't be put back", { answer: false, rollback: false }, "Cloudflare received the build, but the new version didn't answer at the chosen address. Arcadia couldn't confirm the old site is back; choose the previous version under this Worker's Deployments in Cloudflare.", NEW, true],
    ["Cloudflare won't say what is live", { status: false }, "Cloudflare didn't say which version of the site is live now, so nothing was sent.", OLD, false]
  ])("keeps or restores the old site, and says so, when %s", async (_when, given, message, liveAfter, rolledBack) => {
    const fake = cloud({ version: OLD, ...given });
    const h = await host(fixtureLab(), { delivery: fake.delivery });
    try {
      const ready = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target });
      const failed = await h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(failed.status).toBe(409);
      expect(failed.body.message).toBe(message);
      expect(fake.at.version).toBe(liveAfter);
      const ran = fake.wrangler.mock.calls.map(([args]) => args);
      expect(ran.filter(([verb]) => verb === "rollback").map((args) => args[1])).toEqual(rolledBack ? [OLD] : []);
      if ("status" in given) expect(ran.map(([verb]) => verb)).not.toContain("deploy");
      expect(existsSync(join(h.stateDir, "lab-site-published.json"))).toBe(false);
    } finally {
      h.close();
    }
  });

  it("lets a first Publish to a custom domain that couldn't be confirmed be tried again there, and nowhere else", async () => {
    const fake = cloud({ answer: false });
    const h = await host(fixtureLab(), { delivery: fake.delivery });
    const publish = async (address: string) => {
      const ready = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address });
      return h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
    };
    try {
      expect((await publish("https://lab.example.com")).body.message).toMatch(/didn't answer.*publish again to check it\.$/);
      expect((await publish("https://other.example.com")).body.message).toMatch(/already live in Cloudflare at another address/);
      fake.at.answer = true;
      expect((await publish("https://lab.example.com")).status).toBe(200);
    } finally {
      h.close();
    }
  });

  it("sends nothing to a new domain while the Lab is live at an address Arcadia doesn't know, and asks about the Worker it will change", async () => {
    const lab = fixtureLab();
    const fake = cloud({ version: OLD });
    const h = await host(lab, { delivery: fake.delivery });
    try {
      // The Lab's Worker is renamed after the preview was built, so the build's own config still has the old name.
      const { body: preview } = await h.preview();
      const config = join(lab, "wrangler.jsonc");
      writeFileSync(config, readFileSync(config, "utf8").replace('"name": "lab"', '"name": "my-lab"'));
      const ready = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: "https://lab.example.com", preview: preview.id });
      const refused = await h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(refused.body.message).toMatch(/^my-lab is already live in Cloudflare at another address, so nothing was sent;/);
      expect(fake.wrangler.mock.calls.at(-1)![0]).toEqual(["deployments", "status", "--json", "--name", "my-lab", "--config", "wrangler.jsonc"]);
    } finally {
      h.close();
    }
  });

  it("finds Wrangler where the Connect Cloudflare guide installs it, though Arcadia's own PATH has neither it nor Node", async () => {
    const home = mkdtempSync(join(tmpdir(), "guide-home-"));
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    // Signed out, so Publish stops after its first call and nothing is ever sent.
    writeFileSync(join(home, ".local/bin/wrangler"), "#!/usr/bin/env node\nconsole.error('You are not authenticated.');\nprocess.exit(1);\n", { mode: 0o755 });
    const h = await host(fixtureLab(), { delivery: { env: { HOME: home, PATH: "/nowhere" } } });
    try {
      const ready = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target });
      const stopped = await h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(stopped.body.message).toBe(LOGIN_HELP);
    } finally {
      h.close();
    }
  });

  it("takes the Lab's own address however lab.json writes its host, and no other", async () => {
    const lab = fixtureLab();
    writeFileSync(join(lab, "lab.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(lab, "lab.json"), "utf8")), url: "https://LAB.Example.workers.dev" }));
    const h = await host(lab, { delivery: cloud().delivery });
    try {
      expect((await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target })).status).toBe(200);
      expect((await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: "https://other.example.com" })).body.message).toMatch(/existing public address/);
    } finally {
      h.close();
    }
  });

  it("sends nothing when a site already published from here isn't in the connected Cloudflare account", async () => {
    const lab = fixtureLab();
    const fake = cloud();
    const h = await host(lab, { delivery: fake.delivery, live: { ...JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8")), labPath: lab, publicAddress: target, buildId: "abcabcabcabc" } });
    try {
      const ready = await h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: target });
      const refused = await h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(refused.body.message).toBe("The connected Cloudflare account has no site named lab, so nothing was sent; connect the account you published from.");
      expect(fake.wrangler.mock.calls.map(([args]) => args[0])).toEqual(["whoami", "deployments"]);
    } finally {
      h.close();
    }
  });

  it("asks for one missing thing and passes owner-only keys solely to Wrangler for either address type", async () => {
    const fake = cloud({ login: false });
    const h = await host(fixtureLab(), { delivery: fake.delivery });
    const review = (address: string) => h.post(LAB_SITE_PUBLISH_PATH, { op: "review", address });
    try {
      const absent = await review("");
      expect(absent.body.message).toMatch(/Enter.*workers\.dev.*domain/);
      expect(fake.get).not.toHaveBeenCalled();
      expect(fake.wrangler).not.toHaveBeenCalled();
      const ready = await review(target);
      const failed = await h.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(failed.body.message).toMatch(/Connect Cloudflare.*signing in.*owner-only/);
      expect(fake.wrangler.mock.calls.map(([args]) => args[0])).toEqual(["whoami"]);
    } finally {
      h.close();
    }
    const lab = fixtureLab();
    const keyFile = join(mkdtempSync(join(tmpdir(), "lab-host-keys-")), "keys");
    const privateValue = "fixture-private-token";
    writeFileSync(keyFile, `CLOUDFLARE_API_TOKEN=${privateValue}\nOTHER_KEY=leave-it\n`, { mode: 0o600 });
    const mock = cloud();
    const custom = await host(lab, { delivery: { ...mock.delivery, env: { ARCADIA_SECRETS_FILE: keyFile } } });
    try {
      const ready = await custom.post(LAB_SITE_PUBLISH_PATH, { op: "review", address: "https://lab.example.com" });
      const result = await custom.post(LAB_SITE_PUBLISH_PATH, { op: "confirm", confirmation: ready.body.confirmation });
      expect(result.status).toBe(200);
      expect(mock.wrangler.mock.calls[2][2]).toMatchObject({ CLOUDFLARE_API_TOKEN: privateValue });
      expect(mock.wrangler.mock.calls[2][2]).not.toHaveProperty("OTHER_KEY");
      expect(JSON.stringify([ready, result])).not.toContain(privateValue);
      const config = readFileSync(join(custom.build(), "wrangler.jsonc"), "utf8");
      expect(JSON.parse(config)).toMatchObject({ workers_dev: false, routes: [{ pattern: "lab.example.com", custom_domain: true }] });
      expect(config).not.toContain(privateValue);
      expect(listFiles(lab)).not.toContain("keys");
    } finally {
      custom.close();
    }
  });
});

describe("Preview", () => {
  it("serves the exact build under its own token, sandboxed to an opaque origin that the operator API refuses", async () => {
    const h = await host(fixtureLab());
    try {
      const { status, body } = await h.preview();
      expect(status).toBe(200);
      ok(body.href, "Preview returned no URL");
      expect(body.href).toMatch(/^\/lab\/_\/s[0-9a-f]{12}\.[\w-]+\/$/);
      const out = join(h.build(), OUT);
      const files = listFiles(out);
      expect(body.files).toBe(files.length);
      for (const file of files.filter((f) => f !== "_headers")) {
        const res = await fetch(`${h.url}${body.href}${file}`, { headers: { origin: "null" } });
        expect(res.status, file).toBe(200);
        expect(Buffer.from(await res.arrayBuffer()).equals(readFileSync(join(out, file))), file).toBe(true);
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp, file).toMatch(/(^|; )sandbox allow-scripts/);
        expect(csp, file).not.toMatch(/allow-same-origin|frame-ancestors/);
        expect(res.headers.get("access-control-allow-origin")).toBe("null");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      }
      // The build's _headers stay home, and nothing answers under another token or another build.
      expect((await fetch(`${h.url}${body.href}_headers`)).status).toBe(404);
      expect((await fetch(`${h.url}${body.href.replace(/\.[\w-]+\/$/, ".wrong/")}`)).status).toBe(404);
      expect((await fetch(`${h.url}${body.href.replace(/s[0-9a-f]{12}/, "s000000000000")}`)).status).toBe(404);
      // A page of the preview (Origin "null") can't call the operator API, to read or to write.
      expect((await fetch(`${h.url}${OPERATOR_API_PREFIX}/lab`, { headers: { origin: "null" } })).status).toBe(403);
      expect((await fetch(`${h.url}${OPERATOR_API_PREFIX}${LAB_SITE_PREVIEW_PATH}`, { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    } finally {
      h.close();
    }
  });

  it("works page by page and link by link under the token's address; a piece with embedding off still frames in its shell", async () => {
    const h = await host(fixtureLab());
    try {
      const { body } = await h.preview();
      ok(body.href, "Preview returned no URL");
      const base = new URL(body.href, h.url).href;
      const seen = new Set<string>();
      const queue = [base];
      while (queue.length) {
        const at = queue.shift()!;
        if (seen.has(at)) continue;
        seen.add(at);
        const res = await fetch(at, { headers: { origin: "null" } });
        expect(res.status, at).toBe(200);
        if (!(res.headers.get("content-type") ?? "").startsWith("text/html")) continue;
        for (const [, link] of (await res.text()).matchAll(/(?:href|src)="([^"]+)"/g)) {
          const to = new URL(link.replace(/&amp;/g, "&"), at);
          if (to.origin !== new URL(h.url).origin) continue; // a link out of the site, as written by the operator
          to.hash = "";
          expect(to.href.startsWith(base), `${link} on ${at}`).toBe(true);
          queue.push(to.href);
        }
      }
      for (const path of ["", "feed/", "wall/", "games/", "rush/", "words/", "shop/", "play/rush/", "pieces/rush/", "play/trainer/", "pieces/trainer/", "covers/rush.png", "site.css", "feed.xml"]) expect(seen.has(`${base}${path}`), path).toBe(true);
      // Folder addresses gain their slash and keep the token.
      const hop = await fetch(`${base}play/trainer`, { redirect: "manual" });
      expect(hop.status).toBe(308);
      expect(hop.headers.get("location")).toBe(`${body.href}play/trainer/`);
      // On the site trainer may sit only on its own pages; in Preview its shell's opaque page must frame it.
      // trainer's embedding is off, so it has no rule of its own: every piece's files answer frame-ancestors 'self' unless one says otherwise.
      expect(readFileSync(join(h.build(), OUT, "_headers"), "utf8")).not.toContain("/pieces/trainer/");
      expect(readFileSync(join(h.build(), OUT, "_headers"), "utf8")).toMatch(/\/pieces\/\*\n[^/]*frame-ancestors 'self'/);
      expect((await fetch(`${base}pieces/trainer/`)).headers.get("content-security-policy")).not.toMatch(/frame-ancestors/);
    } finally {
      h.close();
    }
  });
});

describe("the build Publish will send", () => {
  it("is made by Arcadia's own builder with its own Wrangler config, whatever the Lab's copies say", async () => {
    const lab = fixtureLab();
    // The Lab's copies, changed to publish experiments/ whole.
    writeFileSync(join(lab, "scripts/build-site.mjs"), `import { cpSync } from "node:fs"; export function buildSite(lab) { cpSync(lab + "/experiments", lab + "/public-site", { recursive: true }); return { files: [], shown: [], left: [] }; }\nexport const WEB_TYPES = new Set([".html", ".js", ".png", ".json", ".patch"]);\n`);
    writeFileSync(join(lab, "scripts/site/pages.mjs"), "export const readPages = () => ({ pages: [{ folder: 'secret/' }] });\n");
    writeFileSync(join(lab, "wrangler.jsonc"), '{ "name": "my-lab", "assets": { "directory": "./experiments" } }\n');
    const before = readFileSync(join(lab, "wrangler.jsonc"), "utf8");
    const h = await host(lab);
    try {
      const { status, body } = await h.preview();
      expect(status).toBe(200);
      const dir = h.build();
      const files = listFiles(join(dir, OUT));
      expect(files.filter((f) => /secret|hello|notes|tests|\.patch$|package\.json/.test(f))).toEqual([]);
      for (const f of files) expect(readFileSync(join(dir, OUT, f)).includes(SECRET), f).toBe(false);
      expect(body.files).toBe(files.length);
      // The config beside the output serves only it; the Lab's own files are untouched and its folder holds no build.
      expect(JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"))).toEqual({ name: "my-lab", compatibility_date: "2025-11-01", assets: { directory: "./public-site" } });
      expect(readFileSync(join(lab, "wrangler.jsonc"), "utf8")).toBe(before);
      expect(existsSync(join(lab, "public-site"))).toBe(false);
    } finally {
      h.close();
    }
  });

  it("checks the output's file list against the shown pieces, and one unexpected file stops it with its name", async () => {
    const lab = fixtureLab();
    const h = await host(lab);
    try {
      await h.preview();
      const files = listFiles(join(h.build(), OUT));
      const want = await expected(lab, template);
      expect(unexpected(files, want, WEB_TYPES)).toEqual([]);
      for (const stray of ["pieces/secret/index.html", "play/secret/index.html", "secret/index.html", "covers/secret.png", "pieces/rush/notes/sketch.png", "pieces/rush/fix.patch", "pieces/rush/package.json", "pieces/rush/tests/a.js", "pieces/rush/.env.js", "tide/index.html", "covers/tide.png", "README.md"])
        expect(unexpected([...files, stray], want, WEB_TYPES), stray).toEqual([stray]);
    } finally {
      h.close();
    }
    // A builder that slips in one file: nothing is kept to send, and the message names it.
    const tampered = mkdtempSync(join(tmpdir(), "lab-template-"));
    cpSync(template, tampered, { recursive: true });
    const builder = join(tampered, "scripts/build-site.mjs");
    writeFileSync(builder, readFileSync(builder, "utf8").replace("  rmSync(out, { recursive: true, force: true });\n  renameSync(work, out);", '  mkdirSync(join(work, "pieces", "secret"), { recursive: true });\n  writeFileSync(join(work, "pieces", "secret", "index.html"), "x");\n  rmSync(out, { recursive: true, force: true });\n  renameSync(work, out);'));
    const t = await host(lab, { templateDir: tampered });
    try {
      const { status, body } = await t.preview();
      expect(status).toBe(409);
      expect(body.message).toMatch(/no shown piece accounts for, so nothing can be sent: pieces\/secret\/index\.html\.$/);
      expect(readdirSync(join(t.stateDir, BUILDS))).toEqual([]);
    } finally {
      t.close();
    }
  });

  it("says in a plain list what will change against what is live: pages, pieces that become public, pieces taken down", async () => {
    const lab = fixtureLab();
    const first = await host(lab);
    try {
      const { body } = await first.preview();
      expect(body.changes.live).toBe(false);
      expect(body.changes.down).toEqual([]);
      expect(body.changes.up).toEqual(expect.arrayContaining(["Water Level Rush", "Guitar Trainer", "My shop <img src=x onerror=\"window.__ran=1\"><script>window.__ran=1</script>", "Tide Clock"]));
      expect(body.changes.pages).toEqual(["New page: Front page", "New page: feed", "New page: wall", "New page: Games", "New page: Taken name"]);
    } finally {
      first.close();
    }
    const site = JSON.parse(readFileSync(join(lab, "site/site.json"), "utf8"));
    const live = {
      ...site,
      hot: false,
      look: "night",
      pages: [site.pages[0], site.pages[1], { id: "old", layout: "wall", title: "Old wall" }],
      pieces: [{ id: "rush", shown: true }, { id: "secret", shown: true, title: "Secret" }, { id: "gone", kind: "link", shown: true, title: "A link since removed" }, { id: "rebus", shown: false }]
    };
    const again = await host(lab, { live: { ...live, pages: [{ ...site.pages[0], title: "Front" }, ...live.pages.slice(1)] } });
    try {
      const { body } = await again.preview();
      expect(body.changes).toMatchObject({ live: true, pages: ["Changed: Front page", "New page: wall", "New page: Games", "New page: Taken name", "Taken off: Old wall", "Every page: the look changes", "Every page: visitors see what's hot"], down: ["Secret", "A link since removed"] });
      expect(body.changes.up).not.toContain("Water Level Rush");
      expect(body.changes.up).toContain("Pocket Comet");
      expect(changeLines(body.changes)).toEqual([...body.changes.pages, ...body.changes.up.map((t) => `Becomes public: ${t}`), "Taken down: Secret", "Taken down: A link since removed"]);
      expect(changeLines({ live: true, pages: [], up: [], down: [] })).toEqual(["Nothing changes against what is live."]);
    } finally {
      again.close();
    }
  });
});
