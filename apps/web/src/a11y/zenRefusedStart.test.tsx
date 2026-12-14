/**
 * Zen's "Start it?" when the host refuses to approve the plan (PR #3538's
 * review blocker): the answered card leaves the open list at once, so the
 * refusal must stay on screen until the operator has heard it. Zen never
 * says "Started" for a plan that stays a draft.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SourceProvider } from "../client/data.tsx";
import { sendNow } from "../client/answerSoon.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { DecisionCard, OperatorSource } from "../contract/operator.ts";
import { Zen } from "../views/Zen.tsx";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

/** A fixture host whose only open ask is one "Start it?" card that the host refuses to carry out. */
async function refusingHost(): Promise<{ source: OperatorSource; ask: DecisionCard }> {
  const raw = createFixtureSource({ latencyMs: 0 });
  const slug = (await raw.portfolio()).projects[0].slug;
  const ask: DecisionCard = {
    id: "card-start-refused",
    project: slug,
    taskId: null,
    kind: "needs-you",
    questionKey: "momentum:asked:plan-save",
    title: 'Start "Save your progress"?',
    body: "1 step. The first: Save the player's level.",
    links: [],
    options: [
      { id: "start-all", label: "Start it", consequence: '"Save your progress" is approved and its first step starts on the next tick.' },
      { id: "later", label: "Not now", consequence: "Nothing starts. The plan waits as a draft in Plans." }
    ],
    recommended: "start-all",
    createdAt: "2026-12-14T03:00:00Z",
    batchId: null,
    answer: null
  };
  const source = new Proxy(raw, {
    get(target, key, receiver) {
      if (key === "cards") return async (o?: { open?: boolean }) => (o?.open ? (ask.answer ? [] : [ask]) : [ask]);
      if (key === "answerCard")
        return async (id: string, input: { optionId?: string | null }) => {
          if (id !== ask.id) throw new Error(`unexpected card ${id}`);
          // As src/loop/api.ts answerCard does when applyMomentumAnswer refuses the plan.
          ask.answer = {
            optionId: input.optionId ?? null,
            note: null,
            answeredAt: "2026-12-14T03:00:05Z",
            by: "operator",
            refused: ['Task "Save the player\'s level" has no acceptance criteria; every task needs at least one before approval.']
          };
          return { ...ask };
        };
      return Reflect.get(target, key, receiver) as unknown;
    }
  });
  return { source, ask };
}

const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label));
const said = () => document.querySelector("h1 [role=status]")?.textContent ?? document.querySelector("h1")?.textContent ?? "";

describe("Zen, a Start the host refused", () => {
  it("says the plan stays a draft, and holds that until OK, after the card has left the open list", async () => {
    const { source, ask } = await refusingHost();
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => {
      root!.render(
        <SourceProvider source={source} pollMs={0}>
          <Zen />
        </SourceProvider>
      );
    });
    await settle();
    act(() => button("Show me")!.click());
    await settle();
    expect(said()).toContain("Start");
    act(() => button("Start it")!.click());
    await settle();
    // While Undo waits nothing is approved yet, so nothing says "Started".
    expect(said()).toBe("Starting it.");
    await act(async () => {
      await sendNow(ask.id);
    });
    await settle();
    // The card is answered and gone from the open list; the refusal is still what Zen says.
    expect(ask.answer).not.toBeNull();
    expect(said()).toBe("It didn't start: Arcadia couldn't approve the plan. It waits as a draft in Plans.");
    expect(document.body.textContent).not.toContain("Started");
    await settle();
    expect(said()).toContain("It didn't start");
    act(() => button("OK")!.click());
    await settle();
    expect(said()).toContain("All calm.");
  });
});
