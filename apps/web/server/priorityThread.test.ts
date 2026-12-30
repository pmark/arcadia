import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { readBoard } from "../../../src/loop/board.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { calculatePriority } from "./priority.ts";
import { createPriorityThread, shareNext } from "./priorityThread.ts";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((clean) => clean()); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-priority-thread-"));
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
  const thread = createPriorityThread({ api, launch: false, log })!;
  cleanups.push(thread.stop);
  return { api, dir, card, thread, log, setTime: (iso: string) => { at = new Date(iso); } };
}

it("gives the same order as in place, follows changes, and never reads the records on the app's own thread", async () => {
  const { api, card, thread } = fixture();
  const expected = calculatePriority(api, false);
  const snapshot = vi.spyOn(api, "workSnapshot");
  const refresh = vi.spyOn(api, "refreshDue");
  const first = await thread.read();
  expect(first).toEqual(expected);
  expect(first!.ranked.map(({ target }) => target.id).sort()).toEqual([card.id, "READ"].sort());
  api.answerCard(card.id, { optionId: "yes" });
  api.setFocusChoice({ id: "step:a:READ", title: "Check the display" });
  const second = await thread.read();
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
  const unread = await thread.read();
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
  await expect(thread.read()).rejects.toThrow(inPlace);
  writeFileSync(cards, saved);
  expect((await thread.read())!.ranked.some(({ target }) => target.id === card.id)).toBe(true);
  // The whole folder unreadable is said too, not a failed read.
  const projects = join(dir, "projects");
  renameSync(projects, `${projects}-aside`);
  writeFileSync(projects, "not a folder");
  const none = await thread.read();
  expect(none).toEqual(calculatePriority(api, false));
  expect(none!.unread).toBe(true);
  expect(log).not.toHaveBeenCalled();
});

it("leaves the board write to the app when a parked step's day comes, and offers the step on that same read", async () => {
  const { api, dir, thread, setTime } = fixture();
  api.markBoardStep("READ", { park: { wake: { kind: "date", on: "2026-12-21" } } });
  expect((await thread.read())!.ranked.some(({ target }) => target.id === "READ")).toBe(false);
  const refresh = vi.spyOn(api, "refreshDue");
  setTime("2026-12-22T12:00:00.000Z");
  expect(api.refreshIsDue()).toBe(true);
  expect(readBoard(dir)!.steps.find(({ code }) => code === "READ")!.parked).toBeTruthy();
  expect((await thread.read())!.ranked.some(({ target }) => target.id === "READ")).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(api.refreshIsDue()).toBe(false);
  // Another write holding the board doesn't cost the read.
  api.markBoardStep("READ", { park: { wake: { kind: "date", on: "2026-12-24" } } });
  setTime("2026-12-25T12:00:00.000Z");
  refresh.mockImplementation(() => { throw new Error("board.json is locked"); });
  expect((await thread.read())!.ranked.some(({ target }) => target.id === "READ")).toBe(false);
});

it("answers a read still waiting when the app closes", async () => {
  const { thread } = fixture();
  await thread.read();
  const reading = thread.read();
  thread.stop();
  // An answer already on its way may still arrive; otherwise the read fails. Either way it doesn't hang.
  const [ended] = await Promise.allSettled([reading]);
  if (ended.status === "rejected") expect(String(ended.reason)).toContain("exited");
  await expect(thread.read()).rejects.toThrow("closing");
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
