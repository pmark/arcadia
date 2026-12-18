import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "@playwright/test";

const run = promisify(execFile);

test("Operator Vision on phone and desktop", async () => {
  test.setTimeout(360_000);
  // Build into this test's own folder: apps/web/dist is shared with whatever else
  // reads or rebuilds the app, so the browser replay never depends on it.
  const outDir = mkdtempSync(join(tmpdir(), "arcadia-vision-dist-"));
  try {
    // The app's own build script runs tokens, the type check and the bundle one after another. Under a loaded e2e run that
    // passed the old 90 s limit, and a killed pnpm exits 0, so a timeout looked like "wrote no index.html". Run the type check
    // and the bundle side by side instead, each with room to finish and SIGKILL so a timeout is an error.
    const hard = { killSignal: "SIGKILL" as const };
    await run("pnpm", ["--filter", "arcadia-web", "exec", "node", "scripts/build-tokens.mjs"], { timeout: 60_000, ...hard });
    const [, build] = await Promise.all([
      run("pnpm", ["--filter", "arcadia-web", "exec", "tsc", "-p", "tsconfig.json", "--noEmit"], { timeout: 240_000, ...hard }),
      run("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"], { timeout: 240_000, ...hard })
    ]);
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
