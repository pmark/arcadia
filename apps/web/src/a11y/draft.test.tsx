/**
 * The shared draft in the Operator app, end to end: the Draft panel in jsdom,
 * the real host in process over a throwaway loop state, and a coding agent
 * played by its own draft service on the same state. Operator-only use,
 * split-screen (the conversation and Plans side by side), keyboard, a narrow
 * screen, a dropped stream and the changes it missed, conflicts, Why, and the
 * visible update latency from the durable write. Fixtures only.
 */
const net = vi.hoisted(() => ({ fetch: globalThis.fetch, port: 0 }));
import { viewport } from "./dom.ts";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import axe from "axe-core";
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";

const { LoopApi } = await import("../../../../src/loop/api.ts");
const { LoopStore } = await import("../../../../src/loop/store.ts");
const { ProjectDrafts } = await import("../../../../src/loop/drafts.ts");
const { operatorAppHandler } = await import("../../server/host.ts");
const { SourceProvider } = await import("../client/data.tsx");
const { AnnouncerProvider } = await import("../client/announcer.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { DraftPanel } = await import("../components/DraftPanel.tsx");
const { draftLatency, resetDraftLatency } = await import("../client/drafts.ts");

const base = () => `http://127.0.0.1:${net.port}`;

/** The browser's EventSource, as much as client/drafts.ts uses: it reconnects by itself and sends Last-Event-ID. */
class TestEventSource {
  static all: TestEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  private res: IncomingMessage | null = null;
  private closed = false;
  private lastId: string | null = null;
  private handlers = new Map<string, ((e: MessageEvent<string>) => void)[]>();
  constructor(private readonly url: string) {
    TestEventSource.all.push(this);
    this.connect();
  }
  private connect() {
    const headers: Record<string, string> = this.lastId === null ? {} : { "last-event-id": this.lastId };
    const req = request(`${base()}${this.url}`, { headers }, (res) => {
      if (this.closed) return void res.destroy();
      this.res = res;
      this.readyState = 1;
      void act(() => this.onopen?.());
      let buf = "";
      res.on("data", (c: Buffer) => {
        buf += c.toString();
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut).split("\n");
          buf = buf.slice(cut + 2);
          const kind = block.find((l) => l.startsWith("event: "))?.slice(7);
          const data = block.find((l) => l.startsWith("data: "))?.slice(6);
          const id = block.find((l) => l.startsWith("id: "))?.slice(4);
          if (id !== undefined) this.lastId = id;
          if (kind && data) for (const fn of this.handlers.get(kind) ?? []) void act(() => fn({ data } as MessageEvent<string>));
        }
      });
      res.on("close", () => this.lost());
    });
    req.on("error", () => this.lost());
    req.end();
  }
  private lost() {
    if (this.closed || this.readyState === 0) return;
    this.readyState = 0;
    void act(() => this.onerror?.());
    setTimeout(() => !this.closed && this.connect(), 150);
  }
  /** The network drops: the browser would try again on its own. */
  drop() {
    this.res?.destroy();
  }
  addEventListener(kind: string, fn: (e: MessageEvent<string>) => void) {
    this.handlers.set(kind, [...(this.handlers.get(kind) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
    this.res?.destroy();
  }
}

let server: Server;
let stateDir: string;
let tmp: string;
let api: InstanceType<typeof LoopApi>;
let agentDrafts: InstanceType<typeof ProjectDrafts>;
let root: Root | null = null;
let slugN = 0;
const messages: ConversationMessage[] = [];

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "arcadia-draft-ui-"));
  stateDir = path.join(tmp, "state");
  api = new LoopApi(stateDir);
  agentDrafts = new ProjectDrafts(new LoopStore(stateDir));
  const source = { conversation: async (slug: string) => messages.filter((m) => m.project === slug) } as unknown as OperatorSource;
  server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist", drafts: new ProjectDrafts(new LoopStore(stateDir)), draftStreamIntervalMs: 25, authenticateActivation: () => true }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  net.port = (server.address() as AddressInfo).port;
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    if (!input.startsWith("/")) return net.fetch(input, init);
    const headers = new Headers(init?.headers);
    if (init?.method === "POST") headers.set("origin", base());
    return net.fetch(`${base()}${input}`, { ...init, headers });
  }) as typeof fetch;
  (globalThis as Record<string, unknown>).EventSource = TestEventSource;
  (window as unknown as Record<string, unknown>).EventSource = TestEventSource;
  axe.configure({ checks: [{ id: "label-content-name-mismatch", options: { occurrenceThreshold: 0 } }] });
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  for (const es of TestEventSource.all.splice(0)) es.close();
  viewport.phone = false;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** A fresh Project for each test: Number Trek replayed under its own slug. */
