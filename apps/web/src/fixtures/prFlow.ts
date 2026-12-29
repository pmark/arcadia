/** An invented PR flow for the in-browser preview and tests. Repositories and people are made up. */
import type { FlowLanded, FlowPr, PrActInput, PrActResult, PrFlowView } from "../contract/prFlow.ts";

const minutesAgo = (now: number, m: number) => new Date(now - m * 60_000).toISOString();

export function fixturePrs(now = Date.now()): FlowPr[] {
  const base = {
    author: "claudia-atlas",
    draft: false,
    baseRef: "main",
    headRepo: null as string | null,
    createdAt: minutesAgo(now, 60 * 30),
    checks: "passing" as const,
    mergeableState: "clean"
  };
  const pass = (m: number) => ({ state: "pass" as const, at: minutesAgo(now, m), summary: "passed" });
  return [
    { ...base, repo: "acme/storefront", number: 212, url: "https://github.com/acme/storefront/pull/212", title: "Add PDF export to invoices", headSha: "a1b2c3d4e5f6", headRef: "invoices-pdf", updatedAt: minutesAgo(now, 300), stage: "ready", owner: "operator", move: "merge", why: "Reviewed, green and merges cleanly. It needs your merge because it touches sign-in, payments or secrets (src/billing/invoice.ts).", review: pass(290), since: minutesAgo(now, 290), waitingMinutes: 290 },
    { ...base, repo: "acme/storefront", number: 215, url: "https://github.com/acme/storefront/pull/215", title: "Show booking times in the client's zone", headSha: "b2c3d4e5f6a1", headRef: "booking-zone", updatedAt: minutesAgo(now, 50), stage: "ready", owner: "operator", move: "merge", why: "Reviewed, green and merges cleanly. It needs your merge because it changes a database schema (db/migrations/0042_booking_zone.sql).", review: pass(40), since: minutesAgo(now, 40), waitingMinutes: 40 },
    { ...base, repo: "acme/storefront", number: 218, url: "https://github.com/acme/storefront/pull/218", title: "Fix the receipt footer's spacing", headSha: "a7b8c9d0e1f2", headRef: "receipt-footer", updatedAt: minutesAgo(now, 50), stage: "ready", owner: "arcadia", move: "merge", why: "Reviewed, green, merges cleanly and nothing in it is consequential. Arcadia merges it.", review: pass(40), since: minutesAgo(now, 3), waitingMinutes: 3 },
    { ...base, repo: "acme/field-notes", number: 48, url: "https://github.com/acme/field-notes/pull/48", title: "Try a darker home screen icon", headSha: "c3d4e5f6a1b2", headRef: "icon-dark", updatedAt: minutesAgo(now, 60 * 24 * 9), stage: "stale", owner: "operator", move: "archive", why: "Untouched for 9 days. It has merge conflicts with its base branch.", archive: { safe: true, why: "Safe to archive: main already has everything in it." }, review: { state: "none" }, since: minutesAgo(now, 60 * 24 * 2), waitingMinutes: 60 * 24 * 2 },
    { ...base, repo: "acme/storefront", number: 216, url: "https://github.com/acme/storefront/pull/216", title: "Retry failed card payments once", headSha: "d4e5f6a1b2c3", headRef: "payment-retry", updatedAt: minutesAgo(now, 30), checks: "failing", stage: "needs-fix", owner: "ellis", move: "fix", why: "A check is failing.", review: { state: "none" }, since: minutesAgo(now, 25), waitingMinutes: 25 },
    { ...base, repo: "acme/field-notes", number: 51, url: "https://github.com/acme/field-notes/pull/51", title: "Keep notes when the app is offline", headSha: "e5f6a1b2c3d4", headRef: "offline-notes", updatedAt: minutesAgo(now, 12), stage: "reviewing", owner: "sage", move: "wait", why: "Its independent review is running.", review: { state: "running", startedAt: minutesAgo(now, 6) }, since: minutesAgo(now, 6), waitingMinutes: 6 },
    { ...base, repo: "acme/field-notes", number: 52, url: "https://github.com/acme/field-notes/pull/52", title: "Sketch the sharing sheet", headSha: "f6a1b2c3d4e5", headRef: "share-sheet", draft: true, updatedAt: minutesAgo(now, 90), mergeableState: "draft", stage: "draft", owner: "author", move: "wait", why: "Still a draft.", review: { state: "none" }, since: minutesAgo(now, 90), waitingMinutes: 90 },
    { ...base, repo: "acme/field-notes", number: 44, url: "https://github.com/acme/field-notes/pull/44", title: "Show the week as a chart", headSha: "d5e6f7a8b9c0", headRef: "week-chart", draft: true, mergeableState: "draft", updatedAt: minutesAgo(now, 60 * 24 * 8), stage: "stale", owner: "operator", move: "ready", why: "Untouched for 8 days. Still a draft.", archive: { safe: false, why: "Not safe to archive yet: 14 of its 14 changed files differ from main." }, review: { state: "none" }, since: minutesAgo(now, 60 * 24), waitingMinutes: 60 * 24 },
    { ...base, repo: "acme/field-notes", number: 47, url: "https://github.com/acme/field-notes/pull/47", title: "Add a tag for each season", headSha: "e6f7a8b9c0d1", headRef: "season-tags", draft: true, mergeableState: "draft", updatedAt: minutesAgo(now, 60 * 30), stage: "draft", owner: "author", move: "ready", why: "Nobody is working on this draft, and it doesn't say why it waits. It passed its review. Recommended: get it moving.", review: pass(60 * 5), since: minutesAgo(now, 60 * 6), waitingMinutes: 60 * 6 },
    { ...base, repo: "acme/storefront", number: 209, url: "https://github.com/acme/storefront/pull/209", title: "Rewrite the returns policy", headSha: "f7a8b9c0d1e2", headRef: "returns-policy", draft: true, mergeableState: "draft", updatedAt: minutesAgo(now, 60 * 50), stage: "draft", owner: "author", move: "wait", hold: "A draft on purpose: no lawyer has read it.", why: "Held on purpose: “A draft on purpose: no lawyer has read it.”", review: { state: "none" }, since: minutesAgo(now, 60 * 50), waitingMinutes: 60 * 50 }
  ];
}

