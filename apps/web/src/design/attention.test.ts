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
import { needsYouCount, needsYouNow } from "./attention.ts";
import type { DecisionCard } from "../contract/operator.ts";
import { appCss } from "../../scripts/css-sources.mjs";

const web = fileURLToPath(new URL("../..", import.meta.url));
const audit = readFileSync(fileURLToPath(new URL("../../../../docs/design/calm/amber-audit.md", import.meta.url)), "utf8");

/** Each file that may say "attention", and how many times: the audit's §1. */
const AUDITED: Record<string, number> = {
  "src/contract/operator.ts": 1,
  "src/design/attention.ts": 1,
  "src/design/digest.ts": 1,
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
  "src/views/Focus.tsx": 2,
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
