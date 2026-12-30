import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import type { CriterionCheck } from "../../../src/loop/types.ts";
import { App } from "../src/App.tsx";
import { SourceProvider } from "../src/client/data.tsx";
import { createHttpSource } from "../src/client/http.ts";
import { serveOperatorApp } from "./serve.ts";

const day = (minute: number) => new Date(Date.UTC(2026, 11, 21, 14, minute));
const at = (minute: number) => day(minute).toISOString();
const site = "https://studio.example.com/";
const other = "https://other.example.com/";
const version = (number: number) => ({ status: 200, body: `<title>Studio version ${number}</title>` });
const nodeFetch = vi.hoisted(() => globalThis.fetch);

async function host(run: (api: LoopApi, source: ReturnType<typeof createHttpSource>, clock: (minute: number) => void) => Promise<void>) {
  const stateDir = mkdtempSync(join(tmpdir(), "operator-recovery-"));
  let now = day(0);
  const load = () => new LoopApi(stateDir, { ARCADIA_LOOP: "1" }, () => now);
  const api = load();
  try {
    api.registerProject({ slug: "studio", title: "Studio", repoPath: stateDir });
    api.registerProject({ slug: "other", title: "Other", repoPath: stateDir });
    const served = await serveOperatorApp({ api: load(), stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "1" } });
    // The DOM harness blocks network. Only let this test call its own installed HTTP entry point.
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => url.startsWith(served.url)
      ? nodeFetch(url, init) : Promise.reject(new Error("Outside the test's Operator host.")));
    try { await run(api, createHttpSource(served.url.replace(/\/$/, "")), (minute) => { now = day(minute); }); }
    finally {
      vi.unstubAllGlobals();
      await new Promise((resolve) => served.server.close(resolve));
    }
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
}

it("follows a host-recorded outage in the installed Vision route, keeping green tests and a release open until customers are verified", async () => {
  await host(async (api, source, clock) => {
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    const watch = (url: string) => ({ kind: "site" as const, url, version: "version (\\d+)" });
    api.updateSettings("studio", { releases: [watch(site), watch(other)] });
    const app = async () => null;
    const readVersion = (n: number) => async () => version(n);
    await api.checkReleases({ app, site: readVersion(1) });
    await api.checkProductHealth({ app, site: readVersion(1) });
    const outage = async (url: string) => url === site || url === other ? { status: 503, body: "" } : { status: 200, body: "<title>Example Domain</title>" };
    for (const minute of [5, 10, 15]) {
      clock(minute);
      await api.checkProductHealth({ app, site: outage });
    }
    const alert = api.listCards({ project: "studio", open: true }).find((c) => c.links.includes(site))!;
    expect(alert.kind).toBe("product-outage");
    const result = alert.outageInvestigation!;
    expect(result.finding).toContain("between 2026-12-21 14:00 UTC and 2026-12-21 14:05 UTC");
    expect(alert.body).toContain(`${result.finding} ${result.next}`);
    const byChannel = async () => (await source.vision!("studio")).productRecoveries!.find((r) => r.channel === `site:${site}`)!;
    expect(await byChannel()).toMatchObject({ status: "open", harm: { at: at(5) }, reproduction: { at: at(15) }, tests: [], approvals: [], release: null, customers: [] });
    expect((await source.vision!("other")).productRecoveries).toEqual([]);

    const plan = api.addPlan("studio", { title: "Restore the customer path", outcome: "Customers can finish checkout." });
    const tests = "Tests: checkout regression passes";
    const customers = "Customers: complete checkout on the public site";
    const task = api.addTask("studio", { planId: plan.id, title: `Fix checkout [outage:${alert.id}]`, acceptance: [tests, customers], persona: "quinn" });
    const report = (minute: number, checks: CriterionCheck[]) => api.store.updateProject("studio", (project) => {
      project.tasks.find(({ id }) => id === task.id)!.attempts.push({
        id: `att_${minute}`, persona: "quinn", workerId: null, startedAt: at(15), endedAt: at(minute),
        outcome: "done", summary: "Checked checkout.", links: [], report: { checks }
      });
    });
    report(16, [{ criterion: tests, met: "yes", evidence: "Checkout worked in the regression suite." },
      { criterion: customers, met: "yes", evidence: "Pre-release preview completed checkout." }]);
    const { card: approval } = api.store.updateCards((file) => raiseCard(file, {
      project: "studio", taskId: task.id, kind: "needs-you", questionKey: "host-deploy:att_publish",
      title: "Deploy checkout repair?", body: "Put the repair live.", options: [
        { id: "allow", label: "Allow once", consequence: "Deploy the repair." },
        { id: "deny", label: "Don’t allow", consequence: "Leave the host unchanged." }
      ]
    }, day(17)));
    clock(18);
    api.answerCard(approval.id, { optionId: "allow" });
    for (const minute of [20, 21]) {
      clock(minute);
      await api.checkReleases({ app, site: async (url) => version(url === site ? 2 : 1) });
    }
    expect(await byChannel()).toMatchObject({
      status: "open", tests: [{ record: "Attempt att_16", at: at(16) }], approvals: [{ card: approval.id, at: at(18), detail: expect.stringContaining("Operator allowed") }],
      release: { record: "Release record · release 2", at: at(20) }, releaseCheck: { at: at(21) }, customers: [],
      investigation: result.finding, next: { investigation: result.next }
    });
    const unrelated = (await source.vision!()).productRecoveries!.find((r) => r.channel === `site:${other}`)!;
    expect(unrelated).toMatchObject({ status: "open", tests: [], approvals: [], release: null });

    clock(25);
    await api.checkProductHealth({ app, site: async (url) => url === site ? version(2) : outage(url) });
    expect(api.listCards().find(({ id }) => id === alert.id)?.answer?.answeredAt).toBe(at(25));
    expect(await byChannel()).toMatchObject({ status: "open", customers: [{ record: "Product health", at: at(25) }], next: { owner: "Quinn", investigation: expect.stringContaining("complete checkout") } });
    report(26, [{ criterion: customers, met: "no", evidence: "The last step still fails on mobile." }]);
    expect(await byChannel()).toMatchObject({ status: "open", customers: [expect.anything(), { at: at(26), detail: expect.stringContaining("still fails") }] });
    report(27, [{ criterion: customers, met: "yes", evidence: "Completed checkout from a phone on the public site." }]);
    expect(await byChannel()).toMatchObject({ status: "recovered", next: null, customers: [expect.anything(), { at: at(27), task: task.id }] });

    window.history.replaceState(null, "", "/#/vision/milestone/M5/F10");
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () => root.render(<SourceProvider source={source} overHttp><App /></SourceProvider>));
      await vi.waitFor(async () => {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
        expect(node.textContent).toContain("Recovery confirmed");
      }, { timeout: 5000 });
      const rows = node.querySelector("section[aria-labelledby='product-recoveries']")!;
      expect(rows.textContent).toContain("Recovery confirmed");
      const timeline = [...rows.querySelectorAll("article")].find((item) => item.textContent?.includes("Recovery confirmed"))!;
      timeline.querySelector("summary")!.click();
      expect(timeline.querySelector("details")?.open).toBe(true);
      expect([...timeline.querySelectorAll("h4")].map((entry) => entry.textContent)).toEqual(["Customer harm", "Reproduction", "Tests", "Approval", "Release", "After release"]);
      expect(timeline.querySelector(`time[datetime='${at(27)}']`)).not.toBeNull();
      expect(timeline.textContent).toContain("Completed checkout from a phone on the public site.");
      expect(timeline.textContent).toContain(result.finding);
      expect(rows.textContent).toContain(result.next);
      expect(rows.textContent).toContain("No linked test results recorded.");
    } finally {
      await act(async () => root.unmount());
      node.remove();
    }
  });
});