function project(): string {
  const slug = `number-trek-${(slugN += 1)}`;
  const repo = path.join(tmp, slug);
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  api.registerProject({ slug, title: "Number Trek", repoPath: repo });
  return slug;
}

function show(...panels: [string, "conversation" | "plans" | "docs"][]) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <SourceProvider source={createFixtureSource()} overHttp>
        <AnnouncerProvider>
          <main>
            <h1>Number Trek</h1>
            {panels.map(([slug, place]) => (
              <div key={place} data-pane={place}>
                <DraftPanel project={slug} place={place} />
              </div>
            ))}
          </main>
        </AnnouncerProvider>
      </SourceProvider>
    )
  );
}

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function until<T>(fn: () => T | null | undefined | false, what: string, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}. Page: ${document.body.textContent?.slice(0, 600)}`);
    await tick();
  }
}

const pane = (place: string) => document.querySelector<HTMLElement>(`[data-pane="${place}"]`)!;
const buttons = (within: ParentNode, name: string | RegExp) =>
  [...within.querySelectorAll("button")].filter((b) => (typeof name === "string" ? b.textContent?.trim() === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? "")));
const button = (within: ParentNode, name: string | RegExp) => {
  const b = buttons(within, name)[0];
  if (!b) throw new Error(`No button ${String(name)} in ${within instanceof HTMLElement ? within.textContent : ""}`);
  return b;
};
const click = (b: HTMLElement) => act(async () => b.click());
const valueOf = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
function type(input: HTMLInputElement, text: string) {
  act(() => {
    valueOf.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const addBox = (within: ParentNode) => within.querySelector<HTMLInputElement>(".draft-add input")!;
const add = async (within: ParentNode, text: string) => {
  type(addBox(within), text);
  await click(button(within, "Add"));
  await tick();
};
const items = (within: ParentNode) => [...within.querySelectorAll(".draft-item .draft-text")].map((e) => e.firstChild?.textContent ?? "");
const live = (place = "plans") => until(() => pane(place).querySelector('[data-link="live"]'), "the live stream");

describe("Operator alone", () => {
  it("hints quietly, asks once at the first meaningful save, and remembers the answer for the Project", async () => {
    const slug = project();
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    expect(p.querySelector(".draft-hint")?.textContent).toMatch(/asked once before anything is kept/);
    expect(p.querySelector(".draft-ask")).toBeNull();
    await add(p, "One continuous journey");
    // The ask, and nothing kept yet: not even the words.
    await until(() => p.querySelector(".draft-ask"), "the one-time ask");
    expect(agentDrafts.context(slug)).toMatchObject({ revision: 0, consent: { operator: null } });
    expect(addBox(p).value).toBe("One continuous journey");
    await click(button(p, "Keep"));
    await until(() => items(p).includes("One continuous journey"), "the kept choice");
    expect(p.querySelector(".draft-ask")).toBeNull();
    expect(agentDrafts.context(slug).consent.operator).toBe("on");
    // Remembered for the Project, on every surface: a fresh view asks nothing.
    act(() => root!.unmount());
    show([slug, "docs"]);
    await live("docs");
    await until(() => items(pane("docs")).includes("One continuous journey"), "the Docs view");
    expect(pane("docs").querySelector(".draft-ask, .draft-hint")).toBeNull();
  });

  it("Don't keep keeps nothing and isn't asked again; only Sharing turns it back on", async () => {
    const slug = project();
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    await add(p, "Levels");
    await click(button(p, "Don't keep"));
    await until(() => agentDrafts.context(slug).consent.operator === "off", "consent off");
    expect(agentDrafts.context(slug).revision).toBe(0);
    await until(() => p.querySelector(".draft-ask") === null, "the ask to go");
    expect(addBox(p).disabled).toBe(true);
    await click(button(p, "Off"));
    await until(() => agentDrafts.context(slug).consent.operator === "on", "consent back on from Sharing");
  });

  it.each(["Edit", "Remove"])("keeps the observed revision when Keep retries %s after a live update", async (operation) => {
    const slug = project();
    agentDrafts.setConsent(slug, "agents", "on", "cli");
    const by = { surface: "claude" as const, name: "Ellis" };
    const made = agentDrafts.submit(slug, { requestId: `consent-add-${slug}`, baseRevision: 0, by, ops: [{ op: "add", kind: "choice", text: "Original choice" }] });
    const id = made.itemIds[0]!;
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    await click(button(p, new RegExp(`^${operation}: Original choice$`)));
    if (operation === "Edit") {
      const box = p.querySelector<HTMLInputElement>(".draft-edit input")!;
      type(box, "Operator correction");
      await act(async () => box.form!.requestSubmit());
    }
    await until(() => p.querySelector(".draft-ask"), "the pending write's consent question");
    expect(agentDrafts.context(slug)).toMatchObject({ revision: 1, consent: { operator: null, agents: "on" } });
    agentDrafts.submit(slug, { requestId: `consent-race-${slug}`, baseRevision: 1, by, ops: [{ op: "edit", id, text: "Agent correction" }] });
    await until(() => items(p).includes("Agent correction"), "the agent's intervening edit");
    await click(button(p, "Keep"));
    const answer = operation === "Edit" ? /both versions are shown/ : /Someone changed it just now/;
    await until(() => answer.test(p.textContent ?? ""), "the pending write's result");
    const view = agentDrafts.context(slug, 2);
    expect(view.consent).toEqual({ operator: "on", agents: "on" });
    expect(view.design.items[0]).toMatchObject({ id, text: "Agent correction", by });
    expect(view.changes).toMatchObject(operation === "Edit" ? [{ baseRevision: 1, by: { surface: "operator" } }] : []);
    if (operation === "Edit") {
      expect(view.design.items[0]?.conflicts).toMatchObject([{ value: "Operator correction", by: { surface: "operator" } }]);
    }
  });

  it("corrects, excludes and revokes in place, by keyboard, with focus where the operator put it", async () => {
    const slug = project();
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    await add(p, "Levels");
    await add(p, "Map the journey");
    await until(() => items(p).length === 2, "two items");
    // Edit opens a box that takes focus; Escape cancels and focus goes back to Edit.
    const edit = button(p, /^Edit: Levels/);
    await click(edit);
    const box = await until(() => p.querySelector<HTMLInputElement>(".draft-edit input"), "the edit box");
    expect(document.activeElement).toBe(box);
    act(() => void box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await tick();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit: Levels");
    // Enter in the box saves the correction.
    await click(button(p, /^Edit: Levels/));
    const box2 = p.querySelector<HTMLInputElement>(".draft-edit input")!;
    type(box2, "One continuous journey");
    await act(async () => box2.form!.requestSubmit());
    await until(() => items(p).includes("One continuous journey"), "the correction");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit: One continuous journey");
    // Remove excludes it.
    await click(button(p, /^Remove: Map the journey/));
    await until(() => !items(p).includes("Map the journey"), "the removal");
    expect(agentDrafts.context(slug).design.removedCount).toBe(1);
    // Every control is a native button, input or select: reachable by Tab, none taken out of order.
    expect(p.querySelectorAll("[tabindex]").length).toBe(0);
    // Revoke under Sharing.
    await click(button(p, "On"));
    await until(() => agentDrafts.context(slug).consent.operator === "off", "revoked");
    expect(agentDrafts.context(slug).design.items.map((i) => i.text)).toEqual(["One continuous journey"]);
  });
});

describe("split screen: the conversation and Plans together", () => {
  it("shows a coding agent's new steps in both, without refresh, scroll jumps or stealing focus, under a second at p95", async () => {
    const slug = project();
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    agentDrafts.setConsent(slug, "agents", "on", "cli");
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const scrolledTo = vi.spyOn(window, "scrollTo");
    show([slug, "conversation"], [slug, "plans"]);
    await live("plans");
    await live("conversation");
    resetDraftLatency();
    // The operator is typing in Plans while the agent works.
    const box = addBox(pane("plans"));
    act(() => box.focus());
    type(box, "half a thou");
    let revision = 0;
    for (let i = 0; i < 12; i++) {
      const r = agentDrafts.submit(slug, { requestId: `agent-step-${slug}-${i}`, baseRevision: revision, by: { surface: "claude", name: "Ellis" }, ops: [{ op: "add", kind: "step", text: `Step ${i + 1}` }] });
      revision = r.headRevision;
      await until(() => items(pane("plans")).includes(`Step ${i + 1}`), `step ${i + 1} in Plans`);
    }
    await until(() => pane("conversation").querySelector("summary")?.textContent?.includes("12 items"), "the conversation's summary");
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("half a thou");
    expect(scrolled).not.toHaveBeenCalled();
    expect(scrolledTo).not.toHaveBeenCalled();
    expect(pane("plans").querySelector(".draft-readiness")?.textContent).toMatch(/Draft Plan: 12 steps · needs a title/);
    // Said once, politely, by the app's one live region.
    await until(() => document.querySelector("[data-announcer]")?.textContent?.includes("New draft step from Ellis (Claude Code)"), "the announcement");
    // Readiness is quiet: no Start, no card.
    agentDrafts.submit(slug, { requestId: `agent-title-${slug}`, baseRevision: revision, by: { surface: "claude" }, ops: [{ op: "title", text: "Number Trek journey" }] });
    await until(() => pane("plans").querySelector('.draft-readiness[data-ready="true"]'), "ready to review");
    expect(buttons(document, /start/i)).toEqual([]);
    expect(api.listCards({ project: slug })).toEqual([]);
    expect(api.store.readProject(slug)!.plans).toEqual([]);
    const measured = draftLatency()!;
    console.info(`[draft-ui] visible update latency from durable receipt: p95 ${measured.p95} ms over ${measured.count} drawn updates`);
    expect(measured.count).toBeGreaterThanOrEqual(12);
    expect(measured.p95).toBeLessThan(1000);
  });

  it("comes back after a dropped stream with the changes it missed", async () => {
    const slug = project();
    agentDrafts.setConsent(slug, "agents", "on", "cli");
    show([slug, "plans"]);
    await live();
    const stream = TestEventSource.all.at(-1)!;
    stream.drop();
    await until(() => pane("plans").querySelector('[data-link="reconnecting"]'), "reconnecting shown");
    agentDrafts.submit(slug, { requestId: `missed-1-${slug}`, baseRevision: 0, by: { surface: "codex" }, ops: [{ op: "add", kind: "choice", text: "Missed while away" }] });
    agentDrafts.submit(slug, { requestId: `missed-2-${slug}`, baseRevision: 1, by: { surface: "opencode" }, ops: [{ op: "add", kind: "step", text: "Also missed" }] });
    await until(() => items(pane("plans")).includes("Also missed") && items(pane("plans")).includes("Missed while away"), "the missed changes");
    await live();
  });
});

describe("conflicts and Why", () => {
  it("shows a conflict on its item, lets other work go on, and settles it in place", async () => {
    const slug = project();
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    agentDrafts.setConsent(slug, "agents", "on", "cli");
    const made = agentDrafts.submit(slug, { requestId: `c-add-${slug}`, baseRevision: 0, by: { surface: "operator" }, ops: [{ op: "add", kind: "choice", text: "Levels" }, { op: "add", kind: "choice", text: "Bright colours" }] });
    const id = made.itemIds[0]!;
    agentDrafts.submit(slug, { requestId: `c-op-${slug}`, baseRevision: 1, by: { surface: "operator" }, ops: [{ op: "edit", id, text: "One journey" }] });
    agentDrafts.submit(slug, { requestId: `c-agent-${slug}`, baseRevision: 1, by: { surface: "claude", name: "Ellis" }, ops: [{ op: "edit", id, text: "Two chapters" }] });
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    const conflict = await until(() => p.querySelector(`[data-item="${id}"] .draft-conflict`), "the conflict on its item");
    expect(conflict.textContent).toContain("“Two chapters” · Ellis (Claude Code)");
    expect(p.querySelectorAll(".draft-conflict").length).toBe(1);
    expect(p.querySelector(".draft-readiness")?.textContent).toMatch(/one conflict settled/);
    // Unrelated work continues.
    await add(p, "Calm sounds");
    await until(() => items(p).includes("Calm sounds"), "an unrelated add");
    await click(button(conflict, "Use this"));
    await until(() => items(p).includes("Two chapters") && !p.querySelector(".draft-conflict"), "the conflict settled");
  });

  it("refreshes the choices when a second conflict arrives during Use this", async () => {
    const slug = project();
    const operator = { surface: "operator" as const };
    const by = { surface: "claude" as const, name: "Ellis" };
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    agentDrafts.setConsent(slug, "agents", "on", "cli");
    const made = agentDrafts.submit(slug, { requestId: `resolve-add-${slug}`, baseRevision: 0, by, ops: [{ op: "add", kind: "choice", text: "Levels" }] });
    const id = made.itemIds[0]!;
    agentDrafts.submit(slug, { requestId: `resolve-keep-${slug}`, baseRevision: 1, by: operator, ops: [{ op: "edit", id, text: "One journey" }] });
    agentDrafts.submit(slug, { requestId: `resolve-first-${slug}`, baseRevision: 1, by, ops: [{ op: "edit", id, text: "Two chapters" }] });
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    await until(() => p.querySelector(".draft-conflict")?.textContent?.includes("Two chapters"), "the first conflict");
    const fetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      if (String(input).endsWith("/drafts/submit")) {
        spy.mockRestore();
        agentDrafts.submit(slug, { requestId: `resolve-second-${slug}`, baseRevision: 1, by, ops: [{ op: "edit", id, text: "Three chapters" }] });
      }
      return fetch(input, init);
    });
    await click(button(p, "Use this"));
    await until(() => /Someone changed it just now/.test(p.textContent ?? ""), "the stale-choice refusal");
    await until(() => p.querySelector(".draft-conflict")?.textContent?.includes("Three chapters"), "the refreshed conflict choices");
    expect(agentDrafts.context(slug)).toMatchObject({
      revision: 4, design: { items: [{ text: "One journey", conflicts: [{ value: "Two chapters" }, { value: "Three chapters" }] }] }
    });
    await click(button(p, "Use this"));
    await until(() => items(p).includes("Two chapters") && !p.querySelector(".draft-conflict"), "the fresh choice");
  });

  it("reads only the item's own exchange on demand, apart from intent and evidence, and says when it can't", async () => {
    const slug = project();
    messages.push(
      { id: `w1-${slug}`, project: slug, at: "2026-12-15T10:00:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "No grades, just a journey." }] },
      { id: `w2-${slug}`, project: slug, at: "2026-12-15T10:00:04Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Kept: no grades." }] },
      { id: `w3-${slug}`, project: slug, at: "2026-12-15T10:05:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Private aside." }] }
    );
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    const r = agentDrafts.submit(slug, { requestId: `why-${slug}`, baseRevision: 0, by: { surface: "operator", name: "Rowan" }, ops: [{ op: "add", kind: "constraint", text: "No grades", source: `msg:w1-${slug}` }, { op: "add", kind: "choice", text: "Gone", source: "msg:never-was" }] });
    show([slug, "plans"]);
    await live();
    const p = pane("plans");
    const row = p.querySelector(`[data-item="${r.itemIds[0]}"]`)!;
    // Nothing is read until asked.
    expect(row.querySelector(".draft-why")).toBeNull();
    await click(button(row, "Why"));
    const why = await until(() => row.querySelector(".draft-why")?.textContent?.includes("What you said") && row.querySelector(".draft-why"), "Why");
    expect(why.textContent).toContain("No grades, just a journey.");
    expect(why.textContent).toContain("Context, not your words (rowan)");
    expect(why.textContent).not.toContain("Private aside");
    expect(button(row, "Why").getAttribute("aria-expanded")).toBe("true");
    const gone = p.querySelector(`[data-item="${r.itemIds[1]}"]`)!;
    await click(button(gone, "Why"));
    await until(() => gone.querySelector(".draft-why")?.textContent?.includes("can't be shown"), "the honest refusal");
  });
});

describe("a narrow screen", () => {
  it("draws the whole panel with no fixed widths and no accessibility violations", async () => {
    viewport.phone = true;
    const slug = project();
    agentDrafts.setConsent(slug, "operator", "on", "operator-app");
    agentDrafts.submit(slug, { requestId: `narrow-${slug}`, baseRevision: 0, by: { surface: "operator" }, ops: [{ op: "title", text: "Number Trek journey" }, { op: "add", kind: "choice", text: "One journey" }, { op: "add", kind: "step", text: "Sketch the map" }] });
    show([slug, "conversation"], [slug, "plans"]);
    await live();
    await until(() => items(pane("plans")).length === 2, "the items");
    expect([...document.querySelectorAll<HTMLElement>(".draft-panel [style]")].filter((e) => /width/.test(e.getAttribute("style") ?? ""))).toEqual([]);
    const result = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`)).toEqual([]);
  });
});
