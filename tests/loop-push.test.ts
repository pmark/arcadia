import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { digestBackends, loopDigestNotifier } from "../src/loop/notify.js";
import { guardedBackends, newNtfyTopic, ntfyBackend, ntfySubscribeUrl, pushBackends, pushoverBackend, pushSecrets, PUSH_HOURLY_CAP, readSecretsFile, saveSecrets, sendToAll, withPushSecrets, type PushBackend } from "../src/loop/push.js";
import { pollWorkers } from "../src/loop/tick.js";
import type { CardBatch, DecisionCard, WorkerLauncher } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-push-"));
  temporary.push(dir);
  return dir;
}

interface Call { url: string; init: RequestInit }
function fakeFetch(status = 200) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 200 ? "{}" : "nope", { status });
  }) as unknown as typeof fetch;
  return { calls, impl };
}

function card(partial: Partial<DecisionCard>): DecisionCard {
  return {
    id: "card_1", project: "ios-app", taskId: "task_1", kind: "needs-you", questionKey: "k", title: "Pick one", body: "", links: [],
    options: [], recommended: null, createdAt: "2026-12-11T00:00:00Z", batchId: "batch_1", answer: null, ...partial
  };
}
const batch: CardBatch = { id: "batch_1", createdAt: "2026-12-11T00:00:00Z", cardIds: ["card_1"], headline: "Arcadia: 1 needs you" };

