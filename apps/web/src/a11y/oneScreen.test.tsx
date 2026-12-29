/**
 * The one calm screen over the whole app in jsdom: off, Operator opens on Zen
 * as before; on, one cause is asked once and answered once for every request
 * behind it, with Undo; and nothing pulls the operator out of their writing.
 */
import "./dom.ts";
import { Blob as NodeBlob } from "node:buffer";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardAnswerInput, DecisionCard, OperatorSource, Portfolio } from "../contract/operator.ts";
import { adoptOneScreenLink, oneScreenOn } from "../client/oneScreen.ts";
import { PR_FLOW_OFF, type PrFlowView } from "../contract/prFlow.ts";
import type { HostWorkPriority } from "../../../../src/loop/workStatus.ts";
import type { PrFlowRead } from "../client/prFlow.ts";
import { UNDO_MS } from "../client/answerSoon.ts";
import { threadKey } from "../contract/threads.ts";

// The sample portfolio has changes waiting to merge; these tests bring their own work.
vi.mock("../client/prFlow.ts", async (real) => ({ ...(await real<object>()), usePrFlow: () => ({ view: flow.view, read: flow.read, act: vi.fn() }) }));
vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(), unlockedPlayer: vi.fn() }));
vi.mock("../client/talk.tsx", async (real) => {
  const actual = await real<typeof import("../client/talk.tsx")>();
  return { ...actual, useTalk: () => {
    const talk = actual.useTalk();
    return recapSend ? { ...talk, send: recapSend } : talk;
  } };
});

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { useBump } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { hostVoice, unlockedPlayer } = await import("../client/catchUp.ts");
let recapSend: ReturnType<typeof import("../client/talk.tsx").useTalk>["send"] | null = null;

const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id, project: "ppn", taskId: null, kind: "failed", questionKey: `task:${id}`, title: `Blocked: Fix PR #1: Task ${id}`, body: "Blocked by GitHub Actions billing.", links: [], options: [{ id: "unblocked", label: "Try again", consequence: "" }, { id: "skip", label: "Skip it", consequence: "" }], recommended: null, createdAt: "2026-12-20T00:00:00Z", batchId: null, answer: null, selectionRevision: `${id}-1`, ...extra
});

const flow: { view: PrFlowView; read: PrFlowRead } = { view: PR_FLOW_OFF, read: "ready" };
/** While true, reads keep answering with what was open before. */
let stale = false;
let root: Root | null = null;
let open: DecisionCard[];
/** Requests already answered, still on record. */
let closed: DecisionCard[] = [];
let answers: [string, CardAnswerInput][];
let refuse: Set<string>;
let priority: HostWorkPriority | null = null;
/** Changes the sample portfolio a test reads, when set. */
let reshape: ((portfolio: Portfolio) => Portfolio) | null = null;
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("main button")].find((el) => el.textContent?.trim() === words);
const press = (words: string) => act(async () => button(words)!.click());
const front = () => document.querySelector(".one-front h1")?.textContent;
async function go(hash: string) {
  await act(async () => {
    history.replaceState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.advanceTimersByTimeAsync(50);
  });
}

let bump = () => {};
function Refresh() {
  bump = useBump();
  return null;
}

async function draw(preparedSteps = false) {
  const fixtures = createFixtureSource({ latencyMs: 0, preparedSteps });
  const source: OperatorSource = {
    ...fixtures,
    // A project's own read has its answered requests too.
    cards: async (o) => (o?.project && o.open === undefined ? [...open, ...closed].filter((item) => item.project === o.project) : open),
    portfolio: async () => (reshape ? reshape(await fixtures.portfolio()) : fixtures.portfolio()),
    workPriority: async () => priority,
    answerCard: async (id, input) => {
      if (refuse.has(id)) throw new Error("Host is busy");
      if (open.find((item) => item.id === id)?.selectionRevision !== input.expectedRevision) throw new Error("This request changed.");
      answers.push([id, input]);
      const answered = open.find((item) => item.id === id)!;
      if (!stale) open = open.filter((item) => item.id !== id);
      return answered;
    }
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<SourceProvider source={source}><Refresh /><App labs={false} /></SourceProvider>));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
}

