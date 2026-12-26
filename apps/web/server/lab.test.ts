import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { OperatorError, type NewProjectRequest, type OperatorSource } from "../src/contract/operator.ts";
import { askTitle, checkGraduate, checkLabAsk, checkNewExperiment, checkPreview, checkSetUp, experimentName } from "../src/contract/lab.ts";
import { LAB_PAGE_CSP, createLab, readInside, runCommand, starterPage, type Run } from "./lab.ts";
import { operatorAppHandler } from "./host.ts";
import type { Picture } from "./pictures.ts";
import { labPieceScenario, labPieceScenarioSeen } from "../../../tests/fixtures/labPieceScenario.mjs";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** A host: a projects root, a fake gh that "makes" repositories as local bare ones, and a small loop. */
function host(opts: { startTask?: OperatorSource["startTask"]; refuseCommits?: { on: boolean }; refuseBranch?: { on: boolean }; pulls?: unknown[]; labTasks?: unknown[]; pictures?: Map<string, Picture> } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lab-root-")));
  const bare = realpathSync(mkdtempSync(join(tmpdir(), "lab-gh-")));
  const stateDir = mkdtempSync(join(tmpdir(), "lab-state-"));
  const projects = new Map<string, { title: string; repoPath: string }>();
  const made: NewProjectRequest[] = [];
  const tasks: Parameters<OperatorSource["startTask"]>[1][] = [];
  const ghCalls: string[][] = [];
  const run: Run = async (cmd, args, cwd) => {
    if (cmd === "git" && opts.refuseBranch?.on && args.includes("--abbrev-ref")) return { ok: false, out: "", err: "no git" };
    if (cmd === "git" && opts.refuseCommits?.on && args.includes("commit")) return { ok: false, out: "", err: "refused" };
    if (cmd === "gh") {
      ghCalls.push(args);
      if (args[0] === "api") return { ok: true, out: "octo", err: "" };
      // gh pr list --repo <repo> --state open … --json number,title,url,files
      if (args[0] === "pr") return { ok: true, out: JSON.stringify(opts.pulls ?? []), err: "" };
      // gh repo create <repo> --private --source <folder> --remote origin --push
      const repo = args[2];
      const folder = args[args.indexOf("--source") + 1];
      git(bare, "init", "-q", "--bare", "-b", "main", `${repo}.git`);
      git(folder, "remote", "add", "origin", `https://github.com/${repo}.git`);
      git(folder, "config", `url.${bare}/.insteadOf`, "https://github.com/");
      git(folder, "push", "-q", "-u", "origin", "main");
      return { ok: true, out: "", err: "" };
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
      return opts.labTasks ? { ...p, tasks: opts.labTasks } : p;
    },
    async createProject(req: NewProjectRequest) {
      made.push(req);
      projects.set(req.slug, { title: req.title, repoPath: req.path });
      mkdirSync(join(req.path, "docs", "design"), { recursive: true });
      writeFileSync(join(req.path, "docs", "INDEX.md"), "# Index\n");
      writeFileSync(join(req.path, "docs", "design", "theme.json"), "{}\n");
      return { slug: req.slug, title: req.title, path: req.path, did: [`Registered ${req.title} with Arcadia.`] };
    },
    startTask:
      opts.startTask ??
      (async (_slug: string, input: Parameters<OperatorSource["startTask"]>[1]) => {
        tasks.push(input);
        return { id: "T1" };
      })
  } as unknown as OperatorSource;
  const env = { ARCADIA_PROJECTS_ROOT: root };
  const pictures = opts.pictures ? { held: (id: string) => opts.pictures!.get(id) ?? null } : undefined;
  const lab = createLab({ source, stateDir, env, run, pictures });
  return { root, bare, stateDir, projects, made, tasks, ghCalls, lab, source };
}

