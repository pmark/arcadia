import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AnnouncerProvider } from "../client/announcer.tsx";
import { SourceProvider } from "../client/data.tsx";
import { useCardAnnouncements } from "../components/Activity.tsx";
import type { ActiveTask, DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { ActivityPage } from "../views/Activity.tsx";

const attentionKey = "arcadia.activity.attention";

afterEach(() => {
  localStorage.removeItem(attentionKey);
  vi.useRealTimers();
});

it("refreshes when a phone reconnects, filters history, and alerts once until recovery", async () => {
  vi.useFakeTimers();
  const source = createFixtureSource();
  const base = await source.portfolio();
  const project = base.projects[0];
  const task: ActiveTask = { id: "work", title: "Check intake", persona: "ellis", agent: "Codex", attemptId: "a1", state: "working", startedAt: "2026-12-17T05:00:00Z", pending: [] };
  const card: DecisionCard = { id: "permission", project: project.slug, title: "Approve the intake copy", taskId: null, createdAt: "2026-12-17T07:05:00Z", kind: "needs-you", questionKey: "intake-copy", body: "", links: [], options: [{ id: "yes", label: "Yes", consequence: "Use the copy" }], answer: null, recommended: null, batchId: null };
  let open: DecisionCard[] = [];
  let historyReads = 0;
  let historyError = false;
  let historyTruncated = false;
  let stalled = false;
  let moved = false;
  source.portfolio = async () => {
    const current: ProjectSummary = { ...project, activeTasks: [{ ...task, state: stalled ? "stuck" : "working", activeAt: stalled ? "2026-12-17T05:20:00Z" : "2026-12-17T07:00:00Z" }] };
    return { ...base, projects: [current, ...base.projects.slice(1)] };
  };
  source.cards = async () => open;
  source.activity = async (query) => {
    historyReads++;
    if (historyError) throw new Error("History temporarily unavailable");
    const at = "2026-12-17T07:00:00Z";
    const match = query.hours > 1 && (!query.project || query.project === project.slug) && (!query.agent || query.agent === "Codex");
    return { asOf: at, truncated: historyTruncated, agents: ["Codex"], events: moved && match ? [{ id: "step", at, kind: "progress", project: project.slug, taskId: task.id, title: task.title, agent: "Codex" }] : [] };
  };
  function Notices() {
    useCardAnnouncements();
    return null;
  }
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  const draw = (key = "first") => act(async () => {
    root.render(<SourceProvider source={source} pollMs={15_000}>
      <AnnouncerProvider key={key}><Notices /><ActivityPage /></AnnouncerProvider>
    </SourceProvider>);
  });
  const reconnect = () => act(async () => { window.dispatchEvent(new Event("online")); });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const notice = () => div.querySelector("[data-announcer]")?.textContent;
  const change = (label: string, value: string) => act(async () => {
    const select = [...div.querySelectorAll("label")].find((el) => el.firstChild?.textContent === label)!.querySelector("select")!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

  try {
    await draw();
    expect(div.textContent).not.toContain("Worker step recorded");
    const before = historyReads;
    moved = true;
    await act(async () => { window.dispatchEvent(new window.PageTransitionEvent("pageshow")); });
    expect(historyReads).toBe(before);
    await reconnect();
    expect(historyReads).toBe(before + 1);
    expect(div.textContent).toContain("Worker step recorded");
    expect(notice()).toBe("");
    await act(async () => { window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true })); });
    expect(historyReads).toBe(before + 2);

    await change("Project", base.projects[1].slug);
    expect(div.textContent).not.toContain("Worker step recorded");
    await change("Project", project.slug);
    await change("Coding agent", "unknown");
    expect(div.textContent).not.toContain("Worker step recorded");
    await change("Coding agent", "Codex");
    await change("History period", "1");
    expect(div.textContent).not.toContain("Worker step recorded");
    await change("History period", "24");
    expect(div.textContent).toContain("Worker step recorded");

    const history = div.querySelector('section[aria-labelledby="activity-history"]')!;
    const buckets = history.querySelectorAll<HTMLButtonElement>(".activity-history-bucket");
    await act(async () => { buckets[0]?.click(); });
    expect(history.textContent).not.toContain("Worker step recorded");
    await act(async () => { buckets[5]?.click(); });
    expect(history.textContent).toContain("Worker step recorded");
    expect(div.querySelector('a[href="#/releases"]')?.textContent).toContain("Releases");
    const stamp = history.querySelector("header time, .row time")?.getAttribute("datetime");
    expect(stamp).toBe("2026-12-17T07:00:00Z");
    historyError = true;
    await reconnect();
    expect(history.textContent).toContain("Not refreshed");
    expect(history.textContent).toContain("Worker step recorded");
    expect(history.querySelector("header time, .row time")?.getAttribute("datetime")).toBe(stamp);
    historyError = false;
    await reconnect();
    expect(history.textContent).not.toContain("Not refreshed");

    historyTruncated = true;
    await change("History period", "168");
    const firstWeekBucket = div.querySelector<HTMLButtonElement>(".activity-history-bucket")!;
    const weekLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    expect(firstWeekBucket.querySelector(".t-label")?.textContent).toBe(weekLabel.format(new Date("2026-12-10T07:00:00Z")));
    await act(async () => { firstWeekBucket.click(); });
    expect(div.textContent).toContain("No returned events match the selected time and filters.");

    open = [card];
    stalled = true;
    await reconnect();
    await advance(60);
    const attention = () => div.querySelector('section[aria-labelledby="activity-attention"]');
    expect(attention()?.textContent).toContain(card.title);
    expect(attention()?.textContent).toContain("Check intake is stalled");
    expect(notice()).toContain(card.title);
    await advance(5_000);
    expect(notice()).toContain("Check intake is stalled");

    await draw("reopened");
    await advance(500);
    expect(notice()).toBe("");
    expect(attention()).not.toBeNull();
    open = [];
    stalled = false;
    await reconnect();
    expect(attention()).toBeNull();
    expect(localStorage.getItem(attentionKey)).toBe("[]");
  } finally {
    act(() => root.unmount());
    div.remove();
  }
});
