import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { operatorScriptRunnerSource } from "../../../lib/operatorScriptRunner";
import { POST } from "./route";

describe("POST /api/operator-script", () => {
  it("refuses cross-origin execution", async () => {
    const response = await POST(new Request("http://arcadia.test/api/operator-script", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
      body: JSON.stringify({ id: "request-arcadia-go-handoff" })
    }));
    expect(response.status).toBe(403);
  });

  it("refuses ids outside the library naming contract", async () => {
    const response = await POST(new Request("http://arcadia.test/api/operator-script", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ id: "../anything-else" })
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("valid operator-script id") });
  });

  it("refuses malformed JSON", async () => {
    const response = await POST(new Request("http://arcadia.test/api/operator-script", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: "{not-json"
    }));
    expect(response.status).toBe(400);
  });

  it("records the terminal result of a detached script runner", () => {
    const root = mkdtempSync(path.join(tmpdir(), "arcadia-operator-state-"));
    const script = path.join(root, "example.sh");
    const state = path.join(root, "state.json");
    writeFileSync(script, "#!/usr/bin/env bash\nexit 7\n");
    chmodSync(script, 0o755);

    const result = spawnSync(process.execPath, ["-e", operatorScriptRunnerSource, script, state]);

    expect(result.status).toBe(7);
    expect(JSON.parse(readFileSync(state, "utf8"))).toMatchObject({ status: "failed", exitCode: 7 });
  });

  it("binds inherited operator execution context to the actual detached library entry", () => {
    const root = mkdtempSync(path.join(tmpdir(), "arcadia-operator-context-"));
    const script = path.join(root, "example.sh");
    const state = path.join(root, "state.json");
    writeFileSync(script, `#!/usr/bin/env bash\n[[ "$ARCADIA_OPERATOR_SCRIPT_ID" = example && "$ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR" = "${root}/example.json" ]]\n`, { mode: 0o755 });
    const result = spawnSync(process.execPath, ["-e", operatorScriptRunnerSource, script, state], {
      env: { ...process.env, ARCADIA_OPERATOR_SCRIPT_ID: "another-entry", ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR: "/another-entry.json" }
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(state, "utf8"))).toMatchObject({ status: "succeeded", exitCode: 0 });
  });

  it("does not leak dashboard runtime markers into operator scripts", () => {
    const root = mkdtempSync(path.join(tmpdir(), "arcadia-operator-env-"));
    const script = path.join(root, "example.sh");
    const state = path.join(root, "state.json");
    writeFileSync(script, "#!/usr/bin/env bash\n[[ -z \"${NODE_ENV:-}\" && -z \"${NEXT_RUNTIME:-}\" && -z \"${__NEXT_PRIVATE_TEST:-}\" ]]\n");
    chmodSync(script, 0o755);

    const result = spawnSync(process.execPath, ["-e", operatorScriptRunnerSource, script, state], {
      // The marker is deliberately outside NodeJS.ProcessEnv["NODE_ENV"]; the test proves it is not forwarded.
      env: { ...process.env, NODE_ENV: "dashboard-runtime" as unknown as NodeJS.ProcessEnv["NODE_ENV"], NEXT_RUNTIME: "nodejs", __NEXT_PRIVATE_TEST: "present" }
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(state, "utf8"))).toMatchObject({ status: "succeeded", exitCode: 0 });
  });

  // Issue 1775: the Next.js dev server adds memory and source-map flags through NODE_OPTIONS.
  function runWithNodeOptions(nodeOptions: string | undefined) {
    const root = mkdtempSync(path.join(tmpdir(), "arcadia-operator-node-options-"));
    const script = path.join(root, "example.sh");
    const state = path.join(root, "state.json");
    const seen = path.join(root, "seen.txt");
    writeFileSync(script, `#!/usr/bin/env bash\nif [[ -n "\${NODE_OPTIONS+set}" ]]; then printf 'set:%s' "$NODE_OPTIONS" > "${seen}"; else printf unset > "${seen}"; fi\n`);
    chmodSync(script, 0o755);
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.NODE_OPTIONS;
    if (nodeOptions !== undefined) env.NODE_OPTIONS = nodeOptions;
    const result = spawnSync(process.execPath, ["-e", operatorScriptRunnerSource, script, state], { env });
    return { status: result.status, seen: readFileSync(seen, "utf8") };
  }

  it("discards the Next.js startup memory and source-map NODE_OPTIONS before a guarded script runs", () => {
    expect(runWithNodeOptions("--max-old-space-size=4096 --enable-source-maps")).toEqual({ status: 0, seen: "unset" });
    expect(runWithNodeOptions("--max-old-space-size=2048")).toEqual({ status: 0, seen: "unset" });
    expect(runWithNodeOptions("--enable-source-maps")).toEqual({ status: 0, seen: "unset" });
  });

  it("leaves a script that never had NODE_OPTIONS unaffected", () => {
    expect(runWithNodeOptions(undefined)).toEqual({ status: 0, seen: "unset" });
  });

  it("still forwards NODE_OPTIONS that carries any other flag, so the guard refuses injection and debug overrides", () => {
    const preload = path.join(mkdtempSync(path.join(tmpdir(), "arcadia-operator-preload-")), "preload.cjs");
    writeFileSync(preload, "");
    const injected = `--require=${preload}`;
    expect(runWithNodeOptions(injected).seen).toBe(`set:${injected}`);
    const mixed = `--max-old-space-size=4096 ${injected}`;
    expect(runWithNodeOptions(mixed).seen).toBe(`set:${mixed}`);
    // Even a harmless unlisted flag keeps the whole value, so the guard decides rather than this runner.
    expect(runWithNodeOptions("--enable-source-maps --no-warnings").seen).toBe("set:--enable-source-maps --no-warnings");
  });
});
