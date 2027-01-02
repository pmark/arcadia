/**
 * One number for what needs the operator on Focus (issue 3990).
 *
 * On real records Focus showed five totals at once: the listeners' line
 * counted board steps ("23 open: 14 yours, 0 working"), the badge counted
 * cards and plans stopped at the operator (68), the since-you-were-away line
 * counted cards only (63, every one a pending Agent Ask), the merge button
 * said "10 open" and Active work said "1 running" beside "0 working". The
 * shared work order never ranks an Agent Ask, so Focus also filed every Ask
 * as "waiting for prerequisites or verification".
 *
 * Here the whole app is drawn on Focus over the fixtures plus an Agent Ask
 * card, a loop card the order holds back, a plan stopped at the operator and
 * a deploy step ranked under its generated code. Every place that says how
 * many things need the operator says the badge's number; every other number
 * says what it counts; "working" is Active work's count; and no generated
 * DEPLOY- code shows or is spoken in front of a title.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { needsYouCount, needsYouNow, portfolioSteps } from "../design/attention.ts";
import { workingNow } from "../design/activeTasks.ts";
import type { DecisionCard, OperatorSource, RankedWork, WorkPriority, YourStep } from "../contract/operator.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function draw(source: OperatorSource, hash: string) {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs />
      </SourceProvider>
    );
  });
  for (let i = 0; i < 8; i++) await tick();
}

const ASK: DecisionCard = {
  id: "agentask:agentask_0123456789abcdef01",
  project: "arcadia",
  taskId: null,
  kind: "needs-you",
  questionKey: "agent-ask:agentask_0123456789abcdef01",
  title: "Adopt the shorter brief",
  body: "Filed as proposal (adopt-shorter-brief).",
  links: [],
  options: [
    { id: "accept", label: "Accept", consequence: "Arcadia records your acceptance." },
    { id: "reject", label: "Reject", consequence: "Arcadia records the rejection." }
  ],
  recommended: null,
  createdAt: "2026-12-30T09:00:00.000Z",
  batchId: null,
  answer: null
};

const STOPPED: YourStep = {
  project: "ppn",
  taskId: "task_stopped_at_you",
  code: "YOU-STOPPEDATYOU",
  title: "Choose the launch date",
  plan: { id: "plan_launch", title: "Launch the practice site" },
  waiting: { count: 2, next: "Publish the site" }
};

const ranked = (over: Partial<RankedWork> & Pick<RankedWork, "id" | "project" | "title" | "target">): RankedWork =>
  ({ explanation: "", impact: null, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: [], changes: null, ...over });

/** The fixtures, with an Ask card, a stopped plan and a shared order that ranks one loop card and a deploy step by its code. */
async function realisticSource(): Promise<{ source: OperatorSource; loopCards: DecisionCard[] }> {
  const base = createFixtureSource();
  const loopCards = (await base.cards({ open: true })).filter(needsYouNow);
  expect(loopCards.length).toBeGreaterThan(1);
  const [first] = loopCards;
  const order: WorkPriority = {
    revision: "r1",
    rotationAvailable: true,
    ranked: [
      ranked({ id: "deploy", project: "arcadia", title: "DEPLOY-0FCC9645C8: Deploy 4 merged changes", target: { kind: "task", id: "task_0fcc9645c8" } }),
      ranked({ id: `card:${first.id}`, project: first.project, title: first.title, target: { kind: "card", id: first.id } }),
      ranked({ id: "deploy2", project: "ppn", title: "Blocked: DEPLOY-D691B90DE9: Deploy: Build the directory", target: { kind: "task", id: "task_d691b90de9" } })
    ],
    statuses: [],
    observedAt: "2026-12-30T09:00:00.000Z",
    uncertain: false,
    unread: false
  };
  const source = new Proxy(base, {
    get(target, key, receiver) {
      if (key === "cards") return async (q?: { project?: string; open?: boolean }) => [...(await target.cards(q)), ...(q?.open === false || (q?.project && q.project !== ASK.project) ? [] : [ASK])];
      if (key === "portfolio") return async () => {
        const p = await target.portfolio();
        return { ...p, projects: p.projects.map((proj) => (proj.slug === STOPPED.project ? { ...proj, yourSteps: [...(proj.yourSteps ?? []), STOPPED] } : proj)) };
      };
      if (key === "workPriority") return async () => order;
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  return { source, loopCards };
}

const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const firstNumber = (s: string) => Number(/\d+/.exec(s)?.[0] ?? NaN);

describe("Focus says one number for what needs the operator (issue 3990)", () => {
  it("the Needs you index, the listeners' line and the projects' counts agree, by the one rule", async () => {
    const { source, loopCards } = await realisticSource();
    const cards = await source.cards({ open: true });
    const portfolio = await source.portfolio();
    const expected = needsYouCount(cards, portfolioSteps(portfolio));
    // The rule's own number: every open card (the Ask and the held loop card too) and the stopped plan.
    expect(expected).toBe(loopCards.length + 1 + portfolioSteps(portfolio).length);
    await draw(source, "#/focus");

    // The header's badge counts what the home screen does, so it isn't shown beside the board's own number.
    expect(document.querySelector(".nav-badge")).toBeNull();
    const index = document.getElementById("waiting-title")?.closest("section");
    expect(index, "the Needs you index").toBeTruthy();
    expect(firstNumber(text(index!.querySelector(".count")))).toBe(expected);
    expect(text(index!.querySelector(".sr-only"))).toBe(`${expected} things need you`);
    // The listeners' line says the same number, and no count of board steps.
    const said = text(document.querySelector(".focus-header p.sr-only"));
    expect(said).toContain(`${expected} things need you.`);
    expect(said).not.toMatch(/open:|yours/);
    // Each folded project shows only its share of the same number, and the shares never exceed it.
    const shares = [...document.querySelectorAll(".board-project-head .count")].map((el) => firstNumber(text(el)));
    expect(shares.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(expected);
    for (const el of document.querySelectorAll(".board-project-head .count")) expect(el.getAttribute("title")).toMatch(/^\d+ needs? you$/);
    // Nothing on the page, shown or announced, says calm beside the badge.
    expect(document.body.textContent).not.toContain("Nothing needs you");
  });

  it("lists the Agent Ask as needing the operator, not as waiting for prerequisites, and lists the stopped plan", async () => {
    const { source } = await realisticSource();
    await draw(source, "#/focus");
    const index = document.getElementById("waiting-title")!.closest("section")!;
    const rows = [...index.querySelectorAll("li")].map(text);
    expect(rows.some((r) => r.includes(ASK.title))).toBe(true);
    expect(rows.some((r) => r.includes(STOPPED.title) && r.includes(STOPPED.plan.title))).toBe(true);
    // Only the loop cards the order doesn't rank are held back, and the line says how many: the Ask is not among them.
    const held = [...document.querySelectorAll("p.panel.t-small")].map(text).find((t) => /waiting for prerequisites/.test(t)) ?? "";
    const loopOpen = (await source.cards({ open: true })).filter((c) => needsYouNow(c) && !c.id.startsWith("agentask:"));
    const heldCount = loopOpen.length - 1;
    if (heldCount > 0) expect(held).toMatch(heldCount === 1 ? /^One open request/ : new RegExp(`^${heldCount} open requests`));
    expect(held).not.toContain(String(loopOpen.length + 1));
  });

  it("says 'working' as Active work counts it, and every other number says what it counts", async () => {
    const { source } = await realisticSource();
    const portfolio = await source.portfolio();
    const { working } = workingNow(portfolio.projects);
    await draw(source, "#/focus");
    const said = text(document.querySelector(".focus-header p.sr-only"));
    expect(said).toContain(working > 0 ? `${working} working.` : "Nothing is working.");
    const active = text(document.querySelector(".active-work .work-counts"));
    if (working > 0) expect(active).toContain(`${working} working`);
    expect(active).not.toMatch(/\brunning\b/);
    // The merge button names what it counts.
    const merge = document.querySelector(".merge-fab .merge-fab-label");
    if (merge && text(merge)) expect(text(merge)).toMatch(/pull requests?|to merge|to archive|stuck/);
    // The plans panel names plans.
    const plans = text(document.getElementById("plans-title")?.closest("section")?.querySelector(".t-small.muted") ?? null);
    if (plans) expect(plans).toMatch(/plans? (to start|started)/);
  });

  it("never shows or says a generated DEPLOY- code in front of a title", async () => {
    const { source } = await realisticSource();
    await draw(source, "#/focus");
    // Open every fold and disclosure, so the ranked list, the digest's rows and each project's steps are drawn.
    for (const button of document.querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']")) await act(async () => button.click());
    for (const d of document.querySelectorAll("details")) d.setAttribute("open", "");
    await tick();
    const shown = document.body.textContent ?? "";
    const spoken = [...document.querySelectorAll("[aria-label], [title]")].map((el) => `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""}`).join("\n");
    expect(shown).not.toMatch(/DEPLOY-[0-9A-F]{10}/i);
    expect(spoken).not.toMatch(/DEPLOY-[0-9A-F]{10}/i);
    // The ranked titles themselves are still there, without the code.
    expect(shown).toContain("Deploy 4 merged changes");
  });
});
