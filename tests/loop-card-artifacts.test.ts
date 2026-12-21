import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { ARTIFACTS_BRIEF, MAX_ARTIFACT_BYTES, importArtifacts, parseArtifact } from "../src/loop/artifacts.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { CliWorkerLauncher, parseWorkerOutcome } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-artifacts-"));
  temporary.push(dir);
  return dir;
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';

class OneShot implements WorkerLauncher {
  readonly name = "one-shot";
  outcome: WorkerOutcome | null = null;
  async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    return { id: "w1" };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return this.outcome;
  }
}

function loop() {
  const state = tempDir();
  const repo = tempDir();
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => new Date("2026-12-11T02:00:00Z"));
  api.registerProject({ slug: "site", title: "Site", repoPath: repo, settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const plan = api.addPlan("site", { title: "Icons", outcome: "Every site has an icon" });
  api.addTask("site", { planId: plan.id, title: "Draw the icons", acceptance: ["Icons look right"] });
  api.setPlanStatus("site", plan.id, "approved");
  const launcher = new OneShot();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  return { api, state, launcher, tick };
}

describe("card artifacts: shape", () => {
  it("needs alt text on every picture and bare picture file names", () => {
    expect(parseArtifact({ kind: "image", file: "a.png" })).toMatch(/alt/);
    expect(parseArtifact({ kind: "image", file: "../a.png", alt: "x" })).toMatch(/file/);
    expect(parseArtifact({ kind: "image", file: "dir/a.png", alt: "x" })).toMatch(/file/);
    expect(parseArtifact({ kind: "image", file: "a.html", alt: "x" })).toMatch(/file/);
    expect(parseArtifact({ kind: "icons", items: [{ label: "A", file: "a.svg" }] })).toMatch(/alt/);
    expect(parseArtifact({ kind: "link", url: "http://example.com", title: "x" })).toMatch(/https/);
    expect(parseArtifact({ kind: "video", file: "a.png", alt: "x" })).toMatch(/unknown kind/);
    expect(parseArtifact({ kind: "image", file: "a.png", alt: "  A   red  square ", caption: "Home" })).toEqual({ kind: "image", file: "a.png", alt: "A red square", caption: "Home" });
  });

  it("keeps a worker's artifacts on its outcome without judging them", () => {
    const outcome = parseWorkerOutcome('{"kind":"done","summary":"s","artifacts":[{"kind":"image","file":"a.png","alt":"x"}]}');
    expect(outcome?.artifacts).toHaveLength(1);
    expect(outcome?.artifactsDir).toBeUndefined();
  });

  it("tells workers about pictures only when they are on", () => {
    expect(ARTIFACTS_BRIEF).toContain("ARCADIA_ARTIFACTS_DIR");
  });
});

describe("card artifacts: files", () => {
  it("copies named files into the card's folder and leaves out missing, linked or oversized ones", () => {
    const state = tempDir();
    const source = tempDir();
    writeFileSync(path.join(source, "ok.svg"), SVG);
    writeFileSync(path.join(source, "secret.txt"), "key");
    symlinkSync(path.join(source, "secret.txt"), path.join(source, "link.png"));
    writeFileSync(path.join(source, "big.png"), Buffer.alloc(MAX_ARTIFACT_BYTES + 1));
    const result = importArtifacts(state, "card_1", [
      { kind: "image", file: "ok.svg", alt: "ok" },
      { kind: "image", file: "gone.png", alt: "gone" },
      { kind: "image", file: "link.png", alt: "link" },
      { kind: "image", file: "big.png", alt: "big" }
    ], source);
    expect(result.artifacts).toEqual([{ kind: "image", file: "ok.svg", alt: "ok" }]);
    expect(result.problems).toEqual(["gone.png is missing", "link.png is not a plain file", "big.png is over 2 MB"]);
    expect(readFileSync(path.join(state, "artifacts", "card_1", "ok.svg"), "utf8")).toBe(SVG);
  });

  it("never replaces a picture already saved on the card", () => {
    const state = tempDir();
    const first = tempDir();
    const second = tempDir();
    writeFileSync(path.join(first, "a.svg"), SVG);
    writeFileSync(path.join(second, "a.svg"), "<svg/>");
    importArtifacts(state, "card_1", [{ kind: "image", file: "a.svg", alt: "a" }], first);
    const again = importArtifacts(state, "card_1", [{ kind: "image", file: "a.svg", alt: "a" }], second);
    expect(again.problems).toEqual(["a.svg is already on this card"]);
    expect(readFileSync(path.join(state, "artifacts", "card_1", "a.svg"), "utf8")).toBe(SVG);
  });

  it("refuses a pictures folder that is a link", () => {
    const state = tempDir();
    const real = tempDir();
    writeFileSync(path.join(real, "a.png"), "x");
    const link = path.join(tempDir(), "artifacts");
    symlinkSync(real, link);
    const result = importArtifacts(state, "card_1", [{ kind: "image", file: "a.png", alt: "a" }], link);
    expect(result.artifacts).toEqual([]);
    expect(result.problems[0]).toMatch(/link/);
  });
});

describe("card artifacts: on the loop", () => {
  it("puts a worker's pictures on the card it raises and serves only the files the card names", async () => {
    const { api, state, launcher, tick } = loop();
    await tick();
    const pictures = tempDir();
    writeFileSync(path.join(pictures, "site.svg"), SVG);
    writeFileSync(path.join(pictures, "other.svg"), SVG);
    launcher.outcome = {
      kind: "needs-you", summary: "Drew them.", question: "Do the icons look right?", questionKey: "icons-look",
      options: [{ id: "yes", label: "Yes", consequence: "Merge." }, { id: "no", label: "No", consequence: "Redraw." }],
      artifacts: [{ kind: "icons", items: [{ label: "Site", file: "site.svg", alt: "A black square" }] }, { kind: "image", file: "nope.png", alt: "x" }],
      artifactsDir: pictures
    };
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.artifacts).toEqual([{ kind: "icons", items: [{ label: "Site", file: "site.svg", alt: "A black square" }] }]);
    expect(card.body).toContain("Not shown: nope.png is missing");
    expect(api.cardArtifactFile(card.id, "site.svg")).toEqual({ path: path.join(state, "artifacts", card.id, "site.svg"), type: "image/svg+xml" });
    expect(api.cardArtifactFile(card.id, "other.svg")).toBeNull();
    expect(api.cardArtifactFile(card.id, "../cards.json")).toBeNull();
  });

  it("attaches pictures to an open card by hand", async () => {
    const { api, launcher, tick } = loop();
    await tick();
    launcher.outcome = {
      kind: "needs-you", summary: "s", question: "Look?", questionKey: "look",
      options: [{ id: "a", label: "A", consequence: "a" }, { id: "b", label: "B", consequence: "b" }]
    };
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.artifacts).toBeUndefined();
    const folder = tempDir();
    writeFileSync(path.join(folder, "home.png"), "png");
    const result = api.attachArtifacts(card.id, [{ kind: "image", file: "home.png", alt: "The home page" }], folder);
    expect(result.problems).toEqual([]);
    expect(api.listCards({ open: true })[0].artifacts).toEqual([{ kind: "image", file: "home.png", alt: "The home page" }]);
    expect(api.attachArtifacts(card.id, [{ kind: "image", file: "home.png", alt: "Again" }], folder).problems).toEqual(["home.png is already on this card"]);
    expect(() => api.attachArtifacts("card_nope", [], folder)).toThrow(/No card/);
  });

  it("gives a worker its pictures folder only when pictures are on, and points its outcome at it", async () => {
    const runs = tempDir();
    const repo = tempDir();
    mkdirSync(repo, { recursive: true });
    const request = { project: { slug: "site", repoPath: repo }, task: { id: "t1", allowTools: [] }, attemptId: "a1", brief: "b" } as unknown as WorkerStartRequest;
    const script = 'printf \'%s\\n\' "$ARCADIA_ARTIFACTS_DIR" > seen; echo \'{"kind":"done","summary":"ok","artifacts":[{"kind":"image","file":"a.png","alt":"a"}]}\'';
    const on = new CliWorkerLauncher({ runsDir: runs, worktree: false, identity: null, command: ["sh", "-c", script], env: { ...process.env, ARCADIA_CARD_ARTIFACTS: "1" } });
    const handle = await on.start(request);
    let outcome: WorkerOutcome | null = null;
    for (let i = 0; i < 100 && !outcome; i += 1) {
      outcome = await on.poll(handle);
      if (!outcome) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(outcome?.artifactsDir).toBe(path.join(runs, handle.id, "artifacts"));
    expect(readFileSync(path.join(repo, "seen"), "utf8").trim()).toBe(path.join(runs, handle.id, "artifacts"));

    const base = { project: { title: "Site", memoryIndex: "docs/INDEX.md", repoPath: repo, modules: [] }, plan: { title: "P", outcome: "O", moduleId: null }, task: { title: "T", persona: "ellis", acceptance: ["x"] }, attemptId: "a1", memoryIndex: null } as unknown as Parameters<typeof buildPersonaBrief>[0];
    expect(buildPersonaBrief({ ...base, artifacts: true })).toContain("Show, don't tell");
    // A device check the worker can't run is a concern for the operator's QA, not a blocked failure card (Mac, 2026-12-21).
    expect(buildPersonaBrief(base)).toContain("Fail as blocked only when the work itself can't be built or tested.");
    expect(buildPersonaBrief(base)).not.toContain("Show, don't tell");
    // Every worker learns its links are its outputs (apps/web/src/contract/outputs.ts), assets included.
    expect(buildPersonaBrief(base)).toContain("links are your outputs");
    expect(buildPersonaBrief(base)).toContain("asset:<project>/<key>");
  });
});
