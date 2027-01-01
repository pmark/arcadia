import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { readBoard } from "../../../src/loop/board.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { syncFixIts } from "../../../src/loop/fixIt.ts";
import { nextReadyTask, planQueue } from "../../../src/loop/model.ts";
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { prepareFixTask } from "../../../src/loop/prFlow.ts";
import { applyOutcome } from "../../../src/loop/tick.ts";
import { SourceProvider, useBump } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { sendNow } from "../src/client/answerSoon.ts";
import { resetPendingLaunchesForTests } from "../src/client/launchProgress.ts";
import { ROUTES } from "../src/contract/routes.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import { Focus } from "../src/views/Focus.tsx";
import { Project } from "../src/views/Project.tsx";
import { Zen } from "../src/views/Zen.tsx";
import { createLoopSource, type BoardLauncher } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  sessionStorage.clear();
  // A page's launch records are shared by its views; each test is a new page.
  resetPendingLaunchesForTests();
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-priority-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let at = new Date("2026-12-19T00:00:00.000Z");
  const env = { ARCADIA_LOOP: "1" };
  const restart = () => new LoopApi(dir, env, () => at);
  const api = restart();
  api.setEnabled(true);
  for (const slug of ["a", "b"]) api.registerProject({ slug, title: `Project ${slug.toUpperCase()}`, repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "a", title: "Project A" }, { slug: "b", title: "Project B" }], steps: [
    { code: "START", project: "a", title: "Start a worker", kind: "agent", group: "Later" },
    { code: "READ", project: "a", title: "Check the display", kind: "you", group: "Checks", instructions: ["Read the first line"] }
  ] });
  const question = (slug: string, title: string, taskId: string | null = null) => api.store.updateCards((file) => raiseCard(file, {
    kind: "needs-you", project: slug, taskId, questionKey: title, title, body: "Review the change.",
    options: [{ id: "yes", label: "Keep it", consequence: "Keep the current design" }, { id: "no", label: "Change it", consequence: "Revise the design" }]
  }, at).card);
  const a = question("a", "Review Alpha");
  const b = question("b", "Review Beta");
  return { api, env, dir, restart, a, b, question, now: () => at, advance: () => { at = new Date(+at + 30_000); } };
}

async function client(host: ReturnType<typeof fixture>, node: ReactNode, readPriority?: OperatorSource["workPriority"], launch?: BoardLauncher) {
  const source = createLoopSource(host.restart(), { conversationsDir: join(host.dir, "conversations"), launch });
  if (readPriority) source.workPriority = readPriority;
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const close = () => { act(() => root.unmount()); el.remove(); };
  cleanups.push(close);
  const Refresh = () => {
    const bump = useBump();
    return <button onClick={bump}>Refresh test client</button>;
  };
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Refresh />{node}</TalkProvider></SourceProvider>));
  const click = async (label: string) => {
    const matching = (where: ParentNode) => [...where.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
    const dialog = el.querySelector("[role=dialog]");
    const button = (dialog && matching(dialog)) || matching(el);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  const refresh = () => click("Refresh test client");
  const restart = async () => {
    cleanups.splice(cleanups.indexOf(close), 1);
    close();
    return client(host, node, readPriority, launch);
  };
  return { el, source, click, refresh, restart };
}

it("applies the same host revision in Zen, Focus and Project, while holding an open choice for review", async () => {
  const host = fixture();
  const zen = await client(host, <Zen />);
  const focus = await client(host, <Focus step={null} />);
  const project = await client(host, <Project slug="a" tab="map" sheet={null} />);
  await zen.click("Show me what's asked");
  expect(zen.el.textContent).toContain("Review Alpha");
  const plan = host.api.addPlan("b", { title: "Release", outcome: "Release ships" });
  const blocker = host.api.addTask("b", { planId: plan.id, title: "Confirm the build", acceptance: ["Build chosen"] });
  const release = host.api.addTask("b", { planId: plan.id, title: "Ship the release", acceptance: ["Ships"], dependsOn: [blocker.id] });
  host.api.setPlanStatus("b", plan.id, "approved");
  const critical = host.question("b", "Choose the release build", blocker.id);
  host.api.store.updateProject("b", (p) => Object.assign(p.tasks.find((task) => task.id === blocker.id)!, { openCardId: critical.id, status: "needs-you" }), host.now());
  await zen.refresh();
  await focus.refresh();
  await project.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toContain("Review Alpha");
  const scope = (el: HTMLElement) => el.querySelector<HTMLElement>("[data-work-revision]")!;
  expect(scope(focus.el).textContent).toContain(critical.title);
  expect(scope(project.el).textContent).toContain("Review Alpha");
  expect(scope(project.el).textContent).toContain(`Another project's step frees more work: ${critical.title}`);
  expect(scope(project.el).dataset.workRevision).toBe(scope(focus.el).dataset.workRevision);
  expect((await ROUTES.workPriority.call(zen.source))?.ranked.some((item) => item.target.id === release.id)).toBe(false);

  // Change the meaning of the same option id before the selected client's next read.
  const reviewed = (await zen.source.cards()).find(({ id }) => id === host.a.id)!;
  await zen.click("Keep it");
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options[0].consequence = "Replace the current design"; });
  await act(async () => { await sendNow(host.a.id); });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
  await expect(zen.source.answerCard(host.a.id, { optionId: "yes", expectedRevision: reviewed.selectionRevision })).rejects.toThrow("review it again");
  await zen.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toBe("This request changed.");
  await zen.click("Review this request again");
  await zen.click("‹ Back");
  expect(scope(zen.el).dataset.workRevision).toBe(scope(focus.el).dataset.workRevision);
  expect(scope(zen.el).textContent).toContain(critical.title);
  await expect(zen.source.answerCard(host.a.id, { optionId: "yes", expectedRevision: (await zen.source.cards()).find(({ id }) => id === host.a.id)?.selectionRevision })).resolves.toMatchObject({ answer: { optionId: "yes", by: "operator" } });
  expect(host.api.workSnapshot().projects.find(({ slug }) => slug === "a")?.served).toHaveLength(1);
});

