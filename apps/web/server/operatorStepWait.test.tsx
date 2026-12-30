import "../src/a11y/dom.ts";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { boardFile, readBoard } from "../../../src/loop/board.ts";
import { syncFixIts } from "../../../src/loop/fixIt.ts";
import * as storeWrites from "../../../src/loop/store.ts";
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { SourceProvider } from "../src/client/data.tsx";
import { ROUTES } from "../src/contract/routes.ts";
import { StepSheet } from "../src/views/StepSheet.tsx";
import { zenAskView, zenState } from "../src/views/zen.ts";
import { createLoopSource } from "./loopSource.ts";

it("keeps all destinations across progress, labels partial time and omits ungrounded advice", async () => {
  const dir = mkdtempSync(join(tmpdir(), "operator-parts-"));
  try {
    const api = new LoopApi(dir);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    const plan = api.addPlan("shop", { title: "Print", outcome: "Order confirmed" });
    const task = api.addTask("shop", {
      planId: plan.id, title: "Check the order", owner: "operator", acceptance: ["Details match"],
      instructions: [
        { text: "Open https://shop.example/order", minutes: 2 },
        { text: "Check the preview", link: "https://shop.example/preview", recommendation: "No reason given" },
        { text: "Review the total", link: "https://shop.example/total" }
      ]
    });
    api.setPlanStatus("shop", plan.id, "approved");
    const code = operatorStepCode(task.id);
    api.board();
    api.markBoardStep(code, { checked: [0] });
    const source = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
    const board = await ROUTES.board.call(source);
    const html = renderToStaticMarkup(<SourceProvider source={source}>
      <StepSheet code={code} board={board} brand={null} people={[]} cards={[]} portfolio={null} />
    </SourceProvider>);
    expect(html).toContain("2 min for timed parts");
    expect(html).not.toContain("No reason given");
    for (const path of ["order", "preview", "total"]) expect(html.split(`https://shop.example/${path}`)).toHaveLength(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
    const parkedPlan = api.addPlan(slug, { title: "Check after the input plan", outcome: "Verify later" });
    api.parkPlan(slug, parkedPlan.id, { wake: { kind: "after", plan: plan.id } });
    api.importBoard({
      title: "Focus", projects: [{ slug, title: "MIDI Opener" }],
      steps: [{ code: "MIDI-LATER", project: slug, group: "Checks", kind: "you", title: "Check again", instructions: ["Play another note"] }]
    });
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
    api.markBoardStep("MIDI-LATER", { park: { wake: { kind: "after", step: operatorStepCode(check.id) } } });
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
    expect(board.steps.find((step) => step.code === "MIDI-LATER")?.parked?.wake).toEqual({ kind: "after", step: operatorStepCode(check.id) });
    expect(reopened.workSnapshot().projects[0].parked).toContainEqual({ id: parkedPlan.id, wake: { kind: "after", plan: plan.id } });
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

it.each(["pendingMerges", "plan row", "attempt row", "attempt links", "Focus checks", "Focus wake", "Focus pull requests"] as const)(
  "isolates malformed %s on cold Zen and Focus reads",
  async (fault) => {
    const dir = mkdtempSync(join(tmpdir(), "isolated-operator-wait-"));
    try {
      let now = new Date("2026-12-19T12:00:00Z");
      const host = () => new LoopApi(dir, {}, () => now);
      const api = host();
      for (const slug of ["healthy", "midi"]) {
        api.registerProject({ slug, title: slug, repoPath: dir });
        const plan = api.addPlan(slug, { title: "Check input", outcome: "Device checked" });
        api.addTask(slug, { planId: plan.id, title: "Play a note", owner: "operator", instructions: [{ text: "Play a note" }], acceptance: ["Checked"] });
        api.setPlanStatus(slug, plan.id, "approved");
        api.store.updateCards((file) => raiseCard(file, {
          project: slug, taskId: null, kind: "needs-you", questionKey: "device", title: "Use this device?", body: "",
          options: [{ id: "yes", label: "Yes", consequence: "Use it" }, { id: "no", label: "No", consequence: "Leave it" }]
        }, now));
      }
      api.board();
      api.observeRequestWaits();
      now = new Date(+now + 30_000);
      api.observeRequestWaits();
      const focusFault = fault === "Focus checks" || fault === "Focus wake" || fault === "Focus pull requests";
      const file = focusFault ? boardFile(dir) : join(dir, "projects", "midi.json");
      const project = api.getProject("midi");
      const board = readBoard(dir)!;
      const invalidFields = {
        pendingMerges: { pendingMerges: {} },
        "attempt row": { attempts: [null] },
        "attempt links": { attempts: [{ startedAt: now.toISOString(), links: {} }] },
        "Focus checks": { checked: {} },
        "Focus wake": { parked: { wake: null } },
        "Focus pull requests": { live: { prs: null } },
        "plan row": {}
      }[fault];
      const damaged = JSON.stringify(focusFault ? {
        ...board, steps: board.steps.map((step) => step.project !== "midi" ? step : {
          ...step, ...invalidFields
        })
      } : {
        ...project, ...(fault === "plan row" ? { plans: [null] } : {
          tasks: [{ ...project.tasks[0], ...invalidFields }]
        })
      });
      writeFileSync(file, damaged);
      const ledger = join(dir, "request-waits.json");
      const saved = readFileSync(ledger, "utf8");
      const cold = host();
      const source = createLoopSource(cold, { conversationsDir: join(dir, "conversations") });
      const cards = await source.cards({ open: true });
      expect(cards).toHaveLength(2);
      expect(zenAskView(cards.find((card) => card.project === "midi")!).facts).toContainEqual({ term: "Time waiting", value: "Unknown" });
      expect(cards.find((card) => card.project === "healthy")?.wait).toMatchObject({ elapsedMs: 30_000, eligibleMs: 30_000 });
      const portfolio = await source.portfolio();
      expect(portfolio.projects.map((entry) => entry.slug)).toEqual(["healthy", "midi"]);
      expect(portfolio.projects[1]).toMatchObject({ health: "unknown", openCards: 1, unavailable: expect.stringMatching(/unavailable/i) });
      const view = await ROUTES.board.call(source);
      expect(view.steps.find((step) => step.project === "healthy")?.wait).toEqual({ elapsedMs: 30_000, eligibleMs: 30_000 });
      if (focusFault) expect(view.steps.some((step) => step.project === "midi")).toBe(false);
      else expect(view.steps.find((step) => step.project === "midi")?.wait).toEqual({ elapsedMs: null, eligibleMs: null });
      const snapshot = cold.workSnapshot();
      expect(snapshot.projects.find((entry) => entry.slug === "midi")).toMatchObject({ uncertain: true, eligibleTaskId: null });
      expect(snapshot.projects.find((entry) => entry.slug === "midi")?.items.some((item) =>
        item.request?.eligible || item.wait?.assistanceTimingReady)).toBe(false);
      expect(readFileSync(file, "utf8")).toBe(damaged);
      expect(readFileSync(ledger, "utf8")).toBe(saved);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

it.each(["clean board", "malformed Focus row", "malformed project"] as const)(
  "keeps healthy Focus wake, setup and controls working with %s",
  async (fault) => {
    const dir = mkdtempSync(join(tmpdir(), "healthy-focus-upkeep-"));
    try {
      let now = new Date("2026-12-19T12:00:00Z");
      const host = () => new LoopApi(dir, {}, () => now);
      const api = host();
      for (const slug of ["healthy", "damaged"]) api.registerProject({ slug, title: slug, repoPath: dir });
      api.importBoard({
        title: "Focus", projects: [{ slug: "healthy", title: "Healthy" }, { slug: "damaged", title: "Damaged" }],
        steps: [
          { code: "HEALTHY", project: "healthy", group: "Checks", kind: "you", title: "Wake independently" },
          { code: "DAMAGED", project: "damaged", group: "Checks", kind: "you", title: "Unrelated" }
        ]
      });
      api.markBoardStep("HEALTHY", { park: { wake: { kind: "date", on: "2026-12-20" } } });
      const plan = api.addPlan("healthy", { title: "Next due step", outcome: "Device named" });
      const task = api.addTask("healthy", {
        planId: plan.id, title: "Name the MIDI device", owner: "operator",
        instructions: [{ text: "Name the device" }], acceptance: ["Device named"]
      });
      const next = api.addTask("healthy", { planId: plan.id, title: "Play a note", owner: "operator", instructions: [{ text: "Play a note" }], acceptance: ["Note played"], dependsOn: [task.id] });
      api.setPlanStatus("healthy", plan.id, "approved");
      api.store.updateCards((file) => raiseCard(file, {
        project: "damaged", taskId: null, kind: "needs-you", questionKey: "device", title: "Use this device?", body: "",
        options: [{ id: "yes", label: "Yes", consequence: "Use it" }, { id: "no", label: "No", consequence: "Leave it" }]
      }, now));
      const projectFile = join(dir, "projects", "damaged.json");
      const board = readBoard(dir)!;
      const damagedRow = board.steps.find((step) => step.code === "DAMAGED")!;
      if (fault === "malformed Focus row") {
        Object.assign(damagedRow, { code: null, checked: {}, evidence: { keep: [null, "original"] } });
        writeFileSync(boardFile(dir), JSON.stringify(board));
      }
      if (fault === "malformed project") writeFileSync(projectFile, '{"broken":');
      const projectBytes = readFileSync(projectFile, "utf8");
      now = new Date("2026-12-21T12:00:00Z");
      const cold = () => createLoopSource(host(), { conversationsDir: join(dir, "conversations") });
      const source = cold();
      const view = await ROUTES.board.call(source);
      expect(view.steps.find((step) => step.code === "HEALTHY")?.cameBack?.why).toBe("Its date came.");
      const due = view.steps.find((step) => step.planTask === task.id);
      expect(due?.title).toBe("Name the MIDI device");
      const maintained = readFileSync(boardFile(dir), "utf8");
      expect(await ROUTES.board.call(cold())).toEqual(view);
      expect(readFileSync(boardFile(dir), "utf8")).toBe(maintained);
      await cold().markStep(due!.code, { checked: [0] });
      expect((await ROUTES.board.call(cold())).steps.find((step) => step.planTask === task.id)?.checked).toEqual([0]);
      await cold().markStep(due!.code, { done: true });
      const done = await ROUTES.board.call(cold());
      expect(done.steps.find((step) => step.planTask === task.id)?.doneBy).toBe("operator");
      expect(done.steps.filter((step) => step.planTask === next.id)).toHaveLength(1);
      expect(readBoard(dir)?.steps.find((step) => step.project === "damaged")).toEqual(damagedRow);
      expect(readFileSync(projectFile, "utf8")).toBe(projectBytes);
      if (fault !== "clean board") {
        const [card] = await source.cards({ open: true });
        expect(card.title).toBe("Use this device?");
        expect(card.wait).toMatchObject({ elapsedMs: null, eligibleMs: null });
        expect((await source.portfolio()).projects.find((entry) => entry.slug === "damaged")?.summary).toMatch(/unavailable/i);
        await expect(cold().markStep("DAMAGED", { done: true })).rejects.toThrow(/unavailable/i);
        if (fault === "malformed project") await expect(cold().project("damaged")).rejects.toMatchObject({ code: "unavailable" });
        // Close the saved card in the fixture to exercise a real zero-card home read.
        api.store.updateCards((file) => {
          file.cards = [];
        });
        const open = await cold().cards({ open: true });
        const portfolio = await cold().portfolio();
        expect(open).toEqual([]);
        // No card is left, but the plan has stopped at the operator's next step ("Play a note"): it counts (design/attention.ts).
        const zen = zenState(portfolio, open);
        expect(zen.sentence).toBe("One thing needs you.");
        expect(zen.line).toContain("One project is unavailable.");
        expect(portfolio.projects.find((entry) => entry.slug === "healthy")?.yourSteps?.map((step) => step.title)).toEqual(["Play a note"]);
        expect(portfolio.projects.find((entry) => entry.slug === "healthy")?.unavailable).toBeUndefined();
        expect(readBoard(dir)?.steps.find((step) => step.project === "damaged")).toEqual(damagedRow);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

it("reads legacy Focus and project rows without filling in saved fields", async () => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-focus-upkeep-"));
  try {
    const now = new Date("2026-12-19T12:00:00Z");
    const api = new LoopApi(dir, {}, () => now);
    api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
    const plan = api.addPlan("midi", { title: "Verify MIDI", outcome: "MIDI heard" });
    const task = api.addTask("midi", {
      planId: plan.id, owner: "operator", title: "Play a note", instructions: [{ text: "Play a note" }], acceptance: ["Note heard"]
    });
    api.setPlanStatus("midi", plan.id, "approved");
    api.board();
    const path = join(dir, "projects", "midi.json");
    const project = api.getProject("midi");
    const { startsByDay: _startsByDay, ...older } = project;
    const projectBytes = JSON.stringify({
      ...older,
      tasks: project.tasks.map(({ observeWait: _observeWait, waitRevision: _waitRevision, waitScopeRevision: _waitScopeRevision, ...task }) => task)
    });
    const board = readBoard(dir)!;
    const boardBytes = JSON.stringify({
      ...board,
      projects: board.projects.map(({ stand: _stand, ...entry }) => entry),
      steps: board.steps.map(({ waitRevision: _waitRevision, waitScopeRevision: _waitScopeRevision, ...step }) => step)
    });
    writeFileSync(path, projectBytes);
    writeFileSync(boardFile(dir), boardBytes);
    const source = createLoopSource(new LoopApi(dir, {}, () => now), { conversationsDir: join(dir, "conversations") });
    const portfolio = await source.portfolio();
    expect(portfolio.projects[0]).toMatchObject({ title: "MIDI Opener", openCards: 0 });
    expect(portfolio.projects[0].unavailable).toBeUndefined();
    // No card, but the plan has stopped at the operator's step, so it is not calm (design/attention.ts).
    expect(zenState(portfolio, await source.cards({ open: true })).sentence).toBe("One thing needs you.");
    const view = await ROUTES.board.call(source);
    expect(view.projects[0].stand).toEqual([]);
    expect(view.steps.find((step) => step.planTask === task.id)?.wait).toEqual({ elapsedMs: null, eligibleMs: null });
    expect(readFileSync(path, "utf8")).toBe(projectBytes);
    expect(readFileSync(boardFile(dir), "utf8")).toBe(boardBytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("runs normal Focus checkout setup while retaining a damaged project's folder ownership", async () => {
  const dir = mkdtempSync(join(tmpdir(), "isolated-focus-setup-"));
  try {
    const root = join(dir, "checkouts");
    const env = { ARCADIA_PROJECTS_ROOT: root };
    const now = () => new Date("2026-12-19T12:00:00Z");
    const api = new LoopApi(dir, env, now);
    const occupied = join(root, "occupied");
    api.registerProject({ slug: "damaged", title: "Damaged", repoPath: occupied });
    api.importBoard({
      title: "Focus",
      projects: [
        { slug: "midi", title: "MIDI Opener" },
        { slug: "alias", title: "Another project" }
      ]
    });
    const file = join(dir, "projects", "damaged.json");
    const bytes = JSON.stringify({ ...api.getProject("damaged"), tasks: [null] });
    writeFileSync(file, bytes);
    for (const name of ["occupied", "midi"]) {
      const git = join(root, name, ".git");
      mkdirSync(git, { recursive: true });
      writeFileSync(join(git, "config"), `[remote "origin"]\n  url = https://github.com/example/${name}.git\n`);
    }
    const imported = readBoard(dir)!;
    imported.projects.find((entry) => entry.slug === "midi")!.repo = "example/midi";
    imported.projects.find((entry) => entry.slug === "alias")!.repo = "example/occupied";
    writeFileSync(boardFile(dir), JSON.stringify(imported));
    const source = createLoopSource(new LoopApi(dir, env, now), { conversationsDir: join(dir, "conversations") });
    const board = await ROUTES.board.call(source);
    expect(board.projects.find((entry) => entry.slug === "midi")?.registered).toBe(true);
    expect(board.projects.find((entry) => entry.slug === "alias")?.registered).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(bytes);
    expect(await ROUTES.board.call(source)).toEqual(board);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["unreadable", "unassignable"] as const)("reports an %s Focus board and leaves it alone", async (fault) => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-focus-upkeep-"));
  try {
    const api = new LoopApi(dir, {}, () => new Date("2026-12-19T12:00:00Z"));
    api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
    api.importBoard({
      title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }],
      steps: [{ code: "MIDI", project: "midi", kind: "you", title: "Play a note" }]
    });
    const board = readBoard(dir)!;
    const damaged = fault === "unreadable" ? "{" : JSON.stringify({ ...board, steps: [null, ...board.steps] });
    writeFileSync(boardFile(dir), damaged);
    const source = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
    expect((await ROUTES.board.call(source)).unavailable).toMatch(/Focus is unavailable/i);
    await expect(source.markStep("MIDI", { done: true })).rejects.toMatchObject({ code: "unavailable" });
    expect(api.workSnapshot().projects[0]).toMatchObject({ uncertain: true, eligibleTaskId: null });
    expect(readFileSync(boardFile(dir), "utf8")).toBe(damaged);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  ["Focus acceptance", true],
  ["Focus acceptance", false],
  ["Focus instructions", false],
  ["Zen setup cause", true],
  ["Zen setup cause", false],
  ["Zen same words", false]
] as const)("starts a new wait when %s returns to A (sampled in B: %s)", async (kind, sampleB) => {
  const dir = mkdtempSync(join(tmpdir(), "returned-operator-scope-"));
  try {
    const slug = "midi";
    const start = Date.parse("2026-12-19T12:00:00Z");
    let now = new Date(start);
    const host = () => new LoopApi(dir, {}, () => now);
    let api = host();
    api.registerProject({ slug, title: "MIDI Opener", repoPath: dir });
    const plan = api.addPlan(slug, { title: "Check MIDI input", outcome: "Device checked" });
    const task = api.addTask(slug, {
      planId: plan.id, title: "Play a note", owner: "operator", instructions: [{ text: "Play C" }], acceptance: ["Verify C"]
    });
    api.setPlanStatus(slug, plan.id, "approved");
    api.board();
    const code = operatorStepCode(task.id);
    const at = (seconds: number) => { now = new Date(start + seconds * 1000); };
    const sample = (seconds: number) => { at(seconds); api.observeRequestWaits(); };
    const scope = (pitch: "C" | "D") => {
      if (kind === "Focus acceptance") api.updateTask(slug, task.id, { acceptance: [`Verify ${pitch}`] });
      else if (kind === "Focus instructions") {
        if (pitch === "D" || now.getTime() > start) api.reviseBoardStep(code, {
          instructions: [{ text: `Play ${pitch}` }], why: "Check the requested pitch", by: "operator"
        });
      } else {
        const cause = kind === "Zen same words" ? `cause-${pitch}` : pitch === "C" ? "stopped" : "https-off";
        api.store.updateCards((file) => syncFixIts(file, slug, [{ check: "tailnet", ok: false, cause, output: "Fixture check" }], now));
      }
    };
    const zen = kind.startsWith("Zen");
    const timing = () => api.workSnapshot().projects[0].items.find((item) => zen ? item.cardId : item.id === `task:${slug}:${task.id}`)?.wait;
    const visible = async () => {
      const source = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
      if (zen) {
        const [card] = await source.cards({ open: true });
        return { elapsedMs: card.wait?.elapsedMs ?? null, eligibleMs: card.wait?.eligibleMs ?? null };
      }
      return (await ROUTES.board.call(source)).steps.find((step) => step.code === code)?.wait;
    };
    scope("C");
    // Exercise a pre-upgrade record that already qualifies for observation but
    // has never carried a scope marker.
    if (sampleB) {
      if (zen) {
        const path = join(dir, "cards.json");
        const cards = api.store.readCards();
        delete cards.cards[0].waitScopeRevision;
        writeFileSync(path, JSON.stringify(cards));
      } else {
        const project = api.getProject(slug);
        delete project.tasks[0].waitScopeRevision;
        writeFileSync(join(dir, "projects", `${slug}.json`), JSON.stringify(project));
      }
    }
    sample(0);
    sample(30);
    const first = timing();
    expect(first).toMatchObject({ elapsedMs: 30_000, eligibleMs: 30_000, assistanceTimingReady: true });
    // A later full write can carry an older object, but scope is compared with
    // the current record while holding the project write lock.
    const staleProject = kind === "Focus acceptance" && !sampleB ? api.getProject(slug) : null;
    if (zen) {
      at(35);
      scope("C");
      expect(timing()?.id).toBe(first?.id);
    }
    at(40);
    scope("D");
    if (sampleB) {
      sample(60);
      expect(timing()).toMatchObject({ elapsedMs: 0, eligibleMs: 0, assistanceTimingReady: false });
      sample(90);
    }
    api = host();
    at(120);
    if (staleProject) api.store.writeProject(staleProject);
    else scope("C");
    expect(await visible()).toEqual({ elapsedMs: null, eligibleMs: null });
    if (staleProject) {
      const write = vi.spyOn(storeWrites, "writeJsonAtomic").mockImplementation(() => { throw new Error("Fixture disk unavailable"); });
      try {
        for (const seconds of [110, 115]) {
          expect(() => sample(seconds)).toThrow("Fixture disk unavailable");
          expect(await visible()).toEqual({ elapsedMs: null, eligibleMs: null });
          expect(timing()?.assistanceTimingReady).toBe(false);
        }
      } finally {
        write.mockRestore();
      }
    }
    sample(120);
    expect(timing()).toMatchObject({ startedAt: now.toISOString(), elapsedMs: 0, eligibleMs: 0, assistanceTimingReady: false });
    expect(timing()?.id).not.toBe(first?.id);
    sample(150);
    expect(await visible()).toEqual({ elapsedMs: 30_000, eligibleMs: 30_000 });
    expect(timing()?.assistanceTimingReady).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
