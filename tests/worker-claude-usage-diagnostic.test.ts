import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, realpathSync, chmodSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkerTick, pollWorkerClaudeUsageDiagnostics, runUsagePollLoop, withTickEnvelope } from "../src/commands/worker.js";
import { readProviderUsage, type ProviderUsageDependencies } from "../src/codingAgents/providerUsage.js";
import { signInReceiptRefusal } from "../src/production/startRunSignIn.js";
import { captureDiagnosticWorkerBinding, CLAUDE_DIAGNOSTIC_ENDPOINT, CLAUDE_DIAGNOSTIC_REQUEST, diagnosticGrantAnswer, diagnosticGrantPath, diagnosticResponsePath, publishDiagnosticAttempt, processWorkerClaudeUsageRequest, type ClaudeDiagnosticGrant, type DiagnosticPolicy } from "../src/production/workerClaudeUsageDiagnostic.js";
const roots: string[] = [];
const now = new Date("2026-10-24T21:00:00Z");
const secret = "diagnostic-secret-sentinel";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-worker-diag-")));
  roots.push(root);
  const repository = path.join(root, "repo"), workspace = path.join(root, "workspace");
  mkdirSync(path.join(repository, ".arcadia"), { recursive: true });
  mkdirSync(path.join(repository, "docs/decisions"), { recursive: true });
  mkdirSync(path.join(workspace, ".arcadia"), { recursive: true });
  const nonce = "11111111-1111-1111-1111-111111111111";
  const binding = { pid: process.pid, instance: "fixed-test-boot", repository, release: "a".repeat(40), handlerHash: "b".repeat(64) };
  const policy: DiagnosticPolicy = { state: "inactive", revision: 79, epoch: 44, liveAdmissions: 0, ownsWorker: true };
  const grant: ClaudeDiagnosticGrant = { schema: "arcadia-worker-claude-usage-grant-v1", nonce, repository, workspace, release: binding.release, handlerHash: binding.handlerHash, decision: "diagnostic-approval", provider: "claude", source: "auto", endpoint: CLAUDE_DIAGNOSTIC_ENDPOINT, policyRevision: 79, policyEpoch: 44, expiresAt: "2026-10-24T21:01:00Z", deadlineMs: 1000 };
  const deps: ProviderUsageDependencies = {
    loadClaude: vi.fn(async () => ({ accessToken: secret, source: "keychain" as const, expiresAt: "2026-10-25T00:00:00Z" })),
    requestClaude: vi.fn(async () => ({ status: 200, body: { five_hour: { utilization: 1, resets_at: "2026-10-24T23:00:00Z" }, seven_day: { utilization: 2, resets_at: "2026-10-30T23:00:00Z" } } })),
    readCodex: vi.fn(() => {
      throw new Error("Codex must not run");
    }),
    readClaudeCache: vi.fn(() => {
      throw new Error("cache must not run");
    })
  };
  const saveGrant = () => {
    writeFileSync(diagnosticGrantPath(workspace), JSON.stringify(grant), { mode: 0o600 });
    writeFileSync(path.join(repository, "docs/decisions/diagnostic-approval.md"), `---\narcadia: v1\ntype: decision\nid: "0001"\nslug: diagnostic-approval\nproject: fixture\nstatus: approved\nquestion: Synthetic fixture only\ngap_type: missing-decision\nupdated: 2026-10-24\nanswer: ${JSON.stringify(diagnosticGrantAnswer(grant))}\n---\n# Fixture\n`);
  };
  const request = (value: unknown = { nonce }) => writeFileSync(path.join(repository, CLAUDE_DIAGNOSTIC_REQUEST), JSON.stringify(value));
  saveGrant();
  request();
  const run = (signal?: AbortSignal) => processWorkerClaudeUsageRequest(workspace, repository, binding, () => policy, { now: () => now, usage: deps, signal });
  return { root, repository, workspace, nonce, binding, policy, grant, deps, saveGrant, request, run };
}
describe("fixed actual-worker Claude diagnostic (fakes only)", () => {
  it("runs once in-process, replays concurrently and sequentially, and sanitizes the terminal receipt", async () => {
    const f = fixture();
    const before = readFileSync(diagnosticGrantPath(f.workspace), "utf8");
    const [a, b] = await Promise.all([f.run(), f.run()]);
    expect(a).toEqual(b);
    expect(await f.run()).toEqual(a);
    expect(a).toMatchObject({ pid: process.pid, release: f.binding.release, handlerHash: f.binding.handlerHash, source: "worker_live_request", requestAttempted: true, httpStatus: 200, success: true, credentialSource: "keychain", startedAt: now.toISOString(), finishedAt: now.toISOString() });
    expect((a as {
      windows: unknown[];
    }).windows).toHaveLength(2);
    expect(f.deps.loadClaude).toHaveBeenCalledExactlyOnceWith("auto");
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.readCodex).not.toHaveBeenCalled();
    expect(f.deps.readClaudeCache).not.toHaveBeenCalled();
    const bytes = readFileSync(diagnosticResponsePath(f.workspace, f.nonce), "utf8");
    expect(bytes).not.toContain(secret);
    expect(bytes).not.toContain(createHash("sha256").update(secret).digest("hex"));
    expect(readFileSync(diagnosticGrantPath(f.workspace), "utf8")).toBe(before);
    expect(existsSync(diagnosticResponsePath(f.workspace, f.nonce) + ".attempt")).toBe(true);
    expect(existsSync(path.join(f.workspace, "telemetry"))).toBe(false);
  });
  it.each(["missing", "wrong-answer", "expired", "repository", "workspace", "release", "handlerHash", "policyRevision", "policyEpoch", "source", "endpoint", "provider", "extra", "active", "unknown", "admissions"])("refuses %s before credentials", async (kind) => {
    const f = fixture();
    if (kind === "missing")
      rmSync(diagnosticGrantPath(f.workspace));
    else if (kind === "wrong-answer")
      writeFileSync(path.join(f.repository, "docs/decisions/diagnostic-approval.md"), "wrong");
    else if (kind === "active" || kind === "unknown")
      f.policy.state = kind;
    else if (kind === "admissions")
      f.policy.liveAdmissions = 1;
    else {
      const g = f.grant as unknown as Record<string, unknown>;
      if (kind === "expired")
        g.expiresAt = "2026-10-23T00:00:00Z";
      else if (kind === "extra")
        g.command = "arbitrary";
      else if (kind === "policyRevision" || kind === "policyEpoch")
        g[kind] = 0;
      else
        g[kind] = "wrong";
      f.saveGrant();
    }
    expect(await f.run()).toMatchObject({ success: false, outcome: "refused", requestAttempted: false });
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it.each(["source", "command", "environment", "path", "endpoint"])("refuses extra request %s", async (key) => {
    const f = fixture();
    f.request({ nonce: f.nonce, [key]: "forbidden" });
    expect(await f.run()).toBeNull();
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
  });
  it.each(["missing", "expired"])("returns no request for %s credentials", async (kind) => {
    const f = fixture();
    f.deps.loadClaude = vi.fn(async () => kind === "missing" ? null : { accessToken: secret, expiresAt: "2026-10-20T00:00:00Z" });
    expect(await f.run()).toMatchObject({ requestAttempted: false, success: false, outcome: kind === "missing" ? "no_credentials" : "credential_expired", windows: [] });
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it.each([401, 403, "transport", "parse"])("keeps %s distinct and discards windows", async (outcome) => {
    const f = fixture();
    f.deps.requestClaude = vi.fn(async () => typeof outcome === "number" ? { status: outcome, body: null } : { status: outcome === "parse" ? 200 : 0, body: null, failure: outcome as "parse" | "transport" });
    expect(await f.run()).toMatchObject({ success: false, requestAttempted: true, httpStatus: typeof outcome === "number" ? outcome : outcome === "parse" ? 200 : null, outcome: typeof outcome === "number" ? "http_error" : outcome, windows: [] });
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
  it.each(["revoke-decision", "remove-decision", "remove-grant", "replace-grant"])("fences %s during credential load before HTTP", async (change) => {
    const f = fixture();
    f.deps.loadClaude = vi.fn(async () => {
      const decision = path.join(f.repository, "docs/decisions/diagnostic-approval.md");
      if (change === "revoke-decision")
        writeFileSync(decision, readFileSync(decision, "utf8").replace("status: approved", "status: proposed"));
      else if (change === "remove-decision")
        rmSync(decision);
      else if (change === "remove-grant")
        rmSync(diagnosticGrantPath(f.workspace));
      else {
        f.grant.deadlineMs = 999;
        f.saveGrant();
      }
      return { accessToken: secret };
    });
    expect(await f.run()).toMatchObject({ success: false, outcome: "authority_drift", requestAttempted: false, windows: [] });
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
    expect(existsSync(diagnosticResponsePath(f.workspace, f.nonce) + ".attempt")).toBe(true);
  });
  it("refuses success if approval is revoked during HTTP", async () => {
    const f = fixture();
    f.deps.requestClaude = vi.fn(async () => {
      rmSync(path.join(f.repository, "docs/decisions/diagnostic-approval.md"));
      return { status: 200, body: { five_hour: { utilization: 1, resets_at: "2026-10-24T23:00:00Z" }, seven_day: { utilization: 2, resets_at: "2026-10-30T23:00:00Z" } } };
    });
    expect(await f.run()).toMatchObject({ success: false, outcome: "authority_drift", requestAttempted: true, windows: [] });
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
  it.each(["deadline", "policy", "decision"])("refuses same-nonce %s scope replacement without altering historical receipt", async (change) => {
    const f = fixture();
    await f.run();
    const file = diagnosticResponsePath(f.workspace, f.nonce);
    const original = readFileSync(file, "utf8");
    if (change === "deadline")
      f.grant.deadlineMs = 999;
    else if (change === "policy") {
      f.grant.policyRevision++;
      f.policy.revision++;
    }
    else
      f.grant.decision = "replacement-approved-decision";
    f.saveGrant();
    if (change === "decision") {
      const old = path.join(f.repository, "docs/decisions/diagnostic-approval.md");
      writeFileSync(path.join(f.repository, "docs/decisions/replacement-approved-decision.md"), readFileSync(old, "utf8").replace("slug: diagnostic-approval", "slug: replacement-approved-decision"));
    }
    expect(await f.run()).toBeNull();
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
  it("refuses a concurrently replaced grant rather than returning another scope's promise", async () => {
    const f = fixture();
    let resolve!: (value: {
      accessToken: string;
    }) => void;
    f.deps.loadClaude = vi.fn(() => new Promise(r => {
      resolve = r;
    }));
    const pending = f.run();
    f.grant.deadlineMs = 999;
    f.saveGrant();
    expect(await f.run()).toBeNull();
    resolve({ accessToken: secret });
    expect(await pending).toMatchObject({ success: false, requestAttempted: false, outcome: "authority_drift" });
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("recovers an unchanged expired grant only as historical without renewing its receipt", async () => {
    const f = fixture();
    const original = await f.run();
    const file = diagnosticResponsePath(f.workspace, f.nonce);
    const bytes = readFileSync(file, "utf8");
    const recovered = await processWorkerClaudeUsageRequest(f.workspace, f.repository, f.binding, () => f.policy, { now: () => new Date("2026-10-24T21:02:00Z"), usage: f.deps });
    expect(recovered).toMatchObject({ ...original as object, historical: true });
    expect(readFileSync(file, "utf8")).toBe(bytes);
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
  it("requires both valid future reset windows", async () => {
    const f = fixture();
    f.deps.requestClaude = vi.fn(async () => ({ status: 200, body: { five_hour: { utilization: 1, resets_at: "2026-10-23T00:00:00Z" }, seven_day: { utilization: 2, resets_at: "invalid" } } }));
    expect(await f.run()).toMatchObject({ success: false, windows: [] });
  });
  // Operator ruling A (2026-11-05), reading Decision 0161: the weekly window is required; an absent 5-hour window is no
  // limit; a reported 5-hour window must be readable (a future reset, or 0% with none) and below 100%. Each shape runs
  // through the parser, the worker's receipt and the START gate on that receipt.
  const week = { utilization: 40, resets_at: "2026-10-30T23:00:00Z" };
  const soon = "2026-10-24T23:00:00Z", past = "2026-10-24T20:00:00Z";
  it.each<[string, Record<string, unknown>, boolean, RegExp | null]>([
    ["five_hour absent", { seven_day: week }, true, null],
    ["five_hour null", { five_hour: null, seven_day: week }, true, null],
    ["five_hour idle at 0% with resets_at null", { five_hour: { utilization: 0, resets_at: null }, seven_day: week }, true, null],
    ["five_hour with neither utilization nor reset", { five_hour: { utilization: null, resets_at: null }, seven_day: week }, true, null],
    ["five_hour at 0% with a past reset", { five_hour: { utilization: 0, resets_at: past }, seven_day: week }, true, null],
    ["receipt 738d8c4f's shape (both windows, times moved)", { five_hour: { utilization: 14, resets_at: "2026-10-24T21:11:00.334Z" }, seven_day: { utilization: 6, resets_at: "2026-10-25T16:00:00.334Z" } }, true, null],
    ["receipt 73ea9094's shape (both windows, times moved)", { five_hour: { utilization: 8, resets_at: "2026-10-25T00:14:00.081Z" }, seven_day: { utilization: 60, resets_at: "2026-10-27T19:00:00.081Z" } }, true, null],
    ["five_hour above 0% with resets_at null", { five_hour: { utilization: 5, resets_at: null }, seven_day: week }, false, /did not succeed/],
    ["five_hour above 0% with a past reset", { five_hour: { utilization: 5, resets_at: past }, seven_day: week }, false, /did not succeed/],
    ["five_hour malformed (above 100)", { five_hour: { utilization: 150, resets_at: soon }, seven_day: week }, false, /did not succeed/],
    ["five_hour reported with a reset but no utilization", { five_hour: { utilization: null, resets_at: soon }, seven_day: week }, false, /did not succeed/],
    ["five_hour at 100%", { five_hour: { utilization: 100, resets_at: soon }, seven_day: week }, true, /5h at 100%/],
    ["seven_day missing", { five_hour: { utilization: 5, resets_at: soon } }, false, /did not succeed/],
    ["seven_day null with no five_hour", { seven_day: null }, false, /did not succeed/],
    ["seven_day idle with no reset", { seven_day: { utilization: 0, resets_at: null } }, false, /did not succeed/],
    ["seven_day at 100%", { seven_day: { utilization: 100, resets_at: "2026-10-30T23:00:00Z" } }, true, /7d at 100%/]
  ])("ruling A: %s", async (_label, body, success, refusal) => {
    const f = fixture();
    f.deps.requestClaude = vi.fn(async () => ({ status: 200, body }));
    const result = await f.run() as Parameters<typeof signInReceiptRefusal>[0];
    expect(result).toMatchObject({ httpStatus: 200, success });
    const reason = signInReceiptRefusal(result, f.binding, now);
    if (refusal) expect(reason).toMatch(refusal);
    else expect(reason).toBeNull();
  });
  it.each<[string, Record<string, unknown>, unknown[]]>([
    ["five_hour absent", { seven_day: week }, [{ label: "7d", usedPercentage: 40, resetsAt: "2026-10-30T23:00:00.000Z" }]],
    ["five_hour idle at 0% with resets_at null", { five_hour: { utilization: 0, resets_at: null }, seven_day: week },
      [{ label: "5h", usedPercentage: 0, resetsAt: null }, { label: "7d", usedPercentage: 40, resetsAt: "2026-10-30T23:00:00.000Z" }]],
    ["five_hour at 0% with a past reset", { five_hour: { utilization: 0, resets_at: past }, seven_day: week },
      [{ label: "5h", usedPercentage: 0, resetsAt: null }, { label: "7d", usedPercentage: 40, resetsAt: "2026-10-30T23:00:00.000Z" }]]
  ])("ruling A receipt windows: %s", async (_label, body, windows) => {
    const f = fixture();
    f.deps.requestClaude = vi.fn(async () => ({ status: 200, body }));
    expect(await f.run()).toMatchObject({ success: true, windows });
    expect(((await f.run()) as { windows: unknown[] }).windows).toHaveLength(windows.length);
  });
  it("fences late credentials after timeout and retains consumed evidence", async () => {
    vi.useFakeTimers();
    const f = fixture();
    let resolve!: (v: {
      accessToken: string;
    }) => void;
    f.deps.loadClaude = vi.fn(() => new Promise(r => {
      resolve = r;
    }));
    const pending = f.run();
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toMatchObject({ outcome: "interrupted_or_timeout", requestAttempted: false });
    resolve({ accessToken: secret });
    await Promise.resolve();
    await Promise.resolve();
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
    expect(await f.run()).toMatchObject({ outcome: "interrupted_or_timeout" });
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
  });
  it("normalizes parseable metadata timestamps before publishing", async () => {
    const f = fixture();
    f.deps.loadClaude = vi.fn(async () => ({ accessToken: secret, source: "keychain", expiresAt: "Sun, 25 Oct 2026 00:00:00 GMT (diagnostic-secret-sentinel)" }));
    f.deps.requestClaude = vi.fn(async () => ({ status: 200, body: { five_hour: { utilization: 1, resets_at: "Sun, 25 Oct 2026 00:00:00 GMT (diagnostic-secret-sentinel)" }, seven_day: { utilization: 2, resets_at: "Fri, 30 Oct 2026 00:00:00 GMT (diagnostic-secret-sentinel)" } } }));
    const result = await f.run();
    expect(result).toMatchObject({ success: true, credentialExpiresAt: "2026-10-25T00:00:00.000Z" });
    expect(JSON.stringify(result)).not.toContain(secret);
  });
  it("fences replaced worker ownership before HTTP", async () => {
    const f = fixture();
    f.deps.loadClaude = vi.fn(async () => {
      f.policy.ownsWorker = false;
      return { accessToken: secret };
    });
    expect(await f.run()).toMatchObject({ outcome: "authority_drift", requestAttempted: false });
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("fences policy drift after asynchronous credential load", async () => {
    const f = fixture();
    f.deps.loadClaude = vi.fn(async () => {
      f.policy.state = "active";
      return { accessToken: secret };
    });
    expect(await f.run()).toMatchObject({ outcome: "authority_drift", requestAttempted: false });
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("interrupts once with no automatic retry or late overwrite", async () => {
    const f = fixture();
    const c = new AbortController();
    f.deps.loadClaude = vi.fn(async () => {
      c.abort();
      return { accessToken: secret };
    });
    expect(await f.run(c.signal)).toMatchObject({ requestAttempted: false });
    expect(await f.run()).toMatchObject({ success: false });
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("answers a pending request inside the tick envelope, so no tick body runs during the check (#3122)", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    const cell = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    let open!: () => void;
    const gate = new Promise<void>(resolve => { open = resolve; });
    let entered!: () => void;
    const checking = new Promise<void>(resolve => { entered = resolve; });
    const answer = f.deps.requestClaude!;
    f.deps.requestClaude = vi.fn(async (token: string, signal?: AbortSignal) => { entered(); await gate; return answer(token, signal); });
    const poll = pollWorkerClaudeUsageDiagnostics(f.workspace, () => true, { binding: f.binding, repositories: [f.repository], policy: () => f.policy, dependencies: { now: () => now, usage: f.deps } }, { exclusive: run => withTickEnvelope(cell, 2, run) });
    await checking;
    const body = vi.fn();
    const tick = createWorkerTick({ workspacePath: f.workspace, pid: process.pid, logfile: path.join(f.root, "worker.log"), schedule: () => {}, envelope: run => withTickEnvelope(cell, 1, run), openDb: () => {
        body();
        throw new Error("fixture database unavailable");
      } });
    tick();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(body).not.toHaveBeenCalled();
    open();
    await poll;
    await vi.waitFor(() => expect(body).toHaveBeenCalledTimes(1));
    expect(JSON.parse(readFileSync(diagnosticResponsePath(f.workspace, f.nonce), "utf8"))).toMatchObject({ success: true, requestAttempted: true });
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
    expect(Atomics.load(cell, 0)).toBe(0);
  });
  it("writes a routine beat without waiting for a tick that holds the envelope", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    rmSync(path.join(f.repository, CLAUDE_DIAGNOSTIC_REQUEST));
    const cell = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    Atomics.store(cell, 0, 1);
    const exclusive = vi.fn((run: () => Promise<void>) => withTickEnvelope(cell, 2, run));
    await pollWorkerClaudeUsageDiagnostics(f.workspace, () => true, { binding: f.binding, repositories: [f.repository], policy: () => f.policy, dependencies: { now: () => now, usage: f.deps } }, { exclusive });
    expect(exclusive).not.toHaveBeenCalled();
    expect(Date.now() - JSON.parse(readFileSync(path.join(f.workspace, ".arcadia/worker-claude-usage-heartbeat.json"), "utf8")).at).toBeLessThan(4000);
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
  });
  it("preserves a complete heartbeat for a reader that opened it before a refresh", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    const beat = path.join(f.workspace, ".arcadia/worker-claude-usage-heartbeat.json");
    const poll = () => pollWorkerClaudeUsageDiagnostics(f.workspace, () => false, undefined, { bootBinding: null });
    vi.setSystemTime(now);
    await poll();
    const reader = openSync(beat, "r");
    try {
      const nextBeat = now.getTime() + 2_000;
      vi.setSystemTime(nextBeat);
      await poll();
      expect(JSON.parse(readFileSync(reader, "utf8"))).toEqual({ at: now.getTime(), binding: null });
      expect(JSON.parse(readFileSync(beat, "utf8"))).toEqual({ at: nextBeat, binding: null });
    } finally {
      closeSync(reader);
    }
  });
  it("never takes the envelope for an answered request, so a lingering request file leaves routine beats free of the tick (#3122 round 1)", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    expect(await f.run()).toMatchObject({ success: true });
    expect(existsSync(path.join(f.repository, CLAUDE_DIAGNOSTIC_REQUEST))).toBe(true);
    const cell = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    Atomics.store(cell, 0, 1);
    const exclusive = vi.fn((run: () => Promise<void>) => withTickEnvelope(cell, 2, run));
    const poll = pollWorkerClaudeUsageDiagnostics(f.workspace, () => true, { binding: f.binding, repositories: [f.repository], policy: () => f.policy, dependencies: { now: () => now, usage: f.deps } }, { exclusive });
    const settled = await Promise.race([poll.then(() => "settled"), new Promise(resolve => setTimeout(() => resolve("waiting on the tick"), 1000))]);
    expect(settled).toBe("settled");
    expect(exclusive).not.toHaveBeenCalled();
    expect(Date.now() - JSON.parse(readFileSync(path.join(f.workspace, ".arcadia/worker-claude-usage-heartbeat.json"), "utf8")).at).toBeLessThan(4000);
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
    expect(Atomics.load(cell, 0)).toBe(1);
  });
  it("beside the tick writes no beat after ownership loss or while the main loop is stale, and carries main-loop progress", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    const beat = path.join(f.workspace, ".arcadia/worker-claude-usage-heartbeat.json");
    const poll = (owns: boolean, mainLoopAt: number) => pollWorkerClaudeUsageDiagnostics(f.workspace, () => owns, { binding: f.binding, repositories: [], policy: () => f.policy, dependencies: { now: () => now, usage: f.deps } }, { bootBinding: f.binding, beside: { mainLoopAt: () => mainLoopAt, mainLoopStaleMs: 20_000 } });
    await poll(false, Date.now());
    expect(existsSync(beat)).toBe(false);
    await poll(true, Date.now() - 25_000);
    expect(existsSync(beat)).toBe(false);
    const progress = Date.now() - 1_000;
    await poll(true, progress);
    expect(JSON.parse(readFileSync(beat, "utf8"))).toMatchObject({ binding: f.binding, mainLoopAt: progress });
  });
  it("re-checks ownership after waiting on the envelope, before the tick body opens the database", async () => {
    const f = fixture();
    const cell = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    Atomics.store(cell, 0, 2);
    let owns = true;
    const preAdmission = vi.fn(async () => {});
    const openDb = vi.fn(() => {
      throw new Error("must not open after ownership lost");
    });
    const lost = vi.fn();
    const tick = createWorkerTick({ workspacePath: f.workspace, pid: process.pid, logfile: path.join(f.root, "worker.log"), preAdmission, openDb, schedule: () => {}, envelope: run => withTickEnvelope(cell, 1, run), ownsWorker: () => owns, onOwnershipLost: lost });
    tick();
    await vi.waitFor(() => expect(preAdmission).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(lost).not.toHaveBeenCalled();
    owns = false;
    Atomics.store(cell, 0, 0);
    Atomics.notify(cell, 0);
    await vi.waitFor(() => expect(lost).toHaveBeenCalled());
    expect(openDb).not.toHaveBeenCalled();
    expect(Atomics.load(cell, 0)).toBe(0);
  });
  it("records interrupted for an attempt left by a dead poller thread of this same live process, never retrying it (#3122)", async () => {
    const f = fixture();
    const result = diagnosticResponsePath(f.workspace, f.nonce);
    mkdirSync(path.dirname(result), { recursive: true });
    const digest = diagnosticGrantAnswer(f.grant).split(" ").at(-1);
    writeFileSync(result + ".attempt", JSON.stringify({ pid: process.pid, instance: f.binding.instance, thread: "a-dead-poller-thread", startedAt: now.toISOString(), approval: { digest } }), { mode: 0o600 });
    expect(await f.run()).toMatchObject({ outcome: "interrupted", requestAttempted: null, windows: [] });
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("still treats a same-process attempt with no thread id as owned (alive), as before", async () => {
    const f = fixture();
    const result = diagnosticResponsePath(f.workspace, f.nonce);
    mkdirSync(path.dirname(result), { recursive: true });
    const digest = diagnosticGrantAnswer(f.grant).split(" ").at(-1);
    writeFileSync(result + ".attempt", JSON.stringify({ pid: process.pid, instance: f.binding.instance, startedAt: now.toISOString(), approval: { digest } }), { mode: 0o600 });
    expect(await f.run()).toBeNull();
    expect(existsSync(result)).toBe(false);
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
  });
  it("retains interrupted consume after caller restart without a new helper call", async () => {
    const f = fixture();
    const result = diagnosticResponsePath(f.workspace, f.nonce);
    mkdirSync(path.dirname(result), { recursive: true });
    writeFileSync(result + ".attempt", JSON.stringify({ pid: 2147483647, instance: f.binding.instance, startedAt: now.toISOString(), approval: { digest: diagnosticGrantAnswer(f.grant).split(" ").at(-1) } }), { mode: 0o600 });
    expect(await f.run()).toMatchObject({ outcome: "interrupted", requestAttempted: null, windows: [] });
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
    expect(await f.run()).toMatchObject({ outcome: "interrupted" });
  });
  it("cannot reuse one grant through a different concurrent nonce", async () => {
    const f = fixture();
    let resolve!: (v: {
      accessToken: string;
    }) => void;
    f.deps.loadClaude = vi.fn(() => new Promise(r => {
      resolve = r;
    }));
    const first = f.run();
    f.request({ nonce: "22222222-2222-2222-2222-222222222222" });
    expect(await f.run()).toMatchObject({ outcome: "refused" });
    resolve({ accessToken: secret });
    await first;
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
  it("refuses replay from another registered repository", async () => {
    const f = fixture();
    await f.run();
    const binding = { ...f.binding, release: "c".repeat(40) };
    expect(await processWorkerClaudeUsageRequest(f.workspace, f.repository, binding, () => f.policy, { now: () => now, usage: f.deps })).toBeNull();
    expect(f.deps.loadClaude).toHaveBeenCalledTimes(1);
  });
  it("captures the fixed registered release at boot and rejects registration drift using fixtures", () => {
    const f = fixture();
    const home = path.join(f.root, "home");
    const revision = "d".repeat(40);
    const root = path.join(home, ".local/share/arcadia/go-broker/releases", revision);
    const module = path.join(root, "dist/src/production/workerClaudeUsageDiagnostic.js");
    const worker = path.join(root, "dist/src/commands/worker.js");
    const registry = path.join(root, "dist/config/defaults/agent-roles.json");
    for (const file of [module, worker, registry, path.join(root, "dist/src/codingAgents/providerUsage.js"), path.join(root, "dist/src/codingAgents/availability.js")]) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "fixed fixture bytes");
    }
    const manifest = { schema: "arcadia-go-broker-install-v1", revision, sourceRepository: f.repository, runtimeExecutable: process.execPath, roleRegistrySha256: createHash("sha256").update(readFileSync(registry)).digest("hex"), brokerEntrypoint: path.join(root, "dist/scripts/arcadia-go-broker.js") };
    const file = path.join(root, "broker-manifest.json");
    const save = () => {
      if (existsSync(file))
        chmodSync(file, 0o600);
      writeFileSync(file, JSON.stringify(manifest));
      chmodSync(file, 0o444);
    };
    save();
    const context = { home, moduleUrl: pathToFileURL(module).href };
    const before = captureDiagnosticWorkerBinding(pathToFileURL(worker).href, context);
    expect(before).toMatchObject({ pid: process.pid, release: revision, repository: f.repository });
    expect(before?.handlerHash).toMatch(/^[a-f0-9]{64}$/);
    expect(captureDiagnosticWorkerBinding(pathToFileURL(worker).href, { ...context, home: f.root })).toBeNull();
    chmodSync(file, 0o600);
    expect(captureDiagnosticWorkerBinding(pathToFileURL(worker).href, context)).toBeNull();
    manifest.runtimeExecutable = "wrong";
    save();
    expect(captureDiagnosticWorkerBinding(pathToFileURL(worker).href, context)).toBeNull();
    manifest.runtimeExecutable = process.execPath;
    manifest.roleRegistrySha256 = "wrong";
    save();
    expect(captureDiagnosticWorkerBinding(pathToFileURL(worker).href, context)).toBeNull();
    manifest.roleRegistrySha256 = createHash("sha256").update(readFileSync(registry)).digest("hex");
    save();
    writeFileSync(module, "changed handler fixture");
    const after = captureDiagnosticWorkerBinding(pathToFileURL(worker).href, context);
    expect(after?.handlerHash).not.toBe(before?.handlerHash);
    expect(before?.handlerHash).not.toBe(after?.handlerHash);
  });
  it("atomically publishes one complete immutable owner record under competing claims", async () => {
    const f = fixture();
    const file = path.join(f.root, "attempt");
    const owner = { pid: process.pid, instance: "first", approval: { digest: "bound" } };
    const results = await Promise.all([Promise.resolve().then(() => publishDiagnosticAttempt(file, owner)), Promise.resolve().then(() => publishDiagnosticAttempt(file, { ...owner, instance: "second" }))]);
    expect(results).toEqual([true, false]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(owner);
  });
  it.each(["known-live", "unreadable"])("preserves %s consumed custody without execution or a fabricated terminal receipt", async (kind) => {
    const f = fixture();
    const file = diagnosticResponsePath(f.workspace, f.nonce);
    mkdirSync(path.dirname(file), { recursive: true });
    const bytes = kind === "unreadable" ? "{partial" : JSON.stringify({ pid: process.pid, instance: f.binding.instance, approval: { digest: diagnosticGrantAnswer(f.grant).split(" ").at(-1) } });
    writeFileSync(file + ".attempt", bytes, { mode: 0o600 });
    expect(await f.run()).toBeNull();
    expect(readFileSync(file + ".attempt", "utf8")).toBe(bytes);
    expect(existsSync(file)).toBe(false);
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
  });
  it("continues polling later repositories after one repository response fails", async () => {
    const f = fixture();
    vi.stubEnv("CODEX_SANDBOX", "");
    const first = diagnosticResponsePath(f.workspace, f.nonce);
    mkdirSync(path.dirname(first), { recursive: true });
    writeFileSync(first, "{partial", { mode: 0o600 });
    const other = path.join(f.root, "second-repository");
    mkdirSync(path.join(other, ".arcadia"), { recursive: true });
    const nonce = "55555555-5555-5555-5555-555555555555";
    writeFileSync(path.join(other, CLAUDE_DIAGNOSTIC_REQUEST), JSON.stringify({ nonce }));
    await expect(pollWorkerClaudeUsageDiagnostics(f.workspace, () => true, { binding: f.binding, repositories: [f.repository, other], policy: () => f.policy, dependencies: { now: () => now, usage: f.deps } })).rejects.toThrow("diagnostic_poll_unavailable");
    expect(JSON.parse(readFileSync(diagnosticResponsePath(f.workspace, nonce), "utf8"))).toMatchObject({ outcome: "refused", requestAttempted: false });
    expect(f.deps.loadClaude).not.toHaveBeenCalled();
  });
  it("rate limits diagnostic errors and resets the counter after success without logging error text", async () => {
    const f = fixture();
    let calls = 0;
    const diagnostic = vi.fn(async () => {
      calls++;
      if (calls !== 32)
        throw new Error(secret);
    });
    const logfile = path.join(f.root, "tick.log");
    let next: (() => void) | null = null;
    runUsagePollLoop({ poll: diagnostic, logfile, schedule: callback => { next = callback; } });
    for (let i = 1; i < 62; i++) {
      await vi.waitFor(() => expect(next).not.toBeNull());
      const run = next!;
      next = null;
      run();
    }
    await vi.waitFor(() => expect(next).not.toBeNull());
    const log = readFileSync(logfile, "utf8");
    expect(log.split("Worker Claude diagnostic polling unavailable.").length - 1).toBe(4);
    expect(log).not.toContain(secret);
    expect(calls).toBe(62);
  });
  it("refuses source checkout as loaded release attestation", () => {
    expect(captureDiagnosticWorkerBinding(import.meta.url)).toBeNull();
  });
  it("checks credential expiry against the clock after asynchronous loading", async () => {
    const f = fixture();
    let clock = now;
    f.deps.clock = () => clock;
    f.deps.loadClaude = vi.fn(async () => {
      clock = new Date(now.getTime() + 2000);
      return { accessToken: secret, expiresAt: new Date(now.getTime() + 1000).toISOString() };
    });
    expect((await readProviderUsage({ refresh: true, claudeOnly: true }, f.deps)).providers[0]).toMatchObject({ outcome: "credential_expired", requestAttempted: false });
    expect(f.deps.requestClaude).not.toHaveBeenCalled();
  });
  it("shared Claude-only helper invokes no Codex, cache or inference", async () => {
    const f = fixture();
    const r = await readProviderUsage({ refresh: true, claudeOnly: true, now }, f.deps);
    expect(r.providers.map(p => p.provider)).toEqual(["claude"]);
    expect(f.deps.readCodex).not.toHaveBeenCalled();
    expect(f.deps.readClaudeCache).not.toHaveBeenCalled();
    expect(f.deps.requestClaude).toHaveBeenCalledTimes(1);
  });
});