it.each(["absent", "failed"])("preserves the established Zen and Focus answer workflow when priority is %s", async (mode) => {
  const host = fixture();
  const read = () => mode === "absent" ? Promise.resolve(null) : Promise.reject(new Error("Priority host unavailable"));
  const zen = await client(host, <Zen />, read);
  const focus = await client(host, <Focus step={null} focus={{ kind: "card", id: host.a.id }} />, read);
  for (const view of [zen, focus]) expect(view.el.textContent).toContain("Shared priority is unavailable.");
  expect(focus.el.textContent).toContain("Keep it");
  await zen.click("Show me");
  await zen.click("Keep it");
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options[0].consequence = "Replace the design"; });
  await act(async () => { await sendNow(host.a.id); });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
  await zen.refresh();
  await zen.click("Review this request again");
  await zen.click("Keep it");
  await act(async () => { await sendNow(host.a.id); });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toMatchObject({ by: "operator", optionId: "yes" });
  expect(zen.el.querySelector("h1")?.textContent).toContain("One thing needs you.");
  expect(zen.el.textContent).toContain("Review Beta");
});

it("keeps informational notices passive, including when a selected Zen request becomes a notice", async () => {
  const host = fixture();
  host.api.importBoard({ title: "Focus", projects: [], steps: [] });
  const notice = host.api.store.updateCards((file) => {
    file.cards = [];
    raiseCard(file, { project: "b", taskId: null, kind: "failed", questionKey: "failure-notice", title: "A check could not run", body: "The worker stopped." }, host.now());
    return raiseCard(file, { project: "a", taskId: null, kind: "done", questionKey: "notice", title: "The check is complete", body: "The result is ready." }, host.now()).card;
  });
  const zen = await client(host, <Zen />);
  await zen.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toBe("All calm.");
  expect(zen.el.textContent).not.toMatch(/Show me|Got it/);
  expect(host.api.listCards().find(({ id }) => id === notice.id)?.answer).toBeNull();
  expect((await ROUTES.workPriority.call(zen.source))?.ranked).toEqual([]);
  expect(host.api.workSnapshot().projects.every(({ needsOperator }) => !needsOperator)).toBe(true);

  const request = host.question("a", "Review the change");
  await zen.refresh();
  expect((await ROUTES.workPriority.call(zen.source))?.ranked.map(({ target }) => target)).toEqual([{ kind: "card", id: request.id }]);
  await zen.click("Show me what's asked");
  expect(sessionStorage.getItem("arcadia.zen.selected-request")).toContain(request.id);
  host.api.store.updateCards((file) => {
    const stored = file.cards.find(({ id }) => id === request.id)!;
    stored.kind = "failed";
    stored.options = [];
  });
  await zen.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toBe("This request changed.");
  expect(zen.el.textContent).not.toMatch(/Got it|Keep it/);
  await zen.click("Back to calm");
  expect(zen.el.querySelector("h1")?.textContent).toBe("All calm.");
  expect(sessionStorage.getItem("arcadia.zen.selected-request")).toBeNull();
  expect(host.api.listCards().every((card) => card.answer === null)).toBe(true);
});

