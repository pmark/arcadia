import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DraftAuthor, FlowLedger, FlowPing, MergePings, OpenPr, PrFile } from "../../../src/loop/prFlow.ts";
import type { PullState } from "./coordinatorActions.ts";
import type { SyncResult } from "../../../src/loop/syncMain.ts";
import { createPrFlow, type PrFlowApiLike, type PrFlowOptions } from "./prFlow.ts";
import type { ReviewGate, ReviewReceipt, ReviewRequest, ReviewStatus } from "./reviewGate.ts";

const NOW = new Date("2026-12-11T12:00:00Z");

function open(over: Partial<OpenPr> = {}): OpenPr {
  return {
    repo: "acme/storefront",
    number: 12,
    url: "https://github.com/acme/storefront/pull/12",
    title: "Add PDF export",
    author: "claudia-atlas",
    draft: false,
    headSha: "abc1234",
    headRef: "pdf-export",
    headRepo: "acme/storefront",
    baseRef: "main",
    createdAt: "2026-12-11T00:00:00Z",
    updatedAt: "2026-12-11T11:00:00Z",
    checks: "passing",
    mergeableState: "clean",
    ...over
  };
}

function harness(opts: { prs?: OpenPr[]; repos?: string[]; verdicts?: Record<string, ReviewReceipt["verdict"] | "running">; pull?: Partial<PullState>; others?: Record<string, Partial<PullState> | Error>; launch?: boolean; autoFix?: boolean; afterRepublish?: string; republishSends?: boolean; autoMerge?: boolean; files?: PrFile[] | Error; base?: Record<string, string> | Error; sync?: SyncResult[]; way?: { slug: string | null; line: string }[]; project?: string | null; fixing?: boolean; author?: DraftAuthor; gaps?: string[]; refuseFix?: boolean; refuseReady?: number; quietNow?: () => boolean; mergePings?: () => MergePings; holdFocusNotices?: PrFlowApiLike["holdFocusNotices"]; list?: (repo: string) => "ok" | "down"; during?: () => Promise<void> } = {}) {
  const verdicts = opts.verdicts ?? { abc1234: "pass" };
  const started: ReviewRequest[] = [];
  const republished: string[] = [];
  const queued: string[] = [];
  const reviews: ReviewGate = {
    queued: async (r) => void queued.push(`${r.repo}#${r.number}@${r.headSha}`),
    status: (r): ReviewStatus => {
      const v = verdicts[r.headSha];
      if (!v) return { state: "none" };
      if (v === "running") return { state: "running", startedAt: "t0" };
      return { state: "done", receipt: { repo: r.repo, number: r.number, headSha: r.headSha, verdict: v, findings: [], skill: "code-review", setting: "auto", model: "sonnet", sessionId: "s", startedAt: "t0", endedAt: "t1" } };
    },
    start: (r) => {
      started.push(r);
      verdicts[r.headSha] = "running";
      return { state: "running", startedAt: "t0" };
    },
    republish: async (r) => {
      republished.push(`${r.repo}#${r.number}@${r.headSha}`);
      if (opts.afterRepublish) pull.mergeableState = opts.afterRepublish;
      return opts.republishSends ?? true;
    }
  };
  const calls: string[] = [];
  const pull: PullState = { state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc1234", title: "Add PDF export", baseRef: "main", ...opts.pull };
  let ledger: FlowLedger = { prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null };
  const fixes: string[] = [];
  const api: PrFlowApiLike = {
    holdFocusNotices: opts.holdFocusNotices,
    prFlowLedger: () => structuredClone(ledger),
    savePrFlowLedger: (l) => {
      ledger = structuredClone(l);
    },
    prFixing: () => opts.fixing ?? false,
    prFixTried: () => false,
    prDraftAuthor: () => opts.author ?? null,
    prGapHolds: () => opts.gaps ?? [],
    launchPrFix: async (slug, pr, _deps, by) => {
      if (opts.refuseFix) throw new Error("paused");
      fixes.push(`${slug} ${pr.repo}#${pr.number}${by ? ` ${by}` : ""}`);
      return { taskId: "t1", persona: "ellis" };
    }
  };
  const pings: FlowPing[] = [];
  const notes: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "pr-flow-"));
  let clock = NOW;
  let badReads = 0;
  let failPings = 0;
  const make = () => createPrFlow({
    api,
    list: async (repo) => {
      if (opts.list?.(repo) === "down") throw new Error("HTTP 502");
      const prs = (opts.prs ?? [open()]).filter((pr) => pr.repo === repo);
      await opts.during?.();
      return prs;
    },
    repos: async () => opts.repos ?? ["acme/storefront"],
    projectOf: async (repo) => (opts.project !== undefined ? opts.project : repo === "acme/storefront" ? "storefront" : null),
    reviews,
    pulls: {
      read: async (repo, n) => {
        calls.push(`read ${repo}#${n}`);
        if (badReads-- > 0) throw new Error("HTTP 502");
        const other = opts.others?.[`${repo}#${n}`];
        if (other instanceof Error) throw other;
        if (other) return { ...pull, ...other };
        return { ...pull };
      },
      markReady: async (repo, n) => {
        calls.push(`ready ${repo}#${n}`);
        if (calls.filter((call) => call.startsWith("ready")).length <= (opts.refuseReady ?? 0)) throw new Error("HTTP 502");
      },
      rerunChecks: async (repo, sha) => {
        calls.push(`rerun ${repo}@${sha}`);
      },
      merge: async (repo, n, sha) => {
        calls.push(`merge ${repo}#${n}@${sha}`);
      },
      close: async (repo, n) => {
        calls.push(`close ${repo}#${n}`);
      },
      updateBranch: async (repo, n, sha) => {
        calls.push(`update ${repo}#${n}@${sha}`);
      }
    },
    launch: opts.launch ? {} : undefined,
    autoFix: opts.autoFix,
    autoMerge: opts.autoMerge,
    syncCheckouts: opts.sync ? async () => opts.sync!.map((result) => ({ slug: "storefront", result })) : undefined,
    wayProblems: opts.way ? async () => opts.way! : undefined,
    files: async () => {
      if (opts.files instanceof Error) throw opts.files;
      return opts.files ?? [{ filename: "src/receipt.ts", additions: 4, deletions: 1 }];
    },
    branchFiles: async () => {
      if (opts.base instanceof Error) throw opts.base;
      return new Map(Object.entries(opts.base ?? {}));
    },
    settleMs: 1,
    resweepMs: 60 * 60_000,
    ping: (p) => {
      if (failPings-- > 0) throw new Error("no channel answered");
      pings.push(p);
    },
    quietNow: opts.quietNow,
    mergePings: opts.mergePings,
    appUrl: "http://mac.local:3031",
    logFile: join(dir, "log.jsonl"),
    log: { read: () => [], append: async (message: unknown) => void notes.push(JSON.stringify(message)) } as unknown as PrFlowOptions["log"],
    now: () => clock
  });
  const flow = make();
  return { flow, restart: make, failReads: (n: number) => void (badReads = n), failPings: (n: number) => void (failPings = n), pull, notes, calls, started, queued, republished, pings, fixes, logFile: join(dir, "log.jsonl"), setClock: (d: Date) => (clock = d), getLedger: () => ledger };
}

