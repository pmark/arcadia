import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../../src/loop/api.js";
import { ROUTES, fillPath, matchRoute } from "./routes.ts";
import { createOperatorHandler } from "../../server/handler.ts";
import { createLoopSource } from "../../server/loopSource.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { createHttpSource } from "../client/http.ts";
import type { OperatorSource } from "./operator.ts";

describe("operator routes", () => {
  it("matches every route by its own path and fills it back", () => {
    for (const [name, def] of Object.entries(ROUTES)) {
      const path = fillPath(def.path, { slug: "ppn", id: "x 1", code: "PPN-1", note: "n1", key: "task:t1", service: "design-system" });
      expect(matchRoute(def.method, path)?.name).toBe(name);
    }
  });

  it("keeps product usage and schedule reads separate from schedule changes", () => {
    expect(matchRoute("GET", "/projects/ppn/usage")?.name).toBe("usage");
    expect(matchRoute("POST", "/projects/ppn/usage")).toBeNull();
    expect(matchRoute("GET", "/counting")?.name).toBe("siteCounting");
    // The full daily report is bytes, served outside the table (handler.ts, USAGE_REPORT_PATH).
    expect(matchRoute("GET", "/projects/ppn/usage/report")).toBeNull();
    expect(matchRoute("GET", "/scheduled")?.name).toBe("scheduledWork");
    expect(matchRoute("POST", "/projects/ppn/scheduled/x/change")?.name).toBe("changeSchedule");
    expect(matchRoute("POST", "/projects/ppn/scheduled/x/stop")?.name).toBe("stopSchedule");
  });

  it("covers every OperatorSource verb exactly once", () => {
    // A picture's address and bytes are served outside the JSON route table (handler.ts, ARTIFACT_PATH).
    // Server-side only: picture bytes, the coordinator's step rewrite and its draft_plan save (no HTTP route on purpose).
    // A Project's icon bytes are served outside it too (handler.ts, PROJECT_ICON_PATH).
    const notRoutes = new Set(["artifactUrl", "readArtifact", "readProjectIcon", "readUsageReport", "reviseStep", "savePlan"]);
    const liveOnly = [
      "beginFocus", "endFocus", "protectedFocus", "changeFocusInterruption", "resumeStep", "rememberStep", "lastLook", "keepLook", "dailyGoal", "changeDailyGoal", "offDuty",
      "changeOffDuty", "decisionBreak", "changeDecisionBreak", "dayFit", "changeDayFit", "setFocusChoice",
      "sideWork", "changeSideWork",
      "scheduledWork", "changeSchedule", "stopSchedule",
    ];
    const verbs = [...Object.keys(createFixtureSource()).filter((k) => !notRoutes.has(k)), ...liveOnly].sort();
    expect(Object.keys(ROUTES).sort()).toEqual(verbs);
  });

  it("uses the live host for focus and requires a matching start time to end it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-focus-routes-"));
    try {
      const api = new LoopApi(dir, {});
      api.importBoard({ title: "Focus", projects: [{ slug: "ppn", title: "PPN" }], steps: [
        { code: "PPN-1", project: "ppn", kind: "you", title: "Check intake" }
      ] });
      const source = createLoopSource(api, { conversationsDir: join(dir, "conversations") });
      const query = new URLSearchParams();
      const target = { project: "ppn", kind: "step", id: "PPN-1", minutes: 25 };
      expect(() => ROUTES.beginFocus.call(source, {}, query, { ...target, minutes: 0 })).toThrow(/planned return/);
      const { period } = await ROUTES.beginFocus.call(source, {}, query, target);
      expect(await ROUTES.protectedFocus.call(source)).toMatchObject({ period });
      await expect(ROUTES.endFocus.call(source, {}, query, { since: "2026-12-01T00:00:00Z" })).rejects.toThrow(/changed/);
      const recap = await ROUTES.endFocus.call(source, {}, query, { since: period.since });
      expect(recap.held).toEqual([]);
      await expect(ROUTES.protectedFocus.call(source)).resolves.toBeNull();
      await expect(ROUTES.endFocus.call(source, {}, query, { since: period.since })).resolves.toEqual(recap);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes shared priority as a read and supports a host without ranking evidence", async () => {
    expect(matchRoute("GET", "/work-priority")?.name).toBe("workPriority");
    expect(matchRoute("POST", "/work-priority")).toBeNull();
    await expect(ROUTES.workPriority.call(createFixtureSource())).resolves.toBeNull();
  });

  it("exposes triage as a read and supports a source without a triage projection", async () => {
    expect(matchRoute("GET", "/triage")?.name).toBe("triage");
    expect(matchRoute("POST", "/triage")).toBeNull();
    await expect(ROUTES.triage.call(createFixtureSource(), {}, new URLSearchParams())).resolves.toBeNull();
  });

  it("passes the operator's last visit to triage, and refuses a since that isn't a time", async () => {
    const asked: (string | undefined)[] = [];
    const source = { ...createFixtureSource(), triage: (since?: string) => { asked.push(since); return Promise.resolve(null); } };
    await ROUTES.triage.call(source, {}, new URLSearchParams("since=2026-12-24T15:00:00.000Z"));
    await ROUTES.triage.call(source, {}, new URLSearchParams());
    expect(asked).toEqual(["2026-12-24T15:00:00.000Z", undefined]);
    expect(() => ROUTES.triage.call(source, {}, new URLSearchParams("since=soon"))).toThrow(/since/);
  });

  it("refuses unknown paths and methods", () => {
    expect(matchRoute("GET", "/nope")).toBeNull();
    expect(matchRoute("DELETE", "/portfolio")).toBeNull();
  });
});