it.each(["fixed", "check-wrong"])("keeps the fix-it %s answer usable through benign rechecks", async (option) => {
  const host = fixture();
  const refreshFix = (output: string) => host.api.store.updateCards((file) => syncFixIts(file, "a", [{ check: "tailnet", ok: false, cause: "stopped", output }], host.now()));
  refreshFix("First diagnostic");
  const id = host.api.listCards().find((card) => card.kind === "fix-it")!.id;
  const focus = await client(host, <Focus step={null} focus={{ kind: "card", id }} />);
  const initial = (await focus.source.cards()).find((card) => card.id === id)!;
  if (option === "check-wrong") await focus.click("This check is wrong");
  host.advance();
  refreshFix("Different diagnostic");
  host.api.store.updateCards((file) => {
    const fix = file.cards.find((card) => card.id === id)!.fixIt!;
    fix.saidFixedAt = host.now().toISOString();
    fix.passedAt = host.now().toISOString();
  });
  const current = (await focus.source.cards()).find((card) => card.id === id)!;
  expect(current.fixIt).not.toEqual(initial.fixIt);
  expect(current.selectionRevision).toBe(initial.selectionRevision);
  await focus.refresh();
  expect(focus.el.textContent).not.toContain("This request changed.");
  await focus.click(option === "fixed" ? "It's fixed" : "Stop this warning");
  expect(host.api.listCards().find((card) => card.id === id)?.answer).toMatchObject({ optionId: option, by: "operator" });
});

it("requires review when the fix-it cause and action change", async () => {
  const host = fixture();
  const check = (cause: string) => host.api.store.updateCards((file) => syncFixIts(file, "a", [{ check: "tailnet", ok: false, cause, output: "Fixture diagnostic" }], host.now()));
  check("stopped");
  const id = host.api.listCards().find((card) => card.kind === "fix-it")!.id;
  const focus = await client(host, <Focus step={null} focus={{ kind: "card", id }} />);
  const original = (await focus.source.cards()).find((card) => card.id === id)!;
  check("https-off");
  await expect(focus.source.answerCard(id, { optionId: "fixed", expectedRevision: original.selectionRevision })).rejects.toThrow("review it again");
  await focus.refresh();
  expect(focus.el.textContent).toContain("This request changed.");
  expect(focus.el.querySelector(".fix-it-answers")).toBeNull();
  await focus.click("Review this request again");
  await focus.click("It's fixed");
  expect(host.api.listCards().find((card) => card.id === id)?.answer).toMatchObject({ optionId: "fixed", by: "operator" });
});

it("shows a blocked open request without recommending or offering its answer, then shows the one eligible request", async () => {
  const host = fixture();
  const { api } = host;
  api.store.updateCards((file) => { file.cards = []; });
  api.importBoard({ title: "Focus", projects: [], steps: [] });
  const plan = api.addPlan("a", { title: "Release check", outcome: "Test the release" });
  const prerequisite = api.addTask("a", { planId: plan.id, title: "Prepare the build", acceptance: ["Build ready"] });
  const check = api.addTask("a", { planId: plan.id, title: "Review the output", acceptance: ["Output reviewed"], dependsOn: [prerequisite.id] });
  api.setPlanStatus("a", plan.id, "approved");
  const card = host.question("a", "Check the build output", check.id);
  api.store.updateProject("a", (project) => Object.assign(project.tasks.find(({ id }) => id === check.id)!, { openCardId: card.id, status: "needs-you" }), host.now());

  const zen = await client(host, <Zen />);
  const focus = await client(host, <Focus step={null} />);
  const chosen = await client(host, <Focus step={null} focus={{ kind: "card", id: card.id }} />);
  expect(await zen.source.cards({ open: true })).toHaveLength(1);
  expect((await ROUTES.workPriority.call(zen.source))?.ranked).toEqual([]);
  for (const view of [zen, focus, chosen]) {
    expect(view.el.textContent).toContain("One open request is waiting for prerequisites or verification.");
    expect(view.el.textContent).not.toMatch(/All calm|Nothing needs you|Keep it|Show me/);
  }

  api.store.updateProject("a", (project) => { project.tasks.find(({ id }) => id === prerequisite.id)!.status = "done"; }, host.now());
  await zen.refresh();
  await focus.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toContain("One thing needs you.");
  expect(focus.el.querySelector("[data-work-revision]")?.textContent).toContain(card.title);
  await zen.click("Show me what's asked");
  expect(zen.el.textContent).toContain("Keep it");
});

