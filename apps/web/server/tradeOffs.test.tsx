import "../src/a11y/dom.ts";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { buildPersonaBrief } from "../../../src/loop/personas.ts";
import { checkTradeOffChange, TradeOffRefusal } from "../../../src/loop/tradeOffShape.ts";
import { tradeOffFile } from "../../../src/loop/tradeOffs.ts";
import { App } from "../src/App.tsx";
import { SourceProvider } from "../src/client/data.tsx";
import { createHttpSource } from "../src/client/http.ts";
import { href } from "../src/client/router.ts";
import { serveOperatorApp } from "./serve.ts";

const day = (minute: number) => new Date(Date.UTC(2026, 11, 21, 14, minute));
const nodeFetch = vi.hoisted(() => globalThis.fetch);
const site = "https://studio.example.com/";
const FIGURE = "About $1,800 a month from clinic renewals";

async function host(run: (api: LoopApi, source: ReturnType<typeof createHttpSource>, dirs: { stateDir: string; repo: string }, clock: (minute: number) => void) => Promise<void>) {
  const stateDir = mkdtempSync(join(tmpdir(), "operator-trade-offs-"));
  const repo = mkdtempSync(join(tmpdir(), "operator-trade-offs-repo-"));
  let now = day(0);
  const load = () => new LoopApi(stateDir, {}, () => now);
  const api = load();
  try {
    api.registerProject({ slug: "studio", title: "Studio", repoPath: repo });
    api.registerProject({ slug: "other", title: "Other", repoPath: repo });
    const served = await serveOperatorApp({ api: load(), stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" } });
    // The DOM harness blocks network. Only the test's own installed HTTP entry point answers: no account or payment service is reachable.
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => url.startsWith(served.url)
      ? nodeFetch(url, init) : Promise.reject(new Error("Outside the test's Operator host.")));
    try { await run(api, createHttpSource(served.url.replace(/\/$/, "")), { stateDir, repo }, (minute) => { now = day(minute); }); }
    finally {
      vi.unstubAllGlobals();
      await new Promise((resolve) => served.server.close(resolve));
    }
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

it("stays off until the operator turns it on for one Project, compares two pieces of work from typed figures only, and turns off in one press", async () => {
  await host(async (api, source, { stateDir, repo }, clock) => {
    const plan = api.addPlan("studio", { title: "Repair intake", outcome: "Clinics can send forms." });
    const repair = api.addTask("studio", { planId: plan.id, title: "Fix the intake retry", acceptance: ["Forms send."], persona: "ellis" });
    const beta = api.addTask("studio", { planId: plan.id, title: "Ship the MIDI beta", acceptance: ["Testers can install."], persona: "ellis" });

    // Off by default, per Project, and nothing is stored or shown.
    expect((await source.vision!("studio")).tradeOffs).toEqual([{ project: "studio", title: "Studio", on: false, changedAt: null, kept: 0 }]);
    expect((await source.vision!()).tradeOffs).toEqual([]);
    await expect(source.changeTradeOffs!("studio", { kind: "compare", a: repair.id, b: beta.id })).rejects.toThrow(/Turn money trade-offs on/);
    expect(existsSync(tradeOffFile(stateDir))).toBe(false);

    const before = { project: JSON.stringify(api.store.readProject("studio")), cards: JSON.stringify(api.store.readCards()) };
    clock(5);
    expect(await source.changeTradeOffs!("studio", { kind: "on" })).toMatchObject({ on: true, compare: null });
    expect((await source.vision!("other")).tradeOffs).toMatchObject([{ on: false }]);
    await source.changeTradeOffs!("studio", { kind: "compare", a: repair.id, b: beta.id });
    await source.changeTradeOffs!("studio", { kind: "figure", work: repair.id, factor: "income-at-risk", figure: FIGURE,
      source: "Renewal invoices I counted", asOf: "2026-12-20", uncertainty: "Could be half that" });
    await expect(source.changeTradeOffs!("studio", { kind: "figure", work: beta.id, factor: "ongoing-cost", figure: "  ",
      source: "Guess", asOf: "2026-12-20", uncertainty: "High" })).rejects.toThrow(/keep it unknown/);

    const board = await source.vision!("studio");
    const view = board.tradeOffs![0];
    if (!view.on || !view.compare) throw new Error("Expected the comparison.");
    expect(view.unknown).toBe(7);
    expect(view.compare.map((c) => c.title)).toEqual(["Fix the intake retry", "Ship the MIDI beta"]);
    expect(view.compare[0].rows.map((r) => r.label)).toEqual(["Income at risk", "Time to market", "Ongoing cost", "Future value"]);
    expect(view.compare[0].rows[0].value).toEqual({ figure: FIGURE, source: "Renewal invoices I counted", asOf: "2026-12-20", uncertainty: "Could be half that", enteredAt: day(5).toISOString() });
    // Missing figures are null, never 0.
    expect(view.compare.flatMap((c) => c.rows).filter((r) => r.value === null)).toHaveLength(7);
    expect(JSON.stringify(view.compare)).not.toMatch(/"value":0|"figure":"0"/);
    expect((await source.vision!()).tradeOffs!.map((v) => v.project)).toEqual(["studio"]);

    // The figures stay on the host, out of the repository and out of a worker's brief; work order and cards are untouched.
    expect(statSync(tradeOffFile(stateDir)).mode & 0o777).toBe(0o600);
    expect(readdirSync(repo)).toEqual([]);
    const record = api.store.readProject("studio")!;
    expect(JSON.stringify(record)).toBe(before.project);
    expect(JSON.stringify(api.store.readCards())).toBe(before.cards);
    const brief = buildPersonaBrief({ project: record, plan: record.plans[0], task: record.tasks[0], attemptId: "att_x", memoryIndex: null, skills: [] });
    expect(brief).not.toContain("1,800");
    expect(brief).not.toContain("Renewal invoices");

    window.history.replaceState(null, "", href({ name: "vision", project: "studio" }));
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () => root.render(<SourceProvider source={source} overHttp><App /></SourceProvider>));
      const section = () => node.querySelector("section[aria-labelledby='trade-offs']");
      await vi.waitFor(async () => { await settle(); expect(section()?.textContent).toContain(FIGURE); }, { timeout: 5000 });
      const text = section()!.textContent;
      expect(text).toContain("Source · Renewal invoices I counted · as of 2026-12-20");
      expect(text).toContain("Uncertainty · Could be half that");
      expect(text).toContain("7 of 8 figures unknown.");
      expect(text.match(/Unknown · no figure given/g)).toHaveLength(7);
      const rows = [...section()!.querySelectorAll("dl")].map((dl) => dl.textContent).join(" ");
      expect(rows).not.toMatch(/\$0|caused|because of the release/i);

      const off = [...section()!.querySelectorAll("button")].find((b) => b.textContent === "Turn off money trade-offs")!;
      await act(async () => off.click());
      await vi.waitFor(async () => { await settle(); expect(section()?.textContent).toContain("Turn on money trade-offs"); }, { timeout: 5000 });
      expect(section()!.textContent).not.toContain(FIGURE);
      expect(section()!.textContent).toContain("1 figure is kept from before, hidden while off.");
    } finally {
      await act(async () => root.unmount());
      node.remove();
    }
    expect(JSON.stringify(await source.vision!("studio"))).not.toContain("1,800");
    expect((await source.vision!()).tradeOffs).toEqual([]);
    expect(readFileSync(tradeOffFile(stateDir), "utf8")).toContain("1,800");
    await source.changeTradeOffs!("studio", { kind: "forget" });
    expect(existsSync(tradeOffFile(stateDir))).toBe(false);
    expect(JSON.stringify(api.store.readProject("studio"))).toBe(before.project);
  });
});

it("shows an open customer outage beside the work that references it, as a record and not as income", async () => {
  await host(async (api, source, _dirs, clock) => {
    api.updateSettings("studio", { releases: [{ kind: "site", url: site }] });
    const app = async () => null;
    await api.checkReleases({ app, site: async () => ({ status: 200, body: "<title>Studio</title>" }) });
    for (const minute of [5, 10, 15]) {
      clock(minute);
      await api.checkProductHealth({ app, site: async (url) => url === site ? { status: 503, body: "" } : { status: 200, body: "<title>Example Domain</title>" } });
    }
    const alert = api.listCards({ project: "studio", open: true }).find((c) => c.kind === "product-outage")!;
    const plan = api.addPlan("studio", { title: "Restore checkout", outcome: "Customers can pay." });
    const fix = api.addTask("studio", { planId: plan.id, title: `Fix checkout [outage:${alert.id}]`, acceptance: ["Tests: checkout passes"], persona: "ellis" });
    const other = api.addTask("studio", { planId: plan.id, title: "Polish the footer", acceptance: ["Looks right."], persona: "ellis" });
    await source.changeTradeOffs!("studio", { kind: "on" });
    const view = await source.changeTradeOffs!("studio", { kind: "compare", a: plan.id, b: other.id });
    if (!view.on || !view.compare) throw new Error("Expected the comparison.");
    expect(view.compare[0]).toMatchObject({ kind: "plan", outages: [{ id: alert.id, since: day(5).toISOString() }] });
    expect(view.compare[1].outages).toEqual([]);
    expect(view.compare.flatMap((c) => c.rows).every((r) => r.value === null)).toBe(true);
    expect(view.unknown).toBe(8);
    expect(view.choices.map((c) => c.id)).toEqual([plan.id, fix.id, other.id]);
  });
});

it("refuses a figure without its source, date or uncertainty and never turns a blank into zero", () => {
  const base = { kind: "figure", work: "t1", factor: "income-at-risk", figure: "$200", source: "My notes", asOf: "2026-12-01", uncertainty: "Rough" };
  expect(checkTradeOffChange(base)).toEqual(base);
  for (const missing of [{ figure: "" }, { figure: undefined }, { source: " " }, { uncertainty: "" }, { asOf: "" }, { asOf: "2026-02-30" }, { factor: "profit" }]) {
    expect(() => checkTradeOffChange({ ...base, ...missing })).toThrow(TradeOffRefusal);
  }
  expect(() => checkTradeOffChange({ kind: "compare", a: "t1", b: "t1" })).toThrow(/two different/);
  expect(() => checkTradeOffChange({ kind: "spend" })).toThrow(TradeOffRefusal);
});
