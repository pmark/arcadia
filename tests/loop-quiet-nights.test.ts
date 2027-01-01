import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { raiseCard } from "../src/loop/cards.js";
import { escalate, holdEscalation, type FlowLedger, type FlowPr } from "../src/loop/prFlow.js";
import { quietNow } from "../src/loop/quietNights.js";
import type { DecisionCard } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-quiet-"));
  temporary.push(dir);
  return dir;
}

/** A time on this computer's own clock, whatever its zone. */
const at = (hour: number, minute = 0, day = 26) => new Date(2026, 11, day, hour, minute);

describe("quiet nights", () => {
  it("runs from 10 PM to 7 AM on this computer's clock, unless switched off", () => {
    expect([at(21, 59), at(22), at(0), at(6, 59), at(7), at(12)].map((now) => quietNow({}, now))).toEqual([false, true, true, true, false, false]);
    expect(quietNow({ quietNights: false }, at(2))).toBe(false);
  });

  it("is on until the operator turns it off in Settings", () => {
    const api = new LoopApi(tempDir(), {});
    expect(api.portfolioSettings().quietNights).toBe(true);
    expect(api.updatePortfolioSettings({ quietNights: false }).quietNights).toBe(false);
    expect(quietNow(api.store.readConfig(), at(2))).toBe(false);
    expect(api.updatePortfolioSettings({ digestEveryMinutes: 15 }).quietNights).toBe(false);
  });

  it("holds cards overnight, still pings for a broken setup, and sends the rest as one digest in the morning", async () => {
    let now = at(2);
    const api = new LoopApi(tempDir(), {}, () => now);
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: {} });
    api.updatePortfolioSettings({ pings: { questions: true, done: true } });
    const raise = (key: string, kind: DecisionCard["kind"]) => api.store.updateCards((file) => raiseCard(file, {
      project: "ppn", taskId: null, kind, questionKey: key, title: key, body: "", recommended: null,
      options: kind === "done" ? [] : [{ id: "a", label: "A", consequence: "a" }, { id: "b", label: "B", consequence: "b" }]
    }, now)).card;
    const sent: string[][] = [];
    const deps = {
      launcher: { start: async () => { throw new Error("not used"); }, poll: async () => null } as never,
      provider: "claude",
      notify: (_batch: unknown, cards: DecisionCard[]) => void sent.push(cards.map((card) => card.questionKey).sort()),
      quietNow: (time: Date) => quietNow(api.store.readConfig(), time)
    };
    raise("finished", "done");
    raise("question", "needs-you");
    const settled = raise("settled", "needs-you");
    await api.pollWorkers(deps);
    expect(sent).toEqual([]);

    raise("setup", "fix-it");
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    expect(sent).toEqual([["setup"]]);

    // Answered before morning: nobody needs to hear of it.
    api.answerCard(settled.id, { optionId: "a" });
    now = at(7, 1);
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    expect(sent).toEqual([["setup"], ["finished", "question"]]);
  });

  it("holds the merge ladder overnight and pings once in the morning, even for a pull request that joined at night", () => {
    const pr = (number: number, waitingMinutes: number) => ({ repo: "acme/shop", number, owner: "operator", stage: "ready", waitingMinutes, url: "https://github.com/acme/shop/pull/1" }) as FlowPr;
    const ledger: FlowLedger = { prs: {}, escalation: { rung: 4, at: at(21).toISOString(), keys: ["acme/shop#1"] }, sweptAt: null };
    // #1 merged overnight, #2 became ready at 1 AM.
    holdEscalation(ledger, [pr(2, 60)]);
    expect(ledger.escalation).toMatchObject({ rung: 2, keys: ["acme/shop#1"] });
    holdEscalation(ledger, [pr(2, 300)]);
    expect(ledger.escalation.rung).toBe(2);
    expect(escalate(ledger, [pr(2, 361)], at(7, 1))).toMatchObject({ rung: 3 });
    expect(escalate(ledger, [pr(2, 371)], at(7, 11))).toBeNull();

    // Everything merged before morning: nothing to say.
    holdEscalation(ledger, []);
    expect(ledger.escalation).toEqual({ rung: 0, at: null, keys: [] });
    expect(escalate(ledger, [], at(7, 1))).toBeNull();
  });
});