it("keeps the selected Focus step through incoming work and requires review after instructions, ownership or availability change", async () => {
  const host = fixture();
  const focus = await client(host, <Focus step="READ" />);
  const sheet = () => focus.el.querySelector("[role=dialog]");
  const current = async () => (await focus.source.board()).steps.find(({ code }) => code === "READ")!;
  const initial = await current();
  expect((await ROUTES.workPriority.call(focus.source))?.ranked[0].project).toBe("a");
  host.question("b", "New question in Beta");
  host.api.answerCard(host.a.id, { optionId: "yes" });
  await focus.refresh();
  expect((await ROUTES.workPriority.call(focus.source))?.ranked[0].project).toBe("b");
  expect(sheet()?.textContent).toContain("Read the first line");
  expect(sheet()?.textContent).not.toContain("This step changed");
  await focus.source.markStep("READ", { checked: [0], expectedRevision: initial.selectionRevision });
  host.api.reviseBoardStep("READ", { instructions: [{ text: "Read the second line" }], why: "The display changed", by: "operator" });
  await expect(focus.source.markStep("READ", { done: true, expectedRevision: initial.selectionRevision })).rejects.toThrow("review it again");
  await focus.refresh();
  expect(sheet()?.textContent).toContain("This step changed");
  expect(sheet()?.textContent).not.toContain("Mark READ done");
  await focus.click("Review this step again");
  expect(sheet()?.textContent).toContain("Read the second line");
  const revised = await current();
  host.api.markBoardStep("READ", { park: { wake: { kind: "someday" } } });
  await expect(focus.source.markStep("READ", { checked: [], expectedRevision: revised.selectionRevision })).rejects.toThrow("review it again");
  await focus.refresh();
  expect(sheet()?.textContent).toContain("This step changed");
  await focus.click("Review this step again");
  const parked = await current();
  host.api.importBoard({ title: "Focus", projects: [{ slug: "a", title: "Project A" }], steps: [
    { code: "READ", project: "a", title: "Check the display", kind: "agent", group: "Checks", acceptance: ["Display read"] }
  ] });
  await expect(focus.source.markStep("READ", { park: null, expectedRevision: parked.selectionRevision })).rejects.toThrow("review it again");
  await focus.refresh();
  expect(sheet()?.textContent).toContain("This step changed");
  await focus.click("Review this step again");
  const reviewed = await current();
  await expect(focus.source.markStep("READ", { done: true, expectedRevision: reviewed.selectionRevision })).resolves.toMatchObject({ doneBy: "operator" });
});

it("adopts the host revision when the same selected client marks a step done and reopens it", async () => {
  const host = fixture();
  const focus = await client(host, <Focus step="READ" />);
  const inspect = async () => (await focus.source.board()).steps.find(({ code }) => code === "READ")!;
  const initial = await inspect();
  await focus.click("Mark READ done");
  const done = await inspect();
  expect(done).toMatchObject({ doneBy: "operator" });
  expect(done.selectionRevision).not.toBe(initial.selectionRevision);
  expect(focus.el.textContent).not.toContain("This step changed.");
  await focus.click("Not done after all");
  expect((await inspect()).doneAt).toBeNull();
  expect(focus.el.querySelector("[role=dialog]")?.textContent).toContain("Mark READ done");
  expect(focus.el.textContent).not.toContain("This step changed.");
});

it.each(["sheet", "stage"])("adopts the normal Launch receipt on the selected Focus %s", async (where) => {
  const host = fixture();
  const start = vi.fn(async () => ({ id: "fixture-worker" }));
  const launch: BoardLauncher = (code, expectedRevision) => host.restart().launchBoardStep(code, {
    provider: "fixture", spendCheck: () => ({ ok: true }), launcher: { name: "fixture", start, poll: async () => null }
  }, expectedRevision);
  const view = where === "sheet" ? <Focus step="START" /> : <Focus step={null} focus={{ kind: "step", id: "START" }} />;
  const focus = await client(host, view, undefined, launch);
  if (where === "sheet") {
    await focus.click("Already done");
    expect(focus.el.textContent).not.toContain("This step changed.");
    await focus.click("Not done after all");
    expect(focus.el.textContent).not.toContain("This step changed.");
  }
  await focus.click("Launch agent");
  expect(start).toHaveBeenCalledTimes(1);
  expect((await focus.source.board()).steps.find(({ code }) => code === "START")?.task?.status).toBe("running");
  expect(focus.el.textContent).not.toContain("This step changed.");
  expect(focus.el.textContent).toContain("Start a worker");
});

