import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { checkAdvice, queueTrial } from "../../../src/loop/productAdvice.ts";
import { auditPage, auditRoot, BASELINE, enroll, type Audit } from "../../../src/loop/productAudit.ts";
import type { ProductUsage } from "../../../src/loop/productUsage.ts";
import { createLoopSource } from "./loopSource.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "weekly-"));
  dirs.push(root);
  const save = (file: string, data: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  };
  save(join(root, BASELINE), "2026-12-26");
  let now = new Date("2027-01-04T10:00:00Z");
  const api = new LoopApi(root, {}, () => now);
  const { store } = api;
  const source = createLoopSource(api, { conversationsDir: root });
  for (const slug of ["ppn", "number-trek", "client"]) {
    api.registerProject({ slug, title: slug, repoPath: root });
    api.updateSettings(slug, { customerPages: [{ label: "Home", text: "Home", url: "https://" + slug + ".example.org/" }] });
  }
  const report = (title = "", description = ""): Audit => ({
    runId: "audit", auditedOrigin: "https://ppn.example.org", completedAt: now.toISOString(),
    measurements: { routeMeasurements: [{ route: "/", title, description }] }
  });
  const audit = vi.fn(async () => report());
  const read = vi.fn(async () => ({ status: 200, body: "other release" }));
  const usage: ProductUsage = { slug: "ppn", title: "PPN", live: true, lines: [] };
  const check = async (date?: string) => {
    if (date) now = new Date(date + "T10:00:00Z");
    await checkAdvice(store, () => usage, now, read, audit);
  };
  const visits = (start: string, end: string, value: number | null) => {
    usage.lines = [{ key: "visitors", label: "Visitors", metric: {
      state: "measured", source: "Example visits", asOf: end, weeks: [{ start, end, value }], stale: null, note: null
    } }];
  };
  const cards = () => store.readCards().cards;
  const enable = (include?: string) => enroll(store, auditRoot(store), include);
  return { api, root, store, source, read, report, audit, save, enable, cards, check, visits, usage };
}