async function serve(h: ReturnType<typeof host>): Promise<{ url: string; close: () => void; server: Server }> {
  const server = createServer(operatorAppHandler({ source: h.source, lab: h.lab, distDir: mkdtempSync(join(tmpdir(), "lab-dist-")) }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close(), server };
}

describe("the Lab's requests", () => {
  it("checks what the app sends", () => {
    expect(checkSetUp({ name: "lab", github: "octo/lab" })).toEqual({ folder: null, name: "lab", github: "octo/lab" });
    expect(checkSetUp({ name: "lab", github: "not a repo" })).toMatch(/owner\/name/);
    expect(checkSetUp({ name: "../x" })).toMatch(/folder name/);
    expect(checkNewExperiment({ title: "Tide Clock!", idea: "When the tide turns." })).toEqual({ name: "tide-clock", title: "Tide Clock!", idea: "When the tide turns." });
    expect(checkNewExperiment({ title: "x", name: "_lab" })).toMatch(/short name/);
    expect(checkNewExperiment({ title: "Star Catcher", starter: "game" })).toEqual({ name: "star-catcher", title: "Star Catcher", idea: "", starter: "game" });
    expect(checkNewExperiment({ title: "Tide", starter: "page" })).toEqual({ name: "tide", title: "Tide", idea: "" });
    expect(checkNewExperiment({ title: "Tide", starter: "rocket" })).toMatch(/page or a game/);
    expect(checkGraduate({ name: "hello", folder: "hello-app", github: null })).toEqual({ name: "hello", folder: "hello-app", github: null });
    expect(checkGraduate({ name: "../x", folder: "y" })).toMatch(/experiment/);
    expect(experimentName("Été à la plage")).toBe("ete-a-la-plage");
    expect(checkPreview({ pr: 7 })).toEqual({ pr: 7 });
    expect(checkPreview({ pr: "7" })).toMatch(/pull request/);
  });

  it("escapes the operator's words in a starter page", () => {
    expect(starterPage("<b>", "a & b")).toContain("<title>&lt;b&gt;</title>");
    expect(starterPage("x", "a & b")).toContain("a &amp; b");
  });

});

describe("setting up the Lab", () => {
  it("makes the folder from the template, commits it, makes the repository and registers the Project", async () => {
    const h = host();
    expect((await h.lab.view()).lab).toBeNull();
    const report = await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    // The template's renamed files are real ones; nothing under its stand-in names.
    for (const f of [".gitignore", ".github/workflows/deploy.yml", "AGENTS.md", "CLAUDE.md", "lab.json", "wrangler.jsonc", "worker/index.js", "experiments/_lab/lab.js", "experiments/hello/index.html"]) expect(existsSync(join(folder, f)), f).toBe(true);
    for (const f of ["_gitignore", "_github", "AGENTS.md.tmpl"]) expect(existsSync(join(folder, f)), f).toBe(false);
    expect(h.made[0]).toMatchObject({ path: folder, title: "Lab", slug: "lab", mark: "🧪", startGit: false });
    expect(h.ghCalls.some((a) => a[0] === "repo" && a[2] === "octo/lab" && a.includes("--private"))).toBe(true);
    // Everything, theme and memory index included, is committed and pushed.
    expect(git(folder, "status", "--porcelain")).toBe("");
    expect(git(folder, "log", "--format=%s")).toBe("Lab: theme and memory index\nStart the Lab from Arcadia's template");
    expect(git(join(h.bare, "octo/lab.git"), "rev-parse", "main")).toBe(git(folder, "rev-parse", "HEAD"));
    expect(report.did.join(" ")).toMatch(/github\.com\/octo\/lab/);

    const view = await h.lab.view();
    expect(view.lab).toMatchObject({ slug: "lab", github: "octo/lab", url: null });
    expect(view.experiments).toEqual([{ name: "hello", title: "Hello, Lab", about: expect.any(String), href: "/lab/hello/", share: null, graduated: null, tasks: [] }]);
    await expect(h.lab.setUp({ folder: null, name: "lab2", github: null })).rejects.toThrow(/already set up/);
  });

  it("refuses someone else's folder and keeps a Lab on this computer when no repository is named", async () => {
    const h = host();
    mkdirSync(join(h.root, "taken"));
    await expect(h.lab.setUp({ folder: null, name: "taken", github: null })).rejects.toThrow(/already exists/);
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    expect(h.ghCalls.filter((a) => a[0] === "repo")).toEqual([]);
    expect((await h.lab.view()).lab?.github).toBeNull();
    // Later, one press puts it on GitHub (also the retry when that step failed the first time).
    const later = await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    expect(later.did.join(" ")).toMatch(/private repository github\.com\/octo\/lab/);
    expect((await h.lab.view()).lab?.github).toBe("octo/lab");
    await expect(h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" })).rejects.toThrow(/already set up/);
  });

  it("says which experiments each pull request changes, and gives each experiment its open tasks", async () => {
    const pulls = [
      { number: 7, title: "Bigger numbers", url: "https://github.com/octo/lab/pull/7", files: [{ path: "experiments/tide/index.html" }, { path: "experiments/tide/app.js" }, { path: "README.md" }] },
      { number: 8, title: "Docs only", url: "https://github.com/octo/lab/pull/8", files: [{ path: "README.md" }] }
    ];
    const task = (id: string, status: string, words: Partial<{ title: string; ask: string; acceptance: string[]; withdrawn: boolean; mergedAt: string; pendingMerges: string[] }>) => ({ id, status, title: words.title ?? id, acceptance: words.acceptance ?? [], ...words });
    const labTasks = [
      task("t1", "running", { title: "Build the Tide experiment", acceptance: ["experiments/tide/index.html is the working experiment"] }),
      task("t2", "needs-you", { ask: "Change experiments/tide/ to show the moon" }),
      task("t3", "done", { ask: "experiments/tide/ merged", mergedAt: "2026-12-16T10:00:00Z", pendingMerges: [] }),
      task("t4", "ready", { ask: "experiments/tide/ again", withdrawn: true }),
      task("t5", "ready", { ask: "experiments/tide-clock/ is another experiment" }),
      task("t6", "done", { ask: "experiments/tide/ waits to merge", pendingMerges: ["https://github.com/octo/lab/pull/7"] })
    ];
    const h = host({ pulls, labTasks });
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    const view = await h.lab.view();
    expect(h.ghCalls.find((a) => a[0] === "pr")).toEqual(["pr", "list", "--repo", "octo/lab", "--state", "open", "--limit", "20", "--json", "number,title,url,files"]);
    expect(view.pulls).toEqual([
      { number: 7, title: "Bigger numbers", url: "https://github.com/octo/lab/pull/7", experiments: ["tide"] },
      { number: 8, title: "Docs only", url: "https://github.com/octo/lab/pull/8", experiments: [] }
    ]);
    // Open tasks naming its folder, and a done one whose pull request waits: not the merged one, the withdrawn one, or another experiment's.
    expect(view.experiments.find((e) => e.name === "tide")?.tasks).toEqual([
      { id: "t1", title: "Build the Tide experiment", status: "running" },
      { id: "t2", title: "t2", status: "needs-you" },
      { id: "t6", title: "t6", status: "done" }
    ]);
    expect(view.experiments.find((e) => e.name === "hello")?.tasks).toEqual([]);
  });

  it("never takes an experiment called constructor for a graduated one", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await h.lab.newExperiment({ name: "constructor", title: "Constructor", idea: "" });
    expect((await h.lab.view()).experiments.find((e) => e.name === "constructor")?.graduated).toBeNull();
    await h.lab.graduate({ name: "constructor", folder: "constructor-app", github: null });
  });
});

describe("experiments", () => {
  it("starts one with a starter page, commits and pushes it, and asks the crew to build the idea", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    const report = await h.lab.newExperiment({ name: "tide-clock", title: "Tide clock", idea: "When the tide turns. Nearest beach." });
    expect(report.href).toBe("/lab/tide-clock/");
    expect(JSON.parse(readFileSync(join(folder, "experiments/tide-clock/experiment.json"), "utf8"))).toEqual({ title: "Tide clock", about: "When the tide turns." });
    expect(git(folder, "log", "-1", "--format=%s")).toBe("Start the Tide clock experiment");
    expect(git(join(h.bare, "octo/lab.git"), "rev-parse", "main")).toBe(git(folder, "rev-parse", "HEAD"));
    expect(h.tasks[0]).toMatchObject({ title: "Build the Tide clock experiment", persona: null });
    expect(h.tasks[0].ask).toMatch(/^When the tide turns\. Nearest beach\.\n\nBuild it as the Lab experiment experiments\/tide-clock\//);
    await expect(h.lab.newExperiment({ name: "tide-clock", title: "Again", idea: "" })).rejects.toThrow(/already an experiment/);
  });

  it("starts a game from the game starter, with the title on its page and the crew pointed at GAME.md", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const dir = join(h.root, "lab", "experiments", "star-catcher");
    const report = await h.lab.newExperiment({ name: "star-catcher", title: "Star <Catcher>", idea: "Rain cats instead of stars.", starter: "game" });
    expect(report.did.join(" ")).toMatch(/game starter/);
    for (const file of ["game-settings.js", "main.js", "scenes/play.js", "overlay.js", "store.js", "sounds.js", "background.js", "style.css", "GAME.md"]) expect(existsSync(join(dir, file))).toBe(true);
    const page = readFileSync(join(dir, "index.html"), "utf8");
    expect(page).toContain("<title>Star &lt;Catcher&gt;</title>");
    expect(page).toContain('src="../_lab/lab.js"');
    expect(readFileSync(join(dir, "game-settings.js"), "utf8")).toContain('export const GAME_NAME = "Star <Catcher>";');
    expect(JSON.parse(readFileSync(join(dir, "experiment.json"), "utf8"))).toEqual({ title: "Star <Catcher>", about: "Rain cats instead of stars." });
    expect(git(join(h.root, "lab"), "ls-files", "experiments/star-catcher")).toContain("experiments/star-catcher/scenes/play.js");
    expect(h.tasks[0].ask).toMatch(/GAME\.md/);
    expect(h.tasks[0].acceptance.join(" ")).toMatch(/game-settings\.js/);
    await h.lab.newExperiment({ name: "cash-out", title: "Cash $' out $&", idea: "", starter: "game" });
    expect(readFileSync(join(h.root, "lab", "experiments", "cash-out", "index.html"), "utf8")).toContain("<title>Cash $' out $&amp;</title>");
  });

  it("still makes the page when launching is off, and says how to build it", async () => {
    const h = host({
      startTask: async () => {
        throw new OperatorError("unavailable", "Launching is off on this host.");
      }
    });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const report = await h.lab.newExperiment({ name: "x", title: "X", idea: "Something." });
    expect(report.did.at(-1)).toMatch(/didn't start: Launching is off/);
    expect(existsSync(join(h.root, "lab/experiments/x/index.html"))).toBe(true);
  });

  it("takes a new experiment back out when it can't be committed, so the name can be tried again", async () => {
    const refuseCommits = { on: false };
    const h = host({ refuseCommits });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const folder = join(h.root, "lab");
    refuseCommits.on = true;
    await expect(h.lab.newExperiment({ name: "kites", title: "Kites", idea: "Fly." })).rejects.toThrow(/taken back out/);
    expect(existsSync(join(folder, "experiments/kites"))).toBe(false);
    expect(git(folder, "status", "--porcelain")).toBe("");
    expect(h.tasks).toHaveLength(0);
    refuseCommits.on = false;
    await h.lab.newExperiment({ name: "kites", title: "Kites", idea: "Fly." });
    expect(git(folder, "log", "-1", "--format=%s")).toBe("Start the Kites experiment");
    expect(h.tasks).toHaveLength(1);
  });

  it("lets a graduated experiment's name be used again for a new one", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    await h.lab.graduate({ name: "tide", folder: "tide-app", github: null });
    expect((await h.lab.view()).experiments.find((e) => e.name === "tide")?.graduated).not.toBeNull();
    git(folder, "rm", "-q", "-r", "experiments/tide");
    git(folder, "commit", "-q", "-m", "Tide moved out");
    await h.lab.newExperiment({ name: "tide", title: "Tide again", idea: "" });
    expect((await h.lab.view()).experiments.find((e) => e.name === "tide")?.graduated).toBeNull();
    await h.lab.graduate({ name: "tide", folder: "tide-2", github: null });
  });

  it("graduates only what is committed", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    writeFileSync(join(h.root, "lab/experiments/tide/extra.js"), "1");
    await expect(h.lab.graduate({ name: "tide", folder: "tide-app", github: null })).rejects.toThrow(/aren't committed/);
    expect(existsSync(join(h.root, "tide-app"))).toBe(false);
  });

  it("starts and graduates nothing when it can't tell the Lab's branch", async () => {
    const refuseBranch = { on: false };
    const h = host({ refuseBranch });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    refuseBranch.on = true;
    await expect(h.lab.newExperiment({ name: "kites", title: "Kites", idea: "" })).rejects.toThrow(/Couldn't tell which branch/);
    await expect(h.lab.graduate({ name: "tide", folder: "tide", github: null })).rejects.toThrow(/Couldn't tell which branch/);
    expect(existsSync(join(h.root, "lab/experiments/kites"))).toBe(false);
    expect(existsSync(join(h.root, "tide"))).toBe(false);
  });

  it("graduates one into its own repository and Project, with its history", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    writeFileSync(join(folder, "experiments/tide/app.js"), "// more\n");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "Tide: more");
    const report = await h.lab.graduate({ name: "tide", folder: "tide-app", github: "octo/tide-app" });
    const next = join(h.root, "tide-app");
    expect(report.href).toBe("#/p/tide-app");
    expect(existsSync(join(next, "index.html")) && existsSync(join(next, "app.js"))).toBe(true);
    expect(git(next, "log", "--format=%s")).toBe("Tide: more\nStart the Tide experiment");
    expect(h.made.at(-1)).toMatchObject({ path: next, title: "Tide", slug: "tide-app" });
    // No branch is left behind in the Lab.
    expect(git(folder, "branch", "--list", "arcadia-graduate-*")).toBe("");
    const view = await h.lab.view();
    expect(view.experiments.find((e) => e.name === "tide")?.graduated).toEqual({ slug: "tide-app", title: "Tide" });
    await expect(h.lab.graduate({ name: "tide", folder: "again", github: null })).rejects.toThrow(/already a project/);
  });
});