it("credits a verified requested preparation once across worker, merge and card records", async () => {
  const { api, now, advance, dir, restart } = fixture();
  const plan = api.addPlan("a", { title: "Prepare a test build", outcome: "Review build" });
  const task = api.addTask("a", { planId: plan.id, title: "Prepare a build", acceptance: ["Build verified"] });
  api.store.updateProject("a", (p) => {
    const t = p.tasks.find(({ id }) => id === task.id)!;
    t.ask = "Please prepare a verified build.";
    t.status = "running";
    t.attempts.push({ id: "build", persona: "ellis", workerId: "build", startedAt: now().toISOString(), endedAt: null, outcome: null, summary: null, links: [] });
  }, now());
  const done = {
    kind: "done" as const, summary: "Build verified", links: ["https://github.com/example/repo/pull/1"],
    report: { checks: [{ criterion: "Build verified", met: "yes" as const, evidence: "Build and smoke check passed" }] }
  };
  const turns = () => restart().workSnapshot().projects.flatMap(({ served }) => served);
  expect(turns()).toEqual([]);
  advance();
  applyOutcome(api.store, "a", task.id, done, now(), {});
  const initial = turns();
  expect(initial).toEqual([{ project: "a", id: JSON.stringify(["a", `attempt:${task.id}:build`]), confirmedAt: now().toISOString() }]);
  advance();
  applyOutcome(api.store, "a", task.id, done, now(), {});
  const notice = api.listCards().find((card) => card.taskId === task.id && card.kind === "done")!;
  api.answerCard(notice.id, { optionId: null });
  api.store.updateProject("a", (p) => {
    const t = p.tasks.find(({ id }) => id === task.id)!;
    t.pendingMerges = [];
    t.mergedAt = now().toISOString();
  }, now());
  expect(turns()).toEqual(initial);
  expect(await ROUTES.workPriority.call(createLoopSource(restart(), { conversationsDir: join(dir, "conversations") }))).toMatchObject({ rotationAvailable: true });
});

it("rotates two restarted clients once per confirmed completion through duplicate marks and metadata edits", async () => {
  const host = fixture();
  const { api } = host;
  const add = (slug: string, operator: boolean, title: string) => {
    const plan = api.addPlan(slug, { title, outcome: title });
    const task = api.addTask(slug, { planId: plan.id, title, acceptance: ["Verified"], ...(operator ? { owner: "operator" as const, instructions: [{ text: "Check the result" }] } : {}) });
    api.setPlanStatus(slug, plan.id, "approved");
    return task;
  };
  const oldOperator = add("a", true, "Historical operator check");
  const oldWorker = add("b", false, "Historical worker result");
  api.store.updateProject("a", (p) => { p.tasks.find(({ id }) => id === oldOperator.id)!.status = "done"; }, host.now());
  api.store.updateProject("b", (p) => {
    const task = p.tasks.find(({ id }) => id === oldWorker.id)!;
    task.status = "done";
    task.attempts.push({ id: "old", persona: "ellis", workerId: "old", startedAt: host.now().toISOString(), endedAt: host.now().toISOString(), outcome: "done", summary: "Done", links: [] });
  }, host.now());
  const a = add("a", true, "Finish Alpha");
  const b = add("b", true, "Finish Beta");
  const queued = add("a", false, "Queued work");
  api.addTask("a", { planId: queued.planId, dependsOn: [queued.id], title: "Dependent work", acceptance: ["Ready"] });
  api.syncOperatorSteps();
  let zen = await client(host, <Zen />);
  // Explicit selection is durable in Focus's route, even when the host changes its recommendation.
  let focus = await client(host, <Focus step={null} focus={{ kind: "card", id: host.a.id }} />);
  const priority = () => ROUTES.workPriority.call(zen.source);
  const turns = () => api.workSnapshot().projects.flatMap((project) => project.served);
  const topCard = async () => (await priority())?.ranked.find((item) => item.target.kind === "card")?.title;
  expect(await topCard()).toBe("Review Alpha");
  expect((await priority())?.rotationAvailable).toBe(false);
  expect(zen.el.textContent).toContain("Project rotation is unavailable");
  await zen.click("Show me what's asked");
  host.advance();
  api.markBoardStep(operatorStepCode(a.id), { done: true });
  const first = turns();
  const firstBoardTime = readBoard(host.dir)?.steps.find(({ planTask }) => planTask === a.id)?.doneAt;
  host.advance();
  api.markBoardStep(operatorStepCode(a.id), { done: true });
  expect(firstBoardTime).toBeTruthy();
  expect(readBoard(host.dir)?.steps.find(({ planTask }) => planTask === a.id)?.doneAt).toBe(firstBoardTime);
  expect(turns()).toEqual(first);
  expect(turns()).toHaveLength(1);
  await zen.refresh();
  await focus.refresh();
  expect(zen.el.querySelector("h1")?.textContent).toContain("Review Alpha");
  expect(focus.el.querySelector(".next-up")?.textContent).toContain("Review Alpha");
  zen = await zen.restart();
  focus = await focus.restart();
  expect(zen.el.querySelector("h1")?.textContent).toContain("Review Alpha");
  expect(focus.el.querySelector("[data-work-revision]")?.textContent).toContain("Review Beta");
  await zen.click("‹ Back");
  expect(zen.el.querySelector("[data-work-revision]")?.textContent).toContain("Review Beta");
  expect((await ROUTES.workPriority.call(focus.source))?.revision).toBe((await priority())?.revision);
  expect(focus.el.querySelector(".next-up")?.textContent).toContain("Review Alpha");

  host.advance();
  api.markBoardStep(operatorStepCode(b.id), { done: true });
  host.advance();
  api.updateTask("a", a.id, { title: "Metadata edit after Beta finished" });
  api.markBoardStep(operatorStepCode(a.id), { done: true });
  expect(turns().find((turn) => turn.project === "a")).toEqual(first[0]);
  expect(turns()).toHaveLength(2);
  expect(await topCard()).toBe("Review Alpha");

  api.updateSettings("a", { paused: true });
  const state = () => ({ board: readBoard(host.dir), projects: ["a", "b"].map((slug) => {
    const p = api.store.requireProject(slug);
    return { p, next: nextReadyTask(p, host.env), queue: planQueue(p).map(({ id, priority }) => [id, priority]) };
  }), turns: turns(), cards: api.listCards() });
  const before = state();
  const launch = vi.fn();
  await expect(api.launchBoardStep("START", { launcher: { launch } as never, provider: "fixture" })).rejects.toThrow(/pause|off/i);
  await zen.refresh();
  await focus.refresh();
  await zen.click("Show me what's asked");
  expect(launch).not.toHaveBeenCalled();
  expect(state()).toEqual(before);
});