describe("PR flow sweep", () => {
  it("says which Projects aren't getting Arcadia Way updates", async () => {
    const line = "Storefront isn't getting Arcadia Way updates: offline";
    expect((await harness({ way: [{ slug: "storefront", line }, { slug: null, line: "held" }] }).flow.sweep()).problems).toEqual([line, "held"]);
  });

  it("holds its pings while the night is quiet, then sends one", async () => {
    let quiet = true;
    const h = harness({ quietNow: () => quiet });
    await h.flow.sweep();
    for (const minutes of [20, 70, 300]) {
      h.setClock(new Date(NOW.getTime() + minutes * 60_000));
      await h.flow.sweep();
    }
    expect(h.pings).toEqual([]);
    quiet = false;
    h.setClock(new Date(NOW.getTime() + 310 * 60_000));
    await h.flow.sweep();
    await h.flow.sweep();
    expect(h.pings).toHaveLength(1);
  });

  it("counts an escalation for focus and keeps the escalation pending until focus ends", async () => {
    let focusing = true;
    const held: string[] = [];
    const h = harness({ holdFocusNotices: (notices) => {
      if (focusing) held.push(...notices.map(({ title }) => title));
      return focusing;
    } });
    await h.flow.sweep();
    h.setClock(new Date(NOW.getTime() + 20 * 60_000));
    await h.flow.sweep();
    expect(held).toEqual(["Add PDF export"]);
    expect(h.pings).toEqual([]);
    expect(h.getLedger().escalation.rung).toBe(0);
    focusing = false;
    await h.flow.sweep();
    expect(h.pings).toHaveLength(1);
  });

  it("counts a ready pull request as waiting on the operator and escalates as it waits", async () => {
    const h = harness();
    const view = await h.flow.sweep();
    expect(view).toMatchObject({ on: true, waiting: 1, rung: 0 });
    expect(view.prs[0]).toMatchObject({ stage: "ready", move: "merge" });
    expect(h.pings).toEqual([]);
    h.setClock(new Date(NOW.getTime() + 20 * 60_000));
    await h.flow.sweep();
    expect(h.pings.map((p) => p.message)).toEqual(["Arcadia: 1 PR ready to merge."]);
    expect(h.pings[0].link).toBe("http://mac.local:3031/#/merge");
    h.setClock(new Date(NOW.getTime() + 25 * 60_000));
    await h.flow.sweep();
    expect(h.pings).toHaveLength(1);
  });

  it("says it at the next sweep when the one mention reached nobody", async () => {
    const h = harness({ mergePings: () => ({ merge: true, reminders: false }) });
    const after = async (minutes: number) => { h.setClock(new Date(NOW.getTime() + minutes * 60_000)); await h.flow.sweep(); };
    await h.flow.sweep();
    h.failPings(1);
    await after(20);
    expect(h.pings).toEqual([]);
    await after(25);
    await after(400);
    expect(h.pings).toHaveLength(1);
  });

  it("mentions a ready pull request once when reminders are off, and never when merges are", async () => {
    let choice = { merge: true, reminders: false };
    const h = harness({ mergePings: () => choice });
    const after = async (minutes: number) => { h.setClock(new Date(NOW.getTime() + minutes * 60_000)); await h.flow.sweep(); };
    await h.flow.sweep();
    await after(20);
    expect(h.pings.map((p) => p.message)).toEqual([expect.stringMatching(/^Ready for you to merge: /)]);
    await after(400);
    await after(1500);
    expect(h.pings).toHaveLength(1);
    choice = { merge: false, reminders: true };
    await after(3000);
    expect(h.pings).toHaveLength(1);
  });

  it("starts a review of a head that needs one, once per head", async () => {
    const h = harness({ verdicts: {} });
    const view = await h.flow.sweep();
    expect(h.started.map((r) => `${r.repo}#${r.number}@${r.headSha}`)).toEqual(["acme/storefront#12@abc1234"]);
    expect(h.started[0].slug).toBe("storefront");
    expect(view.prs[0].stage).toBe("reviewing");
    await h.flow.sweep();
    expect(h.started).toHaveLength(1);
  });

  it("never reviews or merges a fork's pull request by itself, whatever its labels", async () => {
    const fork = { headRepo: "someone/storefront", author: "someone", labels: ["arcadia:auto-merge"] };
    const unread = harness({ prs: [open(fork)], verdicts: {}, autoMerge: true });
    expect((await unread.flow.sweep()).prs[0]).toMatchObject({ stage: "needs-review", owner: "operator", move: "review" });
    expect(unread.started).toEqual([]);
    expect(unread.queued).toEqual([]);
    const passed = harness({ prs: [open(fork)], autoMerge: true });
    expect((await passed.flow.sweep()).prs[0]).toMatchObject({ stage: "ready", owner: "operator", why: expect.stringContaining("it comes from a fork") });
    expect(passed.calls.filter((call) => call.startsWith("merge"))).toEqual([]);
  });
  it("brings a branch that is only behind up to date itself, once per head, never a fork's", async () => {
    const h = harness({ prs: [open({ mergeableState: "behind" }), open({ number: 13, mergeableState: "behind", headRepo: "someone/storefront" })] });
    const view = await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("update"))).toEqual(["update acme/storefront#12@abc1234"]);
    expect(view.prs[0]).toMatchObject({ owner: "arcadia", move: "wait" });
    await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("update"))).toHaveLength(1);
  });

  it("never moves the head of a branch Ellis is fixing", async () => {
    const h = harness({ prs: [open({ mergeableState: "behind" })], fixing: true });
    await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("update"))).toEqual([]);
  });

  it("keeps local main current on each sweep and says when it couldn't", async () => {
    const h = harness({ sync: [{ state: "updated", branch: "main", from: "aaaaaaa1", to: "bbbbbbb2" }, { state: "skipped", branch: "main", why: "main is checked out with uncommitted changes" }] });
    const view = await h.flow.sweep();
    expect(readFileSync(h.logFile, "utf8")).toContain('"move":"pull"');
    expect(view.problems).toEqual(["storefront: local main wasn't updated, because main is checked out with uncommitted changes."]);
    expect(view.unreadRepos).toEqual([]);
    expect(view.prs).toMatchObject([{ stage: "ready", owner: "operator", move: "merge" }]);
  });

  it("reports an unread repository without reusing its previous PR or hiding another repository's ready PR", async () => {
    const garden = "acme/garden";
    let fail = false;
    const h = harness({
      repos: ["acme/storefront", garden], prs: [open(), open({ repo: garden, headRepo: garden })],
      list: (repo) => fail && repo === garden ? "down" : "ok",
    });
    expect((await h.flow.sweep()).prs.map(({ repo }) => repo).sort()).toEqual([garden, "acme/storefront"]);
    fail = true;
    const view = await h.flow.sweep();
    expect(view.unreadRepos).toEqual([garden]);
    expect(view.problems).toEqual([`${garden}: HTTP 502`]);
    expect(view.prs).toMatchObject([{ repo: "acme/storefront", stage: "ready", owner: "operator", move: "merge" }]);
  });

  it("tells GitHub a head waits for a reviewer when the review slots are full, once per head", async () => {
    const prs = [12, 13, 14].map((n) => open({ number: n, headSha: `sha${n}aaaa` }));
    const h = harness({ verdicts: {}, prs });
    await h.flow.sweep();
    expect(h.started.map((r) => r.number)).toEqual([12, 13]);
    expect(h.queued).toEqual(["acme/storefront#14@sha14aaaa"]);
    await h.flow.sweep();
    expect(h.queued).toHaveLength(1);
  });

  it("with auto-fix on, starts Ellis once per head as the loop, not the operator", async () => {
    const h = harness({ prs: [open({ checks: "failing" })], launch: true, autoFix: true });
    await h.flow.sweep();
    await h.flow.sweep();
    expect(h.fixes).toEqual(["storefront acme/storefront#12 loop"]);
  });

  it("leaves fixes to a press unless auto-fix is on", async () => {
    const h = harness({ prs: [open({ checks: "failing" })], launch: true });
    expect((await h.flow.sweep()).prs[0]).toMatchObject({ stage: "needs-fix", move: "fix" });
    expect(h.fixes).toEqual([]);
  });

  it("says which repository it couldn't read and keeps going", async () => {
    const h = harness();
    const flow = createPrFlow({
      api: { prFlowLedger: () => ({ prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null }), savePrFlowLedger: () => {}, prFixing: () => false, prFixTried: () => false, launchPrFix: async () => ({ taskId: "", persona: "" }) },
      list: async () => {
        throw new Error("HTTP 404");
      },
      repos: async () => ["acme/gone"],
      projectOf: async () => null,
      reviews: { status: () => ({ state: "none" }), start: () => ({ state: "running", startedAt: "t" }), republish: async () => false },
      pulls: { read: async () => ({}) as PullState, markReady: async () => {}, merge: async () => {}, close: async () => {} },
      logFile: h.logFile
    });
    expect((await flow.sweep()).problems).toEqual(["acme/gone: HTTP 404"]);
  });
});

