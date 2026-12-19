import "../src/a11y/dom.ts";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { SourceProvider } from "../src/client/data.tsx";
import { ROUTES } from "../src/contract/routes.ts";
import { StepSheet } from "../src/views/StepSheet.tsx";
import { zenAskView } from "../src/views/zen.ts";
import { createLoopSource } from "./loopSource.ts";

it("shows verified and unknown MIDI Operator waits through the Focus board read without writing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "midi-operator-wait-"));
  try {
    const start = Date.parse("2026-12-19T12:00:00Z");
    let now = new Date(start);
    const host = () => new LoopApi(dir, {}, () => now);
    const api = host();
    const slug = "midi";
    api.registerProject({ slug, title: "MIDI Opener", repoPath: dir });
    const plan = api.addPlan(slug, { title: "Check MIDI input", outcome: "Verify a note arrives" });
    const prerequisite = api.addTask(slug, { planId: plan.id, title: "Prepare device", acceptance: ["Build passes"] });
    const check = api.addTask(slug, {
      planId: plan.id, title: "Play a note", owner: "operator", instructions: [{ text: "Play a note on the MIDI device" }],
      acceptance: ["Note received"], dependsOn: [prerequisite.id]
    });
    const oldPlan = api.addPlan(slug, { title: "Check legacy setup", outcome: "Verify the existing setup" });
    const legacy = api.addTask(slug, {
      planId: oldPlan.id, title: "Read the device name", owner: "operator",
      instructions: [{ text: "Read the name shown on the device" }], acceptance: ["Name recorded"]
    });
    api.store.updateProject(slug, (project) => {
      const build = project.tasks.find(({ id }) => id === prerequisite.id)!;
      build.status = "done";
      build.pendingMerges = ["https://example.test/pull/1"];
      delete project.tasks.find(({ id }) => id === legacy.id)!.observeWait;
    }, now);
    api.setPlanStatus(slug, plan.id, "approved");
    api.setPlanStatus(slug, oldPlan.id, "approved");
    expect(api.board().steps.some((step) => step.planTask === check.id)).toBe(false);

    api.store.updateProject(slug, (project) => {
      project.tasks.find(({ id }) => id === prerequisite.id)!.pendingMerges = [];
    }, now);
    api.board();
    const observerSetUp = vi.spyOn(api, "autoSetUpBoard");
    const observerWake = vi.spyOn(api, "wakeBoard");
    const observerSync = vi.spyOn(api, "syncOperatorSteps");
    for (const seconds of [0, 30, 60]) {
      now = new Date(start + seconds * 1000);
      api.observeRequestWaits();
    }
    expect(observerSetUp).not.toHaveBeenCalled();
    expect(observerWake).not.toHaveBeenCalled();
    expect(observerSync).not.toHaveBeenCalled();
    now = new Date(start + 180_000);
    const reopened = host();
    const wake = vi.spyOn(reopened, "wakeBoard");
    const observe = vi.spyOn(reopened, "observeRequestWaits");
    const setUp = vi.spyOn(reopened, "autoSetUpBoard");
    const source = createLoopSource(reopened, { conversationsDir: join(dir, "conversations") });
    const files = () => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), "utf8")]));
    const before = files();
    expect(await source.cards()).toEqual([]);
    expect(files()).toEqual(before);
    expect(wake).not.toHaveBeenCalled();
    expect(setUp).not.toHaveBeenCalled();
    const board = await ROUTES.board.call(source);
    const render = (task: string) => renderToStaticMarkup(
      <SourceProvider source={source}>
        <StepSheet code={operatorStepCode(task)} board={board} brand={null} people={[]} cards={[]} portfolio={null} />
      </SourceProvider>
    );
    expect(render(check.id)).toContain("<dt>Time waiting</dt><dd>3 min</dd>");
    expect(render(check.id)).toContain("<dt>Time eligible for help</dt><dd>1 min</dd>");
    expect(render(legacy.id)).toContain("<dt>Time waiting</dt><dd>Unknown</dd>");
    expect(render(legacy.id)).toContain("<dt>Time eligible for help</dt><dd>Unknown</dd>");
    await ROUTES.board.call(source);
    expect(files()).toEqual(before);
    expect(wake).toHaveBeenCalledTimes(2);
    expect(observe).not.toHaveBeenCalled();
    expect(setUp).toHaveBeenCalledTimes(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["start", "interval end"] as const)("keeps Focus and Zen readable with an unrepresentable stored %s", async (field) => {
  const dir = mkdtempSync(join(tmpdir(), "damaged-operator-wait-"));
  try {
    const slug = "midi";
    let now = new Date("2026-12-19T12:00:00Z");
    const api = new LoopApi(dir, {}, () => now);
    api.registerProject({ slug, title: "MIDI Opener", repoPath: dir });
    const addCheck = (title: string) => {
      const plan = api.addPlan(slug, { title, outcome: "Device checked" });
      const task = api.addTask(slug, {
        planId: plan.id, title, owner: "operator", instructions: [{ text: title }], acceptance: ["Checked"]
      });
      api.setPlanStatus(slug, plan.id, "approved");
      return task;
    };
    const check = addCheck("Play a note");
    const other = addCheck("Read the device name");
    api.store.updateCards((file) => raiseCard(file, {
      project: slug, taskId: null, kind: "needs-you", questionKey: "device", title: "Use this device?", body: "",
      options: [{ id: "yes", label: "Yes", consequence: "Use it" }, { id: "no", label: "No", consequence: "Leave it" }]
    }, now));
    api.board();
    api.observeRequestWaits();
    now = new Date(+now + 30_000);
    api.observeRequestWaits();
    const work = () => api.workSnapshot().projects[0].items.find((item) => item.id === `task:${slug}:${check.id}`)?.wait;
    const wait = work()!;
    expect(wait).toMatchObject({ eligibleMs: 30_000, assistanceTimingReady: true });
    const file = join(dir, "request-waits.json");
    const rows = JSON.parse(readFileSync(file, "utf8")) as Record<string, { start: number; intervals: [number, number][] }>;
    if (field === "start") rows[wait.id].start = Number.MIN_SAFE_INTEGER;
    else rows[wait.id].intervals[0][1] = Number.MAX_SAFE_INTEGER;
    const damaged = JSON.stringify(rows);
    writeFileSync(file, damaged);

    const source = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
    const board = await ROUTES.board.call(source);
    expect(board.steps.find((step) => step.planTask === check.id)?.wait).toEqual({ elapsedMs: null, eligibleMs: null });
    expect(board.steps.find((step) => step.planTask === other.id)?.title).toBe("Read the device name");
    const html = renderToStaticMarkup(
      <SourceProvider source={source}>
        <StepSheet code={operatorStepCode(check.id)} board={board} brand={null} people={[]} cards={[]} portfolio={null} />
      </SourceProvider>
    );
    expect(html).toContain("<dt>Time waiting</dt><dd>Unknown</dd>");
    expect(html).toContain("<dt>Time eligible for help</dt><dd>Unknown</dd>");
    const [card] = await source.cards({ open: true });
    expect(card.title).toBe("Use this device?");
    expect(zenAskView(card).facts).toContainEqual({ term: "Time waiting", value: "Unknown" });
    expect(work()).toMatchObject({ startedAt: null, eligibleMs: null, assistanceTimingReady: false });
    expect(() => api.observeRequestWaits()).toThrow("Invalid request wait history");
    expect(readFileSync(file, "utf8")).toBe(damaged);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
