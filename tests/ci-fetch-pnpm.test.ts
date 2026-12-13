import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

// #1347: a CI job stalled after "Corepack is about to download .../pnpm-11.7.0.tgz" until its
// 10-minute limit. .github/scripts/ci-fetch-pnpm.sh fetches pnpm with a bound per attempt and retries.
const root = path.resolve(__dirname, "..");
const script = path.join(root, ".github/scripts/ci-fetch-pnpm.sh");
const hasTimeout = spawnSync("timeout", ["--version"]).status === 0;

let bin: string;
beforeEach(() => { bin = mkdtempSync(path.join(os.tmpdir(), "ci-fetch-pnpm-")); });
afterEach(() => rmSync(bin, { recursive: true, force: true }));

/** Stub corepack and a pnpm whose Nth call follows `behaviour[N-1]` ("hang", "fail" or "ok"). */
function run(behaviour: string[]) {
  const log = path.join(bin, "calls.log");
  writeFileSync(path.join(bin, "corepack"), `#!/usr/bin/env bash\necho "corepack $* prompt=$COREPACK_ENABLE_DOWNLOAD_PROMPT" >> "${log}"\n`);
  writeFileSync(path.join(bin, "pnpm"), `#!/usr/bin/env bash
echo "pnpm $* debug=\${DEBUG:-}" >> "${log}"
n=$(grep '^pnpm' "${log}" | wc -l | tr -d ' ')
case "$(echo '${behaviour.join(" ")}' | cut -d' ' -f$n)" in
  hang) exec sleep 30 ;;
  fail) exit 1 ;;
  *) echo 11.7.0 ;;
esac
`);
  chmodSync(path.join(bin, "corepack"), 0o755);
  chmodSync(path.join(bin, "pnpm"), 0o755);
  const started = Date.now();
  const r = spawnSync("bash", [script], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, CI_PNPM_FETCH_TIMEOUT: "1", CI_PNPM_FETCH_PAUSE: "0" },
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls, ms: Date.now() - started };
}

describe.skipIf(!hasTimeout)(".github/scripts/ci-fetch-pnpm.sh (#1347)", () => {
  it("enables pnpm without a download prompt and succeeds on the first fetch", () => {
    const r = run(["ok"]);
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(["corepack enable pnpm prompt=0", "pnpm --version debug="]);
  });

  it("bounds a stalled download and retries it with Corepack debug output", () => {
    const r = run(["hang", "ok"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("::warning::Corepack pnpm fetch failed or passed 1s (attempt 1)");
    expect(r.calls.slice(1)).toEqual(["pnpm --version debug=", "pnpm --version debug=corepack"]);
    expect(r.ms).toBeLessThan(20_000);
  });

  it("fails the step after three failed attempts", () => {
    const r = run(["fail", "hang", "fail"]);
    expect(r.status).toBe(1);
    expect(r.calls.filter((c) => c.startsWith("pnpm"))).toHaveLength(3);
    expect(r.out).toContain("::error::Corepack could not fetch pnpm after 3 attempts");
  });
});

describe("CI workflow fetches pnpm before every install (#1347)", () => {
  const workflow = parse(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as {
    jobs: Record<string, { steps?: Array<{ run?: string }> }>;
  };
  const jobs = Object.entries(workflow.jobs).filter(([, job]) => job.steps?.some((s) => s.run?.includes("pnpm install")));

  it.each(jobs.map(([name]) => name))("job %s runs the bounded fetch, not a bare corepack enable, before pnpm install", (name) => {
    const runs = (workflow.jobs[name].steps ?? []).map((s) => s.run ?? "");
    const fetch = runs.findIndex((r) => r.includes("bash .github/scripts/ci-fetch-pnpm.sh"));
    expect(fetch).toBeGreaterThanOrEqual(0);
    expect(fetch).toBeLessThan(runs.findIndex((r) => r.includes("pnpm install")));
    expect(runs.some((r) => /corepack enable/.test(r))).toBe(false);
  });

  it("covers the four jobs that install dependencies", () => {
    expect(jobs.map(([name]) => name).sort()).toEqual(["dashboard", "e2e", "lint", "unit"]);
  });
});