describe("staying level with GitHub", () => {
  it("takes the crew's merged work before starting an experiment, and graduates from it", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    // The crew's pull request merges on GitHub: another clone pushes to main.
    const other = mkdtempSync(join(tmpdir(), "lab-other-"));
    git(other, "clone", "-q", join(h.bare, "octo/lab.git"), "c");
    writeFileSync(join(other, "c/experiments/tide/index.html"), "built");
    git(join(other, "c"), "commit", "-q", "-am", "Build the Tide experiment");
    git(join(other, "c"), "push", "-q", "origin", "main");
    const report = await h.lab.newExperiment({ name: "kites", title: "Kites", idea: "" });
    expect(report.did.join(" ")).toMatch(/pushed it/);
    expect(readFileSync(join(folder, "experiments/tide/index.html"), "utf8")).toBe("built");
    expect(git(join(h.bare, "octo/lab.git"), "log", "--format=%s", "-3", "main")).toBe("Start the Kites experiment\nBuild the Tide experiment\nStart the Tide experiment");
  });

  it("takes away a half-made project's folder when making it fails, so the name can be used again", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const create = h.source.createProject!.bind(h.source);
    h.source.createProject = async () => {
      throw new OperatorError("conflict", "There's already a project called Hello.");
    };
    await expect(h.lab.graduate({ name: "hello", folder: "hello-app", github: null })).rejects.toThrow(/already a project called/);
    expect(existsSync(join(h.root, "hello-app"))).toBe(false);
    h.source.createProject = create;
    await h.lab.graduate({ name: "hello", folder: "hello-app", github: null });
    expect(existsSync(join(h.root, "hello-app/index.html"))).toBe(true);
  });
});

