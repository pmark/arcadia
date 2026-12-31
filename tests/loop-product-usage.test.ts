/**
 * Whether people find, use and buy a live product (src/loop/productUsage.ts).
 * Every report here is made up: no real site, tag, client or number.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { addRatingSample, countingProblem, fullReportFile, productUsage, siteCounting, usageSourcesProblem, type ReaderRun, type UsageMetric, type UsageSource } from "../src/loop/productUsage.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-usage-"));
  dirs.push(dir);
  return dir;
};

const NOW = new Date("2026-12-30T18:00:00Z");
const weekly = (visits: (number | null)[]) => visits.map((value, i) => ({
  kind: "weekly", start: `2026-12-${String(1 + i * 7).padStart(2, "0")}T00:00:00.000Z`, end: `2026-12-${String(8 + i * 7).padStart(2, "0")}T00:00:00.000Z`, visits: value
}));
const dailyReport = (overrides: Record<string, unknown> = {}, site: Record<string, unknown> = {}) => ({
  format: 1, reportDay: "2026-12-29", runAt: "2026-12-30T16:00:00.000Z", status: "Collected",
  sites: [{
    key: "meadow", name: "Meadow", status: "Collected",
    traffic: { value: { day: { visits: 3, views: 5 }, week: { visits: 20, views: 40 }, history: [{ kind: "daily", start: "2026-12-29", end: "2026-12-30", visits: 3 }, ...weekly([11, 12, null, 14])] } },
    events: { value: { rows: [{ event: "contact_sent", detail: "", version: "v1", day: 1, week: 4 }, { event: "store_click", detail: "", version: "v1", day: 0, week: 9 }] } },
    ...site
  }],
  ...overrides
});

function siteSource(dir: string, extra: Partial<UsageSource> = {}): UsageSource {
  return { kind: "site-analytics", report: join(dir, "reports", "latest.json"), site: "meadow", enquiries: ["contact_sent"], ...extra };
}
const write = (file: string, data: unknown) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const siteProject = (usage: UsageSource[]) => ({ slug: "meadow", title: "Meadow", releases: [{ kind: "site" as const, url: "https://meadow.example.com/" }], usage });
const line = (usage: ReturnType<typeof productUsage>[number], key: string) => usage.lines.find((l) => l.key === key)!.metric;
const measured = (metric: UsageMetric) => {
  expect(metric.state).toBe("measured");
  return metric as Extract<UsageMetric, { state: "measured" }>;
};

describe("the daily site-analytics report", () => {
  it("shows four weeks of visitors and the week's enquiries with their source and date, and unknown as unknown", () => {
    const dir = temp();
    const source = siteSource(dir);
    write(source.report, dailyReport());
    const [usage] = productUsage([siteProject([source])], {}, NOW);
    expect(usage.live).toBe(true);
    const visitors = measured(line(usage, "visitors"));
    expect(visitors.weeks.map((w) => w.value)).toEqual([11, 12, null, 14]);
    expect(visitors.weeks[0]).toMatchObject({ start: "2026-12-01", end: "2026-12-08" });
    expect(visitors).toMatchObject({ asOf: "2026-12-29", stale: null, source: expect.stringMatching(/site-analytics/) });
    const enquiries = measured(line(usage, "enquiries"));
    expect(enquiries.weeks).toEqual([{ start: "2026-12-23", end: "2026-12-30", value: 4 }]);
    // No sale event is named for this site: said, not zero.
    expect(line(usage, "sales")).toMatchObject({ state: "not-connected", why: expect.stringMatching(/No event/) });
    // A named event with no row can't tell none from not sent: unknown, never 0.
    const named = productUsage([siteProject([{ ...source, sales: ["paid"] }])], {}, NOW)[0];
    expect(line(named, "sales")).toMatchObject({ state: "measured", weeks: [{ value: null }], note: expect.stringMatching(/no paid event/) });
  });

  it("marks a sampled week as an estimate, and calls a week unknown when the report contradicts itself", () => {
    const dir = temp();
    const source = siteSource(dir);
    const rows = weekly([100, 41]).map((row, i) => ({ ...row, start: `2026-12-${16 + i * 7}T00:00:00.000Z`, end: `2026-12-${23 + i * 7}T00:00:00.000Z`, sampleInterval: i ? 1 : 10 }));
    const visitors = (visits: number | null) => {
      write(source.report, dailyReport({}, { traffic: { value: { week: { visits }, history: rows } } }));
      return measured(line(productUsage([siteProject([source])], {}, NOW)[0], "visitors"));
    };
    expect(visitors(41)).toMatchObject({ weeks: [{ value: 100, estimate: true }, { value: 41 }], note: expect.stringMatching(/"About" marks an estimate/) });
    expect(visitors(41).weeks[1]).not.toHaveProperty("estimate");
    expect(visitors(null).weeks[1].value).toBeNull();
  });

  it("says when the report is old, failed, or doesn't have the site", () => {
    const dir = temp();
    const source = siteSource(dir);
    write(source.report, dailyReport({ reportDay: "2026-12-20" }));
    expect(measured(line(productUsage([siteProject([source])], {}, NOW)[0], "visitors")).stale).toMatch(/Old: the latest report is for 2026-12-20/);

    write(source.report, { format: 1, reportDay: "2026-12-29", status: "Unavailable", error: "No token was available.", sites: [] });
    const failed = productUsage([siteProject([source])], {}, NOW)[0];
    for (const key of ["visitors", "enquiries"]) {
      expect(line(failed, key)).toMatchObject({ state: "unavailable", asOf: "2026-12-29", why: expect.stringMatching(/last daily run failed: No token/) });
    }

    write(source.report, dailyReport({}, { key: "other" }));
    expect(line(productUsage([siteProject([source])], {}, NOW)[0], "visitors")).toMatchObject({ state: "unavailable", why: "This site isn't in the daily report." });

    write(source.report, dailyReport({}, { traffic: { error: "Cloudflare said no." }, events: { value: { datasetPending: true, rows: null } } }));
    const parts = productUsage([siteProject([source])], {}, NOW)[0];
    expect(line(parts, "visitors")).toMatchObject({ state: "unavailable" });
    expect(line(parts, "enquiries")).toMatchObject({ state: "unavailable", why: expect.stringMatching(/no events yet/) });

    write(source.report, "{ not json");
    expect(line(productUsage([siteProject([source])], {}, NOW)[0], "visitors")).toMatchObject({ state: "unavailable", why: expect.stringMatching(/can't be read/) });
  });

  it("is not connected while the job hasn't run, and carries the prepared operator step once", () => {
    const dir = temp();
    const setup = { page: "https://dash.example.com/tokens", access: "Analytics: Read, one account", keyPlace: "the Keychain item example.analytics", minutes: 5, command: "example-install --daily" };
    const [usage] = productUsage([siteProject([siteSource(dir, { setup, sales: ["paid"] })])], {}, NOW);
    expect(line(usage, "visitors")).toEqual({ state: "not-connected", why: expect.stringMatching(/hasn't written its report/), setup });
    for (const key of ["enquiries", "sales"]) expect(line(usage, key)).toEqual({ state: "not-connected", why: expect.stringMatching(/hasn't written/) });
    // Nothing anywhere says zero.
    expect(JSON.stringify(usage)).not.toMatch(/"value":0/);
  });

  it("keeps the step on the first affected line when another source supplies visitors", () => {
    const setup = { page: "https://example.com/connect", access: "Read", keyPlace: "Keychain", minutes: 2 };
    const missing = siteSource(temp(), { setup, sales: ["paid"] });
    const other = siteSource(temp());
    write(other.report, dailyReport({}, { events: { skipped: true } }));
    const read = () => productUsage([siteProject([missing, other])], {}, NOW)[0];
    const before = read();
    expect(line(before, "visitors").state).toBe("measured");
    expect(line(before, "enquiries")).toMatchObject({ state: "not-connected", sourceIndex: 0, setup });
    expect(before.events).toMatchObject({ sourceIndex: 0 });
    expect(line(before, "sales")).not.toHaveProperty("setup");
    write(missing.report, dailyReport());
    const after = read();
    expect(measured(line(after, "enquiries")).weeks[0].value).toBe(4);
    expect(JSON.stringify(after)).not.toContain(setup.page);
  });

  it("keeps two lost sources distinct even if they have the same reason", () => {
    const first = siteSource(temp());
    const second = siteSource(temp(), { sales: ["paid"] });
    const [view] = productUsage([siteProject([first, second])], {}, NOW);
    expect(line(view, "visitors")).toMatchObject({ sourceIndex: 0 });
    expect(line(view, "sales")).toMatchObject({ sourceIndex: 1 });
    expect(JSON.stringify(view)).not.toContain(second.report);
  });
});

describe("a Project's own saved weekly report", () => {
  const output = (fields: Record<string, unknown> = {}) => JSON.stringify({
    generatedAt: "2026-12-28T16:00:00.000Z", refresh: "collected", period: { start: "2026-12-21", end: "2026-12-28" },
    weekly: [{ start: "2026-11-30", end: "2026-12-07", value: 31, status: "measured" }, { start: "2026-12-07", end: "2026-12-14", value: null, status: "unavailable" },
      { start: "2026-12-14", end: "2026-12-21", value: 33, status: "measured" }, { start: "2026-12-21", end: "2026-12-28", value: 34, status: "measured" }],
    requests: [{ label: "Form A", value: 2, status: "measured" }, { label: "Form B", value: 1, status: "measured" }],
    paid: null, ...fields
  });

  function saved(dir: string) {
    const source: UsageSource = { kind: "saved-report", report: join(dir, "weekly.txt"), reader: join(dir, "reader.mjs"), export: "readWeekly" };
    write(source.report, "made-up weekly report");
    write(source.reader!, "export const readWeekly = () => ({});");
    return source;
  }

  it("reads through the Project's own reader, once per changed report", () => {
    const dir = temp();
    const source = saved(dir);
    const run = vi.fn<ReaderRun>(() => ({ ok: true, output: output() }));
    const [usage] = productUsage([siteProject([source])], {}, NOW, run);
    expect(run).toHaveBeenCalledWith(source.reader, "readWeekly", source.report);
    expect(measured(line(usage, "visitors")).weeks.map((w) => w.value)).toEqual([31, null, 33, 34]);
    expect(measured(line(usage, "enquiries")).weeks).toEqual([{ start: "2026-12-21", end: "2026-12-28", value: 3 }]);
    expect(line(usage, "sales")).toMatchObject({ state: "not-connected" });
    productUsage([siteProject([source])], {}, NOW, run);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("recovers on the next read without either file changing and caches the good result", () => {
    const project = siteProject([saved(temp())]);
    const run = vi.fn<ReaderRun>(() => ({ ok: true, output: output() }))
      .mockReturnValueOnce({ ok: false, why: "Reader timed out." });
    const read = () => productUsage([project], {}, NOW, run)[0];
    expect(line(read(), "visitors")).toMatchObject({ state: "unavailable", why: "Reader timed out." });
    expect(measured(line(read(), "visitors")).weeks.at(-1)?.value).toBe(34);
    expect(measured(line(read(), "enquiries")).weeks[0].value).toBe(3);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("limits repeated failures but can still recover later on unchanged files", () => {
    const project = siteProject([saved(temp())]);
    const run = vi.fn<ReaderRun>(() => ({ ok: false, why: "Reader timed out." }));
    const read = (seconds: number) => line(productUsage([project], {}, new Date(NOW.getTime() + seconds * 1000), run)[0], "visitors");
    for (let i = 0; i < 60; i++) expect(read(i).state).toBe("unavailable");
    expect(run).toHaveBeenCalledTimes(2);
    run.mockReturnValue({ ok: true, output: output() });
    expect(read(61).state).toBe("measured");
    expect(read(180).state).toBe("measured");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("says when the weekly report is old, failed, or its reader fails", () => {
    const dir = temp();
    const source = saved(dir);
    const once = (text: string | null) => productUsage([siteProject([{ ...source, export: `e${Math.random().toString(36).slice(2)}` }])], {}, NOW,
      () => text === null ? { ok: false, why: "The Project's own reader couldn't read its saved report." } : { ok: true, output: text })[0];
    expect(measured(line(once(output({ generatedAt: "2026-12-14T16:00:00.000Z" })), "visitors")).stale).toMatch(/Old: .*2026-12-14/);
    expect(line(once(output({ refresh: "unavailable" })), "visitors")).toMatchObject({ state: "unavailable", why: expect.stringMatching(/failed/) });
    expect(line(once(null), "enquiries")).toMatchObject({ state: "unavailable", why: expect.stringMatching(/own reader/) });
    expect(line(once(output({ requests: [{ label: "A", value: 2, status: "measured" }, { label: "B", value: null, status: "unavailable" }] })), "enquiries"))
      .toMatchObject({ state: "measured", weeks: [{ value: null }] });
    expect(line(once(output({ paid: { value: 2, status: "measured" } })), "sales")).toMatchObject({ state: "measured", weeks: [{ value: 2 }] });
  });

  it("runs a real reader module in its own process and passes on only its totals", () => {
    const dir = temp();
    const source = saved(dir);
    write(source.reader!, `export function readWeekly(text) {
      return { generatedAt: "2026-12-28T16:00:00.000Z", refresh: "collected", period: { start: "2026-12-21", end: "2026-12-28" }, legacyText: text,
        visits: { weekly: [{ start: "2026-12-21", end: "2026-12-28", value: 7, status: "measured" }] },
        acceptedRequests: { items: [{ label: "A", value: 1, status: "measured" }] } };
    }`);
    const [usage] = productUsage([siteProject([source])], {}, NOW);
    expect(measured(line(usage, "visitors")).weeks).toEqual([{ start: "2026-12-21", end: "2026-12-28", value: 7 }]);
    expect(JSON.stringify(usage)).not.toContain("made-up weekly report");
  });
});

describe("apps", () => {
  it("shows four weeks of public ratings, and installs and sales as not connected", () => {
    let samples = addRatingSample(undefined, new Date("2026-12-01T10:00:00Z"), { average: 4.1, count: 10 });
    for (const [at, average, count] of [["2026-12-02T10:00:00Z", 4.2, 11], ["2026-12-09T10:00:00Z", 4.3, 12], ["2026-12-16T10:00:00Z", 4.4, 13], ["2026-12-23T10:00:00Z", 4.5, 14], ["2026-12-30T10:00:00Z", 4.6, 15]] as const) {
      samples = addRatingSample(samples, new Date(at), { average, count });
    }
    // An older reading arriving late never replaces a newer one.
    samples = addRatingSample(samples, new Date("2026-12-29T10:00:00Z"), { average: 1, count: 1 });
    const project = { slug: "kite", title: "Kite", releases: [{ kind: "app-store" as const, bundleId: "com.example.kite" }] };
    const [usage] = productUsage([project], { "app-store:com.example.kite": samples }, NOW);
    expect(usage.lines.map((l) => l.key)).toEqual(["installs", "sales", "ratings"]);
    const ratings = measured(line(usage, "ratings"));
    expect(ratings.weeks.map((w) => [w.start, w.value, w.count])).toEqual([["2026-12-07", 4.3, 12], ["2026-12-14", 4.4, 13], ["2026-12-21", 4.5, 14], ["2026-12-28", 4.6, 15]]);
    expect(line(usage, "installs")).toMatchObject({ state: "not-connected", why: expect.stringMatching(/App Store Connect/) });
    expect(line(productUsage([project], {}, NOW)[0], "ratings")).toMatchObject({ state: "not-connected" });
  });

  it("is not live without a release watch, customer page or report", () => {
    expect(productUsage([{ slug: "idea", title: "Idea" }], {}, NOW)[0]).toEqual({ slug: "idea", title: "Idea", live: false, lines: [] });
    expect(line(productUsage([{ slug: "s", title: "S", customerPages: [{ label: "Home", url: "https://s.example.com/", text: "Hi" }] }], {}, NOW)[0], "visitors"))
      .toMatchObject({ state: "not-connected", why: "No report is set up for this product on this host." });
  });
});

describe("host settings", () => {
  it("validates sources and keeps them on the host only", () => {
    expect(usageSourcesProblem([{ kind: "site-analytics", report: "reports/latest.json", site: "a" }])).toMatch(/absolute path/);
    expect(usageSourcesProblem([{ kind: "saved-report", report: "/r.txt", reader: "/x.mjs" }])).toMatch(/reader module/);
    expect(usageSourcesProblem([{ kind: "site-analytics", report: "/r.json", site: "a", setup: { page: "http://x", access: "a", keyPlace: "k", minutes: 5 } }])).toMatch(/https/);
    expect(usageSourcesProblem([{ kind: "site-analytics", report: "/r.json", site: "a", enquiries: ["Bad Name"] }])).toMatch(/snake case/);

    const dir = temp();
    const api = new LoopApi(join(dir, "state"), {}, () => NOW);
    const repoPath = join(dir, "meadow");
    mkdirSync(repoPath);
    api.registerProject({ slug: "meadow", title: "Meadow", repoPath });
    expect(() => api.updateSettings("meadow", { usage: [{ kind: "other" }] as never })).toThrow(/site-analytics or saved-report/);
    const source = siteSource(dir);
    api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }], usage: [source] });
    write(source.report, dailyReport());
    expect(measured(line(api.productUsage("meadow"), "visitors")).weeks).toHaveLength(4);
  });

  it("saves the public rating the health check reads", async () => {
    const dir = temp();
    const api = new LoopApi(join(dir, "state"), {}, () => NOW);
    const repoPath = join(dir, "kite");
    mkdirSync(repoPath);
    api.registerProject({ slug: "kite", title: "Kite", repoPath });
    api.updateSettings("kite", { releases: [{ kind: "app-store", bundleId: "com.example.kite" }] });
    await api.checkProductHealth({ app: async () => ({ version: "1.0", releasedAt: null, notes: null, url: null, rating: { average: 4.5, count: 8 } }), site: async () => ({ status: 200, body: "<title>Example Domain</title>" }) });
    expect(measured(line(api.productUsage("kite"), "ratings")).weeks).toEqual([{ start: "2026-12-28", end: "2027-01-04", value: 4.5, count: 8 }]);
  });
});

describe("whether each live product is counted", () => {
  const counted = { choice: "counted" as const };

  it("checks a counted site against the daily report: in it with visits, absent, no visits yet, or no report", () => {
    const dir = temp();
    const source = siteSource(dir);
    const counting = (usage: UsageSource[]) => productUsage([{ ...siteProject(usage), counting: counted }], {}, NOW)[0].counting;

    // No report file yet: can't be checked, never "counted".
    expect(counting([source])).toMatchObject({ choice: "counted", check: "unknown", label: "Counted, can't be checked", words: expect.stringMatching(/isn't on this Mac yet/) });
    // No daily source at all.
    expect(counting([])).toMatchObject({ check: "unknown", words: expect.stringMatching(/^No daily report is set up/) });

    write(source.report, dailyReport());
    expect(counting([source])).toMatchObject({ check: "confirmed", asOf: "2026-12-29", label: "Counted, checked", words: "Visits are in the daily report for 2026-12-29." });

    write(source.report, dailyReport({}, { key: "someone-else" }));
    expect(counting([source])).toMatchObject({ check: "absent", label: "Counted, not in the daily report", words: "This site isn't in the daily report for 2026-12-29." });

    write(source.report, dailyReport({}, { traffic: { value: { history: weekly([0, 0]) } } }));
    expect(counting([source])).toMatchObject({ check: "no-visits", label: "Counted, no visits yet", words: expect.stringMatching(/with no visits recorded yet/) });
    write(source.report, dailyReport({}, { traffic: { value: { history: [] } } }));
    expect(counting([source])).toMatchObject({ check: "no-visits", words: expect.stringMatching(/with no visits recorded yet/) });
    // Counted since yesterday: one day with visits, and no weekly total.
    write(source.report, dailyReport({}, { traffic: { value: { history: [{ kind: "daily", start: "2026-12-29", end: "2026-12-30", visits: 3 }, ...weekly([null, null])] } } }));
    expect(counting([source])).toMatchObject({ check: "confirmed" });

    // Weeks Cloudflare has no page loads for come as null: none recorded yet, never "zero visits".
    write(source.report, dailyReport({}, { traffic: { value: { history: weekly([null, null]) } } }));
    expect(counting([source])).toMatchObject({ check: "no-visits", words: "It is in the daily report for 2026-12-29, with no visits recorded yet." });
    write(source.report, dailyReport({}, { traffic: { error: "made-up failure" } }));
    expect(counting([source])).toMatchObject({ check: "unknown", label: "Counted, can't be checked", words: expect.stringMatching(/couldn't count this site's visits/) });
    write(source.report, dailyReport({}, { traffic: { skipped: true } }));
    expect(counting([source])).toMatchObject({ check: "absent", words: expect.stringMatching(/doesn't count this site's visits/) });
    write(source.report, dailyReport({ status: "Unavailable" }));
    expect(counting([source])).toMatchObject({ check: "unknown", words: expect.stringMatching(/can't be read for this: The last daily run failed/) });
    write(source.report, dailyReport({ reportDay: "2026-12-20" }));
    expect(counting([source])).toMatchObject({ check: "confirmed", words: expect.stringMatching(/The report is old/) });
  });

  it("holds one choice, says the others in words, and shows no choice as needing one", () => {
    const view = (counting?: unknown) => productUsage([{ ...siteProject([]), counting } as never], {}, NOW)[0].counting;
    expect(view()).toMatchObject({ choice: "needs-choice", check: null, label: "Needs a choice", words: expect.stringMatching(/^Choose one: counted, counted elsewhere, or not counted with a reason/) });
    expect(view({ choice: "counted-elsewhere", where: "the sample shop's own dashboard" })).toMatchObject({ choice: "counted-elsewhere", label: "Counted elsewhere", words: "the sample shop's own dashboard.", check: null });
    expect(view({ choice: "not-counted", reason: "it promises families no tracking" })).toMatchObject({ choice: "not-counted", label: "Not counted", words: "it promises families no tracking." });
    // A broken choice is never taken as counted.
    expect(view({ choice: "not-counted" })).toMatchObject({ choice: "needs-choice" });

    expect(countingProblem({ choice: "counted" })).toBeNull();
    expect(countingProblem({ choice: "not-counted", reason: "a reason" })).toBeNull();
    expect(countingProblem({ choice: "not-counted" })).toMatch(/reason/);
    expect(countingProblem({ choice: "counted-elsewhere", where: " " })).toMatch(/where/);
    expect(countingProblem({ choice: "counted", reason: "extra" })).toMatch(/only choice/);
    expect(countingProblem({ choice: "maybe" })).toMatch(/counted, counted-elsewhere/);
    expect(countingProblem(["counted"])).toMatch(/counted, counted-elsewhere/);
  });

  it("asks to confirm a site whose visits are already in the report, and still leaves the choice open", () => {
    const dir = temp();
    const source = siteSource(dir);
    const view = () => productUsage([siteProject([source])], {}, NOW)[0].counting;
    write(source.report, dailyReport());
    expect(view()).toMatchObject({ choice: "needs-choice", label: "Counted already, to confirm", words: expect.stringMatching(/2026-12-29/), check: null });
    write(source.report, dailyReport({}, { traffic: { value: { history: weekly([null]) } } }));
    expect(view()).toMatchObject({ choice: "needs-choice", label: "Needs a choice" });
  });

  it("lists only live products, never a site in the report that no Project claims", () => {
    const dir = temp();
    const source = siteSource(dir);
    const report = dailyReport();
    write(source.report, { ...report, sites: [...report.sites, { key: "a-client", name: "A client", status: "Collected", traffic: { value: { history: weekly([5]) } } }] });
    const list = siteCounting([
      { ...siteProject([source]), counting: counted },
      { slug: "quiet", title: "Quiet tool" },
      { slug: "setup", title: "Site in setup", siteAddress: "https://setup.example.com/" },
      { slug: "site", title: "Counted site", siteAddress: "https://site.example.com/", counting: counted },
      { slug: "pocket", title: "Pocket", releases: [{ kind: "app-store", bundleId: "com.example.pocket" }] }
    ], NOW);
    expect(list.map((product) => product.slug)).toEqual(["meadow", "site", "pocket"]);
    expect(list[1].pages).toEqual(["https://site.example.com/"]);
    expect(list[2].counting.choice).toBe("needs-choice");
    expect(JSON.stringify(list)).not.toMatch(/a-client|A client/);
  });

  it("stores the choice in host settings and refuses a broken one", () => {
    const api = new LoopApi(temp(), {}, () => NOW);
    api.registerProject({ slug: "meadow", title: "Meadow", repoPath: temp() });
    api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }] });
    expect(api.siteCounting().products).toEqual([{ slug: "meadow", title: "Meadow", pages: ["https://meadow.example.com/"], counting: expect.objectContaining({ choice: "needs-choice" }) }]);
    expect(() => api.updateSettings("meadow", { counting: { choice: "not-counted" } as never })).toThrow(/reason/);
    api.updateSettings("meadow", { counting: { choice: "not-counted", reason: "it promises no tracking" } });
    expect(api.siteCounting().products[0].counting).toMatchObject({ label: "Not counted", words: "it promises no tracking." });
    expect(api.productUsage("meadow").counting?.choice).toBe("not-counted");
  });
});

describe("a site's own named events and its full daily report", () => {
  it("shows every named event of the last seven days, summed by name, with source and date; unknown stays unknown", () => {
    const dir = temp();
    const source = siteSource(dir);
    write(source.report, dailyReport({}, { events: { value: { rows: [
      { event: "game_played", detail: "level one", version: "v1", day: 2, week: 7 },
      { event: "game_played", detail: "level two", version: "v1", day: 1, week: 5 },
      { event: "share_opened", detail: "", version: "v1", day: null, week: null },
      { event: "Not A Name", detail: "", version: "v1", day: 1, week: 1 }
    ] } } }));
    const [usage] = productUsage([siteProject([source])], {}, NOW);
    expect(usage.events).toEqual({
      state: "measured", source: "Events counted by the site, from the daily site-analytics report", asOf: "2026-12-29", start: "2026-12-23", end: "2026-12-30",
      events: [{ name: "game_played", value: 12 }, { name: "share_opened", value: null }], stale: null
    });
    // Names and counts only: an event's detail never leaves the report.
    expect(JSON.stringify(usage.events)).not.toMatch(/level one/);

    write(source.report, dailyReport({}, { events: { value: { rows: [] } } }));
    expect(productUsage([siteProject([source])], {}, NOW)[0].events).toMatchObject({ state: "measured", events: [] });
    write(source.report, dailyReport({}, { events: { skipped: true } }));
    expect(productUsage([siteProject([source])], {}, NOW)[0].events).toMatchObject({ state: "not-connected" });
    write(source.report, dailyReport({}, { key: "someone-else" }));
    expect(productUsage([siteProject([source])], {}, NOW)[0].events).toMatchObject({ state: "unavailable", why: "This site isn't in the daily report." });
    // No daily source: no events section at all.
    expect(productUsage([siteProject([])], {}, NOW)[0].events).toBeNull();
  });

  it("opens the latest full daily report kept beside the data, and nothing when there is none", () => {
    const dir = temp();
    const source = siteSource(dir);
    write(source.report, dailyReport());
    expect(productUsage([siteProject([source])], {}, NOW)[0].fullReport).toBeNull();
    expect(fullReportFile(source)).toBeNull();
    write(join(dir, "reports", "latest.html"), "<h1>Made-up report</h1>");
    expect(productUsage([siteProject([source])], {}, NOW)[0].fullReport).toEqual({ day: "2026-12-29" });
    expect(fullReportFile(source)).toBe(join(dir, "reports", "latest.html"));

    const api = new LoopApi(temp(), {}, () => NOW);
    api.registerProject({ slug: "meadow", title: "Meadow", repoPath: temp() });
    expect(api.usageReport("meadow")).toBeNull();
    api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }], usage: [source] });
    expect(Buffer.from(api.usageReport("meadow")!).toString("utf8")).toBe("<h1>Made-up report</h1>");
  });
});