describe("weekly advice from host records", () => {
  it("runs the owning checkout's CLI, saves once a week and passes the predecessor on the next run", async () => {
    const { root, store, enable, save } = setup();
    const { properties } = enable();
    const property = properties[0];
    // A stand-in that only records arguments. All measurements are made up.
    save(join(root, "packages/seo-audit/src/cli/ingest.ts"), `
      const fs = require('node:fs');
      const path = require('node:path');
      const arg = name => process.argv[process.argv.indexOf(name) + 1];
      const next = process.argv.includes('--predecessor');
      if (next && (arg('--predecessor') !== 'first' || arg('--kind') !== 'recurring')) process.exit(2);
      if (fs.readFileSync(arg('--html').slice(2), 'utf8') !== 'sample' || !arg('--note').includes('2026-12-26')) process.exit(3);
      const runId = next ? 'second' : 'first';
      const write = (name, value) => {
        const file = path.join(arg('--root'), name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(value));
      };
      const site = arg('--site');
      const completedAt = next ? '2027-01-11' : '2027-01-04';
      write('indexes/' + site + '/trend.json', { runs: [
        { runId: 'old', status: 'completed', completedAt: '2026-12-28' },
        { runId, completedAt, status: 'completed' }
      ] });
      write('runs/' + site + '/' + runId + '.json', { runId, auditedOrigin: arg('--origin'), completedAt, measurements: { routeMeasurements: [{ route: '/' }] } });
    `);
    const read = vi.fn(async () => ({ status: 200, body: "sample" }));
    const run = (date: string) => auditPage(auditRoot(store), root, property, new Date(date), read);
    expect((await run("2027-01-04")).runId).toBe("first");
    expect((await run("2027-01-05")).runId).toBe("first");
    expect(read).toHaveBeenCalledTimes(1);
    expect((await run("2027-01-11")).runId).toBe("second");
    store.updateProject("ppn", (p) => { p.settings.customerPages![0].url = "https://moved.example.org/"; });
    const moved = enable().properties[0];
    expect(moved.url).toBe("https://moved.example.org/");
    expect((await auditPage(auditRoot(store), root, moved, new Date("2027-01-11"), read)).runId).toBe("first");
    expect((await run("2027-01-11")).runId).toBe("second");
  });

  it("preserves a damaged site list and explains the recovery", async () => {
    const h = setup();
    h.save(join(auditRoot(h.store), "properties.json"), "{");
    expect(() => h.enable()).toThrow("Restore the host's saved site list");
    await expect(h.check()).rejects.toThrow("properties.json");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("leaves held launches, unselected clients and healthy pages alone", async () => {
    const h = setup();
    await h.check();
    expect(h.audit).not.toHaveBeenCalled();
    h.enable();
    h.audit.mockResolvedValueOnce(h.report("Title", "Description"));
    await h.check();
    expect(h.cards()).toEqual([]);
    expect(h.audit).toHaveBeenCalledTimes(1);
    h.enable("client");
    h.audit.mockResolvedValueOnce(h.report("Title"));
    await h.check();
    expect(h.cards().map((c) => c.project)).toEqual(["client"]);
    h.audit.mockResolvedValue(h.report("Title", "Description"));
    await h.check("2027-01-11");
    expect(h.cards()[0].answer).toMatchObject({ expired: true, by: "arcadia" });
    expect(h.api.listCards({ open: true })).toEqual([]);
  });

  it("ranks one idea, remembers no across weeks and requires changed evidence", async () => {
    const h = setup();
    h.enable();
    await Promise.all([h.check(), h.check()]);
    const [one] = h.cards();
    expect(one.title).toContain("title");
    expect(one.body).toMatch(/audit.*2027-01-04.*Dec 26.*guess.*visits.*seven full days/);
    await h.source.answerCard(one.id, { optionId: "no" });
    await h.check("2027-01-06");
    await h.check("2027-01-11");
    expect(h.cards()).toHaveLength(1);
    expect(h.api.getProject("ppn").tasks).toEqual([]);
    h.audit.mockResolvedValue(h.report("Title"));
    await h.check();
    expect(h.cards()[1].title).toContain("description");
    await h.source.answerCard(h.cards()[1].id, { optionId: "no" });
    h.audit.mockResolvedValue(h.report("Title", "Description"));
    h.visits("2027-01-04", "2027-01-11", 30);
    const metric = h.usage.lines[0].metric;
    if (metric.state !== "measured") throw new Error("Expected visits");
    metric.weeks.unshift({ start: "2026-12-28", end: "2027-01-04", value: 70 });
    await h.check();
    expect(h.cards()).toHaveLength(2);
    await h.check("2027-01-18");
    expect(h.cards()[2].body).toContain("70 to 30");
    await h.source.answerCard(h.cards()[2].id, { optionId: "no" });
    await h.check("2027-01-25");
    expect(h.cards()).toHaveLength(3);
    metric.weeks[1].value = 25;
    await h.check();
    expect(h.cards()[3].body).toContain("70 to 25");
  });

  it("refuses an old yes when the page leaves the Project", async () => {
    const h = setup();
    h.enable();
    await h.check();
    h.api.updateSettings("ppn", { customerPages: [] });
    await expect(h.source.answerCard(h.cards()[0].id, { optionId: "yes" })).rejects.toThrow("no longer eligible");
    expect(h.cards()[0].answer).toBeNull();
    expect(h.api.getProject("ppn").tasks).toEqual([]);
    await h.check();
    expect(h.cards()[0].answer?.expired).toBe(true);
  });

  it.each([[45, "Moved up"], [23, "Moved down"], [30, "Didn't move"], [3, "Too few to tell"], [null, "Too few to tell"]] as const)(
    "queues once through Operator and checks the exact public change with %s visits", async (value, verdict) => {
      const h = setup();
      h.enable();
      h.visits("2026-12-28", "2027-01-04", 30);
      await h.check();
      const [card] = h.cards();
      const answer = await h.source.answerCard(card.id, { optionId: "yes" });
      expect(answer.answer?.optionId).toBe("yes");
      queueTrial(h.store, { ...card, answer: answer.answer }, new Date());
      const project = h.api.getProject("ppn");
      expect(project.plans[0].status).toBe("approved");
      expect(project.tasks).toHaveLength(1);
      expect(project.tasks[0]).toMatchObject({ status: "ready", persona: "ellis" });
      expect(project.tasks[0].acceptance.join(" ")).toContain("Publishing, spending, store changes and messages each need separate approval every time");
      expect(h.cards()[0].standingCandidate).toBeUndefined();
      expect(h.api.getProject("client").tasks).toEqual([]);
      h.store.updateProject("ppn", (p) => { p.tasks[0].status = "done"; });
      await h.check();
      expect(h.cards()[0].trial?.live).toBeUndefined();
      h.read.mockResolvedValue({ status: 200, body: '<h1 data-page-revision="' + card.trial!.marker + '">Title</h1>' });
      // A later report, potentially already counting the change, must
      // never become the baseline while waiting for a public observation.
      h.visits("2026-12-29", "2027-01-05", 900);
      await h.check("2027-01-05");
      h.visits("2027-01-05", "2027-01-12", 100);
      await h.check("2027-01-12");
      expect(h.cards()[0].trial?.result).toBeUndefined();
      h.visits("2027-01-06", "2027-01-13", value);
      await h.check("2027-01-13");
      if (value === null) await h.check("2027-01-21");
      h.api.updateSettings("ppn", { counting: { choice: "counted" } });
      const usage = await h.source.usage!("ppn");
      expect(usage.counting?.choice).toBe("counted");
      const changes = usage.changes!;
      expect(changes[0]).toContain(verdict);
      expect(changes[0]).toContain("can't tell us what caused");
      expect(changes[0]).toContain("2026-12-28 through 2027-01-03");
      expect(changes[0]).not.toContain("900");
      expect(changes[0]).toContain(value === null ? "unknown" : "2027-01-06 through 2027-01-12");
    }
  );
});