describe("HTTP round trip", () => {
  async function withServer(fn: (client: OperatorSource) => Promise<void>, source = createFixtureSource()) {
    const handle = createOperatorHandler(source);
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      await fn(createHttpSource(`http://127.0.0.1:${port}`));
    } finally {
      server.close();
    }
  }

  it("round trips the Triage setting and rejects a non-boolean choice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-triage-http-"));
    try {
      const source = createLoopSource(new LoopApi(dir, {}), { conversationsDir: join(dir, "conversations") });
      await withServer(async (client) => {
        expect((await client.portfolioSettings!()).triage).toBe(true);
        expect(await client.triage!()).toMatchObject({ items: [] });
        expect((await client.updatePortfolioSettings!({ triage: false })).triage).toBe(false);
        expect(await client.triage!()).toBeNull();
        await expect(client.updatePortfolioSettings!({ triage: "on" as unknown as boolean })).rejects.toThrow(/triage/i);
        expect((await client.portfolioSettings!()).triage).toBe(false);
        expect((await client.updatePortfolioSettings!({ triage: true })).triage).toBe(true);
        expect(await client.triage!()).toMatchObject({ items: [] });
      }, source);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves the portfolio, answers a card and seals it", async () => {
    await withServer(async (client) => {
      const portfolio = await client.portfolio();
      expect(portfolio.projects.map((p) => p.slug)).toContain("ppn");
      const open = await client.cards({ project: "ppn", open: true });
      const card = open.find((c) => c.id === "card-ppn-email")!;
      const answered = await client.answerCard(card.id, { optionId: "detailed", note: "ship it" });
      expect(answered.answer).toMatchObject({ optionId: "detailed", note: "ship it", by: "operator" });
      const project = await client.project("ppn");
      expect(project.tasks.find((t) => t.id === card.taskId)?.openCardId).toBeNull();
      await expect(client.answerCard(card.id, { optionId: "short" })).rejects.toMatchObject({ code: "conflict" });
    });
  });

  it("promotes a proposal to a draft plan and approves it", async () => {
    await withServer(async (client) => {
      const plan = await client.promoteProposal("ppn", "p-sms");
      expect(plan.status).toBe("draft");
      const approved = await client.approvePlan("ppn", plan.id);
      expect(approved.status).toBe("approved");
      const project = await client.project("ppn");
      expect(project.proposals.find((p) => p.id === "p-sms")).toMatchObject({ status: "promoted", planId: plan.id });
    });
  });

  it("validates input and reports not found", async () => {
    await withServer(async (client) => {
      await expect(client.say("ppn", "   ")).rejects.toMatchObject({ code: "invalid" });
      await expect(client.project("nope")).rejects.toMatchObject({ code: "not_found" });
      await expect(client.answerCard("card-ppn-email", { optionId: "made-up" })).rejects.toMatchObject({ code: "invalid" });
    });
  });

  it("keeps one conversation per project", async () => {
    await withServer(async (client) => {
      const said = await client.say("numbertrek", "Ship the levels.");
      const ppn = await client.conversation("ppn");
      const nt = await client.conversation("numbertrek");
      expect(nt.some((m) => m.id === said.id)).toBe(true);
      expect(ppn.some((m) => m.id === said.id)).toBe(false);
    });
  });
});

