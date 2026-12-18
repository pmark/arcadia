import { viewport } from "./dom.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SourceProvider, useBump } from "../client/data.tsx";
import type { DecisionCard } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { VoiceMenu } from "../views/VoiceMenu.tsx";

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  viewport.phone = false;
});

function Refresh() {
  const bump = useBump();
  return <button onClick={bump}>Refresh fixture</button>;
}

it.each([["Approve", "allow"], ["Reject", "deny"], ["Defer", "defer"]])(
  "keeps release evidence and %s on the same phone Menu card",
  async (label, optionId) => {
    viewport.phone = true;
    let card: DecisionCard = {
      id: "release", project: "number-trek", taskId: "release-task",
      title: "Deploy Number Trek web?", kind: "needs-you", questionKey: "host-deploy:release",
      body: "Deploy revision 0123 to production", links: [], recommended: "defer",
      createdAt: "2026-12-18T08:00:00Z", batchId: null, answer: null,
      options: [
        { id: "allow", label: "Approve", consequence: "Deploy and verify the map cue release." },
        { id: "deny", label: "Reject", consequence: "Close this release request." },
        { id: "defer", label: "Defer", consequence: "Set this release aside." }
      ],
      deployment: {
        attemptId: "release-attempt",
        changes: [{ title: "Map cues and glove hint", prs: ["https://github.com/pmark/math-game/pull/70"] }],
        checks: [{ title: "Release dry run", status: "passed" }, { title: "Hosted review", status: "pending" }],
        result: { state: "waiting", live: "unknown", verification: "unknown" }
      }
    };
    const source = createFixtureSource();
    source.cards = async () => [card];
    const answerCard = vi.fn<typeof source.answerCard>(async (id, input) => {
      expect(id).toBe(card.id);
      card = {
        ...card,
        answer: { optionId: input.optionId, by: "operator", note: null, answeredAt: card.createdAt },
        deployment: {
          ...card.deployment!,
          result: { state: input.optionId === "allow" ? "approved" : input.optionId === "deny" ? "rejected" : "deferred", live: "unknown", verification: "unknown" }
        }
      };
      return card;
    });
    source.answerCard = answerCard;
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<SourceProvider source={source}><VoiceMenu /><Refresh /></SourceProvider>));
    const panel = document.getElementById("deployment-release")!;
    const click = async (text: string, within: ParentNode = panel) => {
      const target = [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === text);
      expect(target, text).toBeDefined();
      await act(async () => target!.click());
    };
    expect(panel.textContent).toContain("Map cues and glove hint");
    const checkRows = [...panel.querySelectorAll(".deployment-check")];
    expect(checkRows.map((row) => row.querySelector(".deployment-check-name")?.textContent)).toEqual(["Release dry run", "Hosted review"]);
    expect(checkRows.map((row) => row.querySelector("[role=img]")?.getAttribute("aria-label"))).toEqual(["Passed", "Pending"]);
    expect(panel.querySelector(".deployment-live-link")).toBeNull();
    await click(label);
    if (optionId === "allow") {
      expect(answerCard).not.toHaveBeenCalled();
      expect(document.activeElement?.textContent).toBe("Confirm approval");
      await click("Confirm approval");
    }
    expect(answerCard).toHaveBeenCalledExactlyOnceWith("release", { optionId });
    expect(panel.textContent).toContain(optionId === "allow" ? "Approval recorded" : optionId === "deny" ? "Rejected" : "Deferred");
    if (optionId === "allow") {
      card = { ...card, deployment: { ...card.deployment!, result: { state: "finished", live: "yes", verification: "passed", source: "host", liveUrl: "https://number-trek.example/game", detail: "Production is running 0123." } } };
      await click("Refresh fixture", document);
      expect(document.getElementById("deployment-release")).toBe(panel);
      expect(panel.textContent).toContain("LiveYesVerificationPassed");
      expect(panel.textContent).toContain("Production is running 0123.");
      expect(panel.querySelector(".deployment-live-link")?.getAttribute("href")).toBe("https://number-trek.example/game");
    }
  }
);
