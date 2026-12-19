import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { boardFile, parseBoard, prUrl, readBoard, readPrs, type BoardPrState, type PrReader } from "../src/loop/board.js";
import { foldChecks } from "../src/loop/github.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-board-refresh-"));
  temporary.push(dir);
  return dir;
}

const BOARD = {
  title: "Focus Board",
  asOf: "2026-12-10T21:30:00Z",
  projects: [
    { slug: "acme", title: "Acme", goal: "Ship it.", stand: [], repo: "acme/site" },
    { slug: "other", title: "Other", goal: "", stand: [] }
  ],
  steps: [
    { code: "A-1", project: "acme", group: "Now", kind: "agent", title: "Finish the icons PR (#12)", detail: "Review and hand over." },
    { code: "A-2", project: "acme", group: "Now", kind: "agent", title: "Two PRs", detail: "Both.", prs: ["#13", "acme/api#4"] },
    { code: "A-3", project: "acme", group: "Now", kind: "you", title: "Merge it", detail: "One tap.", prs: ["https://github.com/acme/site/pull/14"] },
    { code: "O-1", project: "other", group: "Now", kind: "agent", title: "No PR here (#99)", detail: "Other has no repo, so the title isn't read." }
  ]
};

function pr(url: string, state: BoardPrState["state"], extra: Partial<BoardPrState> = {}): BoardPrState {
  const match = /github\.com\/(.+)\/pull\/(\d+)/.exec(url)!;
  return { url, repo: match[1], number: Number(match[2]), title: `PR ${match[2]}`, state, checks: "passing", mergeable: "clean", mergedAt: state === "merged" ? "2026-12-11T04:00:00Z" : null, ...extra };
}

/** A pretend GitHub: url → state, changeable between refreshes. */
function fakeGithub(initial: Record<string, BoardPrState["state"]>) {
  const states = new Map(Object.entries(initial));
  const asked: string[] = [];
  const reader: PrReader = async (url) => {
    asked.push(url);
    const state = states.get(url);
    if (!state) throw new Error("gh: Not Found (HTTP 404)");
    return pr(url, state);
  };
  return { reader, asked, set: (url: string, state: BoardPrState["state"]) => states.set(url, state) };
}

const U = (repo: string, n: number) => `https://github.com/${repo}/pull/${n}`;

function setup() {
  const state = tempDir();
  let now = new Date("2026-12-11T05:00:00Z");
  const api = new LoopApi(state, {}, () => now);
  api.importBoard(BOARD);
  return { api, state, advance: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)) };
}

