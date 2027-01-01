import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { raiseCard } from "../src/loop/cards.js";
import { quietNow } from "../src/loop/quietNights.js";
import { notifyProductOutages, type TickDeps } from "../src/loop/tick.js";
import type { DecisionCard } from "../src/loop/types.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const at = (hour: number, min = 0, day = 28) => new Date(2030, 11, day, hour, min);

function evening() {
  let now = at(18);
  const dir = mkdtempSync(join(tmpdir(), "arcadia-off-duty-"));
  dirs.push(dir);
  const reopen = () => new LoopApi(dir, {}, () => now);
  const api = reopen();
  api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: dir, settings: {} });
  api.updatePortfolioSettings({ pings: { questions: true, done: true } });
  const notify = vi.fn<NonNullable<TickDeps["notify"]>>(() => true);
  const deps = {
    store: api.store, provider: "claude", launcher: { start: async () => { throw new Error("must not start"); }, poll: async () => null },
    notify, quietNow: (time: Date) => quietNow(api.store.readConfig(), time)
  };
  function raise(title: string, kind: DecisionCard["kind"]) {
    return api.store.updateCards((file) => raiseCard(file, {
      project: "arcadia", taskId: null, kind, questionKey: title, title, body: title, recommended: null,
      options: kind === "needs-you" ? [{ id: "yes", label: "Yes", consequence: "Proceed" }, { id: "no", label: "No", consequence: "Wait" }] : []
    }, now)).card;
  }
  return { api, reopen, notify, raise, deps, advance: (time: Date) => { now = time; } };
}

it("keeps a quiet evening across restarts and opens one catch-up from the journal", async () => {
  const { api, reopen, notify, raise, deps, advance } = evening();
  raise("Renew the App Store agreement", "needs-you");
  expect(api.offDuty().needsYou.map(({ title }) => title)).toEqual(["Renew the App Store agreement"]);
  const returnAt = at(8, 0, 29).toISOString();
  const started = api.changeOffDuty({ returnAt, exceptions: [] });
  expect(started.period).toMatchObject({ returnAt, exceptions: [] });
  expect(reopen().changeOffDuty({ returnAt, exceptions: ["fix-it"] }).period).toEqual(started.period);
  expect(reopen().changeOffDuty({ seen: started.period!.since }).period).toEqual(started.period);
  expect(api.holdFocusNotices([{ id: "pr:1", title: "PR ready", project: "arcadia" }])).toBe(true);
  api.importBoard({ title: "Focus Board", projects: [{ slug: "arcadia", title: "Arcadia" }], steps: [
    { code: "A-1", project: "arcadia", kind: "you", title: "Pick icons" }
  ] });
  api.markBoardStep("A-1", { park: { wake: { kind: "date", on: at(18, 5).toISOString() } } });
  const returnPing = vi.fn();
  const watch = { ...deps, returnPing };
  await api.pollWorkers(watch);
  advance(at(18, 10));
  raise("Finished the login check", "done");
  const expired = raise("Approve deploy", "needs-you");
  api.store.updateCards((file) => {
    file.cards.find(({ id }) => id === expired.id)!.answer = {
      by: "arcadia", optionId: null, note: "Nobody answered in time.", expired: true, answeredAt: at(18, 25).toISOString()
    };
  });
  await api.pollWorkers(watch);
  advance(at(22, 15));
  raise("Broken setup", "fix-it");
  await api.pollWorkers(watch);
  advance(at(7, 59, 29));
  await reopen().pollWorkers(watch);
  expect(notify).not.toHaveBeenCalled();
  expect(returnPing).not.toHaveBeenCalled();

  advance(at(8, 0, 29));
  const restored = reopen();
  const returned = restored.offDuty();
  expect(returned.catchUp).toMatchObject({
    finished: [{ title: "Finished the login check" }], expired: [{ title: "Approve deploy" }], exceptions: [],
    gaps: [expect.objectContaining({ from: at(18, 10).toISOString(), to: at(22, 15).toISOString() }), expect.any(Object)]
  });
  expect(returned.needsYou.map(({ title }) => title)).toEqual(["Renew the App Store agreement", "Broken setup"]);
  expect(api.holdFocusNotices([])).toBe(false);
  await restored.pollWorkers(watch);
  expect(notify.mock.calls.map(([, cards]) => cards.map(({ title }) => title))).toEqual([[
    "Finished the login check", "Broken setup"
  ]]);
  expect(returnPing).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ ref: expect.objectContaining({ step: "A-1" }) })]);
  expect(reopen().offDuty().catchUp).toEqual(returned.catchUp);
  expect(restored.changeOffDuty({ seen: "stale" }).catchUp).not.toBeNull();
  expect(restored.changeOffDuty({ seen: started.period!.since }).catchUp).toBeNull();
  expect(reopen().offDuty().period).toBeNull();
});