it("binds the reviewed revision to a Project compass answer when only shared priority is unavailable", async () => {
  const host = fixture();
  const read = () => Promise.reject(new Error("Priority host unavailable"));
  const project = await client(host, <Project slug="a" tab="map" sheet={null} />, read);
  const compass = () => project.el.querySelector<HTMLElement>("section.compass")!;
  const choose = async (label: string) => {
    const button = [...compass().querySelectorAll<HTMLButtonElement>("button.option")].find((b) => b.querySelector(".option-label")?.textContent === label);
    expect(button, label).toBeDefined();
    expect(button!.disabled).toBe(false);
    await act(async () => button!.click());
  };
  const answer = () => host.api.listCards().find(({ id }) => id === host.a.id)?.answer ?? null;
  const writes = vi.spyOn(project.source, "answerCard");
  expect(compass().textContent).toContain("Keep the current design");
  const reviewed = (await project.source.cards()).find(({ id }) => id === host.a.id)!.selectionRevision;

  // The same option changes meaning on the host during the Undo window.
  await choose("Keep it");
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options[0].consequence = "Replace the current design"; });
  await act(async () => { await sendNow(host.a.id); });
  expect(writes).toHaveBeenCalledTimes(1);
  expect(writes.mock.calls[0][1]).toMatchObject({ optionId: "yes", expectedRevision: reviewed });
  expect(answer()).toBeNull();
  expect(compass().textContent).toContain("This request changed. You can't submit until you review it again.");
  expect(compass().textContent).not.toContain("Try again");

  // Re-reviewing drops the stale answer without resending it and shows the current choices.
  await project.click("Review current choices");
  await act(async () => { await sendNow(host.a.id); });
  expect(writes).toHaveBeenCalledTimes(1);
  expect(answer()).toBeNull();
  expect(compass().textContent).toContain("Replace the current design");
  expect(compass().textContent).not.toContain("review it again");

  // The ordinary current answer still goes through with its own reviewed revision, once.
  await choose("Keep it");
  const current = (await project.source.cards()).find(({ id }) => id === host.a.id)!.selectionRevision;
  expect(current).not.toBe(reviewed);
  await act(async () => { await sendNow(host.a.id); });
  await act(async () => { await sendNow(host.a.id); });
  expect(writes).toHaveBeenCalledTimes(2);
  expect(writes.mock.calls[1][1]).toMatchObject({ optionId: "yes", expectedRevision: current });
  expect(answer()).toMatchObject({ by: "operator", optionId: "yes", note: "Answered from the Project compass" });
});