describe("previewing a pull request", () => {
  it("checks the pull request out beside the Lab and serves its changed experiment with its own store", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    // The crew's pull request: a change to the experiment, on GitHub as refs/pull/7/head.
    const other = mkdtempSync(join(tmpdir(), "lab-pr-"));
    git(other, "clone", "-q", join(h.bare, "octo/lab.git"), "c");
    writeFileSync(join(other, "c/experiments/tide/index.html"), "<p>the pull request's tide</p>");
    git(join(other, "c"), "commit", "-q", "-am", "Build the Tide experiment");
    git(join(other, "c"), "push", "-q", "origin", "HEAD:refs/pull/7/head");

    const report = await h.lab.preview({ pr: 7 });
    expect(report.links).toEqual([{ title: "Tide", href: expect.stringMatching(/^\/lab\/_\/p7\.[A-Za-z0-9_-]+\/tide\/$/) }]);
    // The Lab's own folder still has the merged page.
    expect(readFileSync(join(folder, "experiments/tide/index.html"), "utf8")).not.toContain("pull request's tide");
    const s = await serve(h);
    try {
      const at = `${s.url}${report.href}`;
      expect(await (await fetch(at)).text()).toBe("<p>the pull request's tide</p>");
      expect((await fetch(`${at}../_lab/lab.js`)).status).toBe(200);
      // Its store is its own: a write there leaves the merged page's store alone.
      expect((await fetch(`${at}../_lab/kv/tide/count`, { method: "POST", body: JSON.stringify({ value: 5 }) })).status).toBe(200);
      expect(existsSync(join(h.stateDir, "lab-kv/pr7.tide.json"))).toBe(true);
      expect(existsSync(join(h.stateDir, "lab-kv/tide.json"))).toBe(false);
      // Another pull request's address, or the Lab's own token under a preview, opens nothing.
      const token = /p7\.([^/]+)\//.exec(report.href ?? "")?.[1] ?? "";
      expect((await fetch(`${s.url}/lab/_/p8.${token}/tide/`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_/${token}/tide/`)).status).toBe(404);
    } finally {
      s.close();
    }
    // Previewing again follows the pull request's latest.
    writeFileSync(join(other, "c/experiments/tide/index.html"), "<p>newer</p>");
    git(join(other, "c"), "commit", "-q", "-am", "More tide");
    git(join(other, "c"), "push", "-q", "-f", "origin", "HEAD:refs/pull/7/head");
    await h.lab.preview({ pr: 7 });
    expect(readFileSync(join(h.stateDir, "lab-previews/pr-7/experiments/tide/index.html"), "utf8")).toBe("<p>newer</p>");
    await expect(h.lab.preview({ pr: 99 })).rejects.toThrow(/Couldn't fetch pull request #99/);
  });

  it("serves nothing through a link a pull request commits, and survives a preview folder deleted by hand", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    const outside = mkdtempSync(join(tmpdir(), "lab-outside-"));
    mkdirSync(join(outside, "tide"));
    writeFileSync(join(outside, "tide/experiment.json"), "{}");
    writeFileSync(join(outside, "tide/index.html"), "secret");
    const other = mkdtempSync(join(tmpdir(), "lab-pr-"));
    git(other, "clone", "-q", join(h.bare, "octo/lab.git"), "c");
    const c = join(other, "c");
    // The pull request replaces experiments/ with a link out of the checkout.
    git(c, "rm", "-q", "-r", "experiments");
    symlinkSync(outside, join(c, "experiments"));
    git(c, "add", "experiments");
    git(c, "commit", "-q", "-m", "Link out");
    git(c, "push", "-q", "origin", "HEAD:refs/pull/8/head");
    const report = await h.lab.preview({ pr: 8 });
    expect(report.links).toEqual([]);
    const s = await serve(h);
    try {
      const at = `${s.url}/lab/_/p8.${createHmac("sha256", Buffer.from(readFileSync(join(h.stateDir, "lab-secret"), "utf8").trim(), "base64url")).update("pr8/tide").digest("base64url")}/tide/`;
      const r = await fetch(at);
      expect(r.status).toBe(404);
      expect(await r.text()).not.toBe("secret");
      // A non-canonical number opens nothing either.
      expect((await fetch(`${s.url}/lab/_/p08.x/tide/`)).status).toBe(404);
    } finally {
      s.close();
    }
    rmSync(join(h.stateDir, "lab-previews/pr-8"), { recursive: true, force: true });
    await expect(h.lab.preview({ pr: 8 })).resolves.toMatchObject({ links: [] });
  });

  it("refuses a Lab that isn't on GitHub", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await expect(h.lab.preview({ pr: 1 })).rejects.toThrow(/isn't on GitHub/);
  });
});

describe("previewing a worker's copy before any pull request", () => {
  it("lists the crew's worktrees and serves a worker's unmerged changes, with their own store", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "rush", title: "Water Level Rush", idea: "" });
    await h.lab.newExperiment({ name: "other", title: "Other", idea: "" });
    // The loop gives a worker its own copy: a git worktree of the Lab on a branch of its own (src/loop/workers.ts).
    const runs = realpathSync(mkdtempSync(join(tmpdir(), "lab-runs-")));
    const copy = join(runs, "wrk_1/worktree");
    git(folder, "worktree", "add", "-q", "-b", "loop/task_rush-att_1", copy, "HEAD");
    writeFileSync(join(copy, "experiments/rush/index.html"), "<p>the worker's fix, committed</p>");
    git(copy, "commit", "-q", "-am", "Fix the water level");
    // And a page it hasn't committed yet: still worth trying.
    writeFileSync(join(copy, "experiments/rush/index.html"), "<p>the worker's fix, not committed yet</p>");
    writeFileSync(join(copy, "experiments/rush/extra.js"), "1");

    const view = await h.lab.view();
    expect(view.copies).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{12}$/), branch: "loop/task_rush-att_1", subject: "Fix the water level", at: expect.any(String) }]);
    expect(view.pulls).toEqual([]);
    const id = view.copies[0].id;

    const report = await h.lab.preview({ copy: id });
    expect(report.links).toEqual([{ title: "Water Level Rush", href: expect.stringMatching(new RegExp(`^/lab/_/w${id}\\.[A-Za-z0-9_-]+/rush/$`)) }]);
    // Nothing moved in the Lab's own folder.
    expect(readFileSync(join(folder, "experiments/rush/index.html"), "utf8")).not.toContain("worker's fix");
    const s = await serve(h);
    try {
      const at = `${s.url}${report.href}`;
      expect(await (await fetch(at)).text()).toBe("<p>the worker's fix, not committed yet</p>");
      expect((await fetch(`${at}../_lab/lab.js`)).status).toBe(200);
      // Live: the worker's next edit shows on a reload, with no new press.
      writeFileSync(join(copy, "experiments/rush/index.html"), "<p>newer</p>");
      expect(await (await fetch(at)).text()).toBe("<p>newer</p>");
      // Its store is its own.
      expect((await fetch(`${at}../_lab/kv/rush/level`, { method: "POST", body: JSON.stringify({ value: 3 }) })).status).toBe(200);
      expect(existsSync(join(h.stateDir, `lab-kv/w${id}.rush.json`))).toBe(true);
      expect(existsSync(join(h.stateDir, "lab-kv/rush.json"))).toBe(false);
      // The copy's token opens nothing elsewhere: not the Lab's own page, another experiment or another copy.
      const token = new RegExp(`w${id}\\.([^/]+)/`).exec(report.href ?? "")?.[1] ?? "";
      expect((await fetch(`${s.url}/lab/_/${token}/rush/`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_/w${id}.${token}/other/`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_/w000000000000.${token}/rush/`)).status).toBe(404);
    } finally {
      s.close();
    }

    // A worker's folder gone (its task finished) leaves no copy to list, preview or serve.
    git(folder, "worktree", "remove", "--force", copy);
    expect((await h.lab.view()).copies).toEqual([]);
    await expect(h.lab.preview({ copy: id })).rejects.toThrow(/copy is gone/);
  });

  it("never lists the Lab's own folder or a pull request's preview as a worker's copy", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    const other = mkdtempSync(join(tmpdir(), "lab-pr-"));
    git(other, "clone", "-q", join(h.bare, "octo/lab.git"), "c");
    writeFileSync(join(other, "c/experiments/tide/index.html"), "<p>pr</p>");
    git(join(other, "c"), "commit", "-q", "-am", "PR");
    git(join(other, "c"), "push", "-q", "origin", "HEAD:refs/pull/3/head");
    await h.lab.preview({ pr: 3 });
    expect((await h.lab.view()).copies).toEqual([]);
  });

  it("checks a copy's id", () => {
    expect(checkPreview({ copy: "0123456789ab" })).toEqual({ copy: "0123456789ab" });
    expect(checkPreview({ copy: "../x" })).toMatch(/worker's copy/);
    expect(checkPreview({ copy: 5 })).toMatch(/worker's copy/);
  });
});

describe("Lab pages and the store", () => {
  it("serves an experiment in a sandbox, keeps its data, and nothing outside its folder", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const folder = join(h.root, "lab");
    writeFileSync(join(h.root, "secret.txt"), "no");
    symlinkSync(join(h.root, "secret.txt"), join(folder, "experiments/hello/leak.txt"));
    // An experiment folder that is a link out of the Lab serves nothing.
    mkdirSync(join(h.root, "outside"));
    writeFileSync(join(h.root, "outside/experiment.json"), "{}");
    writeFileSync(join(h.root, "outside/secret.txt"), "no");
    symlinkSync(join(h.root, "outside"), join(folder, "experiments/leak"));
    const s = await serve(h);
    try {
      // /lab/<name>/ sends the page to its keyed address; every relative address on the page then carries the token.
      // Opened as a browser opens a tab (fetch here would say it's a cors request).
      const navigate = (path: string) =>
        new Promise<{ status: number; location: string; acao: unknown }>((resolve) =>
          request(`${s.url}${path}`, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, (r) =>
            resolve({ status: r.statusCode ?? 0, location: String(r.headers.location ?? ""), acao: r.headers["access-control-allow-origin"] })
          ).end()
        );
      const opened = await navigate("/lab/hello/?x=1");
      expect(opened.status).toBe(303);
      expect(opened.acao).toBeUndefined();
      const keyed = /^\/lab\/_\/([A-Za-z0-9_-]+)\/hello\/\?x=1$/.exec(opened.location);
      expect(keyed).not.toBeNull();
      const token = keyed?.[1] ?? "";
      const at = `${s.url}/lab/_/${token}`;
      const page = await fetch(`${at}/hello/`);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-security-policy")).toBe(LAB_PAGE_CSP);
      expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await page.text()).toContain("Hello, Lab");
      expect((await navigate("/lab/hello/")).location).toBe(`/lab/_/${token}/hello/`);
      expect((await fetch(`${at}/hello`, { redirect: "manual" })).headers.get("location")).toBe(`/lab/_/${token}/hello/`);
      expect((await fetch(`${at}/hello/leak.txt`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_/${(await navigate("/lab/leak/")).location.split("/")[3]}/leak/secret.txt`)).status).toBe(404);
      mkdirSync(join(folder, "experiments/hello/more"));
      writeFileSync(join(folder, "experiments/hello/more/index.html"), "more");
      expect((await fetch(`${at}/hello/more`, { redirect: "manual" })).headers.get("location")).toBe(`/lab/_/${token}/hello/more/`);
      expect(await (await fetch(`${at}/hello/more/`)).text()).toBe("more");
      expect((await fetch(`${at}/hello/..%2F..%2F..%2Fsecret.txt`)).status).toBe(404);
      // A page asked for under a name that isn't this server's (DNS rebinding) is never a Lab page.
      const foreign = await new Promise<number>((resolve) => request(`${at}/hello/`, { headers: { host: "evil.example" } }, (r) => resolve(r.statusCode ?? 0)).end());
      expect(foreign).toBe(403);
      // Folder redirects keep the query and stay readable from the page's "null" origin.
      const folderHop = await fetch(`${at}/hello/more?x=2`, { redirect: "manual", headers: { origin: "null" } });
      expect(folderHop.headers.get("location")).toBe(`/lab/_/${token}/hello/more/?x=2`);
      expect(folderHop.headers.get("access-control-allow-origin")).toBe("null");
      // Only opening a page in a tab is led to its keyed address; a foreign page's script or frame gets nothing.
      // (Raw requests: fetch here won't send the browser's Sec-Fetch headers as given.)
      const asked = (path: string, mode: string, dest: string) =>
        new Promise<number>((resolve) => request(`${s.url}${path}`, { headers: { "sec-fetch-mode": mode, "sec-fetch-dest": dest } }, (r) => resolve(r.statusCode ?? 0)).end());
      expect(await asked("/lab/hello/part.js", "no-cors", "script")).toBe(404);
      expect(await asked("/lab/hello/", "navigate", "iframe")).toBe(404);
      expect(await asked("/lab/hello/", "navigate", "document")).toBe(303);
      // Pieces of a file, for audio and video.
      writeFileSync(join(folder, "experiments/hello/clip.mp3"), "0123456789");
      const piece = await fetch(`${at}/hello/clip.mp3`, { headers: { range: "bytes=2-4" } });
      expect(piece.status).toBe(206);
      expect(piece.headers.get("content-range")).toBe("bytes 2-4/10");
      expect(await piece.text()).toBe("234");
      expect((await fetch(`${at}/hello/clip.mp3`, { headers: { range: "bytes=-3" } }).then((r) => r.text()))).toBe("789");
      expect((await fetch(`${at}/hello/clip.mp3`, { headers: { range: "bytes=20-" } })).status).toBe(416);
      // Fonts and data files are served like once deployed.
      writeFileSync(join(folder, "experiments/hello/f.woff"), "w");
      writeFileSync(join(folder, "experiments/hello/d.csv"), "a,b");
      expect((await fetch(`${at}/hello/f.woff`)).headers.get("content-type")).toBe("font/woff");
      expect((await fetch(`${at}/hello/d.csv`)).status).toBe(200);
      // The same page keeps its address across a restart of the host.
      const again = createLab({ source: h.source, stateDir: h.stateDir, env: { ARCADIA_PROJECTS_ROOT: h.root } });
      expect(await new Promise<string | undefined>((resolve) => {
        const fake = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() { resolve(this.headers.location); } };
        void again.serve({ method: "GET", url: "/lab/hello/", headers: {} } as never, fake as never, "/lab/hello/");
      })).toBe(`/lab/_/${token}/hello/`);

      // Under the right token, everything the page asks for (its files, modules, the shared lab.js) is readable from "null".
      writeFileSync(join(folder, "experiments/hello/part.js"), "export const a = 1;");
      expect((await fetch(`${at}/hello/part.js`, { headers: { origin: "null" } })).headers.get("access-control-allow-origin")).toBe("null");
      expect((await fetch(`${at}/_lab/lab.js`, { headers: { origin: "null" } })).headers.get("access-control-allow-origin")).toBe("null");
      // Under a wrong or another experiment's token, nothing answers, files and store alike.
      expect((await fetch(`${s.url}/lab/_/${token}x/hello/part.js`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_/${token}x/_lab/lab.js`)).status).toBe(404);
      expect((await fetch(`${s.url}/lab/_lab/lab.js`, { redirect: "manual" })).status).toBe(404);

      const kv = `${at}/_lab/kv/hello/`;
      const own = (url: string, init: RequestInit = {}) => globalThis.fetch(url, init);
      expect((await globalThis.fetch(`${s.url}/lab/_/${token}x/_lab/kv/hello/count`)).status).toBe(403);
      expect((await globalThis.fetch(`${s.url}/lab/_/${token}x/_lab/kv/hello/count`, { method: "POST", headers: { origin: "null" }, body: JSON.stringify({ value: 9 }) })).status).toBe(403);
      expect(await (await own(`${kv}count`)).json()).toEqual({ value: null });
      // A sandboxed page writes with a plain-text POST from the opaque origin "null".
      const put = await own(`${kv}count`, { method: "POST", headers: { "content-type": "text/plain", origin: "null" }, body: JSON.stringify({ value: 3 }) });
      expect(put.status).toBe(200);
      expect(put.headers.get("access-control-allow-origin")).toBe("null");
      // Any other page's request is refused, store and files alike.
      expect((await own(`${kv}count`, { method: "POST", headers: { origin: "https://evil.example" }, body: JSON.stringify({ value: 9 }) })).status).toBe(403);
      expect((await own(`${at}/hello/`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
      // Every key is a plain key, even one an object would take as its prototype.
      await own(`${kv}__proto__`, { method: "POST", body: JSON.stringify({ value: { a: 1 } }) });
      expect(await (await own(`${kv}__proto__`)).json()).toEqual({ value: { a: 1 } });
      await own(`${kv}__proto__`, { method: "POST", body: JSON.stringify({ remove: true }) });
      expect(await (await own(`${kv}count`)).json()).toEqual({ value: 3 });
      expect(await (await own(kv)).json()).toEqual({ keys: ["count"] });
      await own(`${kv}count`, { method: "POST", body: JSON.stringify({ remove: true }) });
      expect(await (await own(kv)).json()).toEqual({ keys: [] });
      expect((await own(`${kv}big`, { method: "POST", body: JSON.stringify({ value: "x".repeat(70_000) }) })).status).toBe(413);
      // One experiment's token opens only its own store.
      expect((await own(`${at}/_lab/kv/nobody/k`)).status).toBe(403);
      expect((await own(`${kv}bad%20key`)).status).toBe(400);
      expect((await own(`${kv}..`)).status).not.toBe(200);
      // A key with a colon travels encoded (as lab.js sends it) and is still a plain key.
      expect((await own(`${kv}a%3Ab`, { method: "POST", body: JSON.stringify({ value: 1 }) })).status).toBe(200);
      expect(await (await own(`${kv}a%3Ab`)).json()).toEqual({ value: 1 });
      // A store file that can't be read is never overwritten by the next write.
      writeFileSync(join(h.stateDir, "lab-kv/hello.json"), "{broken");
      expect((await own(`${kv}x`, { method: "POST", body: JSON.stringify({ value: 1 }) })).status).toBe(500);
      expect(readFileSync(join(h.stateDir, "lab-kv/hello.json"), "utf8")).toBe("{broken");
      const unread = await own(`${kv}x`);
      expect(unread.status).toBe(500);
      expect(unread.headers.get("access-control-allow-origin")).toBe("null");
      writeFileSync(join(h.stateDir, "lab-kv/hello.json"), "{}");
      // A body past the limit gets its 413 answer, not a broken connection.
      const big = await own(`${kv}big2`, { method: "POST", body: "x".repeat(200_000) });
      expect(big.status).toBe(413);
      // The operator API still refuses the page's opaque origin.
      expect((await fetch(`${s.url}/api/v1/lab`, { headers: { origin: "null" } })).status).toBe(403);
    } finally {
      s.close();
    }
  });
});

describe("the same lab.js calls on the Operator app and on the public site", () => {
  it("runs a piece's get, set, remove and keys through the Lab's own lab.js against this host's store", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const s = await serve(h);
    try {
      const opened = await new Promise<string>((resolve) =>
        request(`${s.url}/lab/hello/`, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, (r) => resolve(String(r.headers.location ?? ""))).end()
      );
      const at = `${s.url}${opened.replace(/hello\/$/, "")}`;
      // The page as the browser runs it: a sandboxed page, so every request comes from the opaque origin "null".
      const ctx = vm.createContext({ URL, encodeURIComponent, JSON, Promise, Error, console });
      ctx.window = ctx;
      ctx.window.location = new URL(`${at}hello/`);
      ctx.document = { currentScript: { src: `${at}_lab/lab.js` } };
      ctx.fetch = (url: URL, init: RequestInit = {}) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), origin: "null" } });
      vm.runInContext(await (await fetch(`${at}_lab/lab.js`)).text(), ctx);
      expect(JSON.parse(JSON.stringify(await labPieceScenario(ctx.lab)))).toEqual(labPieceScenarioSeen);
    } finally {
      s.close();
    }
  });
});

describe("telling Rowan what to change, from an experiment's page", () => {
  it("checks what the page sends, and titles the task from the first line", () => {
    expect(checkLabAsk({ name: "tide", words: "  Bigger moon  " })).toEqual({ name: "tide", words: "Bigger moon" });
    expect(checkLabAsk({ name: "../x", words: "a" })).toMatch(/experiment's name/);
    expect(checkLabAsk({ name: "tide", words: "   " })).toMatch(/what to change/);
    expect(checkLabAsk({ name: "tide", words: "x".repeat(4001) })).toMatch(/under 4000/);
    expect(askTitle("Make the moon bigger\nand blue too")).toBe("Make the moon bigger");
    const long = askTitle(`${"word ".repeat(30)}end`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("…")).toBe(true);
  });

  it("starts a task for Rowan's crew naming the experiment's folder, so the task shows on its page", async () => {
    const labTasks: Record<string, unknown>[] = [];
    const h = host({
      labTasks,
      startTask: async (_slug, input) => {
        const task = { id: "T9", planId: "talk", status: "running", ...input, attempts: [] };
        labTasks.push(task);
        return task as never;
      }
    });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    await h.lab.newExperiment({ name: "tide-clock", title: "Tide clock", idea: "" });
    const s = await serve(h);
    try {
      const post = (body: unknown) => fetch(`${s.url}/api/v1/lab/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const res = await post({ name: "tide", words: "Make the moon bigger\nand blue." });
      expect(res.status).toBe(200);
      const report = await res.json();
      expect(report.task).toEqual({ id: "T9", title: "Make the moon bigger", status: "running" });
      expect(report.did.join(" ")).toMatch(/task T9/);
      const asked = labTasks[0] as { title: string; ask: string; acceptance: string[]; persona: unknown };
      expect(asked.title).toBe("Make the moon bigger");
      expect(asked.ask).toMatch(/^Make the moon bigger\nand blue\.\n\nThis is about the Lab experiment experiments\/tide\//);
      expect(asked.acceptance.join(" ")).toContain("experiments/tide/");
      expect(asked.persona).toBeNull();
      // The task (and so its thread's replies) is on that experiment's page, not on tide-clock's.
      const view = await h.lab.view();
      expect(view.experiments.find((e) => e.name === "tide")?.tasks).toEqual([{ id: "T9", title: "Make the moon bigger", status: "running" }]);
      expect(view.experiments.find((e) => e.name === "tide-clock")?.tasks).toEqual([]);

      expect((await post({ name: "nothing", words: "Hi" })).status).toBe(404);
      expect((await post({ name: "tide", words: "" })).status).toBe(400);
      expect(labTasks).toHaveLength(1);
    } finally {
      s.close();
    }
  });

  it("says why when launching is off, and starts nothing", async () => {
    const h = host({
      startTask: async () => {
        throw new OperatorError("unavailable", "Launching is off on this host.");
      }
    });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    await expect(h.lab.ask({ name: "tide", words: "Bigger moon" })).rejects.toThrow(/Launching is off/);
  });
});

describe("pictures on the Lab's input", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
  const A = "a".repeat(32);
  const B = "b".repeat(32);
  const held = () =>
    new Map<string, Picture>([
      [A, { type: "image/png", bytes: PNG }],
      [B, { type: "image/jpeg", bytes: JPG }]
    ]);

  it("checks the pictures the page sends", () => {
    expect(checkLabAsk({ name: "tide", words: "", pictures: [A] })).toEqual({ name: "tide", words: "Change it to match the pictures I added.", pictures: [A] });
    expect(checkLabAsk({ name: "tide", words: "Like this", pictures: [A, A] })).toEqual({ name: "tide", words: "Like this", pictures: [A] });
    expect(checkLabAsk({ name: "tide", words: "x", pictures: ["../etc"] })).toMatch(/add them again/);
    expect(checkLabAsk({ name: "tide", words: "x", pictures: [A, B, "c".repeat(32), "d".repeat(32), "e".repeat(32)] })).toMatch(/Up to 4/);
    expect(checkNewExperiment({ title: "Tide", idea: "", pictures: [B] })).toMatchObject({ name: "tide", pictures: [B] });
  });

  it("saves them in the experiment's notes, commits them first, and points the crew at them", async () => {
    const h = host({ pictures: held() });
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    const report = await h.lab.ask({ name: "tide", words: "Make it look like this", pictures: [A, B] });
    const files = execFileSync("git", ["ls-files", "experiments/tide/notes"], { cwd: folder, encoding: "utf8" }).trim().split("\n");
    expect(files).toHaveLength(2);
    expect(files.every((f) => /^experiments\/tide\/notes\/[0-9a-f]{16}\.(png|jpg)$/.test(f))).toBe(true);
    expect(readFileSync(join(folder, files.find((f) => f.endsWith(".png"))!))).toEqual(PNG);
    expect(git(folder, "log", "-1", "--format=%s")).toBe("Add the operator's pictures to tide");
    expect(git(join(h.bare, "octo/lab.git"), "rev-parse", "main")).toBe(git(folder, "rev-parse", "HEAD"));
    expect(report.did[0]).toMatch(/Saved your 2 pictures in experiments\/tide\/notes\//);
    const ask = h.tasks.at(-1)!.ask;
    expect(ask).toMatch(/^The operator added 2 pictures for this\. Open and look at each one/);
    for (const f of files) expect(ask).toContain(`- ${f}`);
    expect(ask).toContain("Make it look like this\n\nThis is about the Lab experiment experiments/tide/");
  });

  it("starts a new experiment from pictures alone", async () => {
    const h = host({ pictures: held() });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    const report = await h.lab.newExperiment({ name: "sky", title: "Sky", idea: "", pictures: [A] });
    const folder = join(h.root, "lab");
    expect(git(folder, "ls-files", "experiments/sky/notes")).toMatch(/^experiments\/sky\/notes\/[0-9a-f]{16}\.png$/);
    expect(report.did.join(" ")).toMatch(/Saved your picture in its notes\/ folder/);
    expect(h.tasks[0].ask).toMatch(/^The operator added a picture for this\..*\n- experiments\/sky\/notes\/[0-9a-f]{16}\.png\n\nMake it match the pictures I added\./s);
  });

  it("refuses a picture that is gone, or a host without pictures, and leaves nothing behind", async () => {
    const h = host({ pictures: held() });
    await h.lab.setUp({ folder: null, name: "lab", github: null });
    await expect(h.lab.newExperiment({ name: "gone", title: "Gone", idea: "x", pictures: ["f".repeat(32)] })).rejects.toThrow(/Add it again/);
    expect(existsSync(join(h.root, "lab", "experiments", "gone"))).toBe(false);
    expect(h.tasks).toHaveLength(0);
    const bare = host();
    await bare.lab.setUp({ folder: null, name: "lab", github: null });
    await bare.lab.newExperiment({ name: "tide", title: "Tide", idea: "" });
    await expect(bare.lab.ask({ name: "tide", words: "x", pictures: [A] })).rejects.toThrow(/live coordinator/);
    expect(bare.tasks).toHaveLength(0);
  });
});

describe("what Iris reads about an experiment", () => {
  it("gives its title, page words and recent changes, and nothing a committed link points at", async () => {
    const h = host();
    await h.lab.setUp({ folder: null, name: "lab", github: "octo/lab" });
    const folder = join(h.root, "lab");
    await h.lab.newExperiment({ name: "tide-clock", title: "Tide clock", idea: "When the tide turns." });
    await h.lab.newExperiment({ name: "sky", title: "Sky", idea: "Stars." });
    const ctx = await h.lab.context("tide-clock");
    expect(ctx.title).toBe("Tide clock");
    expect(ctx.page).toContain("Tide clock");
    expect(ctx.others.map((o) => o.title)).toContain("Sky");
    // A worker commits links: the page to the Lab's own .env, the other experiment's metadata out of the Lab.
    writeFileSync(join(folder, ".env"), "SECRET=lab-secret");
    rmSync(join(folder, "experiments/tide-clock/index.html"));
    symlinkSync(join(folder, ".env"), join(folder, "experiments/tide-clock/index.html"));
    writeFileSync(join(h.root, "host.json"), JSON.stringify({ title: "HOST SECRET", about: "x" }));
    rmSync(join(folder, "experiments/sky/experiment.json"));
    symlinkSync(join(h.root, "host.json"), join(folder, "experiments/sky/experiment.json"));
    const after = await h.lab.context("tide-clock");
    expect(after.page).toBe("");
    expect(JSON.stringify(after)).not.toMatch(/SECRET/);
    expect(after.others.find((o) => o.title === "sky")).toBeTruthy();
  });
});

describe("readInside", () => {
  it("reads an experiment's own file and refuses a symlink out of it", () => {
    const root = mkdtempSync(join(tmpdir(), "inside-"));
    const lab = join(root, "lab");
    mkdirSync(join(lab, "experiments", "sky"), { recursive: true });
    writeFileSync(join(lab, "experiments", "sky", "index.html"), "<p>Sky</p>");
    writeFileSync(join(lab, ".env"), "SECRET=1");
    writeFileSync(join(root, "host.txt"), "host secret");
    expect(readInside(lab, "experiments/sky", "index.html")).toBe("<p>Sky</p>");
    // A link to a file elsewhere in the Lab, or outside it, is refused.
    symlinkSync(join(lab, ".env"), join(lab, "experiments", "sky", "env.html"));
    symlinkSync(join(root, "host.txt"), join(lab, "experiments", "sky", "host.html"));
    expect(() => readInside(lab, "experiments/sky", "env.html")).toThrow(/outside the experiment/);
    expect(() => readInside(lab, "experiments/sky", "host.html")).toThrow(/outside the experiment/);
    // So is an experiment folder that is itself a link out of the Lab.
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(join(root, "elsewhere", "index.html"), "<p>x</p>");
    symlinkSync(join(root, "elsewhere"), join(lab, "experiments", "out"));
    expect(() => readInside(lab, "experiments/out", "index.html")).toThrow(/outside the Lab/);
  });
});