it.each(["catch-up first", "digest first"])("shares delivery across a restart with %s", async (first) => {
  const { api, reopen, notify, raise, deps, advance } = evening();
  const question = raise("Renew the App Store agreement", "needs-you");
  if (first === "digest first") await api.pollWorkers(deps);
  const { period } = api.changeOffDuty({ returnAt: at(20).toISOString(), exceptions: [] });
  advance(at(19));
  const waiting = raise("Choose the beta date", "needs-you");
  advance(at(20));
  if (first === "digest first") await reopen().pollWorkers(deps);

  const change = { offer: "returned" as const, key: `returned:${period!.since}` };
  const view = reopen().changeDecisionBreak(change);
  expect(view.decisions.map(({ cardId }) => cardId)).toEqual(first === "digest first" ? [waiting.id] : [question.id, waiting.id]);
  expect(view.stillOpen.map(({ cardId }) => cardId)).toEqual(first === "digest first" ? [question.id] : []);
  expect(reopen().changeDecisionBreak(change)).toEqual(view);
  expect(reopen().changeOffDuty({ seen: period!.since }).catchUp).toBeNull();

  advance(at(20, 1));
  const newQuestion = raise("Choose tomorrow's review time", "needs-you");
  await reopen().pollWorkers(deps);
  expect(notify.mock.calls.flatMap(([, cards]) => cards.map(({ id }) => id))).toEqual(first === "digest first" ? [question.id, newQuestion.id] : [newQuestion.id]);
  expect(reopen().offDuty().catchUp).toBeNull();
});

it("keeps urgent and new decisions on the digest path while catch-up waits", async () => {
  const { api, reopen, notify, raise, deps, advance } = evening();
  api.changeOffDuty({ returnAt: at(20).toISOString(), exceptions: [] });
  const waiting = raise("Choose the beta date", "needs-you");
  const outage = raise("Store checkout is down", "product-outage");
  advance(at(20, 1));
  const fresh = raise("Choose a new review time", "needs-you");
  await reopen().pollWorkers(deps);
  expect(notify.mock.calls.flatMap(([, cards]) => cards.map(({ id }) => id))).toEqual([outage.id, fresh.id]);
  expect(reopen().listCards().find(({ id }) => id === waiting.id)?.batchId).toBeNull();
  expect(reopen().offDuty().catchUp).not.toBeNull();
});

it("allows only the agreed exception and keeps the 10 PM to 7 AM outage hold", async () => {
  const { api, notify, raise, deps, advance } = evening();
  api.changeOffDuty({ returnAt: at(8, 0, 29).toISOString(), exceptions: ["product-outage"] });
  raise("Broken setup", "fix-it");
  raise("Ordinary decision", "needs-you");
  raise("Confirmed outage before quiet hours", "product-outage");
  await notifyProductOutages(deps, at(18));
  await api.pollWorkers(deps);
  expect(notify.mock.calls.map(([, cards]) => cards.map(({ title }) => title))).toEqual([["Confirmed outage before quiet hours"]]);

  advance(at(22));
  raise("Confirmed outage during quiet hours", "product-outage");
  await notifyProductOutages(deps, at(22));
  await api.pollWorkers(deps);
  advance(at(6, 59, 29));
  await api.pollWorkers(deps);
  expect(notify).toHaveBeenCalledTimes(1);

  advance(at(7, 0, 29));
  notify.mockReturnValueOnce(false);
  await api.pollWorkers(deps);
  expect(notify).toHaveBeenCalledTimes(2);
  advance(at(8, 0, 29));
  expect(api.offDuty().catchUp?.exceptions).toMatchObject([
    { title: "Confirmed outage before quiet hours", detail: "Accepted by a notification channel." },
    { title: "Confirmed outage during quiet hours", detail: "Arcadia could not confirm that a channel accepted the ping." }
  ]);
});

