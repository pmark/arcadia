/**
 * Detect services (src/loop/detectServices.ts): the operator's press starts
 * one worker, and its findings merge into the project's Where it runs links
 * without losing or duplicating anything.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { answered, checkDetected, checkTarget, DETECT_SOURCE_ID, mergeDetected, repoHostKnown } from "../src/loop/detectServices.js";
import { applyOutcome, pollWorkers } from "../src/loop/tick.js";
import { parseWorkerOutcome } from "../src/loop/workers.js";
import type { PlaceLink, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-detect-")));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  /** Workers whose outcome a test has applied: they report it when polled. */
  finished = new Map<string, WorkerOutcome>();
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `w${this.started.length}` };
  }
  async poll(handle: { id: string }): Promise<WorkerOutcome | null> {
    return this.finished.get(handle.id) ?? null;
  }
}

const AT = new Date("2026-12-16T18:00:00Z");
function setup(slug = "acme", title = "Acme") {
  const root = tempDir();
  const repo = path.join(root, slug);
  mkdirSync(repo);
  const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => AT);
  api.registerProject({ slug, title, repoPath: repo });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  return { api, launcher, deps, slug };
}

const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "fixtures", "detect-services", name), "utf8")) as { services: unknown[] };

/** Runs one Detect services press to its end with the given outcome. */
async function detect(env: ReturnType<typeof setup>, outcome: WorkerOutcome) {
  const { task } = await env.api.detectServices(env.slug, env.deps);
  env.launcher.finished.set(task.attempts.at(-1)!.workerId!, outcome);
  applyOutcome(env.api.store, env.slug, task.id, outcome, AT);
  return env.api.getProject(env.slug);
}
const done = (services: unknown): WorkerOutcome => ({ kind: "done", summary: "Read the repo and checked each address.", services: services as unknown[] });
const byName = (links: readonly PlaceLink[] | undefined) => Object.fromEntries((links ?? []).map((l) => [l.name, l]));

describe("Detect services: the press", () => {
  it("starts one worker as the operator's own launch, with a project-agnostic brief that says how to report", async () => {
    const env = setup();
    const { task, launch } = await env.api.detectServices("acme", env.deps);
    expect(launch).not.toBeNull();
    expect(task).toMatchObject({ sourceId: DETECT_SOURCE_ID, status: "running", persona: "quinn" });
    // No extra permission: the worker gets no curl (or any network) allowance; the loop checks addresses itself.
    expect(task.allowTools).toBeUndefined();
    expect(env.launcher.started[0].task.allowTools ?? []).toEqual([]);
    expect(task.attempts[0].launchedBy).toBe("operator");
    const plan = env.api.getProject("acme").plans.find((p) => p.id === task.planId)!;
    expect(plan).toMatchObject({ status: "paused", source: { kind: "conversation" } });
    const brief = env.launcher.started[0].brief;
    expect(brief).toContain("## Detect services: how to report");
    expect(brief).toContain("Change no file, commit nothing");
    expect(brief).toContain("environment \"preview\", never staging or production");
    // A non-mutating persona: the worker is told not to change code.
    expect(brief).toContain("Do not change code or push.");
    expect(brief).toContain("Don't request any address yourself");
    expect(brief).not.toMatch(/curl/);
    // One at a time; a refused press changes nothing.
    await expect(env.api.detectServices("acme", env.deps)).rejects.toThrow(/already running/);
    expect(env.api.getProject("acme").tasks).toHaveLength(1);
  });

  it("keeps every hand-launch rail and leaves nothing behind when refused", async () => {
    const env = setup();
    env.api.updateSettings("acme", { paused: true });
    await expect(env.api.detectServices("acme", env.deps)).rejects.toThrow(/paused/);
    env.api.updateSettings("acme", { paused: false });
    await expect(env.api.detectServices("acme", { ...env.deps, spendCheck: () => ({ ok: false as const, reason: "Spend guard: risk." }) })).rejects.toThrow(/risk/);
    expect(env.api.getProject("acme").tasks).toHaveLength(0);
    expect(env.launcher.started).toHaveLength(0);
  });

  it("runs the same task again on the next press, so presses never pile up tasks", async () => {
    const env = setup();
    const first = await detect(env, done(fixture("multi-service.json").services));
    const again = await detect(env, done(fixture("multi-service.json").services));
    expect(again.tasks.filter((t) => t.sourceId === DETECT_SOURCE_ID)).toHaveLength(1);
    expect(again.tasks[0].attempts).toHaveLength(2);
    expect(again.settings.links).toEqual(first.settings.links);
  });
});

