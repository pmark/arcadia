/**
 * What the one calm screen and the rover world both stand on: the same reads,
 * the same requests and the same "Not now", so the two can't disagree.
 */
import { useEffect, useRef, useState } from "react";
import { dropFailedAnswers, useFailedAnswers } from "../client/answerSoon.ts";
import { useAskAgain, useOverHttp, useRead } from "../client/data.tsx";
import { useHomeReadRetry, useHomeReadsLive, useHostReachable } from "../client/network.ts";
import { usePrFlow } from "../client/prFlow.ts";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import { useSitesWaiting } from "../client/siteWaiting.ts";
import { frontsOf, needsOf, NEEDS_UNKNOWN, withSites, withStopped, type Needs } from "./one.ts";

/** The requests and what they were read from. It only reads; the home screens' retries are useOneFacts'. */
function useFronts() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const priority = useWorkPriority();
  const { view: flow, read: flowAnswer, act } = usePrFlow();
  const { sites, read: sitesAnswer } = useSitesWaiting();
  const ready = !!portfolio.data && !!cards.data && (priority.state !== "reading" || !!priority.data);
  const { fronts: ranked, held } = ready ? frontsOf(cards.data!, priority.data ?? null, flow) : { fronts: [], held: [] };
  const fronts = ready ? withSites(withStopped(ranked, portfolio.data!, priority.data?.statuses ?? []), sites) : ranked;
  // A record behind the order, or the finished changes, couldn't be read: not knowing is never drawn as calm.
  const unchecked = !!priority.data?.unread || flowAnswer === "failed" || sitesAnswer === "failed";
  /** Every read behind the count has been answered or has failed: until then, zero means nothing. */
  const known = ready && flowAnswer !== "reading" && sitesAnswer !== "reading";
  /** Something behind the count couldn't be read, so there may be more. */
  const unsure = unchecked || priority.state === "error" || cards.state === "error" || !!portfolio.data?.projects.some((project) => project.unavailable);
  return { portfolio, cards, priority, flow, flowAnswer, sitesAnswer, act, ready, known, unsure, fronts, held, unchecked };
}

export function useOneFacts() {
  const facts = useFronts();
  const { portfolio, cards, priority } = facts;
  const overHttp = useOverHttp();
  const connected = useHostReachable();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useAskAgain());
  const live = !overHttp || (fresh && portfolio.state === "ready" && cards.state === "ready" && priority.state === "ready");
  return { ...facts, overHttp, connected, live };
}

/** What needs the operator, for what only tells it: the header's number, the voice. */
export function useNeeds(): Needs {
  const { ready, known, unsure, fronts, held } = useFronts();
  const [later, setLater] = useState(() => loadLater().later);
  useEffect(() => {
    const again = () => setLater(loadLater().later);
    again();
    laterWatchers.add(again);
    return () => void laterWatchers.delete(again);
  }, []);
  return ready ? needsOf(fronts, later, known && !unsure, held) : NEEDS_UNKNOWN;
}

/** The one count. Null when it can't say: nothing read yet, or a zero it isn't sure of. */
export const useNeedCount = (): number | null => useNeeds().count;

const LATER_KEY = "arcadia.one.later";

/**
 * What was put off, and which of it the last full read didn't list. Kept on
 * the device (localStorage), so closing the app forgets nothing; a tab
 * without storage keeps it for this page.
 */
export interface LaterStore {
  later: ReadonlySet<string>;
  missed: ReadonlySet<string>;
}

let unsaved: LaterStore | null = null;
const laterWatchers = new Set<() => void>();

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : []);

/** An older build kept a plain list for the tab only (sessionStorage); it is read once, then kept on the device. */
export function loadLater(): LaterStore {
  if (unsaved) return unsaved;
  const parse = (storage: () => Storage): LaterStore | null => {
    try {
      const raw = storage().getItem(LATER_KEY);
      if (raw === null) return null;
      const kept = JSON.parse(raw) as unknown;
      if (Array.isArray(kept)) return { later: new Set(strings(kept)), missed: new Set() };
      const { later, missed } = (kept ?? {}) as { later?: unknown; missed?: unknown };
      return { later: new Set(strings(later)), missed: new Set(strings(missed)) };
    } catch {
      return null;
    }
  };
  const device = parse(() => localStorage);
  if (device) return device;
  const tab = parse(() => sessionStorage);
  if (tab) saveLater(tab);
  return tab ?? { later: new Set(), missed: new Set() };
}