it("pings an allowed outage while a reserved creative block covers the time off duty", async () => {
  const { api, notify, raise, deps, advance } = evening();
  const { period: focus } = api.beginFocus({ kind: "creative", project: "arcadia", title: "Compose", startsAt: at(18, 30).toISOString(), minutes: 120 });
  advance(at(18, 30));
  const held = raise("Outage held for the block", "product-outage");
  api.changeFocusInterruption({ since: focus.since, id: focus.id, cardId: held.id, reason: null });
  api.changeOffDuty({ returnAt: at(21).toISOString(), exceptions: ["product-outage"] });
  raise("Ordinary decision", "needs-you");
  raise("Outage seen by the product check", "product-outage");
  await notifyProductOutages(deps, at(18, 30));
  raise("Outage seen by the worker watch", "product-outage");
  await api.pollWorkers(deps);
  await api.pollWorkers(deps);
  const pinged = () => notify.mock.calls.map(([, cards]) => cards.map(({ title }) => title));
  expect(pinged()).toEqual([["Outage seen by the product check"], ["Outage seen by the worker watch"]]);

  api.endFocus(focus.since, focus.id);
  await api.pollWorkers(deps);
  expect(pinged().at(-1)).toEqual(["Outage held for the block"]);
});

it("allows an explicitly chosen setup exception during quiet hours", async () => {
  const { api, notify, raise, deps, advance } = evening();
  api.changeOffDuty({ returnAt: at(8, 0, 29).toISOString(), exceptions: ["fix-it"] });
  advance(at(23));
  const card = raise("Broken setup", "fix-it");
  await api.pollWorkers(deps);
  expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ offDutySince: at(18).toISOString() }), [expect.objectContaining({ id: card.id })]);
});

it("lets the operator move the return time to now without losing the catch-up", () => {
  const { api, advance, raise } = evening();
  const { period } = api.changeOffDuty({ returnAt: at(8, 0, 29).toISOString(), exceptions: [] });
  raise("Checked the release", "done");
  advance(at(20));
  expect(api.changeOffDuty({ returnNow: "stale" }).catchUp).toBeNull();
  expect(api.changeOffDuty({ returnNow: period!.since })).toMatchObject({
    period: { returnAt: at(20).toISOString() }, catchUp: { finished: [{ title: "Checked the release" }] }
  });
});

it("says whether an exception could reach the operator now, from the watch and the channels", async () => {
  const { api, deps, advance } = evening();
  expect(api.offDuty().coverage).toEqual({ watching: false, lastWatchAt: null, channel: false });
  await api.pollWorkers(deps);
  api.store.updateConfig((config) => ({ ...config, push: { ...config.push, ntfy: { ...config.push.ntfy, enabled: true, topic: "arcadia-test" } } }));
  expect(api.offDuty().coverage).toEqual({ watching: true, lastWatchAt: at(18).toISOString(), channel: true });
  // The only project's pings are off, so no exception of its could be sent.
  api.updateSettings("arcadia", { push: "quiet" });
  expect(api.offDuty().coverage?.channel).toBe(false);
  advance(at(17, 50));
  expect(api.offDuty().coverage?.watching).toBe(false);
  advance(at(18, 21));
  const started = api.changeOffDuty({ returnAt: at(8, 0, 29).toISOString(), exceptions: ["fix-it"] });
  expect(started.coverage).toEqual({ watching: false, lastWatchAt: at(18).toISOString(), channel: false });
  writeFileSync(join(api.store.stateDir, "config.json"), "{");
  expect(api.offDuty().coverage).toEqual({ watching: false, lastWatchAt: at(18).toISOString(), channel: null });
});
