import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { checkReturn, parkWhy, type SideTarget } from "../src/loop/sideWork.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-side-work-"));
  dirs.push(dir);
  let now = new Date(2026, 11, 29, 14);
  const restart = () => new LoopApi(dir, {}, () => now);
  const api = restart();
  api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir });
  api.importBoard({ title: "Focus", projects: [{ slug: "studio", title: "Studio" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "ST-1", project: "studio", kind: "you", title: "Approve the store listing" },
    { code: "NT-1", project: "trek", kind: "you", title: "Sketch the comet level" },
  ] });
  const { period: focus } = api.beginFocus({ kind: "step", id: "ST-1", project: "studio", minutes: 90, title: "" });
  return { api, restart, focus, since: focus.since, later: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); } };
}

const step = (api: LoopApi, code: string) => api.board().steps.find((entry) => entry.code === code)!;
const comet: SideTarget = { kind: "step", code: "NT-1", project: "trek" };
const focusEnds = { kind: "focus-ends" } as const;
const record = { focus: { kind: "step", id: "ST-1", project: "studio" }, at: "2026-12-29T22:10:00.000Z", record: { nextAction: { text: "Press approve on the listing", basis: "fact", source: "the step" } }, seen: [] };

describe("side work without losing the commitment (F04)", () => {
  it("keeps an idea word for word with the event that brings it back, and leaves the focus as it was", () => {
    const { api, restart, focus, since } = setup();
    api.drafts.setConsent("studio", "operator", "on", "test");
    const words = "What if the listing had a  short video?";
    const view = api.changeSideWork({ keep: { focus, target: { kind: "idea", project: "studio", text: words }, returns: focusEnds } });
    expect(view.waiting).toHaveLength(1);
    expect(view.waiting[0]).toMatchObject({ role: "kept", work: { kind: "idea", project: "studio", title: words }, beside: "Approve the store listing" });
    expect(restart().drafts.context("studio").design.items.find((item) => item.kind === "idea")?.text).toBe(words);
    expect(restart().protectedFocus()?.period).toMatchObject({ kind: "step", id: "ST-1", since });

    restart().endFocus(since);
    const back = restart().sideWork();
    expect(back.waiting).toHaveLength(0);
    expect(back.back.map((entry) => entry.work.title)).toEqual([words]);
    restart().changeSideWork({ dismiss: back.back[0].id });
    expect(restart().sideWork().back).toHaveLength(0);
  });

  it("refuses to keep an idea without capture consent, and keeps nothing", () => {
    const { api, focus } = setup();
    expect(() => api.changeSideWork({ keep: { focus, target: { kind: "idea", project: "studio", text: "A trailer" }, returns: focusEnds } })).toThrow(/Nothing was kept/);
    expect(api.sideWork().waiting).toHaveLength(0);
  });

  it("keeps a step for a time: it goes on the back burner and comes back at the first break after that time", () => {
    const { api, restart, focus, since, later } = setup();
    const at = new Date(new Date(2026, 11, 29, 14).getTime() + 30 * 60_000).toISOString();
    api.changeSideWork({ keep: { focus, target: comet, returns: { kind: "at", at } } });
    expect(step(restart(), "NT-1").parked).toMatchObject({ wake: { kind: "date", on: at }, why: "Kept for later during the focus on “Approve the store listing”. Comes back at the time you chose." });
    later(45);
    // The time came during the protected focus: it waits for its end.
    expect(restart().sideWork().back).toHaveLength(0);
    restart().endFocus(since);
    expect(restart().sideWork().back.map((entry) => entry.work.id)).toEqual(["NT-1"]);
  });

  it("switches now: the protection moves, and the displaced step keeps its working record and says when it returns", () => {
    const { api, restart, focus, since } = setup();
    api.changeSideWork({ keep: { focus, target: comet, returns: focusEnds } });
    expect(step(restart(), "NT-1").parked).toBeDefined();
    const view = api.changeSideWork({ switch: { focus, target: comet, returns: focusEnds, record } });
    expect(restart().protectedFocus()?.period).toMatchObject({ kind: "step", id: "NT-1", project: "trek", title: "Sketch the comet level", since });
    expect(step(restart(), "NT-1").parked).toBeUndefined();
    expect(view.waiting).toHaveLength(1);
    expect(view.waiting[0]).toMatchObject({ role: "displaced", work: { kind: "step", id: "ST-1", project: "studio" }, beside: "Sketch the comet level", returns: { kind: "focus-ends" }, record });
    expect(step(restart(), "ST-1").parked).toMatchObject({ wake: { kind: "someday" }, why: "Set aside for “Sketch the comet level” by your choice. Comes back when that focus ends." });

    restart().endFocus(since);
    const back = restart().sideWork().back;
    expect(back.map((entry) => entry.work.id)).toEqual(["ST-1"]);
    expect(back[0].record).toEqual(record);
    expect(step(restart(), "ST-1").parked).toBeUndefined();
    expect(step(restart(), "ST-1").cameBack?.why).toBe("Back as you asked: the focus ended.");

    // Picking it up protects it again and puts the entry away.
    restart().beginFocus({ kind: "step", id: "ST-1", project: "studio", minutes: 60, title: "" });
    expect(restart().sideWork()).toEqual({ waiting: [], back: [] });
  });

  it("switches to an idea for a time: the focus ends with its recap and the displaced step waits on the back burner", () => {
    const { api, restart, focus, later } = setup();
    api.drafts.setConsent("trek", "operator", "on", "test");
    const target = { kind: "idea" as const, project: "trek", text: "Comets that leave a trail of numbers" };
    expect(() => api.changeSideWork({ switch: { focus, target, returns: focusEnds } })).toThrow(/choose a time/);
    const at = new Date(new Date(2026, 11, 29, 14).getTime() + 2 * 3_600_000).toISOString();
    const result = api.changeSideWork({ switch: { focus, target, returns: { kind: "at", at }, record } });
    expect(result.recap).toBeDefined();
    expect(restart().protectedFocus()).toBeNull();
    expect(result.waiting[0]).toMatchObject({ role: "displaced", work: { id: "ST-1" }, beside: target.text, returns: { kind: "at", at } });
    expect(step(restart(), "ST-1").parked?.wake).toEqual({ kind: "date", on: at });
    expect(restart().drafts.context("trek").design.items.map((item) => item.text)).toContain(target.text);
    later(121);
    expect(restart().sideWork().back.map((entry) => entry.work.id)).toEqual(["ST-1"]);
    // The back burner brings the step back at its time too.
    expect(step(restart(), "ST-1").parked).toBeUndefined();
  });

  it("refuses a focus that ended or changed, a passed time and the protected step itself", () => {
    const { api, focus } = setup();
    expect(() => api.changeSideWork({ keep: { focus: { ...focus, since: "2026-01-01T00:00:00.000Z" }, target: comet, returns: focusEnds } })).toThrow(/ended or changed/);
    expect(() => api.changeSideWork({ keep: { focus, target: comet, returns: { kind: "at", at: "2026-01-01T00:00:00.000Z" } } })).toThrow(/passed/);
    expect(() => api.changeSideWork({ switch: { focus, target: { kind: "step", code: "ST-1", project: "studio" }, returns: focusEnds } })).toThrow(/already the protected step/);
    expect(api.sideWork().waiting).toHaveLength(0);
  });

  it.each<SideTarget>([comet, { kind: "idea", project: "studio", text: "A trailer" }])("makes no partial write when the focus changes before keeping $kind", (target) => {
    const { api, restart, focus } = setup();
    api.drafts.setConsent("studio", "operator", "on", "test");
    const update = api.store.updateCards.bind(api.store);
    vi.spyOn(api.store, "updateCards").mockImplementationOnce((mutate) => {
      restart().store.updateCards((file) => { Object.assign(file.focus!, { id: "NT-1", project: "trek" }); });
      return update(mutate);
    });
    expect(() => api.changeSideWork({ keep: { focus, target, returns: focusEnds } })).toThrow(/ended or changed/);
    expect(restart().sideWork()).toEqual({ waiting: [], back: [] });
    expect(step(restart(), "NT-1").parked).toBeUndefined();
    expect(restart().drafts.context("studio").design.items).toEqual([]);
  });

  it("dismisses the return and releases its own park while preserving a later park", () => {
    const { api, restart, focus, later } = setup();
    const keep = () => api.changeSideWork({ keep: { focus, target: comet, returns: focusEnds } }).waiting[0];
    const entry = keep();
    expect(step(api, "NT-1").parked).toBeDefined();
    api.changeSideWork({ dismiss: entry.id });
    expect(step(restart(), "NT-1").parked).toBeUndefined();
    expect(restart().sideWork().waiting).toEqual([]);

    const keptAgain = keep();
    api.markBoardStep("NT-1", { park: null });
    later(1);
    api.markBoardStep("NT-1", { park: { wake: { kind: "someday" }, why: "After the release" } });
    api.changeSideWork({ dismiss: keptAgain.id });
    expect(step(restart(), "NT-1").parked?.why).toBe("After the release");
    expect(restart().sideWork().waiting).toEqual([]);
  });

  it("names no motive in what it records", () => {
    expect(() => checkReturn({ kind: "someday" }, new Date())).toThrow(/when this focus ends, or a time/);
    for (const role of ["kept", "displaced"] as const) {
      const why = parkWhy({ role, beside: "X", returns: { kind: "focus-ends" } });
      expect(why).not.toMatch(/distract|instead of|should|why/i);
    }
  });
});
