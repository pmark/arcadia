import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { readBoard } from "../../../src/loop/board.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { calculatePriority } from "./priority.ts";
import { withAskCards } from "./agentAsks.ts";
import { createLoopSource } from "./loopSource.ts";
import { createReadThread, shareNext } from "./readThread.ts";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((clean) => clean()); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-read-thread-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let at = new Date("2026-12-19T12:00:00.000Z");
  const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, () => at);
  api.setEnabled(true);
  for (const slug of ["a", "b"]) api.registerProject({ slug, title: `Project ${slug.toUpperCase()}`, repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "a", title: "Project A" }], steps: [
    { code: "READ", project: "a", title: "Check the display", kind: "you", group: "Checks", instructions: ["Read the first line"] },
    { code: "START", project: "a", title: "Start a worker", kind: "agent", group: "Later" }
  ] });
  const card = api.store.updateCards((file) => raiseCard(file, {
    kind: "needs-you", project: "b", taskId: null, questionKey: "beta", title: "Review Beta", body: "Review the change.",
    options: [{ id: "yes", label: "Keep it", consequence: "Keeps it" }, { id: "no", label: "Change it", consequence: "Changes it" }]
  }, at).card);
  const log = vi.fn();
  const thread = createReadThread({ api, launch: false, log })!;
  cleanups.push(thread.stop);
  return { api, dir, card, thread, log, setTime: (iso: string) => { at = new Date(iso); } };
}