beforeEach(() => {
  history.replaceState(null, "", "#/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  answers = [];
  closed = [];
  priority = null;
  reshape = null;
  recapSend = null;
  flow.view = PR_FLOW_OFF;
  flow.read = "ready";
  stale = false;
  refuse = new Set();
  open = [card("a"), card("b", { project: "midi" }), card("q", { kind: "needs-you", title: "Which blue should the header use?", body: "", options: [{ id: "x", label: "Sky", consequence: "" }, { id: "y", label: "Navy", consequence: "" }] })];
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
});

describe("the switch", () => {
  it("is off until the link turns it on, and off again", async () => {
    expect(oneScreenOn()).toBe(false);
    await draw();
    expect(document.querySelector(".one")).toBeNull();
    expect(document.querySelector(".zen")).not.toBeNull();
    adoptOneScreenLink("?one=1");
    adoptOneScreenLink("");
    expect(oneScreenOn()).toBe(true);
    adoptOneScreenLink("?one=0");
    expect(oneScreenOn()).toBe(false);
  });
});

describe("the one calm screen", () => {
  beforeEach(() => adoptOneScreenLink("?one=1"));

  const rankStep = () => {
    open = [];
    priority = {
      revision: "r", rotationAvailable: false,
      ranked: [{ target: { kind: "step", id: "PPN-5" }, title: "Prepared sample step", project: "ppn" } as HostWorkPriority["ranked"][number]]
    };
  };

  it("opens a prepared step in place and allows undo before the rank refreshes", async () => {
    rankStep();
    await draw(true);
    const address = location.href;
    expect(button("Not now")).toBeUndefined();
    await press("Open it");
    const draft = document.querySelector<HTMLTextAreaElement>(".one-front textarea")!;
    expect(draft.value).not.toBe("");
    draft.focus();
    open = [card("new", { kind: "needs-you", title: "A new request" })];
    priority = { ...priority!, ranked: [{ target: { kind: "card", id: "new" }, title: "A new request", project: "ppn" } as HostWorkPriority["ranked"][number], ...priority!.ranked] };
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    expect(document.activeElement).toBe(draft);
    expect(document.querySelector(".one-front textarea")).toBe(draft);
    expect(document.querySelector(".one-held")?.textContent).toContain("A new request");
    expect(document.querySelector(".one-front summary")?.textContent).toBe("Another way");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Not now");
    await press("Tomorrow");
    await press("Put it off: tomorrow");
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(document.querySelector(".one-front [role=status]")?.textContent).toMatch(/Put off.*comes back/);
    await press("Undo");
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(button("Not now")).toBeDefined();
    await press("Already done");
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(document.querySelector(".one-front [role=status]")?.textContent).toContain("Done");
    await press("Undo");
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(button("Already done")).toBeDefined();
    expect(location.href).toBe(address);
  });

  it("keeps the original board link when the host switch is off", async () => {
    rankStep();
    await draw();
    expect(document.querySelector(".one-front a[href='#/board/PPN-5']")).not.toBeNull();
    expect(button("Open it")).toBeUndefined();
  });

  it("puts one thing in front, passes axe, and waits in the list when put off", async () => {
    await draw();
    expect(document.querySelectorAll("main h1")).toHaveLength(1);
    expect(front()).toBe("Which blue should the header use?");
    const { violations } = await (vi.useRealTimers(), axe.run(document.querySelector("main")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }));
    expect(violations.map(({ id, nodes }) => [id, nodes[0].html])).toEqual([]);
    await press("Not now");
    expect(front()).toBe("GitHub needs a payment sorted out.");
    await press("Not now");
    expect(front()).toBe("Nothing else needs you.");
    const row = [...document.querySelectorAll<HTMLButtonElement>(".one-row")].find((el) => el.textContent?.includes("Which blue"))!;
    await act(async () => row.click());
    expect(front()).toBe("Which blue should the header use?");
  });

  it("answers every request behind one cause once, and nothing when undone", async () => {
    open = open.slice(0, 2);
    await draw();
    await press("It's fixed");
    await press("Undo");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers).toEqual([]);
    await press("It's fixed");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers.map(([id, { optionId }]) => [id, optionId])).toEqual([["a", "unblocked"], ["b", "unblocked"]]);
  });

  it("shows the same pending answer on every member's page and undoes it from there", async () => {
    const billingCheck = card("f", {
      kind: "fix-it", title: "GitHub checks stopped", options: [],
      fixIt: {
        check: "github-jobs", cause: "Unpaid bill", blocks: ["Running checks"],
        action: { kind: "link", label: "Open GitHub billing", url: "https://github.com/settings/billing" },
        closesWhen: "checks run again", command: "Check GitHub Actions", output: "No jobs started",
        firstSeenAt: "2026-12-20T00:00:00Z", checkedAt: "2026-12-20T00:00:00Z"
      }
    });
    open = [...open.slice(0, 2), billingCheck];
    await draw();
    await press("It's fixed");
    const members = Array.from(document.querySelectorAll<HTMLAnchorElement>(".one-waiting a"), (link) => link.hash);
    expect(members).toEqual(["#/focus/card/a", "#/focus/card/b", "#/focus/card/f"]);
    const undo = () => document.querySelector<HTMLButtonElement>(".next-up [aria-label='Undo the group answer']");
    for (const member of members) {
      await go(member);
      expect(undo()).not.toBeNull();
    }
    await act(async () => undo()!.click());
    for (const member of members) {
      await go(member);
      expect(undo()).toBeNull();
    }
    await go("#/");
    expect(button("It's fixed")).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers).toEqual([]);
  });

  it("offers desktop phone pairing from the calm screen's More menu", async () => {
    await draw();
    await act(async () => document.querySelector<HTMLButtonElement>(".more-button")!.click());
    const pair = document.querySelector<HTMLAnchorElement>(".more-panel a[aria-label='Pair a phone']");
    expect(pair?.textContent).toContain("Pair a phone");
    expect(pair?.hash).toBe("#/pair");
    await go(pair!.hash);
    expect(document.querySelector("main h1")?.textContent).toContain("Pair a phone");
  });

  it("keeps the playing recap and replay across calm, project and display navigation", async () => {
    const player = { play: vi.fn(async () => {}), pause: vi.fn(), onended: null as (() => void) | null };
    recapSend = async (project) => ({
      said: null,
      storedOnly: false,
      reply: { id: "recap", project, at: "2026-12-20T00:00:00Z", from: { kind: "persona", persona: "clara" }, parts: [{ kind: "text", text: "Here's what changed." }] }
    });
    vi.mocked(unlockedPlayer).mockReturnValueOnce(player as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockResolvedValueOnce(new NodeBlob(["test audio"]) as Blob);
    await draw();
    const recap = () => document.querySelector<HTMLButtonElement>(".catchup-fab")!;
    await act(async () => { recap().click(); await vi.advanceTimersByTimeAsync(100); });
    expect(recap().dataset.phase, document.querySelector(".catchup-note")?.textContent ?? undefined).toBe("playing");
    await go("#/p/ppn");
    expect(recap().dataset.phase).toBe("playing");
    await go("#/display");
    expect(recap()).toBeNull();
    await go("#/");
    expect(recap().dataset.phase).toBe("playing");
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.pause).not.toHaveBeenCalled();
    act(() => player.onended!());
    expect(recap().dataset.phase).toBe("ready");
  });

  it("says when one answer didn't go, and trying again sends only that one", async () => {
    open = open.slice(0, 2);
    refuse.add("b");
    await draw();
    await press("It's fixed");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(front()).toContain("That didn't go through.");
    refuse.clear();
    await press("Try again");
    expect(answers.map(([id]) => id)).toEqual(["a", "b"]);
  });

  it("keeps an answer and its Undo when the operator looks at something else meanwhile", async () => {
    await draw();
    await press("Sky");
    const row = (words: string) => [...document.querySelectorAll<HTMLButtonElement>(".one-row")].find((el) => el.textContent?.includes(words))!;
    await act(async () => row("GitHub needs").click());
    expect(front()).toBe("GitHub needs a payment sorted out.");
    await act(async () => row("Which blue").click());
    expect(button("Navy")).toBeUndefined();
    await press("Undo");
    expect(button("Navy")).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers).toEqual([]);
  });

  it("forgets a failed answer once its cause is gone, so a new one asks afresh", async () => {
    const again = card("new");
    open = [card("b")];
    refuse.add("b");
    await draw();
    await press("It's fixed");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    open = [];
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    expect(front()).toBe("Nothing needs you.");
    open = [again];
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    expect(front()).toBe("GitHub needs a payment sorted out.");
  });

  it("never says nothing needs you when a record couldn't be read", async () => {
    open = [];
    priority = { revision: "r", rotationAvailable: false, ranked: [], unread: true };
    await draw();
    expect(front()).toBe("Arcadia couldn't check everything.");
    expect(document.querySelector(".one-front")?.textContent).toContain("Something may need you.");
  });

  it("never calls it calm when finished changes couldn't be read", async () => {
    open = [];
    flow.read = "failed";
    await draw();
    expect(front()).toBe("Arcadia couldn't check everything.");
  });

  it("doesn't ask again while the next read still shows what was just answered", async () => {
    open = [card("a"), card("b", { project: "midi" })];
    stale = true;
    await draw();
    await press("It's fixed");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers.map(([id]) => id)).toEqual(["a", "b"]);
    expect(front()).toContain("Arcadia tries them all again now.");
    expect(button("It's fixed")).toBeUndefined();
    // One that arrives after the answer still asks for itself.
    open = [...open, card("c")];
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    await press("It's fixed");
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(answers.map(([id]) => id)).toEqual(["a", "b", "c"]);
  });

  it("forgets an answer that fails after its cause has gone", async () => {
    open = [card("b")];
    refuse.add("b");
    await draw();
    await press("It's fixed");
    open = [];
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    open = [card("new")];
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    expect(front()).toBe("GitHub needs a payment sorted out.");
  });

  it("never takes the cursor out of the box when a grouped answer goes", async () => {
    open = [card("a")];
    await draw();
    await press("It's fixed");
    const box = document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
    box.focus();
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS + 50); });
    expect(front()).toBe("Nothing needs you.");
    expect(document.activeElement).toBe(box);
  });

  /** What this device keeps put off. */
  const putOffKeys = () => (JSON.parse(localStorage.getItem("arcadia.one.later") ?? "{}") as { later?: string[] }).later;
  const reread = () => act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
  /** The host looked at the order again: a new answer, even with the same things in it. */
  let looked = 0;
  const looks = () => ({ observedAt: new Date(Date.UTC(2026, 11, 28, 0, 0, ++looked)).toISOString() });
  async function reopen() {
    await act(async () => root?.unmount());
    root = null;
    document.body.replaceChildren();
    // A closed app keeps nothing of the tab's own.
    sessionStorage.clear();
    await draw();
  }

  it("keeps a deferred request in the list after the host holds it back and ranks it again", async () => {
    open = [open[2]];
    await draw();
    expect(front()).toContain("Which blue");
    await press("Not now");
    priority = { revision: "held", rotationAvailable: false, ranked: [] };
    await reread();
    expect(putOffKeys()).toEqual(["card:q"]);
    priority = null;
    await reread();
    expect(front()).toBe("Nothing else needs you.");
    expect(document.querySelector(".one-held")?.textContent).toContain("Which blue");
    open = [];
    await reread();
    // One read without it says nothing yet, nor does the same answer again; the next one in a row lets it go.
    expect(putOffKeys()).toEqual(["card:q"]);
    await reread();
    expect(putOffKeys()).toEqual(["card:q"]);
    priority = { revision: "after", rotationAvailable: false, ranked: [], ...looks() };
    await reread();
    expect(putOffKeys()).toEqual([]);
  });

  it("keeps what was put off after the app is closed, and through one refresh that leaves it out", async () => {
    rankStep();
    await draw();
    expect(front()).toBe("Prepared sample step");
    await press("Not now");
    const rest = front();
    expect(rest).not.toBe("Prepared sample step");
    await reopen();
    expect(front()).toBe(rest);
    const ranked = priority;
    // One refresh comes back short, and the next has it again: it stays put off.
    priority = { ...ranked!, ranked: [], ...looks() };
    await reread();
    priority = { ...ranked!, ...looks() };
    await reread();
    expect(front()).toBe(rest);
    // Closed between the short refresh and the next: still put off.
    priority = { ...ranked!, ranked: [], ...looks() };
    await reread();
    priority = { ...ranked!, ...looks() };
    await reopen();
    expect(front()).toBe(rest);
    // A refresh that says a record couldn't be read says nothing about what is over.
    priority = { ...ranked!, ranked: [], unread: true, ...looks() };
    await reread();
    priority = { ...ranked!, ranked: [], unread: true, ...looks() };
    await reread();
    expect(putOffKeys()).toEqual(["step:PPN-5"]);
    // Missing from two full reads in a row, it is over, and asks afresh if it comes back.
    priority = { ...ranked!, ranked: [], ...looks() };
    await reread();
    expect(putOffKeys()).toEqual(["step:PPN-5"]);
    priority = { ...ranked!, ranked: [], ...looks() };
    await reread();
    expect(putOffKeys()).toEqual([]);
    priority = ranked;
    await reread();
    expect(front()).toBe("Prepared sample step");
  });

  it("reads what an older build kept for the tab only", async () => {
    rankStep();
    sessionStorage.setItem("arcadia.one.later", JSON.stringify(["step:PPN-5"]));
    await draw();
    expect(front()).not.toBe("Prepared sample step");
    expect(putOffKeys()).toEqual(["step:PPN-5"]);
    await reopen();
    expect(front()).not.toBe("Prepared sample step");
  });

  it("keeps finished changes put off across a refresh, before they are read again", async () => {
    open = [];
    localStorage.setItem("arcadia.one.later", JSON.stringify({ later: ["merge"], missed: [] }));
    flow.read = "reading";
    await draw();
    expect(front()).toBe("One moment.");
    flow.read = "ready";
    flow.view = { ...PR_FLOW_OFF, on: true, waiting: 2 };
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    act(() => { window.dispatchEvent(new Event("offline")); });
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(front()).toBe("Nothing else needs you.");
    expect(putOffKeys()).toContain("merge");
  });

  it("shows what was sent, brings it into view, and keeps it until Done", async () => {
    const seen = vi.fn((): unknown => Promise.resolve()); // as newer browsers do
    Element.prototype.scrollIntoView = seen;
    try {
      open = [];
      await draw();
      const box = document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "What shipped today?");
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { box.form!.requestSubmit(); await vi.advanceTimersByTimeAsync(100); });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(document.querySelector(".one-exchange")?.textContent).toContain("What shipped today?");
      expect(seen.mock.instances.at(-1)).toBe(document.querySelector(".one-exchange"));
      await press("Done");
      expect(document.querySelector(".one-exchange")).toBeNull();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("sends a broken setup to its own card, and moves focus with the operator", async () => {
    open = [card("f", { kind: "fix-it", title: "Claude is signed out", options: [], fixIt: { check: "claude-signin" } as unknown as DecisionCard["fixIt"] }), card("a")];
    await draw();
    expect(front()).toBe("Claude is signed out");
    expect(document.querySelector<HTMLAnchorElement>(".one-front .btn-primary")?.getAttribute("href")).toBe("#/focus/card/f");
    expect(button("Got it")).toBeUndefined();
    await press("Not now");
    expect(document.activeElement?.textContent).toBe("GitHub needs a payment sorted out.");
  });

  it("leaves the operator writing when a new request comes to the front", async () => {
    const arriving = open[2];
    open = [];
    await draw();
    expect(front()).toBe("Nothing needs you.");
    const box = document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
    box.focus();
    open = [arriving];
    // Coming back to the page reads everything again.
    await act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    expect(front()).toBe("Which blue should the header use?");
    expect(document.activeElement).toBe(box);
  });
  describe("when the operator will hear back", () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    /** The builder has the asking task; its runs here took `runs` minutes each, ending an hour ago. */
    // Each test asks its own question: an answer still waiting with Undo belongs to its card.
    const withRuns = (runs: number[], running: { id: string; startedMinAgo: number } | null = null, ask = "q-hear") => {
      reshape = (portfolio) => ({
        ...portfolio,
        projects: portfolio.projects.map((project) => project.slug !== "ppn" ? project : {
          ...project,
          activeTasks: [
            { id: "t-asks", title: "Pick the header blue", persona: "ellis", state: "stuck", pending: [] },
            ...(running ? [{ id: running.id, title: "Tidy the footer", persona: "ellis" as const, state: "working" as const, startedAt: minutesAgo(running.startedMinAgo), pending: [] }] : [])
          ],
          recentTasks: runs.map((minutes, i) => ({ id: `r${i}`, title: "Earlier work", persona: "ellis" as const, outcome: "done" as const, startedAt: minutesAgo(60 + minutes), endedAt: minutesAgo(60), summary: null, links: [], session: false }))
        })
      });
      open = [card(ask, { kind: "needs-you", taskId: "t-asks", title: "Which blue should the header use?", body: "", options: [{ id: "x", label: "Sky", consequence: "The builder uses sky blue." }, { id: "y", label: "Navy", consequence: "" }] })];
    };
    const hearing = () => document.getElementById("zen-hear-back")?.textContent ?? null;

    it("after an answer says who has it, what happens next and when to expect news, from past runs", async () => {
      withRuns([20, 30, 40]);
      await draw();
      await press("Sky");
      expect(front()).toContain("Done. The builder uses sky blue.");
      expect(hearing()).toMatch(/^The builder has it\. Expect news around \d{1,2}:\d\d [AP]M: the builder's last 3 runs here took about 30 min each\.$/);
      expect(document.querySelector(".one-front h1")?.getAttribute("aria-describedby")).toBe("zen-hear-back");
    });

    it("says plainly that no time is known when nothing like it has run lately", async () => {
      withRuns([], null, "q-hear-none");
      await draw();
      await press("Sky");
      expect(hearing()).toBe("The builder has it. No time is known yet: nothing like it has finished here lately. You'll hear when it finishes or needs you.");
    });

    it("once that time has passed, the item says it is late and what Arcadia is doing about it", async () => {
      withRuns([15], { id: "t-late", startedMinAgo: 45 }, "q-hear-late");
      await draw();
      const row = [...document.querySelectorAll<HTMLButtonElement>(".one-row")].find((el) => el.textContent?.includes("Tidy the footer"))!;
      expect(row.querySelector(".one-glance")?.textContent).toBe("Late");
      await act(async () => row.click());
      const said = [...row.closest("li")!.querySelectorAll(".one-said p")].map((p) => p.textContent);
      expect(said).toContain("The builder has it.");
      expect(said.some((line) => /^News was expected around .*about 15 min\.$/.test(line ?? ""))).toBe(true);
      expect(said.some((line) => /^Late by 30 min\. Arcadia keeps watching it\./.test(line ?? ""))).toBe(true);
    });
  });

  describe("while a message is being written", () => {
    const arriving = () => card("q2", { kind: "needs-you", title: "Should the beta ship tonight?", body: "", options: [{ id: "x", label: "Ship it", consequence: "" }, { id: "y", label: "Wait", consequence: "" }] });
    const dock = () => document.querySelector<HTMLTextAreaElement>(".one-dock textarea")!;
    const type = (box: HTMLTextAreaElement, words: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const reread = () => act(async () => { bump(); await vi.advanceTimersByTimeAsync(50); });
    const count = () => document.querySelector(".one-new-count")?.textContent ?? null;
    const listed = () => document.querySelector(".one-held")?.textContent ?? "";
    const rank = (id: string, extra: Partial<HostWorkPriority["ranked"][number]> = {}) =>
      ({ target: { kind: "card", id }, title: id, project: "ppn", level: 3, consequenceAt: null, ...extra }) as HostWorkPriority["ranked"][number];

    it("keeps a new request quietly behind a small count, never in front of the words or in the list", async () => {
      open = [];
      await draw();
      const box = dock();
      act(() => box.focus());
      await type(box, "Half a thought about the footer");
      open = [arriving()];
      await reread();
      expect(front()).toBe("Something new is waiting.");
      expect(count()).toBe("1 new request");
      expect(listed()).not.toContain("beta");
      expect(document.querySelector(".one-urgent")).toBeNull();
      expect(box.value).toBe("Half a thought about the footer");
      expect(document.activeElement).toBe(box);
      // The operator asks to see it: it comes forward, and the words stay as they were.
      await act(async () => document.querySelector<HTMLButtonElement>(".one-new-count")!.click());
      expect(front()).toBe("Should the beta ship tonight?");
      expect(count()).toBeNull();
      expect(dock().value).toBe("Half a thought about the footer");
    });

    it("leaves what is in front and the list as they were, and lets the arrivals in once the box is left", async () => {
      open = [open[2]];
      await draw();
      expect(front()).toBe("Which blue should the header use?");
      const box = dock();
      act(() => box.focus());
      await type(box, "One more thing");
      open = [open[0], arriving()];
      await reread();
      expect(front()).toBe("Which blue should the header use?");
      expect(listed()).not.toContain("beta");
      expect(count()).toBe("1 new request");
      act(() => box.blur());
      expect(count()).toBeNull();
      expect(listed()).toContain("Should the beta ship tonight?");
      expect(dock().value).toBe("One more thing");
    });

    it("names only an urgent arrival, beside the box and outside it, without taking the cursor", async () => {
      open = [];
      priority = { revision: "r0", rotationAvailable: false, ranked: [] };
      await draw();
      const box = dock();
      act(() => box.focus());
      await type(box, "Draft in progress");
      open = [card("calm", { kind: "needs-you", title: "Pick a footer font?", body: "" })];
      priority = { revision: "r1", rotationAvailable: false, ranked: [rank("calm", { consequenceAt: new Date(Date.now() + 5 * 86_400_000).toISOString() })] };
      await reread();
      expect(count()).toBe("1 new request");
      expect(document.querySelector(".one-urgent")).toBeNull();
      open = [...open, card("u", { kind: "needs-you", title: "Is the booking page down for clients?", body: "" })];
      priority = { revision: "r2", rotationAvailable: false, ranked: [rank("u", { level: 1 }), rank("calm")] };
      await reread();
      const warning = document.querySelector(".one-urgent")!;
      expect(warning.textContent).toContain("Urgent: Is the booking page down for clients?");
      expect(warning.getAttribute("role")).toBe("status");
      expect(warning.closest(".one-dock")).not.toBeNull();
      expect(warning.closest(".one-box")).toBeNull();
      expect(box.closest(".one-box")?.contains(warning)).toBe(false);
      expect(count()).toBe("2 new requests");
      expect(front()).toBe("Something new is waiting.");
      expect(document.activeElement).toBe(box);
      expect(box.value).toBe("Draft in progress");
      const { violations } = await (vi.useRealTimers(), axe.run(document.querySelector(".one-dock")!, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }));
      expect(violations).toEqual([]);
    });

    it("holds arrivals while words are typed into a prepared message in front", async () => {
      open = [];
      priority = { revision: "r", rotationAvailable: false, ranked: [{ target: { kind: "step", id: "PPN-5" }, title: "Prepared sample step", project: "ppn" } as HostWorkPriority["ranked"][number]] };
      await draw(true);
      await press("Open it");
      const draft = document.querySelector<HTMLTextAreaElement>(".one-front textarea")!;
      act(() => draft.focus());
      await type(draft, `${draft.value} Thanks!`);
      open = [card("new", { kind: "needs-you", title: "A new request" })];
      priority = { ...priority, ranked: [rank("new"), ...priority.ranked] };
      await reread();
      expect(document.querySelector(".one-front textarea")).toBe(draft);
      expect(draft.value).toMatch(/ Thanks!$/);
      expect(listed()).not.toContain("A new request");
      expect(count()).toBe("1 new request");
    });

    describe("by voice", () => {
      class Heard {
        lang = "";
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        onresult = null;
        onerror = null;
        onend: (() => void) | null = null;
        start() {}
        stop() {}
        abort() {}
      }
      beforeEach(() => {
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition = Heard;
      });
      afterEach(() => {
        delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
      });

      it("holds arrivals while the operator is speaking, with nothing typed", async () => {
        open = [];
        await draw();
        const talk = document.querySelector<HTMLButtonElement>(".one-dock button.ask-talk")!;
        await act(async () => {
          const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
          Object.assign(ev, { pointerId: 1, pointerType: "touch" });
          talk.dispatchEvent(ev);
        });
        expect(talk.getAttribute("aria-pressed")).toBe("true");
        open = [arriving()];
        await reread();
        expect(front()).toBe("Something new is waiting.");
        expect(count()).toBe("1 new request");
      });
    });

    /** The tasks a test's subjects are about, still running in their projects. */
    const running = (tasks: Record<string, string[]>) => {
      reshape = (portfolio) => ({
        ...portfolio,
        projects: portfolio.projects.map((project) => ({
          ...project,
          activeTasks: [...(project.activeTasks ?? []), ...(tasks[project.slug] ?? []).map((id) => ({ id, title: "Tidy the footer", persona: "ellis" as const, state: "working" as const, startedAt: new Date().toISOString(), pending: [] }))]
        }))
      });
    };

    it("keeps each tab's words with that tab's subject, whatever another tab chose since", async () => {
      running({ ppn: ["t-mine"], midi: ["t-theirs"] });
      const mine = { slug: "ppn", about: { kind: "task" as const, id: "t-mine" }, label: "Tidy the footer" };
      const theirs = { slug: "midi", about: { kind: "task" as const, id: "t-theirs" }, label: "Fix the export" };
      sessionStorage.setItem("arcadia.one.about", JSON.stringify(mine));
      // The other tab wrote last: its subject is the device's, its words under its own subject.
      localStorage.setItem("arcadia.one.about", JSON.stringify(theirs));
      localStorage.setItem(`arcadia:kept:one:ppn:${threadKey(mine.about)}`, "Words about the footer");
      localStorage.setItem(`arcadia:kept:one:midi:${threadKey(theirs.about)}`, "Words about the export");
      open = [];
      await draw();
      expect(dock().value).toBe("Words about the footer");
      expect(document.querySelector(".one-dock .ask-about-text")?.textContent).toBe("Tidy the footer");
      await act(async () => root!.unmount());
      // A tab opened afresh takes the device's last subject, with its own words.
      sessionStorage.clear();
      root = null;
      document.body.replaceChildren();
      await draw();
      expect(dock().value).toBe("Words about the export");
      expect(document.querySelector(".one-dock .ask-about-text")?.textContent).toBe("Fix the export");
    });

    it("after an update from the build that kept every subject's words in one place, shows them with their subject", async () => {
      running({ ppn: ["t-old"] });
      const older = { slug: "ppn", about: { kind: "task" as const, id: "t-old" }, label: "Tidy the footer" };
      localStorage.setItem("arcadia.one.about", JSON.stringify(older));
      localStorage.setItem("arcadia:kept:one", "Words written before the update");
      open = [];
      await draw();
      expect(dock().value).toBe("Words written before the update");
      expect(document.querySelector(".one-dock .ask-about-text")?.textContent).toBe("Tidy the footer");
      expect(localStorage.getItem("arcadia:kept:one")).toBeNull();
      // Only once: loose words written later under "one" are never moved again.
      await act(async () => root!.unmount());
      root = null;
      document.body.replaceChildren();
      sessionStorage.setItem("arcadia.one.about", "none");
      localStorage.setItem("arcadia:kept:one", "Loose words");
      await draw();
      expect(dock().value).toBe("Loose words");
      expect(localStorage.getItem(`arcadia:kept:one:ppn:${threadKey(older.about)}`)).toBe("Words written before the update");
    });

    it("keeps the words of a subject that is gone, and asks where they go before sending", async () => {
      // The box was about a task that has since been removed from its project.
      const gone = { slug: "ppn", about: { kind: "task" as const, id: "t-gone" }, label: "Tidy the footer" };
      localStorage.setItem("arcadia.one.about", JSON.stringify(gone));
      localStorage.setItem(`arcadia:kept:one:ppn:${threadKey(gone.about)}`, "Words about the footer");
      open = [];
      await draw();
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(dock().value).toBe("Words about the footer");
      expect(document.querySelector(".one-dock .ask-about-text")).toBeNull();
      expect(document.querySelector(".one-astray")?.textContent).toBe("“Tidy the footer” isn't there any more, so nothing was sent. Your words are kept. Choose where they go.");
      const where = document.querySelector<HTMLSelectElement>(".one-to select")!;
      expect(where.value).toBe("");
      expect(where.options[0].textContent).toBe("Choose a project");
      // Nothing goes until the operator says where.
      await act(async () => { dock().form!.requestSubmit(); await vi.advanceTimersByTimeAsync(100); });
      expect(document.querySelector(".one-exchange")).toBeNull();
      expect(document.querySelector(".one-dock")?.textContent).toContain("Choose where these words go first.");
      expect(dock().value).toBe("Words about the footer");
      // Still so after a reload.
      await act(async () => root!.unmount());
      root = null;
      document.body.replaceChildren();
      await draw();
      expect(dock().value).toBe("Words about the footer");
      expect(document.querySelector(".one-astray")).not.toBeNull();
      await act(async () => {
        const pick = document.querySelector<HTMLSelectElement>(".one-to select")!;
        pick.value = "midi";
        pick.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => { dock().form!.requestSubmit(); await vi.advanceTimersByTimeAsync(100); });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(document.querySelector(".one-exchange")?.getAttribute("aria-label")).toBe("Your conversation about MIDI Opener");
      expect(document.querySelector(".one-exchange")?.textContent).toContain("Words about the footer");
      expect(document.querySelector(".one-astray")).toBeNull();
      expect(localStorage.getItem("arcadia.one.astray")).toBeNull();
    });

    it("notices a subject whose project is gone", async () => {
      const gone = { slug: "retired", about: { kind: "card" as const, id: "c-1" }, label: "Pick the logo" };
      sessionStorage.setItem("arcadia.one.about", JSON.stringify(gone));
      localStorage.setItem(`arcadia:kept:one:retired:${threadKey(gone.about)}`, "Words about the logo");
      open = [];
      await draw();
      expect(dock().value).toBe("Words about the logo");
      expect(document.querySelector(".one-astray")?.textContent).toContain("“Pick the logo” isn't there any more");
    });

    it("keeps a subject that is still there, though it is no longer among the open requests", async () => {
      const kept = { slug: "ppn", about: { kind: "card" as const, id: "q" }, label: "Which blue" };
      localStorage.setItem("arcadia.one.about", JSON.stringify(kept));
      closed = [card("q", { project: "ppn", answer: { optionId: "x", note: null, answeredAt: "2026-12-27T00:00:00Z", by: "operator" } })];
      open = [];
      await draw();
      expect(document.querySelector(".one-dock .ask-about-text")?.textContent).toBe("Which blue");
      expect(document.querySelector(".one-astray")).toBeNull();
    });

    it("takes the words along when the operator moves the box to another subject", async () => {
      reshape = (portfolio) => ({
        ...portfolio,
        projects: portfolio.projects.map((project) => project.slug !== "ppn" ? project : {
          ...project,
          activeTasks: [{ id: "t-move", title: "Tidy the footer", persona: "ellis", state: "working", startedAt: new Date().toISOString(), pending: [] }]
        })
      });
      open = [];
      await draw();
      const box = dock();
      act(() => box.focus());
      await type(box, "Loose words first");
      const row = [...document.querySelectorAll<HTMLButtonElement>(".one-row")].find((el) => el.textContent?.includes("Tidy the footer"))!;
      await act(async () => row.click());
      await press("Talk about this");
      expect(dock().value).toBe("Loose words first");
      expect(document.querySelector(".one-dock .ask-about-text")?.textContent).toBe("Tidy the footer");
      expect(localStorage.getItem("arcadia:kept:one")).toBeNull();
      expect(localStorage.getItem(`arcadia:kept:one:ppn:${threadKey({ kind: "task", id: "t-move" })}`)).toBe("Loose words first");
      expect(JSON.parse(sessionStorage.getItem("arcadia.one.about")!).about.id).toBe("t-move");
    });
  });
});
