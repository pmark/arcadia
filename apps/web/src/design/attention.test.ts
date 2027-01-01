/**
 * Amber only for what needs the operator (docs/design/calm/README.md §3.1).
 * The predicate, and the audit kept complete: every source file that names
 * `attention` and every stylesheet rule that paints amber must be listed in
 * docs/design/calm/amber-audit.md, with the counts below. A new amber use
 * fails here until it is audited.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { inWorkOrder, needsYouCount, needsYouNow, portfolioSteps, stepsNeedingYou } from "./attention.ts";
import type { DecisionCard, YourStep } from "../contract/operator.ts";
import { appCss } from "../../scripts/css-sources.mjs";

const web = fileURLToPath(new URL("../..", import.meta.url));
const audit = readFileSync(fileURLToPath(new URL("../../../../docs/design/calm/amber-audit.md", import.meta.url)), "utf8");

/** Each file that may say "attention", and how many times: the audit's §1. */
const AUDITED: Record<string, number> = {
  "server/serve.ts": 1,
  "src/contract/operator.ts": 1,
  "src/design/attention.ts": 1,
  "src/design/digest.ts": 1,
  "src/design/brief.ts": 1,
  "src/design/status.ts": 4,
  "src/design/work.ts": 1,
  "src/design/thread.ts": 2,
  "src/components/StatusGlyph.tsx": 1,
  "src/components/DecisionCardView.tsx": 1,
  "src/components/ThreadCard.tsx": 1,
  "src/components/Companion.tsx": 2,
  "src/components/Switcher.tsx": 1,
  "src/components/VoiceDock.tsx": 1,
  "src/voice/activity.ts": 2,
  "src/components/MergeDock.tsx": 3,
  "src/views/Focus.tsx": 4,
  "src/views/Portfolio.tsx": 2,
  "src/views/Plans.tsx": 1,
  "src/views/Crew.tsx": 1,
  "src/views/One.tsx": 1,
  "src/views/crewGraph.ts": 1,
  "server/loopSource.ts": 2,
  "src/fixtures/source.ts": 2,
  "src/views/ambient.ts": 2,
  "src/fixtures/ambient.ts": 3
};

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "node_modules" ? [] : sources(p);
    return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith(".d.ts") ? [p] : [];
  });

const card = (extra: Partial<DecisionCard>): DecisionCard =>
  ({ id: "c", project: "p", taskId: null, kind: "needs-you", questionKey: "q", title: "t", body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: "2026-12-14T00:00:00Z", batchId: null, answer: null, ...extra });

describe("needsYouNow: the one rule for amber", () => {
  it("is an unanswered card with options, whatever its kind", () => {
    expect(needsYouNow(card({}))).toBe(true);
    expect(needsYouNow(card({ kind: "failed" }))).toBe(true); // a given-up failure: Retry / Set aside
    expect(needsYouNow(card({ kind: "done", options: [] }))).toBe(false); // a notice asks nothing
    expect(needsYouNow(card({ kind: "failed", options: [] }))).toBe(false);
    expect(needsYouNow(card({ answer: { optionId: "a", note: null, by: "operator", answeredAt: "2026-12-14T00:00:00Z" } }))).toBe(false);
  });

  it("counts one number, never a notice or an answered card", () => {
    expect(needsYouCount([card({}), card({ kind: "failed" }), card({ kind: "done", options: [] }), card({ answer: { optionId: "a", note: null, by: "operator", answeredAt: "x" } })])).toBe(2);
    expect(needsYouCount([])).toBe(0);
  });
});

const step = (extra: Partial<YourStep> = {}): YourStep =>
  ({ project: "p", taskId: "task_sign", code: "YOU-SIGN", title: "Sign the form", plan: { id: "plan_1", title: "Launch" }, waiting: { count: 2, next: "Ship it" }, ...extra });

describe("a plan stopped at the operator's own step counts with the open cards", () => {
  it("adds each stopped plan to the one number", () => {
    expect(needsYouCount([card({})], [step()])).toBe(2);
    expect(needsYouCount([], [step(), step({ project: "q", taskId: "task_other", code: "YOU-OTHER" })])).toBe(2);
    expect(needsYouCount([], [])).toBe(0);
  });

  it("counts a step and an open card about the same thing once, as the card", () => {
    const about = card({ project: "p", taskId: "task_sign" });
    expect(needsYouCount([about], [step()])).toBe(1);
    expect(stepsNeedingYou([about], [step()])).toEqual([]);
    // Same task id in another project is another thing.
    expect(needsYouCount([card({ project: "q", taskId: "task_sign" })], [step()])).toBe(2);
    // An answered card no longer covers the step: the step still waits.
    expect(needsYouCount([{ ...about, answer: { optionId: "a", note: null, by: "operator", answeredAt: "x" } }], [step()])).toBe(1);
    // A step listed twice is one step.
    expect(needsYouCount([], [step(), step()])).toBe(1);
  });

  it("reads every project's stopped plans from the portfolio, none from an older host", () => {
    expect(portfolioSteps({ projects: [{ yourSteps: [step()] }, {}, { yourSteps: [] }] })).toEqual([step()]);
    expect(portfolioSteps(null)).toEqual([]);
  });
});

describe("stopped plans in the host's shared work order (#3984)", () => {
  const at = (code: string, count: number, project = "p") => step({ project, code, taskId: code.toLowerCase(), waiting: { count, next: count ? "Next" : null } });
  it("puts what the order ranks first in its place, then the rest by what each frees", () => {
    const steps = [at("YOU-A", 0), at("YOU-B", 7), at("YOU-C", 2), at("YOU-D", 2)];
    const ranked = [{ project: "p", target: { kind: "card", id: "c1" } }, { project: "p", target: { kind: "step", id: "YOU-C" } }, { project: "p", target: { kind: "task", id: "you-a" } }];
    expect(inWorkOrder(steps, ranked).map((s) => s.code)).toEqual(["YOU-C", "YOU-A", "YOU-B", "YOU-D"]);
  });
  it("without the order leads with the one that frees the most, and never matches another project's step", () => {
    const steps = [at("YOU-A", 0), at("YOU-B", 7, "q"), at("YOU-C", 2)];
    expect(inWorkOrder(steps, null).map((s) => s.code)).toEqual(["YOU-B", "YOU-C", "YOU-A"]);
    expect(inWorkOrder(steps, [{ project: "p", target: { kind: "step", id: "YOU-B" } }]).map((s) => s.code)).toEqual(["YOU-B", "YOU-C", "YOU-A"]);
    expect(steps.map((s) => s.code)).toEqual(["YOU-A", "YOU-B", "YOU-C"]);
  });
});

describe("the amber audit lists every amber use", () => {
  it("finds \"attention\" only in audited files, no more often than audited", () => {
    const found: Record<string, number> = {};
    for (const file of [...sources(join(web, "src")), ...sources(join(web, "server"))]) {
      const n = (readFileSync(file, "utf8").match(/"attention"/g) ?? []).length;
      if (n > 0) found[relative(web, file)] = n;
    }
    expect(found).toEqual(AUDITED);
  });

  it("names each audited file in docs/design/calm/amber-audit.md", () => {
    for (const file of Object.keys(AUDITED)) expect(audit, file).toContain(`\`${file}\` | ${AUDITED[file]} |`);
  });

  it("names each stylesheet rule that paints amber", () => {
    const css = appCss().replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[2].includes("--color-status-attention")).map((m) => m[1].trim().replace(/\s+/g, " "));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of new Set(selectors)) expect(audit, selector).toContain(`| \`${selector}\` |`);
  });
});