describe("PR flow presses", () => {
  it("refuses a merge when the change closed without merging", async () => {
    const h = harness({ pull: { state: "closed", merged: false } });
    await h.flow.sweep();
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result).toMatchObject({ ok: false, line: "#12 is already closed.", view: { prs: [] } });
    expect(h.calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("merges at the head the operator saw, after a passing review", async () => {
    const h = harness();
    await h.flow.sweep();
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(true);
    expect(h.calls).toContain("merge acme/storefront#12@abc1234");
    expect(result.view.prs).toEqual([]);
    const lines = readFileSync(h.logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { outcome: string });
    expect(lines.map((l) => l.outcome)).toEqual(["attempt", "done"]);
  });

  it("refuses a head that moved since the operator looked", async () => {
    const h = harness({ pull: { headSha: "fff9999" } });
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(false);
    expect(result.line).toMatch(/changed since you looked/);
    expect(h.calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("refuses without a passing review of that head, and starts one", async () => {
    const h = harness({ verdicts: {} });
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(false);
    expect(result.line).toMatch(/hasn't had an independent code review/);
    expect(h.started).toHaveLength(1);
    expect(h.calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("republishes an old pass when a required review check blocks it, then merges", async () => {
    const h = harness({ pull: { mergeableState: "blocked" }, afterRepublish: "clean" });
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(true);
    expect(h.republished).toEqual(["acme/storefront#12@abc1234"]);
    expect(h.calls).toContain("merge acme/storefront#12@abc1234");
  });

  it("republishes a blocked pass once per head during sweeps", async () => {
    const h = harness({ prs: [open({ mergeableState: "blocked" })] });
    await h.flow.sweep();
    await h.flow.sweep();
    expect(h.republished).toEqual(["acme/storefront#12@abc1234"]);
  });

  it("tries the republish again on a later sweep when it wasn't sent", async () => {
    const h = harness({ prs: [open({ mergeableState: "blocked" })], republishSends: false });
    await h.flow.sweep();
    await new Promise((r) => setTimeout(r, 0));
    await h.flow.sweep();
    expect(h.republished).toEqual(["acme/storefront#12@abc1234", "acme/storefront#12@abc1234"]);
  });

  it("refuses when GitHub won't merge it cleanly", async () => {
    const h = harness({ pull: { mergeableState: "blocked" } });
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result).toMatchObject({ ok: false });
    expect(result.line).toMatch(/blocked/);
  });

  it("refuses repositories the host doesn't own", async () => {
    const h = harness();
    const result = await h.flow.act({ move: "merge", repo: "someone/else", number: 1, headSha: "abc1234" });
    expect(result.ok).toBe(false);
    expect(h.calls).toEqual([]);
  });

  it("archives by closing the pull request and nothing else", async () => {
    const h = harness();
    await h.flow.sweep();
    const result = await h.flow.act({ move: "archive", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(true);
    expect(h.calls.filter((c) => !c.startsWith("read"))).toEqual(["close acme/storefront#12"]);
  });

  const old = { updatedAt: "2026-12-01T00:00:00Z", draft: true, mergeableState: "draft" };
  const files = [{ filename: "src/receipt.ts", additions: 4, deletions: 1, status: "modified", sha: "r2" }];

  it("recommends archiving an old one only when its base already has everything in it", async () => {
    const landed = (await harness({ prs: [open(old)], files, base: { "src/receipt.ts": "r2" } }).flow.sweep()).prs[0];
    expect(landed).toMatchObject({ stage: "stale", move: "archive", archive: { safe: true, why: "Safe to archive: main already has everything in it." } });
    const unique = harness({ prs: [open(old)], files, base: { "src/receipt.ts": "r1" } });
    expect((await unique.flow.sweep()).prs[0]).toMatchObject({ stage: "stale", move: "ready", archive: { safe: false } });
    const unread = await harness({ prs: [open(old)], files, base: new Error("HTTP 502") }).flow.sweep();
    expect(unread.prs[0]).toMatchObject({ move: "ready", archive: { safe: false, why: expect.stringContaining("couldn't check") } });
  });

  it("won't archive one that changed since the reason was shown", async () => {
    const h = harness({ pull: { headSha: "def5678" } });
    const result = await h.flow.act({ move: "archive", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result).toMatchObject({ ok: false, line: expect.stringContaining("Nothing was archived") });
    expect(h.calls.some((c) => c.startsWith("close"))).toBe(false);
  });

  it("gets an old draft moving by marking it ready, and leaves nothing waiting on the operator", async () => {
    const h = harness({ prs: [open(old)], files, pull: { draft: true } });
    await h.flow.sweep();
    const result = await h.flow.act({ move: "ready", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(h.calls).toContain("ready acme/storefront#12");
    expect(result).toMatchObject({ ok: true, view: { waiting: 0, prs: [{ draft: false, stage: "checking" }] } });
  });

  it("won't mark a draft ready that it didn't offer to take over", async () => {
    const h = harness({ prs: [open({ ...old, title: "On hold: export" })], files, pull: { draft: true } });
    await h.flow.sweep();
    expect(await h.flow.act({ move: "ready", repo: "acme/storefront", number: 12, headSha: "abc1234" })).toMatchObject({ ok: false });
    expect(h.calls.some((c) => c.startsWith("ready"))).toBe(false);
  });

  it("starts Ellis on a press only when launching is on", async () => {
    const off = harness({ prs: [open({ checks: "failing" })] });
    await off.flow.sweep();
    expect((await off.flow.act({ move: "fix", repo: "acme/storefront", number: 12, headSha: "abc1234" })).line).toMatch(/Fix workers are off/);
    const on = harness({ prs: [open({ checks: "failing" })], launch: true });
    await on.flow.sweep();
    const result = await on.flow.act({ move: "fix", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result.ok).toBe(true);
    expect(on.fixes).toEqual(["storefront acme/storefront#12"]);
    expect(result.view.prs[0]).toMatchObject({ fixing: true, move: "wait" });
  });
});

describe("PR flow auto-merge", () => {
  it("merges a reviewed, green, clean pull request itself and pings nobody", async () => {
    const h = harness({ autoMerge: true });
    const view = await h.flow.sweep();
    expect(h.calls).toContain("merge acme/storefront#12@abc1234");
    expect(view.prs).toEqual([]);
    expect(view).toMatchObject({ waiting: 0, autoMerge: true });
    expect(readFileSync(h.logFile, "utf8")).toContain('"by":"arcadia"');
  });

  it("leaves a consequential merge to the operator, saying why", async () => {
    const h = harness({ autoMerge: true, files: [{ filename: ".github/workflows/ci.yml", additions: 2, deletions: 0 }] });
    const view = await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
    expect(view.prs[0]).toMatchObject({ stage: "ready", owner: "operator", move: "merge" });
    expect(view.prs[0].why).toMatch(/needs your merge because it changes CI/);
    expect(view.waiting).toBe(1);
  });

  it("leaves a pull request that leaves something out to the operator", async () => {
    for (const from of [{ gaps: ["it leaves out part of what you asked for: “36 stops”"] }, { prs: [open({ mergeableState: "clean", labels: ["arcadia:auto-merge"], partial: ["36 stops"] })] }]) {
      const h = harness({ autoMerge: true, ...from });
      const view = await h.flow.sweep();
      expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
      expect(view.prs[0].why).toMatch(/needs your merge because it (?:may leave|leaves) out part of what you asked for: “36 stops”/);
    }
  });

  it("says ahead of time whose merge an unfinished one will be, and guesses nothing", async () => {
    const pr = open({ checks: "pending", mergeableState: "blocked" });
    const at = async (opts: Parameters<typeof harness>[0]) => (await harness({ autoMerge: true, prs: [pr], ...opts }).flow.sweep()).prs[0].forOperator;
    expect(await at({ files: [{ filename: ".github/workflows/ci.yml", additions: 2, deletions: 0 }] })).toBe(true);
    expect(await at({})).toBeUndefined();
    expect(await at({ files: new Error("gh down") })).toBeUndefined();
    expect(await at({ autoMerge: false })).toBe(true);
    expect(await at({ prs: [{ ...pr, labels: ["arcadia:operator-merge"] }] })).toBe(true);
    expect(await at({ prs: [{ ...pr, draft: true, labels: ["arcadia:operator-merge"] }] })).toBeUndefined();
    expect(await at({ prs: [{ ...pr, draft: true, title: "On hold: tidy", labels: ["arcadia:operator-merge"] }] })).toBe(true);
  });

  it("follows a label added after the first sweep on the same head", async () => {
    const pr = open({ mergeableState: "clean" });
    const h = harness({ autoMerge: true, prs: [pr], pull: { mergeableState: "blocked" }, republishSends: false });
    expect((await h.flow.sweep()).prs[0].owner).toBe("arcadia");
    pr.labels = ["arcadia:operator-merge"];
    const view = await h.flow.sweep();
    expect(view.prs[0]).toMatchObject({ owner: "operator" });
    expect(view.prs[0].why).toMatch(/labelled arcadia:operator-merge/);
  });

  it("leaves it to the operator when its files can't be read", async () => {
    const h = harness({ autoMerge: true, files: new Error("gh down") });
    const view = await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
    expect(view.prs[0].owner).toBe("operator");
  });

  it("never merges without a passing review of the head", async () => {
    const h = harness({ autoMerge: true, verdicts: { abc1234: "blocking" } });
    await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
  });

  it("hands a head to the operator after three refused merges", async () => {
    const h = harness({ autoMerge: true, pull: { mergeableState: "blocked" }, republishSends: false });
    let view = await h.flow.sweep();
    expect(view.prs[0]).toMatchObject({ owner: "arcadia" });
    await h.flow.sweep();
    view = await h.flow.sweep();
    expect(view.prs[0]).toMatchObject({ owner: "operator" });
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
  });

  it("leaves the merge to the operator when no registered Project owns the repository", async () => {
    const h = harness({ autoMerge: true, project: null });
    const view = await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
    expect(view.prs[0]).toMatchObject({ owner: "operator" });
    expect(view.prs[0].why).toMatch(/no registered Project owns acme\/storefront/);
  });

  it("leaves every merge to the operator when auto-merge is off", async () => {
    const h = harness();
    const view = await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("merge"))).toEqual([]);
    expect(view.prs[0].owner).toBe("operator");
  });
});

describe("PR flow merge order", () => {
  const AFTER = "Merge after: acme/reports#13";
  const waiting = () => open({ mergeAfter: { after: [{ repo: "acme/reports", number: 13 }] } });

  // 2027-01-01: two sites' changes merged by themselves before the report change in a third repository.
  it("holds a finished pull request until the one it names in another repository has merged, and asks nobody", async () => {
    const others: Record<string, Partial<PullState>> = { "acme/reports#13": { merged: false } };
    const h = harness({ autoMerge: true, prs: [waiting()], pull: { body: AFTER }, others });
    const view = await h.flow.sweep();
    expect(h.calls.some((call) => call.startsWith("merge"))).toBe(false);
    expect(view).toMatchObject({ waiting: 0 });
    expect(view.prs[0]).toMatchObject({ stage: "checking", owner: "arcadia", move: "wait", why: expect.stringContaining("it merges after acme/reports#13, which hasn't merged yet") });
    h.setClock(new Date(NOW.getTime() + 30 * 24 * 60 * 60_000));
    expect((await h.flow.sweep()).prs[0]).toMatchObject({ stage: "checking", owner: "arcadia" });
    expect(h.pings).toEqual([]);
    others["acme/reports#13"] = { merged: true, state: "closed" };
    await h.flow.sweep();
    expect(h.calls).toContain("merge acme/storefront#12@abc1234");
  });

  it("refuses a press before its turn", async () => {
    const h = harness({ pull: { body: AFTER }, others: { "acme/reports#13": {} } });
    const result = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(result).toMatchObject({ ok: false, line: expect.stringContaining("it merges after acme/reports#13") });
    expect(h.calls.some((call) => call.startsWith("merge"))).toBe(false);
  });

  it("never merges by itself when the line was added after the list was read", async () => {
    const h = harness({ autoMerge: true, pull: { body: AFTER }, others: { "acme/reports#13": {} } });
    await h.flow.sweep();
    expect(h.calls.some((call) => call.startsWith("merge"))).toBe(false);
  });

  it("gives it to the operator when the one it waits for closed without merging, and lets their press merge it", async () => {
    const h = harness({ autoMerge: true, prs: [waiting()], pull: { body: AFTER }, others: { "acme/reports#13": { state: "closed" } } });
    const view = await h.flow.sweep();
    expect(view.prs[0]).toMatchObject({ stage: "ready", owner: "operator", why: expect.stringContaining("closed without merging") });
    expect(await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" })).toMatchObject({ ok: true });
  });

  it("waits out a failed read, and asks the operator after three in a row", async () => {
    const h = harness({ autoMerge: true, prs: [waiting()], pull: { body: AFTER }, others: { "acme/reports#13": new Error("HTTP 404") } });
    expect((await h.flow.sweep()).prs[0]).toMatchObject({ owner: "arcadia", move: "wait" });
    await h.flow.sweep();
    expect((await h.flow.sweep()).prs[0]).toMatchObject({ stage: "ready", owner: "operator", why: expect.stringContaining("couldn't say") });
    expect(h.calls.some((call) => call.startsWith("merge"))).toBe(false);
  });
});

describe("what landed", () => {
  it("names the project, and records the operator's own merge", async () => {
    const h = harness();
    expect((await h.flow.sweep()).prs[0].project).toBe("storefront");
    const { view } = await h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    expect(view.landed).toEqual([{ repo: "acme/storefront", number: 12, title: "Add PDF export", project: "storefront", at: NOW.toISOString() }]);
  });

  it("records what was merged on GitHub, and not what was only closed", async () => {
    for (const merged of [true, false]) {
      const prs = [open()];
      const h = harness({ prs });
      await h.flow.sweep();
      prs.length = 0;
      Object.assign(h.pull, { state: "closed", merged });
      expect((await h.flow.sweep()).landed?.map(({ number }) => number)).toEqual(merged ? [12] : []);
    }
  });

  it("still records a merge after a failed read, an unread repository or a restart", async () => {
    // Another one's review is running the whole time.
    const other = open({ number: 13, headSha: "def5678" });
    const prs = [open(), other];
    let list: "ok" | "down" = "ok";
    const h = harness({ prs, list: () => list, verdicts: { abc1234: "pass", def5678: "running" } });
    await h.flow.sweep();
    prs.splice(0, 2, other);
    Object.assign(h.pull, { state: "closed", merged: true });
    list = "down";
    expect((await h.flow.sweep()).landed).toEqual([]);
    list = "ok";
    h.failReads(1);
    const failed = await h.flow.sweep();
    expect(failed.landed).toEqual([]);
    expect(failed.problems.join()).toContain("couldn't say whether it merged");
    // A new process knows only what was kept.
    expect((await h.restart().sweep()).landed?.map(({ number }) => number)).toEqual([12]);
  });

  it("stops asking about one that can never be read", async () => {
    const prs = [open()];
    const h = harness({ prs });
    await h.flow.sweep();
    prs.length = 0;
    h.failReads(99);
    for (let sweeps = 1; sweeps <= 10; sweeps += 1) expect((await h.flow.sweep()).problems).toHaveLength(1);
    expect((await h.flow.sweep()).problems).toEqual([]);
  });

  it("asks again about one reopened since the list was read, and lets week-old merges go", async () => {
    const prs = [open()];
    const h = harness({ prs });
    await h.flow.sweep();
    prs.length = 0;
    await h.flow.sweep();
    Object.assign(h.pull, { state: "closed", merged: true });
    expect((await h.flow.sweep()).landed).toHaveLength(1);
    h.setClock(new Date(NOW.getTime() + 8 * 24 * 60 * 60_000));
    expect((await h.flow.sweep()).landed).toEqual([]);
  });

  it("doesn't list a change as waiting once it merged during the sweep", async () => {
    let press: (() => Promise<unknown>) | null = null;
    const h = harness({ list: () => "ok", during: async () => { const go = press; press = null; await go?.(); } });
    await h.flow.sweep();
    press = () => h.flow.act({ move: "merge", repo: "acme/storefront", number: 12, headSha: "abc1234" });
    const view = await h.flow.sweep();
    expect(view.landed).toHaveLength(1);
    expect([view.prs, view.waiting]).toEqual([[], 0]);
  });

  it("records what Arcadia merged itself", async () => {
    const h = harness({ autoMerge: true });
    expect((await h.flow.sweep()).landed).toHaveLength(1);
  });
});

describe("pull requests nobody is moving", () => {
  const draft = (over: Partial<OpenPr> = {}) => open({ draft: true, mergeableState: "dirty", headRef: "loop/task_1-att_1", ...over });

  const mine = { headRef: "codex/charts", updatedAt: "2026-12-10T11:00:00Z" };

  it("never marks a quiet draft ready by itself: it reviews it, offers it without a ping, and keeps its merge with the operator", async () => {
    const prs = [draft(mine)];
    const h = harness({ prs, verdicts: {}, autoMerge: true });
    const view = await h.flow.sweep();
    expect(view).toMatchObject({ waiting: 0, prs: [{ stage: "draft", move: "ready", owner: "author" }] });
    expect(h.started).toHaveLength(1);
    await h.flow.sweep();
    expect(h.started).toHaveLength(1);
    expect(h.calls).toEqual([]);
    expect(h.pings).toEqual([]);
    expect(h.notes).toEqual([]);
    expect(h.getLedger().leftDrafts).toEqual(["acme/storefront#12"]);
    // Whoever marks it ready, and in an app started afresh, the merge is the operator's.
    const later = harness({ prs, autoMerge: true });
    prs[0] = open({ ...mine, updatedAt: "2026-12-11T11:00:00Z" });
    later.getLedger().leftDrafts = ["acme/storefront#12"];
    const [pr] = (await later.restart().sweep()).prs;
    expect(pr).toMatchObject({ stage: "ready", owner: "operator", why: expect.stringContaining("it waited as a draft first") });
    expect(later.calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("leaves a draft that says why it waits alone, and never merges it by itself once it is ready", async () => {
    const prs = [draft({ ...mine, hold: "No lawyer has read it." }), draft({ ...mine, number: 13, title: "On hold: charts" })];
    const h = harness({ prs, author: "finished", autoMerge: true });
    expect((await h.flow.sweep()).prs.map((pr) => pr.move)).toEqual(["wait", "wait"]);
    expect([...h.calls, ...h.started]).toEqual([]);
    expect(await h.flow.act({ move: "ready", repo: "acme/storefront", number: 12, headSha: "abc1234" })).toMatchObject({ ok: false });
    prs.splice(0, 2, open(mine));
    expect((await h.flow.sweep()).prs[0]).toMatchObject({ stage: "ready", owner: "operator" });
    expect(h.calls.some((c) => c.startsWith("merge") || c.startsWith("ready"))).toBe(false);
  });

  it("doesn't mark a worker's draft ready again after someone put it back", async () => {
    const h = harness({ prs: [draft()], author: "finished" });
    await h.flow.sweep();
    await h.restart().sweep();
    expect(h.calls.filter((c) => c.startsWith("ready"))).toHaveLength(1);
  });

  it("marks a finished worker's draft ready, once, and leaves one that is being written or says it isn't ready", async () => {
    const h = harness({ prs: [draft()], author: "finished" });
    await h.flow.sweep();
    await h.flow.sweep();
    expect(h.calls.filter((c) => c.startsWith("ready"))).toEqual(["ready acme/storefront#12"]);
    for (const quiet of [harness({ prs: [draft()], author: "working" }), harness({ prs: [draft({ title: "WIP: header" })], author: "finished" }), harness({ prs: [draft({ headRepo: "someone/storefront" })], author: "finished" }), harness({ prs: [draft({ headRef: "claude/header" })], verdicts: {} })]) {
      await quiet.flow.sweep();
      expect(quiet.calls).toEqual([]);
    }
    // A pass doesn't say it's finished: one marked ready, reviewed and put back to draft stays a draft.
    const reviewed = harness({ prs: [draft({ headRef: "claude/header" })] });
    await reviewed.flow.sweep();
    expect(reviewed.calls).toEqual([]);
    // GitHub being down once doesn't leave the draft behind for good.
    const flaky = harness({ prs: [draft()], author: "finished", refuseReady: 1 });
    for (let i = 0; i < 3; i += 1) await flaky.flow.sweep();
    expect(flaky.calls).toEqual(["ready acme/storefront#12", "ready acme/storefront#12"]);
    // One it always refuses is mentioned once and left.
    const refused = harness({ prs: [draft()], author: "finished", refuseReady: 99 });
    for (let i = 0; i < 5; i += 1) await refused.flow.sweep();
    expect(refused.calls).toHaveLength(3);
    expect(refused.notes.filter((line) => line.includes("refused three times"))).toHaveLength(1);
  });

  it("sends no worker and asks GitHub hourly when it refused to start the checks", async () => {
    const h = harness({ prs: [open({ checks: "failing", checksRefused: true, mergeableState: "unstable" })], launch: true, autoFix: true });
    const view = await h.flow.sweep();
    expect(view.prs[0]).toMatchObject({ stage: "checking", owner: "github", move: "wait" });
    expect(h.fixes).toEqual([]);
    expect(h.getLedger().checksRefused).toEqual(["acme/storefront"]);
    await h.flow.sweep();
    h.setClock(new Date(NOW.getTime() + 61 * 60_000));
    await h.flow.sweep();
    expect(h.calls).toEqual(["rerun acme/storefront@abc1234", "rerun acme/storefront@abc1234"]);
  });

  it("tries a fix again next sweep when its start was refused", async () => {
    const h = { opts: { prs: [open({ checks: "failing" })], launch: true, autoFix: true, refuseFix: true } };
    const flow = harness(h.opts);
    await flow.flow.sweep();
    expect(flow.fixes).toEqual([]);
    h.opts.refuseFix = false;
    await flow.flow.sweep();
    expect(flow.fixes).toEqual(["storefront acme/storefront#12 loop"]);
  });
});
