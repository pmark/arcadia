import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = path.resolve(import.meta.dirname, "..", "scripts", "claude-code-statusline.sh");
const roots: string[] = [];
const jqAvailable = spawnSync("jq", ["--version"]).status === 0;

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function render(snapshotPath: string, payload: Record<string, unknown>) {
  return spawnSync("bash", [script], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, ARCADIA_CLAUDE_USAGE_PATH: snapshotPath }
  });
}

function fixtureRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-statusline-"));
  roots.push(root);
  return root;
}

describe.skipIf(!jqAvailable)("claude-code-statusline.sh snapshot capture (Issue #1585)", () => {
  const payload = {
    model: { display_name: "Sonnet" },
    context_window: { used_percentage: 12.4 },
    rate_limits: { five_hour: { used_percentage: 41.2 }, seven_day: { used_percentage: 9.6 } }
  };

  it("writes a fresh snapshot with a capture stamp when none exists", () => {
    const snapshotPath = path.join(fixtureRoot(), "telemetry", "claude-code.json");
    const result = render(snapshotPath, payload);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("[Sonnet] Context 12% | 5h 41% | 7d 10%");
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    expect(snapshot).toMatchObject({ model: { display_name: "Sonnet" } });
    expect(snapshot.arcadia_captured_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it("keeps Arcadia-owned unauthorized-episode and refresh fields across renders while refreshing the payload", () => {
    const snapshotPath = path.join(fixtureRoot(), "claude-code.json");
    const episode = {
      arcadia_captured_at: "2026-01-01T00:00:00Z",
      arcadia_usage_checked_at: "2026-01-01T00:00:05.000Z",
      arcadia_usage_refresh_state: "unauthorized",
      arcadia_usage_refresh_http_status: 401,
      arcadia_usage_unauthorized_since: "2026-01-01T00:00:05.000Z",
      arcadia_usage_unauthorized_signalled: "2026-01-01T00:00:05.000Z",
      rate_limits: { five_hour: { used_percentage: 1 } }
    };
    writeFileSync(snapshotPath, `${JSON.stringify(episode)}\n`);

    expect(render(snapshotPath, payload).status).toBe(0);
    expect(render(snapshotPath, payload).status).toBe(0);

    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    expect(snapshot).toMatchObject({
      arcadia_usage_checked_at: episode.arcadia_usage_checked_at,
      arcadia_usage_refresh_state: "unauthorized",
      arcadia_usage_refresh_http_status: 401,
      arcadia_usage_unauthorized_since: episode.arcadia_usage_unauthorized_since,
      arcadia_usage_unauthorized_signalled: episode.arcadia_usage_unauthorized_signalled,
      // The Claude Code payload stays authoritative for its own fields.
      rate_limits: payload.rate_limits,
      model: payload.model
    });
    expect(snapshot.arcadia_captured_at).not.toBe(episode.arcadia_captured_at);
  });

  it("falls back to a fresh snapshot when the existing file is not a JSON object", () => {
    const snapshotPath = path.join(fixtureRoot(), "claude-code.json");
    writeFileSync(snapshotPath, "not json");
    expect(render(snapshotPath, payload).status).toBe(0);
    expect(JSON.parse(readFileSync(snapshotPath, "utf8"))).toMatchObject({ model: payload.model });
  });
});