function saveLater(store: LaterStore): void {
  unsaved = store;
  try {
    localStorage.setItem(LATER_KEY, JSON.stringify({ later: [...store.later], missed: [...store.missed].filter((key) => store.later.has(key)) }));
    sessionStorage.removeItem(LATER_KEY);
    unsaved = null;
  } catch {
    // Storage off: it lasts while this page is open.
  }
  for (const changed of laterWatchers) changed();
}

/** "Not now" said away from the home screen (views/Ask.tsx): the home screen and its count read the same list. */
export function putOff(key: string): void {
  const { later, missed } = loadLater();
  saveLater({ later: new Set([...later, key]), missed: new Set([...missed].filter((other) => other !== key)) });
}

/**
 * One full read's say on what was put off. A key it lists stays; a key it
 * misses for the first time stays too, marked; only a second read in a row
 * that misses it lets it go. So one read that comes back short brings
 * nothing back to the front, and what is really over is still forgotten.
 */
export function pruneLater(store: LaterStore, listed: (key: string) => boolean): LaterStore {
  const later = new Set<string>();
  const missed = new Set<string>();
  for (const key of store.later) {
    if (listed(key)) later.add(key);
    else if (!store.missed.has(key)) {
      later.add(key);
      missed.add(key);
    }
  }
  const same = later.size === store.later.size && missed.size === store.missed.size && [...missed].every((key) => store.missed.has(key));
  return same ? store : { later, missed };
}

/** What the operator put off with "Not now", kept on this device. `done` is a request just finished here, no longer in front. */
export function useLater({ live, ready, cards, priority, fronts, flowAnswer, sitesAnswer }: ReturnType<typeof useOneFacts>, done: string | null = null): [ReadonlySet<string>, (next: ReadonlySet<string>) => void] {
  const [store, setStore] = useState<LaterStore>(loadLater);
  const open = cards.data;
  // What is over is forgotten: a new bill or a new merge asks afresh, and a failed answer doesn't outlive its request.
  const keys = fronts.filter((item) => item.key !== done).map((item) => item.key).join("\n");
  const failedKeys = useFailedAnswers();
  const flowRead = flowAnswer === "ready";
  const sitesRead = sitesAnswer === "ready";
  // A record behind the order couldn't be read, so this read can't say what is over.
  const short = !!priority.data?.unread;
  /**
   * What this answer says, so the same answer drawn twice (a render while the
   * next read is still on its way) is counted once: what is in front, which
   * requests are open, and when the host last looked at the order.
   */
  const answer = open ? `${keys}|${open.map((card) => card.id).sort().join(",")}|${priority.data?.observedAt ?? ""}` : null;
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (!live || !ready || !open || answer === null) return;
    const now = new Set(keys.split("\n"));
    const ids = new Set(open.map((card) => card.id));
    if (failedKeys) dropFailedAnswers((key) => !now.has(key) && !ids.has(key));
    if (short || counted.current === answer) return;
    counted.current = answer;
    setStore((kept) => {
      // A request the host holds back for now is still open, so it stays put off.
      // Finished changes are read apart from the rest: until then, not seeing them says nothing.
      const next = pruneLater(kept, (key) => now.has(key) || ids.has(key.replace(/^card:/, "")) || (key === "merge" && !flowRead) || (key.startsWith("site:") && !sitesRead));
      if (next !== kept) saveLater(next);
      return next;
    });
  }, [live, ready, open, keys, failedKeys, flowRead, sitesRead, answer, short]);
  return [store.later, (later) => {
    const next = { later, missed: new Set([...store.missed].filter((key) => later.has(key))) };
    setStore(next);
    saveLater(next);
  }];
}