describe("a step's pull requests", () => {
  it("reads #123, owner/repo#123, URLs and a title ending (#123)", () => {
    const board = parseBoard(BOARD);
    expect(board.steps.map((s) => s.prs)).toEqual([[U("acme/site", 12)], [U("acme/site", 13), U("acme/api", 4)], [U("acme/site", 14)], undefined]);
    expect(board.projects[0].repo).toBe("acme/site");
  });

  it("refuses references it can't resolve", () => {
    expect(() => parseBoard({ ...BOARD, steps: [{ ...BOARD.steps[3], prs: ["#5"] }] })).toThrow(/needs the project's repo/);
    expect(() => parseBoard({ ...BOARD, steps: [{ ...BOARD.steps[0], prs: ["the favicons one"] }] })).toThrow(/isn't a pull request/);
    expect(() => parseBoard({ ...BOARD, projects: [{ ...BOARD.projects[0], repo: "not a repo" }, BOARD.projects[1]] })).toThrow(/owner\/name/);
    expect(prUrl("https://github.com/acme/site/pull/7/", undefined, "x")).toBe(U("acme/site", 7));
  });
});

describe("refreshing the board", () => {
  it.each(["malformed row", "malformed project", "damage during PR read"])("preserves excluded rows on refresh with %s", async (fault) => {
    const { api, state, advance } = setup();
    api.registerProject({ slug: "other", title: "Other", repoPath: tempDir() });
    api.markBoardStep("A-3", { park: { wake: { kind: "after", step: "A-1" } } });
    const board = readBoard(state)!;
    const damaged = board.steps.find((step) => step.code === "O-1")!;
    const excludedPr = U("other/site", 99);
    damaged.prs = [excludedPr];
    const sibling = { ...damaged, code: "O-2" };
    const deploy = { project: "acme", group: "Deploys waiting", kind: "agent" as const, title: "Deploy: A", detail: "" };
    board.steps.push(sibling, { ...deploy, code: "DEPLOY-A" }, { ...deploy, code: "DEPLOY-B", title: "Deploy: B" });
    if (fault === "malformed row") Object.assign(damaged, { checked: {} });
    const file = boardFile(state);
    writeFileSync(file, JSON.stringify(board));
    const projectFile = path.join(state, "projects", "other.json");
    if (fault === "malformed project") writeFileSync(projectFile, '{"broken":');
    const projectBytes = readFileSync(projectFile, "utf8");
    const now = advance(10).toISOString();
    const asked: string[] = [];
    const report = await api.refreshBoard(async (url) => {
      expect(existsSync(`${file}.lock`)).toBe(false);
      asked.push(url);
      if (fault === "damage during PR read" && url === excludedPr) {
        const current = readBoard(state)!;
        Object.assign(damaged, { checked: {} });
        Object.assign(current.steps.find((step) => step.code === damaged.code)!, damaged);
        writeFileSync(file, JSON.stringify(current));
      }
      return pr(url, url === U("acme/site", 12) || url === excludedPr ? "merged" : "open");
    });
    const saved = readBoard(state)!;
    expect(saved.steps.filter((step) => step.project === "other").map((step) => JSON.stringify(step)))
      .toEqual([JSON.stringify(damaged), JSON.stringify(sibling)]);
    expect(readFileSync(projectFile, "utf8")).toBe(projectBytes);
    expect(asked.includes(excludedPr)).toBe(fault === "damage during PR read");
    expect(report).toMatchObject({ checked: 4, merged: ["A-1"] });
    expect(saved.steps.find((step) => step.code === "A-3")?.cameBack?.why).toBe("A-1 is done.");
    expect(saved.steps.filter((step) => step.code.startsWith("DEPLOY-"))).toMatchObject([
      { code: "DEPLOY-A", deploys: [{ taskId: "DEPLOY-A" }, { taskId: "DEPLOY-B" }] }
    ]);
    expect(saved).toMatchObject({ refreshedAt: now, updatedAt: now, refreshError: null });
  });

  it.each([false, true])("refuses unassignable damage without writing (arrives during read: %s)", async (duringRead) => {
    const { api, state } = setup();
    const file = boardFile(state);
    const board = readBoard(state)!;
    const bytes = JSON.stringify({ ...board, steps: [...board.steps, null] });
    if (!duringRead) writeFileSync(file, bytes);
    let asked = false;
    await expect(api.refreshBoard(async (url) => {
      asked = true;
      writeFileSync(file, bytes);
      return pr(url, "merged");
    })).rejects.toThrow(/Focus is unavailable/);
    expect(asked).toBe(duringRead);
    expect(readFileSync(file, "utf8")).toBe(bytes);
  });

  it("records what GitHub says, with the time, and marks a step done when its PR merges", async () => {
    const { api, advance } = setup();
    const github = fakeGithub({ [U("acme/site", 12)]: "open", [U("acme/site", 13)]: "merged", [U("acme/api", 4)]: "draft", [U("acme/site", 14)]: "open" });
    const first = await api.refreshBoard(github.reader);
    expect(first).toMatchObject({ at: "2026-12-11T05:00:00.000Z", checked: 4, merged: [], unreadable: [] });
    let view = api.board();
    expect(view.refreshedAt).toBe("2026-12-11T05:00:00.000Z");
    expect(view.steps[0].live?.prs[0]).toMatchObject({ number: 12, state: "open", checks: "passing" });
    expect(view.steps[0].doneAt).toBeUndefined();
    // One merged and one still a draft: not done yet.
    expect(view.steps[1].doneAt).toBeUndefined();

    advance(15);
    github.set(U("acme/site", 12), "merged");
    github.set(U("acme/api", 4), "closed");
    const second = await api.refreshBoard(github.reader);
    expect(second.merged).toEqual(["A-1", "A-2"]);
    view = api.board();
    expect(view.steps[0]).toMatchObject({ doneAt: "2026-12-11T04:00:00Z", doneBy: "merged" });
    expect(view.steps[1]).toMatchObject({ doneBy: "merged" });
    expect(view.steps[2].doneAt).toBeUndefined();
    expect(view.refreshedAt).toBe("2026-12-11T05:15:00.000Z");
  });

  it("leaves a step the operator took back as not done, and keeps live state across a re-import", async () => {
    const { api } = setup();
    const github = fakeGithub({ [U("acme/site", 12)]: "merged", [U("acme/site", 13)]: "open", [U("acme/api", 4)]: "open", [U("acme/site", 14)]: "open" });
    await api.refreshBoard(github.reader);
    expect(api.markBoardStep("A-1", { done: false })).toMatchObject({ doneAt: null, keepOpen: true });
    expect((await api.refreshBoard(github.reader)).merged).toEqual([]);
    api.importBoard({ ...BOARD, steps: BOARD.steps.map((s) => ({ ...s, detail: `${s.detail} Reworded.` })) });
    const view = api.board();
    expect(view.steps[0].keepOpen).toBe(true);
    expect(view.steps[0].doneAt ?? null).toBeNull();
    expect(view.steps[1].live?.prs).toHaveLength(2);
    expect(view.refreshedAt).toBe("2026-12-11T05:00:00.000Z");
    expect(api.markBoardStep("A-1", { done: true })).toMatchObject({ doneBy: "operator" });
    // Taking back a step marked done by hand doesn't stop a later merge from marking it.
    expect(api.markBoardStep("A-3", { done: true })).toMatchObject({ doneBy: "operator" });
    expect(api.markBoardStep("A-3", { done: false }).keepOpen).toBeUndefined();
  });

  it("says why when GitHub can't be read, and keeps what it last knew", async () => {
    const { api } = setup();
    const github = fakeGithub({ [U("acme/site", 12)]: "open", [U("acme/site", 13)]: "open", [U("acme/api", 4)]: "open", [U("acme/site", 14)]: "open" });
    await api.refreshBoard(github.reader);
    const down: PrReader = async (url) => ({ ...pr(url, "unknown"), error: "gh: not logged in" });
    const report = await api.refreshBoard(down);
    expect(report.unreadable).toHaveLength(4);
    const view = api.board();
    expect(view.refreshError).toBe("gh: not logged in");
    // One bad read doesn't wipe what the last good one found.
    expect(view.steps[0].live?.prs[0].state).toBe("open");
    expect(view.steps[0].doneAt).toBeUndefined();
    // A reader that throws is caught per pull request.
    const read = await readPrs([U("acme/site", 99)], github.reader);
    expect(read.get(U("acme/site", 99))).toMatchObject({ state: "unknown", error: "gh: Not Found (HTTP 404)" });
  });

  it("refuses with a reason when there's no board", async () => {
    const api = new LoopApi(tempDir(), {});
    await expect(api.refreshBoard(fakeGithub({}).reader)).rejects.toThrow(/no Focus Board/);
  });

  it("reads the pull requests a launched step's worker opened, and leaves a running step alone", async () => {
    const { api } = setup();
    api.registerProject({ slug: "other", title: "Other", repoPath: tempDir() });
    const started: WorkerStartRequest[] = [];
    const results = new Map<string, WorkerOutcome | null>();
    const launcher: WorkerLauncher = {
      name: "fake",
      start: async (request): Promise<WorkerHandle> => (started.push(request), results.set("w1", null), { id: "w1" }),
      poll: async (handle) => results.get(handle.id) ?? null
    };
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchBoardStep("O-1", deps);
    const github = fakeGithub({ [U("acme/site", 12)]: "open", [U("acme/site", 13)]: "open", [U("acme/api", 4)]: "open", [U("acme/site", 14)]: "open", [U("other/app", 3)]: "merged" });
    results.set("w1", { kind: "done", summary: "PR opened", links: ["https://github.com/other/app/pull/3"] });
    await api.pollWorkers(deps);
    const report = await api.refreshBoard(github.reader);
    expect(github.asked).toContain(U("other/app", 3));
    expect(report.merged).toEqual(["O-1"]);
  });
});

describe("folding checks", () => {
  it("says failing, pending, passing or none", () => {
    expect(foldChecks([], [])).toBe("none");
    expect(foldChecks([{ status: "completed", conclusion: "success" }], [{ state: "success" }])).toBe("passing");
    expect(foldChecks([{ status: "in_progress", conclusion: null }], [])).toBe("pending");
    expect(foldChecks([{ status: "completed", conclusion: "success" }], [{ state: "pending" }])).toBe("pending");
    expect(foldChecks([{ status: "completed", conclusion: "failure" }, { status: "queued" }], [])).toBe("failing");
    expect(foldChecks([{ status: "completed", conclusion: "skipped" }, { status: "completed", conclusion: "neutral" }], [])).toBe("passing");
  });
});