it("gives the same order as in place, follows changes, and never reads the records on the app's own thread", async () => {
  const { api, card, thread } = fixture();
  const expected = calculatePriority(api, false);
  const snapshot = vi.spyOn(api, "workSnapshot");
  const refresh = vi.spyOn(api, "refreshDue");
  const first = await thread.priority();
  expect(first).toEqual(expected);
  expect(first!.ranked.map(({ target }) => target.id).sort()).toEqual([card.id, "READ"].sort());
  api.answerCard(card.id, { optionId: "yes" });
  api.setFocusChoice({ id: "step:a:READ", title: "Check the display" });
  const second = await thread.priority();
  expect(second!.ranked.map(({ target }) => target.id)).toEqual(["READ"]);
  expect(second!.focusChoice).toMatchObject({ id: "step:a:READ" });
  expect(snapshot).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("says so when a record can't be read, and passes a failed calculation on without losing the thread", async () => {
  const { api, dir, card, thread, log } = fixture();
  const project = join(dir, "projects", "b.json");
  const good = readFileSync(project, "utf8");
  writeFileSync(project, "{ damaged");
  const unread = await thread.priority();
  expect(unread).toEqual(calculatePriority(api, false));
  expect(unread!.unread).toBe(true);
  expect(unread!.ranked.some(({ target }) => target.id === card.id)).toBe(false);
  writeFileSync(project, good);
  const cards = join(dir, "cards.json");
  const saved = readFileSync(cards, "utf8");
  writeFileSync(cards, "{ damaged");
  let inPlace = "";
  try { calculatePriority(api, false); } catch (error) { inPlace = (error as Error).message; }
  expect(inPlace).not.toBe("");
  await expect(thread.priority()).rejects.toThrow(inPlace);
  writeFileSync(cards, saved);
  expect((await thread.priority())!.ranked.some(({ target }) => target.id === card.id)).toBe(true);
  // The whole folder unreadable is said too, not a failed read.
  const projects = join(dir, "projects");
  renameSync(projects, `${projects}-aside`);
  writeFileSync(projects, "not a folder");
  const none = await thread.priority();
  expect(none).toEqual(calculatePriority(api, false));
  expect(none!.unread).toBe(true);
  expect(log).not.toHaveBeenCalled();
});

it("leaves the board write to the app when a parked step's day comes, and offers the step on that same read", async () => {
  const { api, dir, thread, setTime } = fixture();
  api.markBoardStep("READ", { park: { wake: { kind: "date", on: "2026-12-21" } } });
  expect((await thread.priority())!.ranked.some(({ target }) => target.id === "READ")).toBe(false);
  const refresh = vi.spyOn(api, "refreshDue");
  setTime("2026-12-22T12:00:00.000Z");
  expect(api.refreshIsDue()).toBe(true);
  expect(readBoard(dir)!.steps.find(({ code }) => code === "READ")!.parked).toBeTruthy();
  expect((await thread.priority())!.ranked.some(({ target }) => target.id === "READ")).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(api.refreshIsDue()).toBe(false);
  // Another write holding the board doesn't cost the read.
  api.markBoardStep("READ", { park: { wake: { kind: "date", on: "2026-12-24" } } });
  setTime("2026-12-25T12:00:00.000Z");
  refresh.mockImplementation(() => { throw new Error("board.json is locked"); });
  expect((await thread.priority())!.ranked.some(({ target }) => target.id === "READ")).toBe(false);
});

it("answers a read still waiting when the app closes", async () => {
  const { api, thread } = fixture();
  await thread.priority();
  const context = vi.spyOn(api, "readContext");
  const reading = thread.priority();
  const queued = thread.board();
  // Let the first turn dispatch, but don't yield to worker messages that could start the queued turn.
  await Promise.resolve();
  expect(context).toHaveBeenCalledTimes(1);
  thread.stop();
  // An answer already on its way may still arrive; otherwise the read fails. Either way it doesn't hang.
  const [ended] = await Promise.allSettled([reading]);
  if (ended.status === "rejected") expect(String(ended.reason)).toMatch(/exited|closing/);
  // Its turn may have come already, when the first was answered just before the close.
  await expect(queued).rejects.toThrow(/exited|closing/);
  await expect(thread.priority()).rejects.toThrow("closing");
  expect(context).toHaveBeenCalledTimes(1);
});

it("reads the board, cards and triage as in place, with the waits the thread itself observed", async () => {
  const { api, thread, setTime } = fixture();
  const plan = api.addPlan("a", { title: "Release", outcome: "Release ships" });
  api.addTask("a", { planId: plan.id, title: "Choose the build", acceptance: ["Chosen"], owner: "operator", instructions: ["Open the builds page"] });
  api.setPlanStatus("a", plan.id, "approved");
  // The board write that came due is the app's.
  const refresh = vi.spyOn(api, "refreshDue");
  expect((await thread.board()).steps.some(({ title }) => title === "Choose the build")).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  // Two observations half a minute apart confirm a wait; that memory is never saved, so the thread must hand it over.
  await thread.observeWaits();
  setTime("2026-12-19T12:00:30.000Z");
  await thread.observeWaits();
  const cards = api.cardsWithWaitTiming({ open: true });
  expect(cards[0].wait).toMatchObject({ eligibleMs: 30_000, assistanceTimingReady: true });
  expect(await thread.cards({ open: true })).toEqual(cards);
  const board = api.board();
  expect(board.steps.find(({ title }) => title === "Choose the build")?.wait).toEqual({ elapsedMs: 30_000, eligibleMs: 30_000 });
  expect(await thread.board()).toEqual(board);
  expect(api.boardSteps().map(({ code }) => code)).toEqual(board.steps.map(({ code }) => code));
  expect(await thread.triage()).toEqual(api.triage(undefined, false));
  // Asked right behind an observation, cards and board already go by it.
  setTime("2026-12-19T12:01:00.000Z");
  const [, behind, boardBehind] = await Promise.all([thread.observeWaits(), thread.cards({ open: true }), thread.board()]);
  expect(behind[0].wait).toMatchObject({ eligibleMs: 60_000, assistanceTimingReady: true });
  expect(behind).toEqual(api.cardsWithWaitTiming({ open: true }));
  expect(boardBehind).toEqual(api.board());
});

it("forgets what it observed when an observation fails, as the app does", async () => {
  const { api, dir, thread, setTime } = fixture();
  await thread.observeWaits();
  setTime("2026-12-19T12:00:30.000Z");
  await thread.observeWaits();
  writeFileSync(join(dir, "request-waits.json"), "[]");
  await expect(thread.observeWaits()).rejects.toThrow("Invalid request wait history");
  expect(api.readContext().waits).toBeNull();
});

it("still answers, in place, when its thread can't run, and stops trying after three", async () => {
  const { api } = fixture();
  const log = vi.fn();
  const start = vi.fn(() => new Worker("process.exit(3)", { eval: true }));
  const thread = createReadThread({ api, launch: false, log, start })!;
  cleanups.push(thread.stop);
  const expected = calculatePriority(api, false);
  // A lost observation is left to the next one, never repeated in place over a lock the thread may have left.
  await expect(thread.observeWaits()).rejects.toThrow("exited");
  for (let i = 0; i < 5; i++) expect(await thread.priority()).toEqual(expected);
  expect(start).toHaveBeenCalledTimes(3);
  expect(log.mock.calls.at(-1)?.[0]).toContain("reads in place");
});

it("never runs two at once when a read follows straight on the one before", async () => {
  let active = 0;
  let most = 0;
  const read = shareNext(async () => {
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
  });
  await Promise.all([read().then(() => read()), read()]);
  expect(most).toBe(1);
});

it("shares one following calculation between requests that arrive while one runs", async () => {
  const finish: ((value: number | Error) => void)[] = [];
  const read = shareNext(() => new Promise<number>((resolve, reject) => {
    finish.push((value) => { if (value instanceof Error) reject(value); else resolve(value); });
  }));
  const first = read();
  const later = [read(), read(), read()];
  expect(finish).toHaveLength(1);
  finish[0](new Error("damaged"));
  await expect(first).rejects.toThrow("damaged");
  await vi.waitFor(() => expect(finish).toHaveLength(2));
  const after = read();
  finish[1](2);
  expect(await Promise.all(later)).toEqual([2, 2, 2]);
  await vi.waitFor(() => expect(finish).toHaveLength(3));
  finish[2](3);
  expect(await after).toBe(3);
});

it("reads the portfolio and its weather as in place, Agent Ask cards counted, and leaves both to the app when it can't run", async () => {
  const { api, dir, card, log } = fixture();
  const asks = [{ ...card, id: "agentask:one", project: "a" }, { ...card, id: "agentask:two", project: "b" }];
  const thread = createReadThread({ api, launch: false, sessions: true, asks: () => asks, log })!;
  cleanups.push(thread.stop);
  const shown = withAskCards(api, { cards: () => asks, matching: (query) => query?.open === false ? [] : asks.filter((ask) => !query?.project || ask.project === query.project) });
  const inPlace = createLoopSource(shown, { conversationsDir: dir, sessions: true });
  const expected = await inPlace.portfolio();
  expect(await thread.portfolio()).toEqual(expected);
  expect(expected.projects.map(({ openCards }) => openCards)).toEqual([1, 2]);
  const { at: _now, ...weather } = (await thread.weather())!;
  expect(weather).toEqual((({ at: _at, ...rest }) => rest)(await inPlace.weather()));
  expect(weather.line).toBe("3 cards wait for you.");

  writeFileSync(join(dir, "projects", "b.json"), "{ damaged");
  const damaged = await thread.portfolio();
  expect(damaged).toEqual(await inPlace.portfolio());
  expect(damaged!.projects[1]).toMatchObject({ slug: "b", health: "unknown", openCards: 2 });
  // As in place, the weather can't leave out a Project it can't read.
  const failure = await inPlace.weather().catch((error: Error) => error.message);
  await expect(thread.weather()).rejects.toThrow(failure);

  const gone = createReadThread({ api, launch: false, log, start: () => new Worker("process.exit(3)", { eval: true }) })!;
  cleanups.push(gone.stop);
  expect(await gone.portfolio()).toBeNull();
  const source = createLoopSource(shown, { conversationsDir: dir, sessions: true, reads: { ...gone, board: gone.board, cards: gone.cards } });
  expect(await source.portfolio()).toEqual(await inPlace.portfolio());
});

it("leads the brief with the home screen's own order, without calculating it on the app's thread", async () => {
  const { api, dir, thread } = fixture();
  const at = new Date("2026-12-19T12:00:00.000Z");
  const options = { conversationsDir: join(dir, "conversations"), now: () => at };
  const expected = await createLoopSource(api, options).brief!({ timeZone: "UTC" });
  const snapshot = vi.spyOn(api, "workSnapshot");
  const source = createLoopSource(api, { ...options, reads: thread });
  expect(await source.brief!({ timeZone: "UTC" })).toEqual(expected);
  expect(snapshot).not.toHaveBeenCalled();
});
