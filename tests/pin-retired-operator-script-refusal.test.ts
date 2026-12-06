import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #1262, second item: a hash-pinned retired operator-script entry is hidden from the
 * listing, but legacyRetirements.json states "/runs runtime validation is unchanged, so these
 * entries still refuse to load or run". apps/dashboard/app/api/operator-script/retired-entries.test.ts
 * covers the listing; this file pins that loadDescriptor and POST still refuse the entry, so
 * retirement can never make an unrunnable legacy entry launchable.
 */

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("../src/operatorActions/legacyRetirements.json");
  vi.restoreAllMocks();
  vi.resetModules();
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const DESCRIPTOR = JSON.stringify({ id: "legacy-entry" });

async function fixture(retired: boolean) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "arcadia-retired-refusal-"));
  roots.push(dir);
  const marker = path.join(dir, "launched");
  const script = `#!/bin/sh\ntouch '${marker}'\n`;
  writeFileSync(path.join(dir, "legacy-entry.json"), DESCRIPTOR);
  writeFileSync(path.join(dir, "legacy-entry.sh"), script, { mode: 0o755 });
  vi.doMock("../src/operatorActions/legacyRetirements.json", () => ({
    default: {
      schema: "arcadia-operator-script-retirements-v1",
      retirements: retired
        ? [{ id: "legacy-entry", descriptorSha256: sha(DESCRIPTOR), scriptSha256: sha(script), outcome: "never run", reason: "fixture" }]
        : []
    }
  }));
  vi.stubEnv("ARCADIA_OPERATOR_SCRIPT_LIBRARY", dir);
  vi.resetModules();
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const route = await import("../apps/dashboard/app/api/operator-script/route");
  return { dir, marker, error, route };
}

const post = (route: { POST: (request: Request) => Promise<Response> }) =>
  route.POST(new Request("http://arcadia.test/api/operator-script", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ id: "legacy-entry" })
  }));

describe("a hash-pinned retired operator-script entry still refuses to load or run (#1262)", () => {
  it("is listed as retired: GET skips it silently, so retirement hides it without validating it", async () => {
    const { route, error } = await fixture(true);
    const body = await (await route.GET()).json() as { scripts: unknown[] };
    expect(body.scripts).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it("loadDescriptor rejects the retired entry", async () => {
    const { route } = await fixture(true);
    await expect(route.loadDescriptor("legacy-entry")).rejects.toThrow();
  });

  it("POST refuses to launch the retired entry and never runs its script", async () => {
    const { route, marker, dir } = await fixture(true);
    const response = await post(route);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).not.toBe(202);
    expect(await response.json()).not.toMatchObject({ status: "running" });
    // The script never ran and no run record or state was created for it.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(path.join(dir, "runs"))).toBe(false);
  });

  it("refuses the same entry identically when it is not retired, so retirement grants nothing", async () => {
    const { route, marker } = await fixture(false);
    const response = await post(route);
    expect(response.status).toBeGreaterThanOrEqual(400);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(existsSync(marker)).toBe(false);
  });
});
