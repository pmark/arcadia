// Core site publishing (site.ts) for any project's site, with no Lab in sight. Nothing here publishes:
// Wrangler and Cloudflare are stand-ins, and every site lives in a temp folder.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { FetchOptions } from "../publicFetch.ts";
import { sendSite, siteAddress, versionMarker, type SendSiteInput, type Wrangler } from "./site.ts";

const OLD = "11111111-1111-4111-8111-111111111111";
const NEW = "22222222-2222-4222-8222-222222222222";
const TOKEN = "fixture-cloudflare-token";
const ACCOUNT = "fixture-account-id";

/** A plain static site, the kind any project might have: files only, no Worker of its own. */
function plainSite(id: string): string {
  const dir = mkdtempSync(join(tmpdir(), "core-site-"));
  mkdirSync(join(dir, "public-site/about"), { recursive: true });
  writeFileSync(join(dir, "public-site/index.html"), `<!doctype html><title>Rover</title>${versionMarker(id)}`);
  writeFileSync(join(dir, "public-site/about/index.html"), "<p>About</p>");
  return dir;
}

function keysFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), "core-site-keys-")), "keys");
  writeFileSync(file, `CLOUDFLARE_API_TOKEN=${TOKEN}\nCLOUDFLARE_ACCOUNT_ID="${ACCOUNT}"\nOTHER_KEY=leave-it\n`, { mode: 0o600 });
  return file;
}

/** Stand-ins for Wrangler and the public address. Wrangler's own output repeats the token, as a careless one might. */
function cloud({ version = "none", answer = true }: { version?: string; answer?: boolean } = {}) {
  const at = { version };
  let sent: Buffer | undefined;
  const wrangler = vi.fn<Wrangler>(async (args, dir) => {
    if (args[0] === "whoami") return { kind: "ok", output: `token ${TOKEN}` };
    if (args[0] === "deployments") {
      return at.version === "none" ? { kind: "absent" } : { kind: "ok", output: `noise ${TOKEN} ${JSON.stringify({ versions: [{ version_id: at.version, percentage: 100 }] })}` };
    }
    if (args[0] === "deploy") {
      at.version = NEW;
      sent = readFileSync(join(dir, "public-site/index.html"));
      return { kind: "ok", output: `uploaded with ${TOKEN}` };
    }
    if (args[0] === "rollback") at.version = args[1];
    return { kind: "ok" };
  });
  const get = vi.fn<NonNullable<FetchOptions["get"]>>(async (url) => ({
    status: 200,
    type: "text/html",
    location: null,
    body: (async function* () { yield answer && sent && url.searchParams.has("build") ? sent : Buffer.from("old"); })(),
    close: () => {}
  }));
  return { at, wrangler, get, network: { resolve: async () => ["93.184.216.34"], get } };
}

function input(over: Partial<SendSiteInput> & Pick<SendSiteInput, "dir" | "id" | "wrangler" | "network">): SendSiteInput {
  return {
    name: "rover-site",
    address: siteAddress("https://rover-site.example.workers.dev"),
    published: false,
    known: false,
    onFirst: () => {},
    // The Lab is switched off on this host; core publishing doesn't ask.
    env: { HOME: "/nowhere", PATH: "/usr/bin", ARCADIA_LAB_SITE: "0", ARCADIA_SECRETS_FILE: keysFile() },
    ...over
  };
}

const allFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? allFiles(join(dir, name)) : [join(dir, name)]));

