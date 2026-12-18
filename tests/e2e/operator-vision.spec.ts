import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "@playwright/test";

const run = promisify(execFile);

test("Operator Vision on phone and desktop", async () => {
  test.setTimeout(150_000);
  await run("pnpm", ["--filter", "arcadia-web", "build"], { timeout: 90_000 });
  const { stdout } = await run(process.execPath, ["--import", "tsx", "apps/web/scripts/check-vision.ts"], { timeout: 55_000 });
  process.stdout.write(stdout);
});
