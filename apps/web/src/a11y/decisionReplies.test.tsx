import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SourceProvider } from "../client/data.tsx";
import { undoAnswer } from "../client/answerSoon.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { ThreadCard } from "../components/ThreadCard.tsx";
import { fixtureCards } from "../fixtures/data.ts";
import { createFixtureSource } from "../fixtures/source.ts";

const card = fixtureCards().find((c) => c.id === "card-ppn-permit")!;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  undoAnswer(card.id);
  vi.useRealTimers();
  document.body.replaceChildren();
});

function button(surface: Element, label: string) {
  const match = Array.from(surface.querySelectorAll("button")).find((b) => b.textContent?.trim().startsWith(label));
  expect(match, label).toBeDefined();
  return match!;
}

describe("one Decision reply in Focus and the room", () => {
  it("shows the full outage request in Focus and the room without answer controls", () => {
    const source = createFixtureSource();
    const outage = {
      ...card, kind: "product-outage" as const, title: "Example website is having a problem",
      body: "Customers are affected. HTTP 503. First seen 2026-12-21 18:00 UTC. The last recorded change before the outage was version a2 replacing a1 at 2026-12-21 17:50 UTC. The cause is unknown. Investigate now. Any deploy or rollback requires your approval.",
      questionKey: "product-outage:example", options: [], plain: undefined
    };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root!.render(
      <SourceProvider source={source} pollMs={0}>
        <DecisionCardView card={outage} compact />
        <ThreadCard card={outage} asker="ellis" people={[]} />
      </SourceProvider>
    ));
    const surfaces = document.querySelectorAll("article.card-surface, article.thread-card");
    expect(surfaces).toHaveLength(2);
    for (const surface of surfaces) {
      expect(surface.textContent).toContain(outage.body);
      expect(surface.querySelector('[aria-label="Seen"], .options, .btn-answer')).toBeNull();
    }
  });

  it("requires a fresh choice when another permission card replaces the current card", () => {
    const source = createFixtureSource();
    const deliberate = { ...card, plain: { ...card.plain!, tier: "always-ask" as const } };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    const draw = (id: string) => {
      const current = { ...deliberate, id };
      act(() => root!.render(
        <SourceProvider source={source} pollMs={0}>
          <DecisionCardView card={current} />
          <ThreadCard card={current} asker="ellis" people={[]} />
        </SourceProvider>
      ));
    };
    draw(card.id);
    const options = document.querySelectorAll<HTMLButtonElement>('[role="radio"][data-recommended]');
    expect(options).toHaveLength(2);
    act(() => options.forEach((option) => option.click()));
    expect(document.querySelectorAll('[aria-checked="true"]')).toHaveLength(2);
    draw("fixture-next-permission");
    expect(document.querySelectorAll('[aria-checked="true"]')).toHaveLength(0);
    expect(document.querySelectorAll("button.btn-answer:disabled")).toHaveLength(2);
  });

  it("shows scope, cancels from the other surface, then announces expiry, failure and retry without audio", async () => {
    vi.useFakeTimers();
    const source = createFixtureSource();
    const answer = vi.spyOn(source, "answerCard").mockRejectedValueOnce(new Error("Fixture offline"));
    root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => {
      root!.render(
        <SourceProvider source={source} pollMs={0}>
          <DecisionCardView card={card} />
          <ThreadCard card={card} asker="ellis" people={[]} />
        </SourceProvider>
      );
    });
    const [focus, room] = Array.from(document.querySelectorAll("article"));
    for (const surface of [focus, room]) {
      expect(surface.textContent).toContain("five seconds");
      expect(surface.textContent).toContain("If you leave or reload this page, Arcadia tries to send it right away.");
      expect(surface.textContent).toContain("work it starts needs to be reversed separately");
      for (const option of card.options) expect(surface.textContent).toContain(option.consequence);
    }

    act(() => button(focus, "Allow once").click());
    for (const surface of [focus, room]) {
      expect(surface.querySelector('[role="status"]')?.textContent).toContain("Reply pending");
      expect(surface.querySelector('[aria-label="Undo, keep the question open"]')).not.toBeNull();
      expect(surface.querySelector(".options")).toBeNull();
    }
    act(() => button(room, "Undo").click());
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(answer).not.toHaveBeenCalled();
    for (const surface of [focus, room]) expect(surface.querySelector(".options")).not.toBeNull();

    act(() => button(room, "Allow for this run").click());
    await act(() => vi.advanceTimersByTimeAsync(4_999));
    expect(answer).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(answer).toHaveBeenCalledExactlyOnceWith(card.id, { optionId: "always" });
    for (const surface of [focus, room]) {
      expect(surface.querySelector('[role="status"]')?.textContent).toContain("Fixture offline");
    }

    await act(async () => {
      button(focus, "Try again").click();
      button(room, "Try again").click();
    });
    expect(answer).toHaveBeenCalledTimes(2);
    expect(answer).toHaveBeenLastCalledWith(card.id, { optionId: "always" });
  });
});