describe("ntfy", () => {
  it("publishes one line with a tap-to-open link, high priority when it needs you", async () => {
    const { calls, impl } = fakeFetch();
    await ntfyBackend({ enabled: true, server: "https://ntfy.sh", topic: "arcadia-abc", token: null }, impl).send({ message: "Arcadia: 1 needs you in ios-app.", link: "http://mac.tail.ts.net:3031/#/p/ios-app", kind: "attention" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://ntfy.sh");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ topic: "arcadia-abc", title: "Arcadia", message: "Arcadia: 1 needs you in ios-app.", priority: 4, click: "http://mac.tail.ts.net:3031/#/p/ios-app" });
    expect((calls[0].init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("sends a token as a bearer header and reports a refusal", async () => {
    const { calls, impl } = fakeFetch(403);
    const backend = ntfyBackend({ enabled: true, server: "https://push.example.com/", topic: "t", token: "tk_1" }, impl);
    await expect(backend.send({ message: "x", link: null, kind: "fyi" })).rejects.toThrow(/ntfy answered 403/);
    expect(calls[0].url).toBe("https://push.example.com");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer tk_1");
    expect(JSON.parse(String(calls[0].init.body))).not.toHaveProperty("click");
  });

  it("picks long random topics and says where to subscribe", () => {
    const a = newNtfyTopic();
    expect(a).toMatch(/^arcadia-[A-Za-z0-9_-]{22}$/);
    expect(newNtfyTopic()).not.toBe(a);
    expect(ntfySubscribeUrl({ server: "https://ntfy.sh/", topic: a })).toBe(`https://ntfy.sh/${a}`);
  });

  it("refuses to run without a topic", () => {
    expect(() => ntfyBackend({ enabled: true, server: "https://ntfy.sh", topic: null, token: null })).toThrow(/no topic/);
  });
});

describe("Pushover", () => {
  it("posts the user key, token, line and link as a form", async () => {
    const { calls, impl } = fakeFetch();
    await pushoverBackend({ enabled: true, user: "u1", token: "a1" }, impl).send({ message: "Arcadia: 2 done.", link: "http://h/#/", kind: "fyi" });
    expect(calls[0].url).toBe("https://api.pushover.net/1/messages.json");
    const form = calls[0].init.body as URLSearchParams;
    expect(Object.fromEntries(form)).toMatchObject({ token: "a1", user: "u1", message: "Arcadia: 2 done.", url: "http://h/#/", priority: "-1" });
  });

  it("needs both keys", () => {
    expect(() => pushoverBackend({ enabled: true, user: "u1", token: null })).toThrow(/ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN/);
  });
});

describe("keys in the environment", () => {
  it("reads the keys from an owner-only secrets file, and an environment variable wins", () => {
    const file = path.join(tempDir(), "secrets.env");
    writeFileSync(file, "# keys\nexport ARCADIA_PUSHOVER_USER=\"u-file\"\nARCADIA_PUSHOVER_TOKEN=t-file\nOTHER=ignored\n", { mode: 0o600 });
    expect(readSecretsFile(file)).toEqual({ ARCADIA_PUSHOVER_USER: "u-file", ARCADIA_PUSHOVER_TOKEN: "t-file" });
    const secrets = pushSecrets({ ARCADIA_SECRETS_FILE: file, ARCADIA_PUSHOVER_TOKEN: "t-env" });
    expect(secrets).toEqual({ ARCADIA_PUSHOVER_USER: "u-file", ARCADIA_PUSHOVER_TOKEN: "t-env" });
    const config = withPushSecrets({ ntfy: { enabled: false, server: "https://ntfy.sh", topic: null, token: null }, pushover: { enabled: true, user: null, token: null } }, secrets);
    expect(config.pushover).toEqual({ enabled: true, user: "u-file", token: "t-env" });
    expect(pushBackends(config, fakeFetch().impl, {}).map((b) => b.name)).toEqual(["pushover"]);
  });

  it("refuses a secrets file other accounts can read", () => {
    const file = path.join(tempDir(), "secrets.env");
    writeFileSync(file, "ARCADIA_PUSHOVER_USER=u\n");
    chmodSync(file, 0o644);
    expect(() => readSecretsFile(file)).toThrow(/chmod 600/);
  });

  it("tightens an existing file before writing and refuses a key with a line break", () => {
    const file = path.join(tempDir(), "secrets.env");
    writeFileSync(file, "OTHER=1\n");
    chmodSync(file, 0o644);
    saveSecrets(file, { ARCADIA_PUSHOVER_USER: "u" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(() => saveSecrets(file, { ARCADIA_PUSHOVER_TOKEN: "t\nEVIL=1" })).toThrow(/line break/);
  });

  it("saves keys owner-only, replacing a name and keeping other lines", () => {
    const file = path.join(tempDir(), "nested", "secrets.env");
    saveSecrets(file, { ARCADIA_PUSHOVER_USER: "u1" });
    writeFileSync(file, readFileSync(file, "utf8") + "LITELLM_KEY=keep\n", { mode: 0o600 });
    saveSecrets(file, { ARCADIA_PUSHOVER_USER: "u2", ARCADIA_PUSHOVER_TOKEN: "t2" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const text = readFileSync(file, "utf8");
    expect(text).toContain("ARCADIA_PUSHOVER_USER=u2");
    expect(text).not.toContain("u1");
    expect(text).toContain("LITELLM_KEY=keep");
    expect(readSecretsFile(file)).toEqual({ ARCADIA_PUSHOVER_USER: "u2", ARCADIA_PUSHOVER_TOKEN: "t2" });
  });
});

describe("backends", () => {
  it("are all off in a fresh config, and the config file stays private to its owner", () => {
    const api = new LoopApi(tempDir(), {});
    const config = api.store.readConfig();
    expect(config.push).toMatchObject({ ntfy: { enabled: false, server: "https://ntfy.sh", topic: null }, pushover: { enabled: false } });
    expect(pushBackends(config.push)).toEqual([]);
    expect(loopDigestNotifier(config, { stateDir: api.store.stateDir, workspace: null })).toBeUndefined();
    api.store.writeConfig(config);
    expect(statSync(path.join(api.store.stateDir, "config.json")).mode & 0o777).toBe(0o600);
  });

  it("send to each, name every failure, and still deliver the rest", async () => {
    const sent: string[] = [];
    const ok: PushBackend = { name: "ntfy", send: async () => void sent.push("ntfy") };
    const bad: PushBackend = { name: "pushover", send: async () => { throw new Error("down"); } };
    await expect(sendToAll([bad, ok], { message: "m", link: null, kind: "fyi" })).rejects.toThrow("Not sent through pushover: down (sent through ntfy)");
    expect(sent).toEqual(["ntfy"]);
  });

  it("drop a repeat inside ten minutes and stop at the hourly cap", async () => {
    const dir = tempDir();
    let sends = 0;
    let clock = new Date("2026-12-11T10:00:00Z");
    const [guarded] = guardedBackends([{ name: "ntfy", send: async () => void sends++ }], dir, () => clock);
    await guarded.send({ message: "same", link: null, kind: "fyi" });
    await guarded.send({ message: "same", link: null, kind: "fyi" });
    expect(sends).toBe(1);
    clock = new Date("2026-12-11T10:11:00Z");
    await guarded.send({ message: "same", link: null, kind: "fyi" });
    expect(sends).toBe(2);
    for (let i = 0; i < PUSH_HOURLY_CAP - 2; i++) await guarded.send({ message: `m${i}`, link: null, kind: "fyi" });
    await expect(guarded.send({ message: "one too many", link: null, kind: "fyi" })).rejects.toThrow(/hourly cap/);
  });

  it("turn a digest into one push with the app link", async () => {
    const api = new LoopApi(tempDir(), {});
    const { calls, impl } = fakeFetch();
    const config = { ...api.store.readConfig(), appUrl: "http://mac:3031", push: { ntfy: { enabled: true, server: "https://ntfy.sh", topic: "t1", token: null }, pushover: { enabled: false, user: null, token: null } } };
    expect(digestBackends(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl }).map((b) => b.name)).toEqual(["ntfy"]);
    await loopDigestNotifier(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl })!(batch, [card({})]);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ message: "Arcadia needs you in ios-app: Pick one", click: "http://mac:3031/#/p/ios-app/task/task_1" });
  });
});

describe("the app's worker watch", () => {
  const idle: WorkerLauncher = { start: () => { throw new Error("no starts"); }, poll: () => ({ kind: "running" }), stop: () => undefined } as unknown as WorkerLauncher;

  it("digests new cards only when given a notifier", async () => {
    const api = new LoopApi(tempDir(), {});
    api.store.updateCards((file) => {
      file.cards.push(card({ batchId: null }));
      return null;
    });
    await pollWorkers({ store: api.store, launcher: idle, provider: "claude" });
    expect(api.store.readCards().batches).toHaveLength(0);
    const heard: string[] = [];
    await pollWorkers({ store: api.store, launcher: idle, provider: "claude", notify: (b) => void heard.push(b.headline) });
    expect(heard).toEqual(["Arcadia: 1 needs you"]);
  });
});

describe("review follow-ups", () => {
  it("a misconfigured push backend is left out, and the rest still send", async () => {
    const api = new LoopApi(tempDir(), {});
    const { calls, impl } = fakeFetch();
    const problems: string[] = [];
    const config = { ...api.store.readConfig(), push: { ntfy: { enabled: true, server: "https://ntfy.sh", topic: null, token: null }, pushover: { enabled: true, user: "u", token: "t" } } };
    const backends = digestBackends(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl, report: (p) => problems.push(p) });
    expect(backends.map((b) => b.name)).toEqual(["pushover"]);
    expect(problems[0]).toMatch(/no topic/);
    await sendToAll(backends, { message: "m", link: null, kind: "fyi" });
    expect(calls).toHaveLength(1);
  });

  it("logs a partly sent digest, naming the backend that failed", async () => {
    const api = new LoopApi(tempDir(), {});
    const { impl } = fakeFetch(400);
    const lines: string[] = [];
    const config = { ...api.store.readConfig(), push: { ntfy: { enabled: true, server: "https://ntfy.sh", topic: "t1", token: null }, pushover: { enabled: false, user: null, token: null } } };
    const notify = loopDigestNotifier(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl, log: (line) => lines.push(line) })!;
    await expect(notify(batch, [card({})])).rejects.toThrow(/ntfy answered 400/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Digest batch_1 \(1 card\): ".*": Not sent through ntfy/);
  });

  it("a failed send doesn't count against the duplicate window", async () => {
    const dir = tempDir();
    let fail = true;
    let sends = 0;
    const [guarded] = guardedBackends([{ name: "ntfy", send: async () => { if (fail) throw new Error("offline"); sends++; } }], dir);
    await expect(guarded.send({ message: "same", link: null, kind: "fyi" })).rejects.toThrow("offline");
    fail = false;
    await guarded.send({ message: "same", link: null, kind: "fyi" });
    expect(sends).toBe(1);
  });

  it("a duplicate held back is reported as not repeated, not as sent", async () => {
    const backends = guardedBackends([{ name: "ntfy", send: async () => undefined }], tempDir());
    expect(await sendToAll(backends, { message: "same", link: null, kind: "fyi" })).toEqual(["ntfy"]);
    const again = await sendToAll(backends, { message: "same", link: null, kind: "fyi" });
    expect(again[0]).toMatch(/^ntfy \(same message sent in the last 10 minutes, not repeated\)$/);
  });

  it("the app's watch leaves cards unbatched while nothing would send", async () => {
    const api = new LoopApi(tempDir(), {});
    const idle = { start: () => { throw new Error("no"); }, poll: () => ({ kind: "running" }), stop: () => undefined } as unknown as WorkerLauncher;
    api.store.updateCards((file) => { file.cards.push(card({ batchId: null })); return null; });
    const heard: string[] = [];
    await pollWorkers({ store: api.store, launcher: idle, provider: "claude", notify: (b) => void heard.push(b.headline), notifyOn: () => false });
    expect(api.store.readCards().batches).toHaveLength(0);
    expect(heard).toEqual([]);
  });
});
