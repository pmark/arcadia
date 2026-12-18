import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "@playwright/test";

const run = promisify(execFile);

test("Operator Vision on phone and desktop", async () => {
  test.setTimeout(150_000);
  // Build into this test's own folder: apps/web/dist is shared with whatever else
  // reads or rebuilds the app, so the browser replay never depends on it.
  const outDir = mkdtempSync(join(tmpdir(), "arcadia-vision-dist-"));
  try {
    const build = await run("pnpm", ["--filter", "arcadia-web", "build", "--outDir", outDir, "--emptyOutDir"], { timeout: 90_000 });
    if (!existsSync(join(outDir, "index.html"))) {
      throw new Error(`arcadia-web build wrote no index.html to ${outDir}:\n${build.stdout}\n${build.stderr}`);
    }
    const { stdout } = await run(process.execPath, ["--import", "tsx", "apps/web/scripts/check-vision.ts"], {
      timeout: 55_000,
      env: { ...process.env, ARCADIA_VISION_DIST: outDir }
    });
    process.stdout.write(stdout);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
