/**
 * The Lab's machinery for more than one project (docs/proposals/lab-in-any-project.md, step 1):
 * experiments belong to a project, a project's new one starts on a branch with a pull request,
 * it runs in the same sandbox, and with the Lab off its menu entry goes while publishing works.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPERATOR_API_PREFIX, OperatorError, type OperatorSource } from "../src/contract/operator.ts";
import { LAB_EXPERIMENTS_ON_PATH, LAB_EXPERIMENTS_PATH, LAB_KEEP_PATH, LAB_ON_PATH, checkGraduate, checkKeep, checkLabAsk, checkNewExperiment, experimentBranch, parseExperimentRef } from "../src/contract/lab.ts";
import { recordSitePublish, saveSiteSettings } from "../../../src/loop/sitePublish.ts";
import { PROJECT_SITE_PATH } from "../src/contract/projectSite.ts";
import { EXPERIMENTS_ON_FILE, LAB_KIND, LAB_PAGE_CSP, createLab, runCommand, type Run } from "./lab.ts";
import { createLabIdeas } from "./labIdeas.ts";
import { operatorAppHandler } from "./host.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** A project's folder on GitHub (a local bare repository standing in), with one commit on main. */
function repo(root: string, bare: string, name: string, lab = false): string {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q", "-b", "main");
  writeFileSync(join(folder, "README.md"), `# ${name}\n`);
  if (lab) {
    writeFileSync(join(folder, "lab.json"), JSON.stringify({ kind: LAB_KIND }));
    mkdirSync(join(folder, "experiments", "maze"), { recursive: true });
    writeFileSync(join(folder, "experiments", "maze", "experiment.json"), JSON.stringify({ title: "The Lab's maze" }));
    writeFileSync(join(folder, "experiments", "maze", "index.html"), "<p>the Lab's maze</p>");
  }
  git(folder, "add", ".");
  git(folder, "commit", "-q", "-m", "start");
  git(bare, "init", "-q", "--bare", "-b", "main", `octo/${name}.git`);
  git(folder, "remote", "add", "origin", `https://github.com/octo/${name}.git`);
  git(folder, "config", `url.${bare}/.insteadOf`, "https://github.com/");
  git(folder, "push", "-q", "-u", "origin", "main");
  return folder;
}

function host(on: string[] = ["alpha", "beta"]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "labp-root-")));
  const bare = realpathSync(mkdtempSync(join(tmpdir(), "labp-gh-")));
  const stateDir = realpathSync(mkdtempSync(join(tmpdir(), "labp-state-")));
  const loopStateDir = realpathSync(mkdtempSync(join(tmpdir(), "labp-loop-")));
  const projects = new Map<string, { title: string; repoPath: string }>([
    ["lab", { title: "Lab", repoPath: repo(root, bare, "lab", true) }],
    ["alpha", { title: "Alpha", repoPath: repo(root, bare, "alpha") }],
    ["beta", { title: "Beta", repoPath: repo(root, bare, "beta") }],
    ["gamma", { title: "Gamma", repoPath: repo(root, bare, "gamma") }]
  ]);
  writeFileSync(join(stateDir, EXPERIMENTS_ON_FILE), JSON.stringify({ projects: on }));
  const calls: { cmd: string; args: string[] }[] = [];
  const visibility = new Map<string, string>();
  const tasks: { slug: string; input: Parameters<OperatorSource["startTask"]>[1] }[] = [];
  const made: { path: string; title: string; slug: string }[] = [];
  const run: Run = async (cmd, args, cwd) => {
    calls.push({ cmd, args });
    if (cmd === "gh") {
      if (args[0] === "pr" && args[1] === "create") return { ok: true, out: `https://github.com/${args[args.indexOf("--repo") + 1]}/pull/1`, err: "" };
      // Who can read each repository (step 2 says so before a public one's first experiment).
      if (args[0] === "repo" && args[1] === "view") return { ok: true, out: visibility.get(args[2]) ?? "PRIVATE", err: "" };
      return { ok: true, out: "[]", err: "" };
    }
    return runCommand(cmd, args, cwd);
  };
  const source = {
    async portfolio() {
      return { id: "p", title: "P", brand: null, projects: [...projects].map(([slug, p]) => ({ slug, title: p.title })) };
    },
    async project(slug: string) {
      const p = projects.get(slug);
      if (!p) throw new OperatorError("not_found", slug);
      return { ...p, tasks: [] };
    },
    async startTask(slug: string, input: Parameters<OperatorSource["startTask"]>[1]) {
      tasks.push({ slug, input });
      return { id: `T${tasks.length}`, status: "ready" };
    },
    async createProject(input: { path: string; title: string; slug: string }) {
      made.push(input);
      projects.set(input.slug, { title: input.title, repoPath: input.path });
      return { slug: input.slug, did: [`Registered ${input.title}.`] };
    }
  } as unknown as OperatorSource;
  const lab = createLab({ source, stateDir, loopStateDir, env: { ARCADIA_PROJECTS_ROOT: root }, run });
  return { root, bare, stateDir, loopStateDir, projects, calls, tasks, lab, source, visibility, made };
}

