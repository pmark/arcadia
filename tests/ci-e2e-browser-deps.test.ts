import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// #1697: apt fetches of Chromium's system packages consumed 11m43s of the E2E job's 15 minutes.
// The install must be bounded and retried, and must still run before the browser and the tests.
interface Step { name?: string; run?: string; uses?: string }
const root = path.resolve(__dirname, "..");
const workflow = parse(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as {
  jobs: Record<string, { "timeout-minutes"?: number; steps: Step[] }>;
};
const e2e = workflow.jobs.e2e;
const runs = e2e.steps.map((s) => s.run ?? "");
const depsIndex = e2e.steps.findIndex((s) => s.name === "Install Chromium system dependencies (bounded, retried)");
const deps = e2e.steps[depsIndex]?.run ?? "";

describe("CI e2e job: Chromium system dependencies (#1697)", () => {
  it("installs them in their own bounded, retried step instead of playwright install --with-deps", () => {
    expect(depsIndex).toBeGreaterThanOrEqual(0);
    expect(runs.some((r) => r.includes("--with-deps"))).toBe(false);
    expect(deps).toContain("playwright install-deps chromium");
    expect(deps).toMatch(/for attempt in 1 2 3; do/);
    expect(deps).toMatch(/timeout 240 mise exec -- pnpm exec playwright install-deps chromium/);
    expect(deps).toMatch(/if \[ "\$attempt" = 3 \]; then[\s\S]*exit 1/);
  });

  it("makes every apt fetch give up on a stalled connection and retry", () => {
    expect(deps).toContain("/etc/apt/apt.conf.d/");
    expect(deps).toContain('Acquire::Retries "3";');
    expect(deps).toContain('Acquire::http::Timeout "30";');
  });

  it("keeps the worst case inside the job's unchanged 15-minute limit", () => {
    expect(e2e["timeout-minutes"]).toBe(15);
    const attempts = Number(/for attempt in ([\d ]+); do/.exec(deps)?.[1].trim().split(/\s+/).length);
    const seconds = Number(/timeout (\d+) /.exec(deps)?.[1]);
    expect(attempts * seconds).toBeLessThanOrEqual(12 * 60);
  });

  it("still installs the browser, then builds and runs the E2E tests after the dependencies", () => {
    const browser = runs.findIndex((r) => r.trim() === "mise exec -- pnpm exec playwright install chromium");
    const tests = runs.findIndex((r) => r.trim().startsWith("mise exec -- pnpm exec playwright test "));
    expect(browser).toBeGreaterThan(depsIndex);
    expect(tests).toBeGreaterThan(browser);
  });
});