it("refuses a Project compass answer the client already sees as changed, until it is reviewed again", async () => {
  const host = fixture();
  const project = await client(host, <Project slug="a" tab="map" sheet={null} />, () => Promise.reject(new Error("Priority host unavailable")));
  const compass = () => project.el.querySelector<HTMLElement>("section.compass")!;
  const button = [...compass().querySelectorAll<HTMLButtonElement>("button.option")].find((b) => b.querySelector(".option-label")?.textContent === "Keep it")!;
  await act(async () => button.click());
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options[0].consequence = "Replace the current design"; });
  await project.refresh();
  expect(compass().textContent).toContain("You can't submit until you review it again.");
  expect(compass().textContent).not.toContain("Undo");
  await project.click("Review current choices");
  await act(async () => { await sendNow(host.a.id); });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
  expect(compass().textContent).toContain("Replace the current design");
});

it("keeps a Project compass answer's status on the chosen request when another request takes its slot", async () => {
  const host = fixture();
  const project = await client(host, <Project slug="a" tab="map" sheet={null} />, () => Promise.reject(new Error("Priority host unavailable")));
  const compass = () => project.el.querySelector<HTMLElement>("section.compass")!;
  const options = () => [...compass().querySelectorAll<HTMLButtonElement>("button.option")].filter((b) => b.querySelector(".option-label")?.textContent === "Keep it");
  await act(async () => options()[0].click());
  // The chosen request loses its options and a fresh request now leads the compass.
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options = []; });
  const next = host.question("a", "Review Gamma");
  await project.refresh();
  expect(compass().textContent).toContain("You can't submit until you review it again.");
  expect(options().every((b) => b.disabled)).toBe(true);
  await act(async () => { await sendNow(host.a.id); });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
  expect(compass().textContent).toContain("You can't submit until you review it again.");
  await project.click("Review current choices");
  expect(compass().textContent).not.toContain("review it again");
  expect(options().some((b) => !b.disabled)).toBe(true);
  await act(async () => options()[0].click());
  await act(async () => { await sendNow(next.id); });
  expect(host.api.listCards().find(({ id }) => id === next.id)?.answer).toMatchObject({ by: "operator", optionId: "yes" });
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
});