describe("draftPlan route", () => {
  const call = (body: unknown) => Promise.resolve().then(() => ROUTES.draftPlan.call(createFixtureSource(), { slug: "ppn" }, new URLSearchParams(), body));
  const step = { title: "Build it", acceptance: ["It works"] };
  const ok = { title: "New plan", outcome: "Why.", acceptance: ["Done"], steps: [step] };
  it("drafts a plan from a valid body", async () => {
    await expect(call(ok)).resolves.toMatchObject({ title: "New plan", status: "draft" });
  });
  it("refuses bad bodies", async () => {
    await expect(call({ ...ok, steps: Array.from({ length: 13 }, () => step) })).rejects.toMatchObject({ code: "invalid" });
    await expect(call({ ...ok, steps: [{ ...step, persona: "hal" }] })).rejects.toMatchObject({ code: "invalid" });
    await expect(call({ ...ok, inOrder: "yes" })).rejects.toMatchObject({ code: "invalid" });
    await expect(call({ ...ok, acceptance: [] })).rejects.toMatchObject({ code: "invalid" });
    await expect(call({ ...ok, title: "Export notes as PDF" })).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("plan queue routes", () => {
  const params = new URLSearchParams();
  it("moves a plan past the neighbour a view shows, and pauses a started plan", async () => {
    const s = createFixtureSource();
    const queue = await ROUTES.movePlan.call(s, { slug: "ppn", id: "invoice-pdf" }, params, { to: "up", past: "sms-reminders" });
    const order = (queue as { id: string }[]).map((p) => p.id);
    expect(order.indexOf("invoice-pdf")).toBe(order.indexOf("sms-reminders") - 1);
    expect(await ROUTES.pausePlan.call(s, { slug: "ppn", id: "sms-reminders" })).toMatchObject({ status: "paused" });
  });

  it("refuses a bad move", async () => {
    const s = createFixtureSource();
    await expect(Promise.resolve().then(() => ROUTES.movePlan.call(s, { slug: "ppn", id: "sms-reminders" }, params, { to: "sideways" }))).rejects.toThrow(/to must be/);
    await expect(Promise.resolve().then(() => ROUTES.movePlan.call(s, { slug: "ppn", id: "talk" }, params, { to: "up" }))).rejects.toThrow(/one step at a time/);
  });
});

describe("revisePlan route", () => {
  const params = new URLSearchParams();
  const draft = { title: "Revise me", outcome: "Why.", acceptance: ["Done"], steps: [{ title: "One", acceptance: ["1"] }, { title: "Two", acceptance: ["2"] }, { title: "Three", acceptance: ["3"] }] };
  const setup = async () => {
    const s = createFixtureSource();
    const plan = (await ROUTES.draftPlan.call(s, { slug: "ppn" }, params, draft)) as { id: string };
    const steps = (await s.project("ppn")).tasks.filter((t) => t.planId === plan.id);
    return { s, plan, steps };
  };
  const call = (s: OperatorSource, id: string, body: unknown) => Promise.resolve().then(() => ROUTES.revisePlan.call(s, { slug: "ppn", id }, params, body));

  it("edits, reorders and withdraws a draft's steps and Done when, in place", async () => {
    const { s, plan, steps } = await setup();
    const [one, two, three] = steps;
    await expect(
      call(s, plan.id, { acceptance: ["Done, better"], steps: [{ id: three.id, title: "Three first", acceptance: ["3", "3b"] }, { id: one.id, title: "One", acceptance: ["1"] }] })
    ).resolves.toMatchObject({ id: plan.id, status: "draft", acceptance: ["Done, better"] });
    const after = (await s.project("ppn")).tasks.filter((t) => t.planId === plan.id);
    const live = after.filter((t) => !t.withdrawn).sort((a, b) => a.order - b.order);
    expect(live.map((t) => [t.title, t.acceptance])).toEqual([["Three first", ["3", "3b"]], ["One", ["1"]]]);
    expect(after.find((t) => t.id === two.id)).toMatchObject({ withdrawn: true, status: "skipped" });
  });

  it("refuses bad bodies and plans that aren't drafts", async () => {
    const { s, plan, steps } = await setup();
    const ok = { acceptance: ["Done"], steps: [{ id: steps[0].id, title: "One", acceptance: ["1"] }] };
    await expect(call(s, plan.id, { ...ok, steps: [] })).rejects.toMatchObject({ code: "invalid" });
    await expect(call(s, plan.id, { ...ok, steps: [{ title: "No id", acceptance: ["x"] }] })).rejects.toMatchObject({ code: "invalid" });
    await expect(call(s, plan.id, { ...ok, acceptance: "Done" })).rejects.toMatchObject({ code: "invalid" });
    await expect(call(s, "sms-reminders", ok)).rejects.toMatchObject({ code: "conflict" });
  });
});