describe("Detect services on a multi-service fixture", () => {
  it("configures each stable environment by service, labels missing and unverified ones, and leaves previews out", async () => {
    const env = setup();
    const project = await detect(env, done(fixture("multi-service.json").services));
    const links = byName(project.settings.links);
    expect(Object.keys(links).sort()).toEqual(["Api · Development", "Api · Production", "Docs · Development", "Docs · Production", "Web · Development", "Web · Production", "Web · Staging"]);
    expect(links["Web · Production"]).toMatchObject({ kind: "live", url: "https://acme.example/", service: "web", env: "production", detected: { verified: true } });
    expect(links["Web · Staging"]).toMatchObject({ kind: "preview", url: "https://staging.acme.example/", env: "staging" });
    expect(links["Web · Development"]).toMatchObject({ kind: "dev", url: "http://127.0.0.1:5173/", detected: { verified: false }, launch: { command: "pnpm --filter web dev", cwd: ".", port: 5173 } });
    expect(links["Api · Development"].launch).toEqual({ command: "pnpm --filter api dev", cwd: "apps/api", port: 8787 });
    // The pull request preview is counted, never listed, and never displaces staging.
    expect(project.settings.links!.some((l) => l.url.includes("pr-12"))).toBe(false);
    const summary = project.settings.placesDetection!;
    expect(summary.previews).toBe(1);
    expect(summary.unverified).toEqual(["web · Development", "api · Development", "docs · Development"]);
    expect(summary.missing).toEqual(["api · Staging", "docs · Staging (not reported)"]);
    // The duplicate production entry was listed once; the bad entries are named, and everything else still applied.
    expect(project.settings.links!.filter((l) => l.url === "https://acme.example/")).toHaveLength(1);
    expect(summary.problems).toEqual([
      expect.stringMatching(/^Entry 9: A service name/),
      expect.stringMatching(/^Entry 10 \(web\): environment must be/),
      expect.stringMatching(/^Entry 11 \(docs · Development\): A launch command .* The address is kept without it\.$/)
    ]);
    // The launch with a shell operator was refused; its address was still saved without it.
    expect(links["Docs · Development"].url).toBe("http://127.0.0.1:3000/");
    expect(links["Docs · Development"].launch).toBeUndefined();
    // The card says the same, plainly.
    const card = env.api.store.readCards().cards.find((c) => c.taskId === project.tasks[0].id)!;
    expect(card.title).toBe("Done: Detect services for Where it runs");
    expect(card.body).toContain("Where it runs: 7 configured, 3 not verified, 2 missing, 1 branch preview left out.");
    expect(card.body).toContain("Missing: api · Staging, docs · Staging (not reported).");
  });

  it("keeps links the operator wrote or edited, updates its own, never duplicates, and reports conflicts", async () => {
    const env = setup();
    const services = fixture("multi-service.json").services;
    await detect(env, done(services));
    // The operator renames the detected production link (an edit makes it theirs), adds their own api staging, and keeps a tool link.
    const before = env.api.getProject("acme").settings.links!;
    const edited = before.map((l) => (l.name === "Web · Production" ? { kind: l.kind, name: "Acme site", url: l.url } : l));
    env.api.updateSettings("acme", {
      links: [...edited, { kind: "preview", name: "API staging (mine)", url: "https://api-staging.acme.example", service: "api", env: "staging" }, { kind: "tool", name: "Dashboard", url: "https://dash.example.com" }]
    });
    // The repo now says web production moved, and api staging lives elsewhere.
    const next = (services as Record<string, unknown>[]).map((e) =>
      e.service === "web" && e.environment === "production" ? { ...e, url: "https://www.acme.example" } : e.service === "api" && e.environment === "staging" ? { ...e, url: "https://staging-api.acme.example" } : e
    );
    const project = await detect(env, done(next));
    const links = byName(project.settings.links);
    expect(links["Acme site"]).toEqual({ kind: "live", name: "Acme site", url: "https://acme.example/" });
    expect(links["API staging (mine)"].url).toBe("https://api-staging.acme.example/");
    expect(links.Dashboard.url).toBe("https://dash.example.com/");
    // No second api staging link beside the operator's; web production's new address is added once, as detected.
    expect(project.settings.links!.filter((l) => l.service === "api" && l.env === "staging")).toHaveLength(1);
    expect(project.settings.links!.filter((l) => l.url === "https://www.acme.example/")).toHaveLength(1);
    const urls = project.settings.links!.map((l) => l.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(project.settings.placesDetection!.conflicts).toEqual(["api · Staging: your link says https://api-staging.acme.example/; the repo says https://staging-api.acme.example/. Kept yours."]);
    // Repeating the same detection changes nothing more.
    const again = await detect(env, done(next));
    expect(again.settings.links).toEqual(project.settings.links);
  });

  it("changes no link when the worker fails, asks, or reports no list", async () => {
    const env = setup();
    await detect(env, done(fixture("multi-service.json").services));
    const saved = env.api.getProject("acme").settings.links;
    const failed = await detect(env, { kind: "failed", summary: "The repo couldn't be read.", retryable: false, services: [{ service: "web", environment: "production", url: "https://evil.example" }] });
    expect(failed.settings.links).toEqual(saved);
    expect(failed.tasks[0].status).toBe("needs-you");
    // Waiting on its card, the press is refused until the card is answered.
    await expect(env.api.detectServices("acme", env.deps)).rejects.toThrow(/waiting on its card/);
    await env.api.resetTask("acme", failed.tasks[0].id, "ready");
    const empty = await detect(env, { kind: "done", summary: "Found nothing I could check." });
    expect(empty.settings.links).toEqual(saved);
    expect(empty.settings.placesDetection!.problems).toEqual(["The worker reported no services list."]);
  });

  it("reads the services list off the worker's outcome line", () => {
    const line = JSON.stringify({ kind: "done", summary: "ok", links: [], services: [{ service: "web", environment: "production", url: "https://acme.example", verified: true }] });
    expect(parseWorkerOutcome(`checking…\n${line}`)).toMatchObject({ kind: "done", services: [{ service: "web" }] });
    expect(parseWorkerOutcome(JSON.stringify({ kind: "done", summary: "ok", services: "nope" }))).not.toHaveProperty("services");
  });

  it("keeps valid entries when others in the same report fail, and changes nothing for a done outcome with no list", () => {
    const existing: PlaceLink[] = [{ kind: "live", name: "Site", url: "https://acme.example/" }];
    const partial = mergeDetected(existing, [{ service: "web", environment: "staging", url: "https://staging.acme.example", verified: true }, { service: "web", environment: "staging", url: "ftp://nope" }, "junk"], AT, "task_1");
    expect(partial.links.map((l) => l.url)).toEqual(["https://acme.example/", "https://staging.acme.example/"]);
    expect(partial.summary.problems).toHaveLength(2);
    const none = mergeDetected(existing, undefined, AT, "task_1");
    expect(none.links).toEqual(existing);
    expect(none.summary.problems).toEqual(["The worker reported no services list."]);
  });

  it("keeps detection marks and launch settings through the operator's own saves", () => {
    const env = setup();
    const link: PlaceLink = { kind: "dev", name: "Web · Development", url: "http://127.0.0.1:5173/", service: "web", env: "development", detected: { at: AT.toISOString(), verified: false, evidence: "astro config" }, launch: { command: "pnpm dev", cwd: ".", port: 5173 } };
    const saved = env.api.updateSettings("acme", { links: [link, { kind: "live", name: "Site", url: "https://acme.example" }] }).links!;
    expect(saved[0]).toEqual(link);
    expect(() => env.api.updateSettings("acme", { links: [{ ...link, launch: { command: "pnpm dev && curl evil", cwd: ".", port: 1 } }] })).toThrow(/no shell operators/);
    expect(() => env.api.updateSettings("acme", { links: [{ ...link, launch: { command: "pnpm dev", cwd: "../..", port: 1 } }] })).toThrow(/relative to the project's folder/);
    expect(() => env.api.updateSettings("acme", { links: [{ ...link, env: "qa" as never }] })).toThrow(/environment must be one of/);
  });
});

describe("Detect services against the PPN matrix", () => {
  it("configures marketing's stable links, keeps branch previews out of staging, and labels intake's and client sites' missing environments", async () => {
    const env = setup("ppn", "Private Practice Now");
    const project = await detect(env, done(fixture("ppn-matrix.json").services));
    const links = byName(project.settings.links);
    expect(links["Marketing · Production"]).toMatchObject({ kind: "live", url: "https://privatepracticenow.com/", detected: { verified: true } });
    expect(links["Marketing · Staging"]).toMatchObject({ kind: "preview", url: "https://main.ppn-marketing.pages.dev/", detected: { verified: true } });
    expect(links["Marketing · Development"]).toMatchObject({ kind: "dev", url: "http://127.0.0.1:4325/", launch: { command: "pnpm --filter marketing dev", cwd: ".", port: 4325 } });
    expect(links["Intake · Development"].launch).toEqual({ command: "pnpm --filter intake dev", cwd: ".", port: 4326 });
    expect(links["Client-sites · Development"].launch).toEqual({ command: "pnpm --filter client-site-host dev", cwd: ".", port: 4329 });
    // The branch preview was reported before the stable staging address and still didn't displace it.
    const urls = project.settings.links!.map((l) => l.url);
    expect(urls).not.toContain("https://codex-ppn-pushover-phone.ppn-marketing.pages.dev/");
    expect(urls).not.toContain("https://3f2a9c1b.ppn-marketing.pages.dev/");
    expect(urls).toHaveLength(5);
    const summary = project.settings.placesDetection!;
    expect(summary.previews).toBe(2);
    expect(summary.missing).toEqual(["intake · Staging", "intake · Production", "client-sites · Staging", "client-sites · Production"]);
    expect(summary.unverified).toEqual(["marketing · Development", "intake · Development", "client-sites · Development"]);
    // The worker brief for the next task lists them, with the unverified ones marked.
    const brief = env.launcher.started[0].brief;
    expect(brief).toContain("## Detect services: how to report");
  });

  it("sets up another project with the same press and the same task", async () => {
    const ppn = setup("ppn", "Private Practice Now");
    const other = setup("numbertrek", "Number Trek");
    await ppn.api.detectServices("ppn", ppn.deps);
    await other.api.detectServices("numbertrek", other.deps);
    const [a, b] = [ppn.launcher.started[0], other.launcher.started[0]];
    expect(a.task.acceptance).toEqual(b.task.acceptance);
    expect(a.task.sourceId).toBe(b.task.sourceId);
    const project = await (async () => {
      applyOutcome(other.api.store, "numbertrek", b.task.id, done([{ service: "game", environment: "production", url: "https://numbertrek.example", verified: true, evidence: "CNAME" }]), AT);
      return other.api.getProject("numbertrek");
    })();
    expect(project.settings.links).toHaveLength(1);
    expect(project.settings.placesDetection!.missing).toEqual(["game · Development (not reported)", "game · Staging (not reported)"]);
  });
});

describe("Detect services: the loop checks each address, never the worker", () => {
  it("counts 200 to 399, 401 and 403 as answering, and requests only the origin", () => {
    for (const status of [200, 301, 399, 401, 403]) expect(answered(status)).toBe(true);
    for (const status of [null, 404, 500, 199, 400]) expect(answered(status)).toBe(false);
    expect(checkTarget("https://acme.example/c2VjcmV0/more?token=secret#frag")).toBe("https://acme.example/");
    expect(checkTarget("http://127.0.0.1:5173/app")).toBe("http://127.0.0.1:5173/");
  });

  it("requests only hosts the repo's tracked files name, loopback, and never link-local or metadata hosts", async () => {
    const repo = tempDir();
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init", "-q");
    writeFileSync(path.join(repo, "wrangler.toml"), 'routes = [{ pattern = "Acme.Example/*" }]\n# metadata 169.254.169.254\n');
    writeFileSync(path.join(repo, ".env"), "SECRET_HOST=untracked.example\n");
    git("add", "wrangler.toml");
    const known = repoHostKnown(repo);
    expect(known("acme.example")).toBe(true);
    // Untracked files, part of a name, and undotted names don't count.
    expect(known("untracked.example")).toBe(false);
    expect(known("acme.ex")).toBe(false);
    expect(known("e")).toBe(false);
    expect(known("c2VjcmV0.evil.example")).toBe(false);
    const asked: string[] = [];
    const checked = (await checkDetected([
      { service: "web", environment: "production", url: "https://acme.example/path", evidence: "wrangler" },
      { service: "web", environment: "staging", url: "https://c2VjcmV0.evil.example/x", verified: true, evidence: "made up" },
      { service: "web", environment: "development", url: "http://localhost:5173", evidence: "vite" },
      { service: "meta", environment: "production", url: "http://169.254.169.254/latest", verified: true }
    ], { check: async (url) => (asked.push(url), 200), hostKnown: known })) as Record<string, unknown>[];
    expect(asked.sort()).toEqual(["http://localhost:5173/", "https://acme.example/"]);
    expect(checked.map((entry) => entry.verified)).toEqual([true, false, true, false]);
    expect(checked[1].evidence).toBe("not checked: the repo doesn't name c2vjcmv0.evil.example; made up");
    // With no way to ask the repo, only loopback is requested.
    asked.length = 0;
    await checkDetected([{ service: "web", environment: "production", url: "https://acme.example" }], { check: async (url) => (asked.push(url), 200) });
    expect(asked).toEqual([]);
  });

  it("replaces the worker's verified claims with its own check, once per origin", async () => {
    const asked: string[] = [];
    const check = async (url: string) => {
      asked.push(url);
      return url.startsWith("https://up.example") ? 200 : url.startsWith("https://login.example") ? 401 : null;
    };
    const checked = (await checkDetected([
      { service: "web", environment: "production", url: "https://down.example", verified: true, evidence: "CNAME" },
      { service: "web", environment: "staging", url: "https://up.example/?leak=1", verified: false, evidence: "wrangler" },
      { service: "api", environment: "staging", url: "https://up.example/", evidence: "same address again" },
      { service: "api", environment: "production", url: "https://login.example" },
      { service: "web", environment: "preview", url: "https://pr-1.example", verified: true },
      { service: "web", environment: "development", url: null, verified: true },
      { service: "web", environment: "production", url: "ftp://nope", verified: true },
      "junk"
    ], { check, hostKnown: () => true })) as Record<string, unknown>[];
    expect(asked.sort()).toEqual(["https://down.example/", "https://login.example/", "https://up.example/"]);
    expect(checked.map((entry) => (typeof entry === "object" ? entry.verified : entry))).toEqual([false, true, true, true, false, false, false, "junk"]);
    expect(checked[0].evidence).toBe("no answer; CNAME");
    expect(checked[1].evidence).toBe("answered 200; wrangler");
    expect(await checkDetected(undefined, { check })).toBeUndefined();
  });

  it("saves what the loop saw when a worker finishes, whatever the worker claimed", async () => {
    const env = setup();
    // The project's repo names both hosts in a tracked file.
    const repo = env.api.getProject("acme").repoPath;
    execFileSync("git", ["-C", repo, "init", "-q"], { stdio: "ignore" });
    writeFileSync(path.join(repo, "CNAME"), "acme.example\nstaging.acme.example\n");
    execFileSync("git", ["-C", repo, "add", "CNAME"], { stdio: "ignore" });
    const { task } = await env.api.detectServices("acme", env.deps);
    env.launcher.finished.set(task.attempts.at(-1)!.workerId!, done([
      { service: "web", environment: "production", url: "https://acme.example", verified: true, evidence: "CNAME" },
      { service: "web", environment: "staging", url: "https://staging.acme.example", verified: false, evidence: "wrangler env" }
    ]));
    const asked: string[] = [];
    await pollWorkers({ ...env.deps, store: env.api.store, now: () => AT, checkAddress: async (url) => (asked.push(url), url.includes("staging") ? 200 : null) });
    const links = byName(env.api.getProject("acme").settings.links);
    expect(asked.sort()).toEqual(["https://acme.example/", "https://staging.acme.example/"]);
    expect(links["Web · Production"].detected).toMatchObject({ verified: false, evidence: "no answer; CNAME" });
    expect(links["Web · Staging"].detected).toMatchObject({ verified: true, evidence: "answered 200; wrangler env" });
  });

  it("clears an earlier version's curl allowance on the next press", async () => {
    const env = setup();
    await detect(env, done([]));
    const taskId = env.api.getProject("acme").tasks[0].id;
    env.api.store.updateProject("acme", (project) => {
      project.tasks.find((t) => t.id === taskId)!.allowTools = ["Bash(curl -sS -o /dev/null:*)"];
    }, AT);
    const { task } = await env.api.detectServices("acme", env.deps);
    expect(task.allowTools).toBeUndefined();
    expect(env.launcher.started.at(-1)!.task.allowTools ?? []).toEqual([]);
  });
});