function summarize(prs: FlowPr[]): PrFlowView {
  const waiting = prs.filter((pr) => pr.owner === "operator");
  const oldest = waiting.length ? Math.max(...waiting.map((pr) => pr.waitingMinutes)) : 0;
  return {
    on: true,
    sweptAt: new Date().toISOString(),
    prs,
    waiting: waiting.length,
    oldestMinutes: oldest,
    rung: oldest >= 720 ? 4 : oldest >= 240 ? 3 : oldest >= 60 ? 2 : oldest >= 15 ? 1 : 0,
    canFix: true,
    autoMerge: true,
    repos: ["acme/storefront", "acme/field-notes"],
    problems: []
  };
}

/** `projectOf` gives each repository a project of the preview's own; without it the changes belong to none. */
export function createFixturePrFlow(prs = fixturePrs(), projectOf: (pr: FlowPr) => string | null = () => null, { mergeMs = 300, refuses = 0, readyInMs = 0, now = Date.now }: { /** How long GitHub takes to confirm a merge. */ mergeMs?: number; /** The change GitHub turns down, by number. */ refuses?: number; /** How long what waits for the operator is still being read and tested first. */ readyInMs?: number; now?: () => number } = {}) {
  let landed: FlowLanded[] = [];
  const began = now();
  const summarized = (list: FlowPr[]): PrFlowView => ({ ...summarize(list), landed });
  let view = summarized(prs.map((pr) => ({ ...pr, project: projectOf(pr) })));
  /** As the operator sees it now: what is still being read and tested isn't ready, whoever asks. */
  const seen = (): PrFlowView => {
    const left = readyInMs - (now() - began);
    if (left <= 0) return view;
    const early = left > readyInMs / 2;
    return summarized(view.prs.map((pr): FlowPr => (pr.stage !== "ready" || pr.owner !== "operator" ? pr : {
      ...pr, stage: early ? "reviewing" : "checking", owner: early ? "sage" : "github", move: "wait", forOperator: true, checks: "pending", waitingMinutes: 0,
      why: early ? "Its independent review is running." : "Checks are still running.", review: early ? { state: "running", startedAt: pr.since } : pr.review
    })));
  };
  const done = async (input: PrActInput): Promise<PrActResult> => {
    await new Promise((r) => setTimeout(r, input.move === "merge" ? mergeMs : 300));
    if (input.move === "sweep") return { ok: true, line: `Read ${view.prs.length} open pull requests.`, view };
    const pr = view.prs.find((p) => p.repo === input.repo && p.number === input.number);
    if (!pr) return { ok: false, line: "That pull request isn't open any more.", view };
    if (input.move === "merge" && pr.number === refuses) {
      const why = "It clashes with a newer change.";
      view = summarized(view.prs.map((p): FlowPr => (p === pr ? { ...p, stage: "needs-fix", owner: "ellis", move: "wait", fixing: true, why } : p)));
      return { ok: false, line: why, view };
    }
    let line: string;
    let next: FlowPr[];
    if (input.move === "merge" || input.move === "archive") {
      next = view.prs.filter((p) => p !== pr);
      if (input.move === "merge") landed = [{ repo: pr.repo, number: pr.number, title: pr.title, project: pr.project ?? null, at: new Date().toISOString() }, ...landed];
      line = input.move === "merge" ? `Merged ${pr.repo}#${pr.number} “${pr.title}”.` : `Archived ${pr.repo}#${pr.number}: closed, its branch kept.`;
    } else if (input.move === "ready") {
      next = view.prs.map((p) => (p === pr ? { ...p, draft: false, stage: "checking", owner: "github", move: "wait", why: "Marked ready. Arcadia reads it again in a moment.", archive: undefined } : p));
      line = `#${pr.number} is ready for review. Arcadia takes it from here.`;
    } else if (input.move === "review") {
      next = view.prs.map((p) => (p === pr ? { ...p, stage: "reviewing", owner: "sage", move: "wait", why: "Its independent review is running.", review: { state: "running", startedAt: new Date().toISOString() } } : p));
      line = `Review of #${pr.number} started.`;
    } else {
      next = view.prs.map((p) => (p === pr ? { ...p, fixing: true, move: "wait", why: `${p.why} Ellis is on it.` } : p));
      line = `Ellis is on #${pr.number}.`;
    }
    view = summarized(next);
    return { ok: true, line, view };
  };
  return { view: async () => seen(), act: async (input: PrActInput) => ({ ...(await done(input)), view: seen() }) };
}
