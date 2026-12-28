/**
 * What the one calm screen and the rover world both stand on: the same reads,
 * the same requests and the same "Not now", so the two can't disagree.
 */
import { useEffect, useState } from "react";
import { dropFailedAnswers, useFailedAnswers } from "../client/answerSoon.ts";
import { useBump, useOverHttp, useRead } from "../client/data.tsx";
import { useHomeReadRetry, useHomeReadsLive, useHostReachable } from "../client/network.ts";
import { usePrFlow } from "../client/prFlow.ts";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import { frontsOf, withStopped } from "./one.ts";

export function useOneFacts() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const priority = useWorkPriority();
  const { view: flow, read: flowAnswer, act } = usePrFlow();
  const overHttp = useOverHttp();
  const connected = useHostReachable();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useBump());
  const live = !overHttp || (fresh && portfolio.state === "ready" && cards.state === "ready" && priority.state === "ready");
  const ready = !!portfolio.data && !!cards.data && priority.state !== "reading";
  const { fronts: ranked, held } = ready ? frontsOf(cards.data!, priority.data ?? null, flow) : { fronts: [], held: [] };
  const fronts = ready ? withStopped(ranked, portfolio.data!, priority.data?.statuses ?? []) : ranked;
  // A record behind the order, or the finished changes, couldn't be read: not knowing is never drawn as calm.
  const unchecked = !!priority.data?.unread || flowAnswer === "failed";
  return { portfolio, cards, priority, flow, flowAnswer, act, overHttp, connected, live, ready, fronts, held, unchecked };
}

const LATER_KEY = "arcadia.one.later";

/** Kept for this page where the browser keeps nothing, so going between the rovers and a request forgets nothing. */
let unsaved: ReadonlySet<string> | null = null;

function loadLater(): ReadonlySet<string> {
  if (unsaved) return unsaved;
  try {
    const kept = JSON.parse(sessionStorage.getItem(LATER_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

function saveLater(keys: ReadonlySet<string>): void {
  try {
    sessionStorage.setItem(LATER_KEY, JSON.stringify([...keys]));
    unsaved = null;
  } catch {
    unsaved = keys;
  }
}

/** What the operator put off with "Not now", kept for this visit. `done` is a request just finished here, no longer in front. */
export function useLater({ live, ready, cards, fronts, flowAnswer }: ReturnType<typeof useOneFacts>, done: string | null = null): [ReadonlySet<string>, (next: ReadonlySet<string>) => void] {
  const [later, setLater] = useState<ReadonlySet<string>>(loadLater);
  const open = cards.data;
  // What is over is forgotten: a new bill or a new merge asks afresh, and a failed answer doesn't outlive its request.
  const keys = fronts.filter((item) => item.key !== done).map((item) => item.key).join("\n");
  const failedKeys = useFailedAnswers();
  const flowRead = flowAnswer === "ready";
  useEffect(() => {
    if (!live || !ready || !open) return;
    const now = new Set(keys.split("\n"));
    const cards = new Set(open.map((card) => card.id));
    if (failedKeys) dropFailedAnswers((key) => !now.has(key) && !cards.has(key));
    setLater((kept) => {
      // A request the host holds back for now is still open, so it stays put off.
      // Finished changes are read apart from the rest: until then, not seeing them says nothing.
      const next = new Set([...kept].filter((key) => now.has(key) || cards.has(key.replace(/^card:/, "")) || (key === "merge" && !flowRead)));
      if (next.size === kept.size) return kept;
      saveLater(next);
      return next;
    });
  }, [live, ready, open, keys, failedKeys, flowRead]);
  return [later, (next) => {
    setLater(next);
    saveLater(next);
  }];
}