async function serve(h: ReturnType<typeof host>) {
  const server = createServer(operatorAppHandler({ source: h.source, lab: h.lab, distDir: mkdtempSync(join(tmpdir(), "labp-dist-")) }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

/** One request, redirects not followed. */
function get(url: string, opts: { method?: string; body?: string; origin?: string } = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: opts.method ?? "GET", headers: { ...(opts.origin ? { origin: opts.origin } : {}), ...(opts.body ? { "content-type": "application/json" } : {}) } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(opts.body);
  });
}

/** The keyed address an experiment's open address sends to. */
async function keyed(base: string, ref: string): Promise<string> {
  const res = await get(`${base}/lab/${ref}/`);
  expect(res.status, ref).toBe(303);
  return String(res.headers.location);
}

describe("an experiment's reference", () => {
  it("is its name in the Lab, or @<project>/<name> in a project", () => {
    expect(parseExperimentRef("maze")).toEqual({ project: null, name: "maze" });
    expect(parseExperimentRef("@arcade/maze")).toEqual({ project: "arcade", name: "maze" });
    for (const bad of ["@arcade", "@/maze", "@a/b/c", "../maze", "@Arcade/maze"]) expect(parseExperimentRef(bad), bad).toBeNull();
    expect(checkNewExperiment({ title: "Maze", project: "arcade" })).toEqual({ name: "maze", title: "Maze", idea: "", project: "arcade" });
    expect(checkNewExperiment({ title: "Maze", project: "../x" })).toMatch(/project/);
    expect(checkNewExperiment({ title: "Maze" })).toEqual({ name: "maze", title: "Maze", idea: "" });
    expect(checkLabAsk({ name: "@arcade/maze", words: "faster" })).toEqual({ name: "@arcade/maze", words: "faster" });
    expect(checkLabAsk({ name: "@arcade/../x", words: "faster" })).toMatch(/experiment/);
  });
});

describe("experiments belong to a project", () => {
  it("two projects each have a maze, with their own addresses, saves and idea boards, and the Lab's maze is as it was", async () => {
    const h = host();
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Alpha's maze", idea: "" });
    await h.lab.newExperiment({ project: "beta", name: "maze", title: "Beta's maze", idea: "" });
    expect(await h.lab.experiments("alpha")).toEqual([{ name: "@alpha/maze", title: "Alpha's maze", about: "", href: "/lab/@alpha/maze/", share: null, graduated: null, tasks: [] }]);
    expect((await h.lab.experiments("beta")).map((x) => [x.name, x.href])).toEqual([["@beta/maze", "/lab/@beta/maze/"]]);
    // The Lab's own list is untouched by either.
    expect((await h.lab.view()).experiments.map((x) => [x.name, x.href])).toEqual([["maze", "/lab/maze/"]]);

    const s = await serve(h);
    try {
      const a = await keyed(s.url, "@alpha/maze");
      const b = await keyed(s.url, "@beta/maze");
      const l = await keyed(s.url, "maze");
      expect(new Set([a, b, l]).size, "three addresses").toBe(3);
      expect(a).toMatch(/^\/lab\/_\/xalpha\.[A-Za-z0-9_-]+\/maze\/$/);
      expect((await get(`${s.url}${a}`)).body).toContain("Alpha's maze");
      expect((await get(`${s.url}${b}`)).body).toContain("Beta's maze");
      expect((await get(`${s.url}${l}`)).body).toContain("the Lab's maze");

      // Saves: one key, three stores.
      const kv = (page: string) => `${s.url}${page}../_lab/kv/maze/best`;
      expect((await get(kv(a), { method: "POST", origin: "null", body: JSON.stringify({ value: 7 }) })).status).toBe(200);
      expect(JSON.parse((await get(kv(a), { origin: "null" })).body)).toEqual({ value: 7 });
      expect(JSON.parse((await get(kv(b), { origin: "null" })).body)).toEqual({ value: null });
      expect(JSON.parse((await get(kv(l), { origin: "null" })).body)).toEqual({ value: null });
      expect(JSON.parse(readFileSync(join(h.stateDir, "lab-kv", "@alpha", "maze.json"), "utf8"))).toEqual({ best: 7 });
      expect(existsSync(join(h.stateDir, "lab-kv", "maze.json"))).toBe(false);
      // The store script a project's page loads answers too.
      expect((await get(`${s.url}${a}../_lab/lab.js`)).status).toBe(200);
    } finally {
      s.close();
    }

    // Idea boards: one per experiment, per project.
    const ideas = createLabIdeas({ stateDir: h.stateDir, lab: h.lab, source: h.source });
    await ideas.add({ name: "@alpha/maze", words: "add a minotaur" });
    expect((await ideas.view("@alpha/maze")).ideas.map((i) => i.words)).toEqual(["add a minotaur"]);
    expect((await ideas.view("@beta/maze")).ideas).toEqual([]);
    expect((await ideas.view("maze")).ideas).toEqual([]);
    expect(existsSync(join(h.stateDir, "lab-ideas", "@alpha", "maze.json"))).toBe(true);
    // A board only for an experiment that exists in that project.
    await expect(ideas.add({ name: "@alpha/tide", words: "x" })).rejects.toThrow(/No experiment called tide in Alpha/);
    // Iris reads the project's experiment.
    expect(await h.lab.context("@alpha/maze")).toMatchObject({ title: "Alpha's maze", others: [] });
    ideas.stop();
  });

  it("is off for every project until it is turned on", async () => {
    const h = host([]);
    await expect(h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" })).rejects.toThrow(/Experiments are off for alpha/);
    await expect(h.lab.experiments("alpha")).rejects.toThrow(/off/);
    // Nothing was made: no branch, no checkout.
    expect(git(h.projects.get("alpha")!.repoPath, "branch", "--list")).toBe("* main");
    expect(existsSync(join(h.stateDir, "lab-branches"))).toBe(false);
    // The Lab itself never is a "project" for this: its experiments keep their plain names.
    writeFileSync(join(h.stateDir, EXPERIMENTS_ON_FILE), JSON.stringify({ projects: ["lab"] }));
    await expect(h.lab.newExperiment({ project: "lab", name: "tide", title: "Tide", idea: "" })).rejects.toThrow(/That's the Lab/);
    const s = await serve(h);
    try {
      expect((await get(`${s.url}/lab/@alpha/maze/`)).status).toBe(404);
      const res = await get(`${s.url}${OPERATOR_API_PREFIX}${LAB_EXPERIMENTS_PATH}?project=alpha`);
      expect(res.status).toBe(404);
    } finally {
      s.close();
    }
  });
});

describe("outside the Lab, a new experiment starts on a branch with a pull request", () => {
  it("pushes only experiment/<name>, opens a pull request, and leaves main and the project's folder as they were", async () => {
    const h = host();
    const folder = h.projects.get("alpha")!.repoPath;
    const origin = join(h.bare, "octo/alpha.git");
    const mainBefore = git(origin, "rev-parse", "main");
    const report = await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "A maze you tilt." });
    expect(report.href).toBe("/lab/@alpha/maze/");

    // Nothing pushed to main: GitHub's main is the same commit, and the only new branch is the experiment's.
    expect(git(origin, "rev-parse", "main")).toBe(mainBefore);
    expect(git(origin, "for-each-ref", "--format=%(refname)").split("\n").sort()).toEqual(["refs/heads/experiment/maze", "refs/heads/main"]);
    expect(git(origin, "show", "--name-only", "--format=%s", experimentBranch("maze")).split("\n")).toEqual(expect.arrayContaining(["Start the Maze experiment", "experiments/maze/index.html", "experiments/maze/experiment.json", "experiments/_lab/lab.js"]));
    // Every push named the experiment's branch, and never main.
    const pushes = h.calls.filter((c) => c.cmd === "git" && c.args.includes("push"));
    expect(pushes.length).toBe(1);
    expect(pushes[0].args.at(-1)).toBe("HEAD:refs/heads/experiment/maze");
    for (const p of pushes) expect(p.args.some((a) => /(^|:|\/)main$/.test(a))).toBe(false);
    // Its pull request, from that branch.
    const pr = h.calls.find((c) => c.cmd === "gh" && c.args[0] === "pr" && c.args[1] === "create");
    expect(pr?.args).toEqual(expect.arrayContaining(["--repo", "octo/alpha", "--head", "experiment/maze"]));
    expect(report.did.join(" ")).toMatch(/pull request, https:\/\/github\.com\/octo\/alpha\/pull\/1.*Nothing goes on main/);

    // The operator's own folder is untouched: still on main, same commit, no experiments/ in it.
    expect(git(folder, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(git(folder, "rev-parse", "HEAD")).toBe(mainBefore);
    expect(git(folder, "status", "--porcelain")).toBe("");
    expect(existsSync(join(folder, "experiments"))).toBe(false);

    // The crew is told to build it on the branch, not main.
    expect(h.tasks).toHaveLength(1);
    expect(h.tasks[0].slug).toBe("alpha");
    expect(h.tasks[0].input.ask).toMatch(/experiments\/maze\/ on the branch experiment\/maze .*never to main/s);

    // Playable at once, from the branch's checkout.
    const s = await serve(h);
    try {
      const page = await get(`${s.url}${await keyed(s.url, "@alpha/maze")}`);
      expect(page.status).toBe(200);
      expect(page.body).toContain("A maze you tilt.");
    } finally {
      s.close();
    }

    // The same name twice is refused, and leaves the first alone.
    await expect(h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" })).rejects.toThrow(/already has an experiment called maze/);
    expect(git(origin, "rev-parse", "main")).toBe(mainBefore);
  });

  it("a message about a project's experiment starts a task in that project, naming its folder and branch", async () => {
    const h = host();
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" });
    const report = await h.lab.ask({ name: "@alpha/maze", words: "Make the walls glow" });
    expect(report.task).toMatchObject({ id: "T1", title: "Make the walls glow" });
    expect(h.tasks[0].slug).toBe("alpha");
    expect(h.tasks[0].input.ask).toMatch(/experiments\/maze\/.*experiment\/maze.*never to main/s);
    await expect(h.lab.ask({ name: "@beta/maze", words: "x" })).rejects.toThrow(/No experiment called maze in Beta/);
  });
});

describe("a project's experiment runs in its sandbox", () => {
  it("is an opaque origin and opens nothing of Arcadia's, the Lab's or another project's", async () => {
    const h = host();
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" });
    await h.lab.newExperiment({ project: "beta", name: "maze", title: "Beta maze", idea: "" });
    const checkout = join(h.stateDir, "lab-branches", "alpha", "maze");
    // A committed link to another project's file, or to this host's files, opens nothing.
    symlinkSync(join(h.projects.get("beta")!.repoPath, "README.md"), join(checkout, "experiments", "maze", "theirs.md"));
    symlinkSync(join(h.stateDir, "lab-secret"), join(checkout, "experiments", "maze", "secret.txt"));
    const s = await serve(h);
    try {
      const a = await keyed(s.url, "@alpha/maze");
      const b = await keyed(s.url, "@beta/maze");
      const page = await get(`${s.url}${a}`);
      expect(page.headers["content-security-policy"]).toBe(LAB_PAGE_CSP);
      expect(page.headers["access-control-allow-origin"]).toBe("null");
      const alphaToken = a.split("/")[3].split(".")[1];
      // Alpha's token opens neither Beta's maze nor the Lab's.
      expect((await get(`${s.url}/lab/_/xbeta.${alphaToken}/maze/`)).status).toBe(404);
      expect((await get(`${s.url}/lab/_/${alphaToken}/maze/`)).status).toBe(404);
      expect((await get(`${s.url}/lab/_/xbeta.${alphaToken}/_lab/kv/maze/best`, { origin: "null" })).status).toBe(403);
      // Nothing outside the experiment's folder.
      for (const path of ["theirs.md", "secret.txt", "..%2F..%2FREADME.md", "%2E%2E/%2E%2E/README.md"]) expect((await get(`${s.url}${a}${path}`)).status, path).toBe(404);
      expect((await get(`${s.url}${b}`)).body).toContain("Beta maze");
      // A foreign page can't ask, and a foreign page's script tag isn't led to the page.
      expect((await get(`${s.url}${a}../_lab/kv/maze/best`, { origin: "https://evil.example" })).status).toBe(403);
      const led = await new Promise<number>((resolve, reject) => {
        const req = request(`${s.url}/lab/@alpha/maze/`, { headers: { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on("error", reject);
        req.end();
      });
      expect(led).toBe(404);
    } finally {
      s.close();
    }
  });
});

describe("with the Lab switched off", () => {
  it("says so to the menus, and a project's site still publishes through core", async () => {
    const opened: string[] = [];
    const sites = { open: async (slug: string) => (opened.push(slug), { project: slug }) } as unknown as Parameters<typeof operatorAppHandler>[0]["sites"];
    const h = host();
    const start = async (lab: typeof h.lab | undefined) => {
      const server = createServer(operatorAppHandler({ source: h.source, lab, sites, distDir: mkdtempSync(join(tmpdir(), "labp-dist-")) }));
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
    };
    const on = await start(h.lab);
    const off = await start(undefined);
    try {
      const yes = await get(`${on.url}${OPERATOR_API_PREFIX}${LAB_ON_PATH}`);
      expect([yes.status, JSON.parse(yes.body)]).toEqual([200, { on: true }]);
      expect((await get(`${off.url}${OPERATOR_API_PREFIX}${LAB_ON_PATH}`)).status).toBe(503);
      // Publishing lives in core, not in the Lab: a project's site still opens (and so previews and publishes).
      const site = await get(`${off.url}${OPERATOR_API_PREFIX}${PROJECT_SITE_PATH}`, { method: "POST", body: JSON.stringify({ project: "alpha", op: "open" }) });
      expect(site.status).toBe(200);
      expect(opened).toEqual(["alpha"]);
    } finally {
      on.close();
      off.close();
    }
  });
});

// ---- step 2: Experiments in a project's page ----

/** Commits files on a project's main and pushes them, as if made there by hand. */
function onMain(folder: string, files: Record<string, string>, message = "change"): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(folder, file, ".."), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  git(folder, "add", ".");
  git(folder, "commit", "-q", "-m", message);
  git(folder, "push", "-q", "origin", "main");
}

describe("a project's Experiments switch", () => {
  it("is off until turned on; off hides them and deletes nothing; on again brings the same ones back", async () => {
    const h = host([]);
    expect(await h.lab.experimentsState("alpha")).toMatchObject({ project: "alpha", title: "Alpha", on: false, refused: null });
    // While off, GitHub isn't asked anything.
    expect(h.calls.filter((c) => c.cmd === "gh")).toEqual([]);
    await expect(h.lab.experiments("alpha")).rejects.toThrow(/off/);
    expect(await h.lab.switchExperiments({ project: "alpha", on: true })).toMatchObject({ on: true, visibility: "private" });
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" });
    const branchDir = join(h.stateDir, "lab-branches", "alpha", "maze");
    // A save and an idea board, standing in for the operator's, to show they outlive the switch.
    const save = join(h.stateDir, "lab-kv", "@alpha", "maze.json");
    const ideas = join(h.stateDir, "lab-ideas", "@alpha", "maze.json");
    for (const file of [save, ideas]) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, `{"score":7}`);
    }
    const off = await h.lab.switchExperiments({ project: "alpha", on: false });
    expect(off.on).toBe(false);
    await expect(h.lab.experiments("alpha")).rejects.toThrow(/off/);
    await expect(h.lab.ask({ name: "@alpha/maze", words: "faster" })).rejects.toThrow(/off/);
    // Nothing deleted: the checkout, its branch here and on GitHub, the save and the idea board are all still there.
    expect(existsSync(join(branchDir, "experiments", "maze", "index.html"))).toBe(true);
    expect(git(h.projects.get("alpha")!.repoPath, "branch", "--list", experimentBranch("maze"))).toContain(experimentBranch("maze"));
    expect(git(join(h.bare, "octo", "alpha.git"), "branch", "--list", experimentBranch("maze"))).toContain(experimentBranch("maze"));
    expect([readFileSync(save, "utf8"), readFileSync(ideas, "utf8")]).toEqual([`{"score":7}`, `{"score":7}`]);
    await h.lab.switchExperiments({ project: "alpha", on: true });
    expect((await h.lab.experiments("alpha")).map((x) => x.name)).toEqual(["@alpha/maze"]);
    // The Lab itself has no switch.
    await expect(h.lab.experimentsState("lab")).rejects.toThrow(/Lab/);
  });

  it("is refused, with the reason, while the project's published folder could include them", async () => {
    const h = host([]);
    const alpha = h.projects.get("alpha")!.repoPath;
    const refuses = async (pattern: RegExp) => {
      await expect(h.lab.switchExperiments({ project: "alpha", on: true })).rejects.toThrow(pattern);
      const state = await h.lab.experimentsState("alpha");
      expect(state.on).toBe(false);
      expect(state.refused).toMatch(pattern);
    };
    const site = (out: string) => saveSiteSettings(h.loopStateDir, "alpha", { build: "", out, address: "https://alpha.example.com/", must: [] });
    site(".");
    await refuses(/publishes its whole folder/);
    site("experiments");
    await refuses(/publishes experiments/);
    site("dist");
    // The last publish shipped experiments/ from the build: the build copies them.
    recordSitePublish(h.loopStateDir, "alpha", { sha: "a".repeat(40), buildId: "b1", address: "https://alpha.example.com/", worker: "alpha", at: "2026-12-31T00:00:00Z", hashes: { "index.html": "x", "experiments/old/index.html": "y" } });
    await refuses(/last published site had experiments\/old\/index.html/);
    recordSitePublish(h.loopStateDir, "alpha", { sha: "a".repeat(40), buildId: "b2", address: "https://alpha.example.com/", worker: "alpha", at: "2026-12-31T00:00:00Z", hashes: { "index.html": "x" } });
    writeFileSync(join(alpha, "wrangler.jsonc"), `{ "name": "alpha", "assets": { "directory": "./" } }`);
    await refuses(/wrangler.jsonc serves its whole folder/);
    writeFileSync(join(alpha, "wrangler.jsonc"), `{ "name": "alpha", "assets": { "directory": "./dist" } }`);
    mkdirSync(join(alpha, ".github", "workflows"), { recursive: true });
    writeFileSync(join(alpha, ".github", "workflows", "deploy.yml"), "on:\n  pull_request:\njobs:\n  go:\n    steps:\n      - run: npx wrangler deploy\n");
    await refuses(/deploy.yml deploys on pull requests/);
    writeFileSync(join(alpha, ".github", "workflows", "deploy.yml"), "on:\n  push:\njobs:\n  go:\n    steps:\n      - run: npx wrangler deploy\n");
    await refuses(/push to any branch/);
    writeFileSync(join(alpha, ".github", "workflows", "deploy.yml"), "on:\n  push:\n    branches: [main]\njobs:\n  go:\n    steps:\n      - run: npx wrangler deploy\n");
    // Built into dist, served from dist, deployed only from main: experiments can't go live.
    expect((await h.lab.switchExperiments({ project: "alpha", on: true })).on).toBe(true);
    // Checked again before each new one.
    site(".");
    await expect(h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" })).rejects.toThrow(/Nothing was started: .*whole folder/);
    expect(existsSync(join(h.stateDir, "lab-branches", "alpha", "maze"))).toBe(false);
  });

  it("for a public repository, says so before the first one and sends nothing until the operator has seen it", async () => {
    const h = host(["gamma"]);
    h.visibility.set("octo/gamma", "PUBLIC");
    expect((await h.lab.experimentsState("gamma")).visibility).toBe("public");
    await expect(h.lab.newExperiment({ project: "gamma", name: "maze", title: "Maze", idea: "" })).rejects.toThrow(/public: anyone can read this experiment/);
    const origin = join(h.bare, "octo", "gamma.git");
    expect(git(origin, "branch", "--list")).not.toContain("experiment/");
    expect((await h.lab.newExperiment({ project: "gamma", name: "maze", title: "Maze", idea: "", publicSeen: true })).did.join(" ")).toMatch(/pull request/);
    expect(git(origin, "branch", "--list")).toContain(experimentBranch("maze"));
    // Not known just now: held, never sent.
    const k = host(["alpha"]);
    k.visibility.set("octo/alpha", "");
    expect((await k.lab.experimentsState("alpha")).visibility).toBe("unknown");
    await expect(k.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "", publicSeen: true })).rejects.toThrow(/Couldn't tell from GitHub/);
    expect(checkNewExperiment({ title: "Maze", project: "gamma", publicSeen: true })).toMatchObject({ publicSeen: true });
  });

  it("offers the project's own starters, and a new experiment can start from one", async () => {
    const h = host(["alpha"]);
    const alpha = h.projects.get("alpha")!.repoPath;
    onMain(alpha, { "experiments/_starters/dsl-game/index.html": "<title>__TITLE__</title><script type=module src=game.js></script>", "experiments/_starters/dsl-game/game.js": "// a Web Game DSL game", "experiments/_starters/dsl-game/starter.json": JSON.stringify({ title: "A Web Game DSL game" }) });
    const state = await h.lab.experimentsState("alpha");
    expect(state.starters).toEqual([{ id: "page", title: "A page" }, { id: "game", title: "A game 🎮" }, { id: "dsl-game", title: "A Web Game DSL game", own: true }]);
    const report = await h.lab.newExperiment(checkNewExperiment({ project: "alpha", title: "Rocket <Run>", starter: "dsl-game", idea: "dodge rocks" }) as Exclude<ReturnType<typeof checkNewExperiment>, string>);
    expect(report.did[0]).toMatch(/Alpha's dsl-game starter/);
    const made = join(h.stateDir, "lab-branches", "alpha", "rocket-run", "experiments", "rocket-run");
    expect(readFileSync(join(made, "index.html"), "utf8")).toContain("<title>Rocket &lt;Run&gt;</title>");
    expect(readFileSync(join(made, "game.js"), "utf8")).toContain("Web Game DSL");
    expect(existsSync(join(made, "starter.json"))).toBe(false);
    expect(h.tasks.at(-1)!.input.ask).toMatch(/dsl-game starter/);
    // The Lab has only the page and the game; a project's unknown starter is refused before anything is made.
    expect(checkNewExperiment({ title: "X", starter: "dsl-game" })).toMatch(/page or a game/);
    await expect(h.lab.newExperiment({ project: "alpha", name: "nope", title: "Nope", idea: "", starter: "nothing-here" })).rejects.toThrow(/no starter called nothing-here/);
    expect(existsSync(join(h.stateDir, "lab-branches", "alpha", "nope"))).toBe(false);
  });
});

describe("Keep it and Make it a project", () => {
  it("Keep it starts one ordinary task in the project, naming the experiment and the revision tried", async () => {
    const h = host(["alpha"]);
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" });
    const sha = git(join(h.stateDir, "lab-branches", "alpha", "maze"), "rev-parse", "HEAD");
    const first = await h.lab.keep({ name: "@alpha/maze" });
    expect(h.tasks).toHaveLength(1);
    const task = h.tasks[0];
    expect(task.slug).toBe("alpha");
    expect(task.input.title).toBe("Work the Maze experiment into Alpha");
    expect(task.input.ask).toContain("@alpha/maze");
    expect(task.input.ask).toContain("experiments/maze/");
    expect(task.input.ask).toContain(sha.slice(0, 12));
    expect(first.href).toBe("#/p/alpha/task/T1");
    // A second press links the same task.
    const again = await h.lab.keep({ name: "@alpha/maze" });
    expect(h.tasks).toHaveLength(1);
    expect(again.href).toBe(first.href);
    expect(again.did[0]).toMatch(/Already kept/);
    expect((await h.lab.experiments("alpha"))[0].kept).toEqual({ task: "T1", title: "Work the Maze experiment into Alpha" });
    expect(checkKeep({ name: "maze" })).toMatch(/project's experiment/);
  });

  it("Make it a project turns a project's experiment into a project beside it, with its history; the Lab's still works", async () => {
    const h = host(["alpha"]);
    await h.lab.newExperiment({ project: "alpha", name: "maze", title: "Maze", idea: "" });
    const report = await h.lab.graduate({ name: "@alpha/maze", folder: "maze-app", github: null });
    const folder = join(h.root, "maze-app");
    expect(report.href).toBe("#/p/maze-app");
    expect(readFileSync(join(folder, "experiment.json"), "utf8")).toContain("Maze");
    expect(git(folder, "log", "--format=%s")).toContain("Start the Maze experiment");
    expect(h.made.map((m) => [m.slug, m.title])).toEqual([["maze-app", "Maze"]]);
    expect((await h.lab.experiments("alpha"))[0].graduated).toEqual({ slug: "maze-app", title: "maze-app" });
    // The Lab's own maze graduates as before, by its plain name.
    const lab = await h.lab.graduate({ name: "maze", folder: "lab-maze", github: null });
    expect(lab.href).toBe("#/p/lab-maze");
    expect(readFileSync(join(h.root, "lab-maze", "index.html"), "utf8")).toContain("the Lab's maze");
    expect(checkGraduate({ name: "@alpha/maze", folder: "x", github: null })).toEqual({ name: "@alpha/maze", folder: "x", github: null });
  });
});

describe("the switch and Keep it over HTTP", () => {
  it("reads, refuses with the reason, turns on and keeps", async () => {
    const h = host([]);
    saveSiteSettings(h.loopStateDir, "alpha", { build: "", out: ".", address: "https://alpha.example.com/", must: [] });
    const s = await serve(h);
    try {
      const api = `${s.url}${OPERATOR_API_PREFIX}`;
      const read = await get(`${api}${LAB_EXPERIMENTS_ON_PATH}?project=alpha`);
      expect(read.status).toBe(200);
      expect(JSON.parse(read.body)).toMatchObject({ on: false, refused: expect.stringMatching(/whole folder/) });
      const refused = await get(`${api}${LAB_EXPERIMENTS_ON_PATH}`, { method: "POST", body: JSON.stringify({ project: "alpha", on: true }) });
      expect(refused.status).toBe(409);
      expect(JSON.parse(refused.body).message).toMatch(/Experiments stay off: .*whole folder/);
      const on = await get(`${api}${LAB_EXPERIMENTS_ON_PATH}`, { method: "POST", body: JSON.stringify({ project: "beta", on: true }) });
      expect([on.status, JSON.parse(on.body).on]).toEqual([200, true]);
      await get(`${api}${LAB_EXPERIMENTS_PATH}`, { method: "POST", body: JSON.stringify({ project: "beta", title: "Maze" }) });
      const kept = await get(`${api}${LAB_KEEP_PATH}`, { method: "POST", body: JSON.stringify({ name: "@beta/maze" }) });
      expect([kept.status, JSON.parse(kept.body).href]).toEqual([200, "#/p/beta/task/T1"]);
      expect((await get(`${api}${LAB_EXPERIMENTS_ON_PATH}`, { method: "POST", body: JSON.stringify({ project: "beta", on: "yes" }) })).status).toBe(400);
    } finally {
      s.close();
    }
  });
});