describe("core site publishing", () => {
  it("publishes a project's plain site with the Lab switched off: reads the live version, sends, and confirms the new one", async () => {
    const id = "abcdef012345";
    const dir = plainSite(id);
    const fake = cloud();
    const onFirst = vi.fn();
    await sendSite(input({ dir, id, onFirst, wrangler: fake.wrangler, network: fake.network }));
    expect(fake.wrangler.mock.calls.map(([args]) => args[0])).toEqual(["whoami", "deployments", "deploy"]);
    expect(onFirst).toHaveBeenCalledOnce();
    expect(fake.at.version).toBe(NEW);
    // Confirmed at the site's own address, asking for this build.
    expect(fake.get.mock.calls.at(-1)?.[0].href).toBe(`https://rover-site.example.workers.dev/?build=${id}`);
    // Plain files and no Worker of the Lab's: no saves, no play counts, no read key.
    expect(JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"))).toEqual({
      name: "rover-site",
      compatibility_date: "2025-11-01",
      assets: { directory: "./public-site" },
      observability: { enabled: false },
      workers_dev: true,
      preview_urls: false
    });
  });

  it("puts the old version back live when the new one doesn't answer, and says so", async () => {
    const id = "bcdef0123456";
    const dir = plainSite(id);
    const fake = cloud({ version: OLD, answer: false });
    const at = siteAddress("https://rover.example.com/");
    await expect(sendSite(input({ dir, id, address: at, published: true, known: true, wrangler: fake.wrangler, network: fake.network })))
      .rejects.toThrow("Cloudflare received the build, but the new version didn't answer at the chosen address. Arcadia put the old site back.");
    expect(fake.wrangler.mock.calls.map(([args]) => args.slice(0, 2))).toContainEqual(["rollback", OLD]);
    expect(fake.at.version).toBe(OLD);
    expect(JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"))).toMatchObject({ workers_dev: false, routes: [{ pattern: "rover.example.com", custom_domain: true }] });
  });

  it("refuses an address that would turn the site's live one off, with the project's own hint", async () => {
    const fake = cloud({ version: OLD });
    const dir = plainSite("cdef01234567");
    await expect(sendSite(input({ dir, id: "cdef01234567", address: siteAddress("https://rover.example.com"), published: true, addressHint: "set it as the project's site address first", wrangler: fake.wrangler, network: fake.network })))
      .rejects.toThrow("rover-site is already live in Cloudflare at another address, so nothing was sent; publish to that address, or set it as the project's site address first.");
    expect(fake.wrangler.mock.calls.map(([args]) => args[0])).toEqual(["whoami", "deployments"]);
  });

  it("gives Cloudflare keys only to the Wrangler command: never the site's files, its Worker, a message or anything returned", async () => {
    const id = "def012345678";
    const dir = plainSite(id);
    const fake = cloud({ version: OLD, answer: false });
    const error = await sendSite(input({ dir, id, published: true, known: true, worker: { vars: { GREETING: "hi" } }, env: { HOME: "/nowhere", PATH: "/usr/bin", CLOUDFLARE_API_TOKEN: "from-arcadia-env", ARCADIA_SECRETS_FILE: keysFile() }, wrangler: fake.wrangler, network: fake.network })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    for (const [, , env] of fake.wrangler.mock.calls) {
      expect(env).toMatchObject({ CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, WRANGLER_LOG_PATH: "/dev/null", WRANGLER_SEND_METRICS: "false" });
      expect(env).not.toHaveProperty("OTHER_KEY");
      expect(env).not.toHaveProperty("ARCADIA_SECRETS_FILE");
    }
    // Wrangler's output named the token; none of it comes back.
    expect(`${(error as Error).message} ${JSON.stringify(error)}`).not.toContain(TOKEN);
    const config = JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"));
    expect(config.vars).toEqual({ GREETING: "hi" });
    for (const file of allFiles(dir)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toContain(TOKEN);
      expect(text, file).not.toContain(ACCOUNT);
      expect(text, file).not.toContain("from-arcadia-env");
    }
    // The public address is asked with the build's id only.
    for (const [url] of fake.get.mock.calls) expect(url.href).not.toMatch(new RegExp(`${TOKEN}|${ACCOUNT}`));
  });

  it("knows nothing of the Lab: no Lab import, name or file", () => {
    const source = readFileSync(fileURLToPath(new URL("./site.ts", import.meta.url)), "utf8");
    const imports = [...source.matchAll(/^import[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) expect(spec, spec).not.toMatch(/lab/i);
    expect(source).not.toMatch(/\blab\b|LabStore|PLAY_READ_KEY|experiment|_lab\//i);
  });
});
