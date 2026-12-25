/**
 * An app's new version had been live on the App Store for days while its
 * board still said to ship the version before it: nothing ever asked the store.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { askedRelease, bundleIdOf, reached, type StoreReader } from "../src/loop/appStore.js";
import { readBoard } from "../src/loop/board.js";
import { nextReadyTask } from "../src/loop/model.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-app-store-"));
  temporary.push(dir);
  return dir;
};

const step = (code: string, title: string) => ({ code, project: "tuner", group: "Now", kind: "you", title, detail: "In App Store Connect.", instructions: ["Do it."] });
const BOARD = {
  projects: [{ slug: "tuner", title: "Tuner", goal: "Ship version 5.8 (build 56) to the App Store.", stand: [] }],
  steps: [
    step("T-1", "Submit version 5.8 to the App Store"),
    step("T-2", "Submit version 6.0 to the App Store"),
    step("T-3", "Submit 5.8 to the App Store and announce it"),
    step("T-4", "Write the App Store description for 5.8")
  ]
};
const noPrs = async () => { throw new Error("no pull requests here"); };
const live = (version: string): StoreReader => async () => ({ version, releasedAt: "2026-12-19T08:00:00Z", url: null });

function setup(board: object = BOARD) {
  const state = tempDir();
  const api = new LoopApi(state, {}, () => new Date("2026-12-24T07:00:00Z"));
  api.registerProject({ slug: "tuner", title: "Tuner", repoPath: tempDir() });
  api.importBoard(board);
  const open = () => readBoard(state)!.steps.filter((item) => !item.doneAt).map((item) => item.code);
  return { api, open };
}

describe("a release the App Store already has", () => {
  it("closes only the step that asked for it, and says the goal is reached", async () => {
    const { api, open } = setup();
    const report = await api.refreshBoard(noPrs, undefined, live("5.9"));
    expect(report.deployed).toEqual(["T-1"]);
    expect(open()).toEqual(["T-2", "T-3", "T-4"]);
    expect(api.board().projects[0].goalMet).toMatch(/version 5\.9 is live/);
    // A new board file keeps what the store said.
    api.importBoard(BOARD);
    expect(api.board().projects[0].goalMet).toMatch(/5\.9/);
    api.importBoard({ ...BOARD, projects: [{ ...BOARD.projects[0], goal: "Ship version 6.0 to the App Store." }] });
    expect(api.board().projects[0].goalMet).toBeUndefined();
  });

  it("changes nothing when the live version is older, missing or unreadable", async () => {
    for (const store of [live("5.7"), async () => null, async () => { throw new Error("offline"); }] as StoreReader[]) {
      const { api, open } = setup();
      await api.refreshBoard(noPrs, undefined, store);
      expect(open()).toHaveLength(4);
      expect(api.board().projects[0].goalMet).toBeUndefined();
    }
  });

  it("keeps what it read on an older board row, and drops it once the store has no such app", async () => {
    const { api } = setup();
    const file = path.join(api.store.stateDir, "board.json");
    const raw = JSON.parse(readFileSync(file, "utf8"));
    delete raw.projects[0].stand;
    writeFileSync(file, JSON.stringify(raw));
    await api.refreshBoard(noPrs, undefined, live("5.9"));
    expect(api.board().projects[0].goalMet).toMatch(/5\.9/);
    await api.refreshBoard(noPrs, undefined, async () => null);
    expect(api.board().projects[0].goalMet).toBeUndefined();
  });

  it("ignores an answer read from a folder the project has since left", async () => {
    const { api, open } = setup();
    await api.refreshBoard(noPrs, undefined, async () => {
      api.store.updateProject("tuner", (project) => { project.repoPath = "/somewhere/else"; }, new Date());
      return { version: "5.9", releasedAt: null, url: null };
    });
    expect(open()).toHaveLength(4);
  });

  it("leaves a step the operator reopened open", async () => {
    const { api, open } = setup();
    await api.refreshBoard(noPrs, undefined, live("5.9"));
    api.markBoardStep("T-1", { done: false });
    await api.refreshBoard(noPrs, undefined, live("5.9"));
    expect(open()).toContain("T-1");
  });

  it("asks the store only about projects shipping there", async () => {
    const { api } = setup({ projects: [{ ...BOARD.projects[0], goal: "Take payments on the web." }], steps: [BOARD.steps[3]] });
    let asked = 0;
    await api.refreshBoard(noPrs, undefined, async () => { asked += 1; return null; });
    expect(asked).toBe(0);
  });
});

describe("reading the words and the files", () => {
  it("takes one version from a sentence that asks only to ship it", () => {
    expect(askedRelease("Release v5.8.1 on the App Store")).toBe("5.8.1");
    expect(askedRelease("Submit 5.9 to the App Store for iOS 18.2")).toBe("5.9");
    expect(askedRelease("Ship Tuner Pro 5.9 to the App Store", "Tuner Pro")).toBe("5.9");
    for (const words of ["Submit it to the App Store", "Send 5.9 to TestFlight", "Submit 5.8 or 5.9 to the App Store", "Submit 5.9 to the App Store, then buy it once", "Publish the $4.99 price on the App Store", "Upload screenshots for version 5.8 to the App Store", "Submit 5.8 release notes to the App Store", "Check 5.9 on the App Store"]) {
      expect(askedRelease(words), words).toBeNull();
    }
  });

  it("compares versions by number", () => {
    expect([reached("5.10", "5.9"), reached("5.9", "5.9.0"), reached("5.8.9", "5.9"), reached("beta", "1.0")]).toEqual([true, true, false, false]);
  });

  it("finds the app's own bundle id, and doesn't guess between two apps", () => {
    const project = (...ids: string[]) => ({ path: "App.xcodeproj/project.pbxproj", text: ids.map((id) => `PRODUCT_BUNDLE_IDENTIFIER = ${id};`).join("\n") });
    expect(bundleIdOf([project("com.acme.tuner", "com.acme.tuner.widget", "com.acme.tunerTests")])).toBe("com.acme.tuner");
    expect(bundleIdOf([project("com.acme.a", "com.acme.b")])).toBeNull();
    expect(bundleIdOf([project("com.acme.a", "com.acme.b"), { path: "fastlane/Appfile", text: 'app_identifier("com.acme.a")' }])).toBe("com.acme.a");
    expect(bundleIdOf(["a", "b"].map((app) => ({ path: `apps/${app}/fastlane/Appfile`, text: `app_identifier("com.acme.${app}")` })))).toBeNull();
  });
});

describe("work that landed another way", () => {
  function stuckTask() {
    const { api } = setup();
    const plan = api.addPlan("tuner", { title: "Copy", outcome: "Better words." });
    const first = api.addTask("tuner", { planId: plan.id, title: "Remove repeated lines", acceptance: ["None left"] });
    const next = api.addTask("tuner", { planId: plan.id, title: "Publish", acceptance: ["Live"], dependsOn: [first.id] });
    api.setPlanStatus("tuner", plan.id, "approved");
    api.store.updateProject("tuner", (project) => {
      const task = project.tasks.find((item) => item.id === first.id)!;
      Object.assign(task, { status: "needs-you", openCardId: "card_1" });
    }, new Date());
    api.store.updateCards((file) => void file.cards.push({ id: "card_1", project: "tuner", kind: "failed", title: "Stuck", body: "", options: [{ id: "retry", label: "Try again" }], taskId: first.id, createdAt: "2026-12-24T06:00:00Z", answer: null } as never));
    return { api, first, next };
  }

  it("is done with its proof kept, its card closed and the next task free", () => {
    const { api, first, next } = stuckTask();
    const done = api.finishElsewhere("tuner", first.id, "Merged by hand in https://github.com/acme/tuner/pull/9.");
    expect(done).toMatchObject({ status: "done", openCardId: null });
    expect(done.attempts.at(-1)).toMatchObject({ outcome: "done", links: ["https://github.com/acme/tuner/pull/9"], summary: expect.stringContaining("Merged by hand") });
    expect(api.store.readCards().cards[0].answer).toMatchObject({ by: "arcadia" });
    expect(nextReadyTask(api.getProject("tuner"))?.task.id).toBe(next.id);
  });

  it("leaves a question open that another task still waits on", () => {
    const { api, first, next } = stuckTask();
    api.store.updateProject("tuner", (project) => { Object.assign(project.tasks.find((item) => item.id === next.id)!, { status: "needs-you", openCardId: "card_1" }); }, new Date());
    expect(api.finishElsewhere("tuner", first.id, "Another thread shipped it.").mergedAt).toBeTruthy();
    expect(api.store.readCards().cards[0].answer).toBeNull();
  });

  it("needs proof, and refuses a task a worker is on or one already done", () => {
    const { api, first, next } = stuckTask();
    expect(() => api.finishElsewhere("tuner", first.id, "done")).toThrow(/what shows it/);
    api.store.updateProject("tuner", (project) => { project.tasks.find((item) => item.id === next.id)!.status = "running"; }, new Date());
    expect(() => api.finishElsewhere("tuner", next.id, "Another thread shipped it.")).toThrow(/worker on it/);
    api.finishElsewhere("tuner", first.id, "Another thread shipped it.");
    expect(() => api.finishElsewhere("tuner", first.id, "Another thread shipped it.")).toThrow(/already done/);
  });
});