it("ranks and answers a PR flow fix worker's open request, while ordinary paused plans and unmet dependencies stay held", async () => {
  const host = fixture();
  const pr = {
    repo: "pmark/demo", headRepo: "pmark/demo", number: 432, title: "Repair the check", headRef: "fix/check", baseRef: "main",
    headSha: "abc1234def", url: "https://github.com/pmark/demo/pull/432", checks: "failing", why: "A check is failing."
  } as unknown as Parameters<typeof prepareFixTask>[1];
  const fixId = host.api.store.updateProject("a", (p) => prepareFixTask(p, pr, host.now()), host.now());
  const flowPlan = host.api.getProject("a").plans.find((plan) => plan.source?.kind === "pr-flow")!;
  expect(flowPlan.status).toBe("paused");
  // An ordinary paused plan and a PR flow task with an unfinished dependency keep their requests held.
  const quiet = host.api.addPlan("a", { title: "Quiet plan", outcome: "Later" });
  const quietTask = host.api.addTask("a", { planId: quiet.id, title: "Paused work", acceptance: ["Done"] });
  host.api.setPlanStatus("a", quiet.id, "paused");
  const waitingFix = host.api.store.updateProject("a", (p) => {
    const added = prepareFixTask(p, { ...pr, number: 433, headRef: "fix/other", headSha: "fff9999aaa" }, host.now());
    const task = p.tasks.find(({ id }) => id === added)!;
    task.dependsOn = [quietTask.id];
    return task.id;
  }, host.now());
  const open = (taskId: string, title: string) => {
    const card = host.question("a", title, taskId);
    host.api.store.updateProject("a", (p) => Object.assign(p.tasks.find(({ id }) => id === taskId)!, { status: "needs-you", openCardId: card.id }), host.now());
    return card;
  };
  const fixCard = open(fixId, "Pick the fix for #432");
  const quietCard = open(quietTask.id, "Paused plan question");
  const waitingCard = open(waitingFix, "Fix #433 after its dependency");

  const focus = await client(host, <Focus step={null} focus={{ kind: "card", id: fixCard.id }} />);
  const ranked = JSON.stringify((await ROUTES.workPriority.call(focus.source))?.ranked ?? []);
  expect(ranked).toContain(fixCard.id);
  expect(ranked).not.toContain(quietCard.id);
  expect(ranked).not.toContain(waitingCard.id);
  expect(focus.el.textContent).toContain("Pick the fix for #432");
  const keep = [...focus.el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Keep it") && b.closest(`[id], section, article`)?.textContent?.includes("Pick the fix for #432"));
  expect(keep).toBeDefined();
  expect(keep!.disabled).toBe(false);
  await act(async () => keep!.click());
  await act(async () => { await sendNow(fixCard.id); });
  expect(host.api.listCards().find(({ id }) => id === fixCard.id)?.answer).toMatchObject({ by: "operator", optionId: "yes" });
  for (const held of [quietCard, waitingCard]) expect(host.api.listCards().find(({ id }) => id === held.id)?.answer).toBeNull();
  // Ranking it changes no scheduling: the paused plans stay paused and no worker becomes ready.
  const project = host.api.getProject("a");
  expect(project.plans.find(({ id }) => id === flowPlan.id)?.status).toBe("paused");
  expect(project.plans.find(({ id }) => id === quiet.id)?.status).toBe("paused");
  expect(nextReadyTask(project)).toBeNull();
});

it("keeps a standalone step's confirmed turn with the project it was completed in when an import moves it", async () => {
  const host = fixture();
  const served = (api: LoopApi, slug: string) => api.workSnapshot().projects.find((p) => p.slug === slug)?.served ?? [];
  const projects = [{ slug: "a", title: "Project A" }, { slug: "b", title: "Project B" }];
  const read = { code: "READ", project: "a", title: "Check the display", kind: "you" as const, group: "Checks", instructions: ["Read the first line"] };
  host.api.markBoardStep("READ", { done: true });
  expect(served(host.api, "a").map(({ id }) => id)).toEqual([JSON.stringify(["a", "step:READ"])]);
  // Reimporting it in the same project still counts exactly one confirmed turn.
  host.api.importBoard({ title: "Focus", projects, steps: [read] });
  expect(served(host.restart(), "a")).toHaveLength(1);
  // Moved to B, its completion never credits B, even after a restart, and it still shows done.
  host.api.importBoard({ title: "Focus", projects, steps: [{ ...read, project: "b", title: "Check the other display" }] });
  for (const api of [host.api, host.restart()]) {
    expect(served(api, "b")).toEqual([]);
    expect(api.board()?.steps.find(({ code }) => code === "READ")).toMatchObject({ project: "b", doneBy: "operator", completedProject: "a" });
  }
  // Moving it back returns the one turn to A; reopening and finishing it in B then earns B its own.
  host.api.importBoard({ title: "Focus", projects, steps: [read] });
  expect(served(host.restart(), "a")).toHaveLength(1);
  host.api.importBoard({ title: "Focus", projects, steps: [{ ...read, project: "b" }] });
  host.api.markBoardStep("READ", { done: false });
  host.api.markBoardStep("READ", { done: true });
  expect(served(host.restart(), "b").map(({ id }) => id)).toEqual([JSON.stringify(["b", "step:READ"])]);
});

it("asks for review instead of Try again when a Project compass send failed and the request then changed", async () => {
  const host = fixture();
  const project = await client(host, <Project slug="a" tab="map" sheet={null} />, () => Promise.reject(new Error("Priority host unavailable")));
  const compass = () => project.el.querySelector<HTMLElement>("section.compass")!;
  const button = [...compass().querySelectorAll<HTMLButtonElement>("button.option")].find((b) => b.querySelector(".option-label")?.textContent === "Keep it")!;
  const writes = vi.spyOn(project.source, "answerCard").mockRejectedValueOnce(new Error("Network unreachable"));
  await act(async () => button.click());
  await act(async () => { await sendNow(host.a.id); });
  expect(compass().textContent).toContain("Try again");
  host.api.store.updateCards((file) => { file.cards.find(({ id }) => id === host.a.id)!.options[0].consequence = "Replace the current design"; });
  await project.refresh();
  expect(compass().textContent).toContain("You can't submit until you review it again.");
  expect(compass().textContent).not.toContain("Try again");
  // The host still refuses the stale revision if it is ever submitted.
  await expect(project.source.answerCard(host.a.id, { optionId: "yes", expectedRevision: writes.mock.calls[0][1].expectedRevision })).rejects.toThrow("review it again");
  await project.click("Review current choices");
  expect(host.api.listCards().find(({ id }) => id === host.a.id)?.answer).toBeNull();
  expect(compass().textContent).toContain("Replace the current design");
});
