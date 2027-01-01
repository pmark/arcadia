import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const run = promisify(execFile);
const script = (name: string) => fileURLToPath(new URL(`../../apps/web/scripts/${name}`, import.meta.url));

// The documented rehearsal checks (docs/vision-board.md), run here so a page change can't break them unseen.
test("M1–M5 rehearsal checks pass on the built app", async () => {
  test.setTimeout(300_000);
  const dist = mkdtempSync(join(tmpdir(), "arcadia-rehearsal-"));
  try {
    await run("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { timeout: 120_000, killSignal: "SIGKILL" });
    // A killed build can still exit 0.
    expect(existsSync(join(dist, "index.html"))).toBe(true);
    for (const name of ["check-focus-period.mjs", "check-walk-away.mjs", "check-words-fit.mjs"]) {
      await run(process.execPath, [script(name)], { timeout: 60_000, killSignal: "SIGKILL", env: { ...process.env, ARCADIA_WEB_DIST: dist } });
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
