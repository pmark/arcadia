import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #1262, second item. legacyRetirements.json states that retirement changes only the
 * listing: "/runs runtime validation is unchanged, so these entries still refuse to load or
 * run". The refusal comes from the unchanged contract validation in loadDescriptor, which
 * never consults the retirement manifest, so these tests pin exactly that: a hash-pinned
 * retired entry (a legacy descriptor that fails the current contract) is hidden from GET,
 * yet loadDescriptor and POST still refuse it (409 INVALID_OPERATOR_CONTRACT), and its script
 * never runs. If retirement ever skipped validation, the entry would become launchable and
 * these tests would fail. The retired-entry listing itself is covered by
 * apps/dashboard/app/api/operator-script/retired-entries.test.ts.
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

/** Polls until the marker appears or the bounded deadline passes; true when the script ran. */
async function scriptRan(marker: string, deadlineMs = 750): Promise<boolean> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (existsSync(marker)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return existsSync(marker);
}

describe("a hash-pinned retired operator-script entry still refuses to load or run (#1262)", () => {
  it("is hidden from the listing: GET skips the pinned entry silently", async () => {
    const { route, error } = await fixture(true);
    const body = await (await route.GET()).json() as { scripts: unknown[] };
    expect(body.scripts).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it("loadDescriptor still rejects the retired entry on the unchanged contract validation", async () => {
    const { route } = await fixture(true);
    await expect(route.loadDescriptor("legacy-entry")).rejects.toMatchObject({ reason: "INVALID_OPERATOR_CONTRACT" });
  });

  it("POST refuses the retired entry with the 409 contract refusal and never runs its script", async () => {
    const { route, marker, dir } = await fixture(true);
    const response = await post(route);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: "INVALID_OPERATOR_CONTRACT" });
    // The refusal precedes the spawn, so no script run, run record or state exists.
    expect(await scriptRan(marker)).toBe(false);
    expect(existsSync(path.join(dir, "runs"))).toBe(false);
  });

  it("POST refuses the same entry with the same 409 when it is not retired, so retirement neither adds nor lifts the refusal", async () => {
    const { route, marker } = await fixture(false);
    const response = await post(route);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: "INVALID_OPERATOR_CONTRACT" });
    expect(await scriptRan(marker)).toBe(false);
  });
});