it("runs the investigation on the app's startup health check and keeps the same receipt on restart", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "operator-investigation-restart-"));
  let now = day(0);
  const env = { ARCADIA_OPERATOR_APP: "1", ARCADIA_LOOP: "1" };
  const load = () => new LoopApi(stateDir, env, () => now);
  const api = load();
  const readers = { app: async () => null, site: async (url: string) => url === site
    ? { status: 503, body: "" } : { status: 200, body: "<title>Example Domain</title>" } };
  try {
    api.registerProject({ slug: "studio", title: "Studio", repoPath: stateDir });
    api.store.updateConfig((config) => ({ ...config, enabled: true }));
    api.updateSettings("studio", { releases: [{ kind: "site", url: site }] });
    await api.checkProductHealth(readers);
    now = day(5);
    await api.checkProductHealth(readers);
    expect(api.listCards()).toEqual([]);
    for (const minute of [10, 15]) {
      now = day(minute);
      const app = load();
      const check = vi.fn(() => app.checkProductHealth(readers));
      const served = await serveOperatorApp({ api: app, stateDir, port: 0, env, productHealth: { check, everyMs: 300_000 } });
      try {
        await check.mock.results[0]?.value;
        expect(check).toHaveBeenCalledTimes(1);
        const [request] = app.listCards();
        expect(app.listCards()).toHaveLength(1);
        expect(request.outageInvestigation).toMatchObject({ startedAt: at(10), finding: expect.stringContaining("found no clue") });
        expect(app.store.requireProject("studio").startsByDay).toEqual({ "2026-12-21": 1 });
      } finally {
        await new Promise((resolve) => served.server.close(resolve));
      }
    }
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

it("keeps an outage open when its watch is removed and recognizes a false alarm that closed itself", async () => {
  await host(async (api, source, clock) => {
    api.updateSettings("studio", { releases: [{ kind: "site", url: site }] });
    await api.checkReleases({ app: async () => null, site: async () => version(1) });
    api.updateSettings("other", { releases: [{ kind: "app-store", bundleId: "com.example.unlisted" }] });
    const readers = { app: async () => null, site: async (url: string) => url === site ? { status: 503, body: "" } : { status: 200, body: "<title>Example Domain</title>" } };
    for (const minute of [5, 10, 15]) {
      clock(minute);
      await api.checkProductHealth(readers);
    }
    expect((await source.vision!()).productRecoveries?.map(({ status }) => status)).toEqual(["open", "open"]);
    clock(20);
    await api.checkReleases(readers);
    api.updateSettings("studio", { releases: [] });
    await api.checkProductHealth(readers);
    expect((await source.vision!("studio")).productRecoveries).toMatchObject([{
      status: "open", next: { owner: "Rowan", investigation: expect.stringContaining("watch was removed") },
      customers: [{ at: at(20), detail: expect.stringContaining("unverified") }]
    }]);
    expect((await source.vision!("other")).productRecoveries).toMatchObject([{
      status: "false-alarm", next: null, customers: [{ at: at(20), detail: expect.stringContaining("alert closed itself") }]
    }]);
    expect(api.listCards().filter(({ kind }) => kind === "product-outage").map(({ answer }) => answer?.by)).toEqual(["arcadia", "arcadia"]);

    // A settled card can outlive the record that would establish why it settled.
    rmSync(join(api.store.stateDir, "product-health.json"));
    expect((await source.vision!("studio")).productRecoveries).toMatchObject([{
      status: "open", reproduction: null, customers: [], next: { investigation: expect.stringContaining("missing product health record") }
    }]);
  });
});
