import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { checkClaude, checkEnv, checkGitHub, checkNtfy, checkTailnet, FIX_IT_KEY, fixItWords, syncFixIts, readNtfyHealth, type FixItResult, type Runner } from "../src/loop/fixIt.js";
import { DEFAULT_PUSH_CONFIG, guardedBackends, type PushBackend } from "../src/loop/push.js";
import type { CardBatch, DecisionCard, FixItCheckId, WorkerHandle, WorkerLauncher, WorkerOutcome } from "../src/loop/types.js";

const APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-fixit-"));
  temporary.push(dir);
  return dir;
}

class IdleLauncher implements WorkerLauncher {
  readonly name = "idle";
  async start(): Promise<WorkerHandle> {
    return { id: "w" };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
}

const fail = (check: FixItCheckId, cause = "signed-out", extra: Partial<Extract<FixItResult, { ok: false }>> = {}): FixItResult => ({ check, ok: false, cause, output: `${check} is broken`, ...extra });
const pass = (check: FixItCheckId): FixItResult => ({ check, ok: true });

function setup() {
  let clock = new Date("2026-12-14T17:00:00Z");
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => clock);
  api.registerProject({ slug: "arc", title: "Arcadia", repoPath: tempDir() });
  api.registerProject({ slug: "zed", title: "Zed", repoPath: tempDir() });
  api.setEnabled(true);
  let results: FixItResult[] = [];
  const pinged: { batch: CardBatch; cards: DecisionCard[] }[] = [];
  const tick = async (next: FixItResult[]) => {
    results = next;
    clock = new Date(clock.getTime() + 60_000);
    return api.tick({ launcher: new IdleLauncher(), provider: "claude", spendCheck: () => ({ ok: true as const }), fixItChecks: async () => results, notify: (batch, cards) => void pinged.push({ batch, cards }) });
  };
  const fixIts = () => api.listCards().filter((card) => card.kind === "fix-it");
  return { api, tick, fixIts, pinged };
}

describe("fix-it cards", () => {
  it("raises one card per listed failure, each with what broke, what it blocks and one action", async () => {
    const { api, tick, fixIts } = setup();
    await tick([fail("claude-signin"), fail("github-token"), fail("ntfy", "send-failed"), fail("tailnet", "not-serving", { port: 3031, bin: "tailscale" })]);
    const cards = fixIts();
    expect(cards.map((card) => card.questionKey).sort()).toEqual(["claude-signin", "github-token", "ntfy", "tailnet"].map((id) => `${FIX_IT_KEY}${id}`));
    // Setup is the host's: every card goes under one project, and has no options to answer.
    expect(new Set(cards.map((card) => card.project))).toEqual(new Set(["arc"]));
    for (const card of cards) {
      expect(card.options).toEqual([]);
      expect(card.fixIt!.blocks.length).toBeGreaterThan(0);
      expect(card.fixIt!.closesWhen).toBeTruthy();
    }
    const by = (id: FixItCheckId) => cards.find((card) => card.fixIt?.check === id)!;
    expect(by("claude-signin")).toMatchObject({ title: "Claude is signed out", fixIt: { action: { kind: "copy", text: "claude auth login" }, blocks: ["every worker", "the coordinator"] } });
    expect(by("github-token")).toMatchObject({ title: "GitHub sign-in has expired", fixIt: { action: { kind: "copy", text: "gh auth login --web && gh auth setup-git" } } });
    // ntfy has a Settings row: its one action is the link to it.
    expect(by("ntfy")).toMatchObject({ title: "Pings to your phone aren't arriving", fixIt: { action: { kind: "settings", row: "push", field: "ntfy" } } });
    expect(by("tailnet")).toMatchObject({ title: "Your phone can't reach the app", fixIt: { action: { kind: "copy", text: "tailscale serve --bg --https=3031 http://127.0.0.1:3031" } } });
    // They need the operator now: counted as open, like any ask.
    expect(api.listCards({ open: true })).toHaveLength(4);
    expect(api.status().openCards).toBe(4);
  });

  it("never raises a second card while one is open: a failing check updates it, and its cause picks the one action", async () => {
    const { tick, fixIts } = setup();
    await tick([fail("tailnet", "signed-out", { port: 443, bin: APP })]);
    const [first] = fixIts();
    expect(first).toMatchObject({ title: "Tailscale is signed out on this Mac", fixIt: { action: { kind: "copy", text: "open -a Tailscale" } } });
    await tick([fail("tailnet", "https-off", { port: 443, bin: "tailscale" })]);
    await tick([fail("tailnet", "https-off", { port: 443, bin: "tailscale" })]);
    const cards = fixIts();
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(first.id);
    expect(cards[0]).toMatchObject({ title: "Your tailnet has HTTPS turned off", fixIt: { cause: "https-off", action: { kind: "link", url: "https://login.tailscale.com/admin/dns" }, firstSeenAt: first.fixIt!.firstSeenAt } });
    expect(cards[0].fixIt!.checkedAt > first.fixIt!.checkedAt).toBe(true);
  });

  it("closes itself when its check passes, and a later failure raises a new card", async () => {
    const { api, tick, fixIts } = setup();
    await tick([fail("claude-signin"), fail("github-token")]);
    // A check that couldn't tell changes nothing.
    await tick([{ check: "claude-signin", ok: null }, fail("github-token")]);
    expect(api.listCards({ open: true })).toHaveLength(2);
    await tick([pass("claude-signin"), fail("github-token")]);
    const claude = fixIts().find((card) => card.fixIt?.check === "claude-signin")!;
    expect(claude.answer).toMatchObject({ by: "arcadia", optionId: "fixed", note: "Fixed: Claude is signed in" });
    expect(api.listCards({ open: true }).map((card) => card.questionKey)).toEqual([`${FIX_IT_KEY}github-token`]);
    await tick([pass("claude-signin"), pass("github-token")]);
    expect(api.listCards({ open: true })).toEqual([]);
    await tick([fail("claude-signin")]);
    const again = fixIts().filter((card) => card.fixIt?.check === "claude-signin");
    expect(again).toHaveLength(2);
    expect(again.filter((card) => card.answer === null)).toHaveLength(1);
  });

  it("takes only the operator's two answers: it's fixed, or the check is wrong", async () => {
    const { api, tick, fixIts } = setup();
    await tick([fail("ntfy", "no-topic")]);
    const [card] = fixIts();
    expect(() => api.answerCard(card.id, {})).toThrow(/closes itself when a ping goes through/);
    expect(() => api.answerCard(card.id, { optionId: "retry" })).toThrow(/fixed or check-wrong/);
    expect(api.answerCard(card.id, { optionId: "fixed" }).answer).toMatchObject({ by: "operator", optionId: "fixed" });
  });

  it("\"It's fixed\" closes it; a check that still fails says so on its new card", async () => {
    const { api, tick, fixIts } = setup();
    await tick([fail("tailnet", "signed-out", { port: 443, bin: "tailscale" })]);
    const [first] = fixIts();
    api.answerCard(first.id, { optionId: "fixed" });
    expect(api.listCards({ open: true })).toEqual([]);
    await tick([fail("tailnet", "signed-out", { port: 443, bin: "tailscale" })]);
    const open = api.listCards({ open: true });
    expect(open).toHaveLength(1);
    expect(open[0].fixIt!.saidFixedAt).toBe(fixIts().find((c) => c.id === first.id)!.answer!.answeredAt);
    // Fixed for real: the check passes and Arcadia closes it.
    await tick([pass("tailnet")]);
    expect(api.listCards({ open: true })).toEqual([]);
  });

  it("\"This check is wrong\" keeps it quiet for that cause until the check next passes", async () => {
    const { api, tick, fixIts } = setup();
    const signedOut = fail("tailnet", "signed-out", { port: 443, bin: "tailscale" });
    await tick([signedOut]);
    const [card] = fixIts();
    api.answerCard(card.id, { optionId: "check-wrong", note: "Tailscale is running and connected" });
    await tick([signedOut]);
    await tick([signedOut]);
    expect(fixIts()).toHaveLength(1);
    expect(fixIts()[0].answer).toMatchObject({ by: "operator", optionId: "check-wrong", note: "Tailscale is running and connected" });
    // Another way of breaking is news: it raises a card.
    await tick([fail("tailnet", "not-serving", { port: 443, bin: "tailscale" })]);
    expect(api.listCards({ open: true })).toHaveLength(1);
    // The disputed cause doesn't take that card over.
    await tick([signedOut]);
    expect(api.listCards({ open: true }).map((c) => c.fixIt!.cause)).toEqual(["not-serving"]);
    await tick([pass("tailnet")]);
    // A pass ends the silence: the same failure counts again.
    await tick([signedOut]);
    expect(api.listCards({ open: true }).map((c) => c.fixIt!.cause)).toEqual(["signed-out"]);
  });

  it("a pass seen before the operator called the check wrong doesn't end the silence", async () => {
    const { api, fixIts } = setup();
    const signedOut = fail("tailnet", "signed-out", { port: 443, bin: "tailscale" });
    const t0 = new Date("2026-12-14T18:00:00Z");
    api.store.updateCards((file) => syncFixIts(file, "arc", [signedOut], t0));
    const [card] = fixIts();
    api.answerCard(card.id, { optionId: "check-wrong" });
    const answeredAt = Date.parse(fixIts()[0].answer!.answeredAt);
    // Observed before the answer, applied after it: older news.
    api.store.updateCards((file) => syncFixIts(file, "arc", [pass("tailnet")], new Date(answeredAt + 60_000), new Date(answeredAt - 60_000)));
    expect(fixIts()[0].fixIt!.passedAt).toBeUndefined();
    // Started the same millisecond as the answer: too close to call.
    api.store.updateCards((file) => syncFixIts(file, "arc", [pass("tailnet")], new Date(answeredAt + 60_000), new Date(answeredAt)));
    expect(fixIts()[0].fixIt!.passedAt).toBeUndefined();
    api.store.updateCards((file) => syncFixIts(file, "arc", [pass("tailnet")], new Date(answeredAt + 120_000), new Date(answeredAt + 90_000)));
    expect(fixIts()[0].fixIt!.passedAt).toBeDefined();
  });

  it("a failure seen before the problem was fixed doesn't raise it again", async () => {
    const { api, fixIts } = setup();
    const signedOut = fail("tailnet", "signed-out", { port: 443, bin: "tailscale" });
    const at = (minute: number) => new Date(Date.parse("2026-12-14T18:00:00Z") + minute * 60_000);
    api.store.updateCards((file) => syncFixIts(file, "arc", [signedOut], at(0)));
    // A recheck passes while a tick, whose own check failed at minute 1, still waits for its turn.
    api.store.updateCards((file) => syncFixIts(file, "arc", [pass("tailnet")], at(2)));
    api.store.updateCards((file) => syncFixIts(file, "arc", [signedOut], at(3), at(1)));
    expect(fixIts()).toHaveLength(1);
    expect(api.listCards({ open: true })).toHaveLength(0);
    // Failing again after the fix is news.
    api.store.updateCards((file) => syncFixIts(file, "arc", [signedOut], at(5), at(4)));
    expect(api.listCards({ open: true })).toHaveLength(1);
  });

  it("checks again at once when asked (recheckSetup)", async () => {
    const { api, tick } = setup();
    await tick([fail("tailnet", "signed-out", { port: 443, bin: "tailscale" })]);
    api.updatePortfolioSettings({ appUrl: "https://mac.tail1.ts.net" });
    const status = JSON.stringify({ BackendState: "Running", Self: { DNSName: "mac.tail1.ts.net." }, CertDomains: ["mac.tail1.ts.net"] });
    const serve = JSON.stringify({ Web: { "mac.tail1.ts.net:443": {} } });
    // Claude and gh can't tell here (not installed); the tailnet is up and serving.
    const run: Runner = async (_file, args) => (args[0] === "status" ? { code: 0, output: status } : args[0] === "serve" ? { code: 0, output: serve } : { code: null, output: "ENOENT" });
    const sync = await api.recheckSetup(run);
    expect(sync.closed).toHaveLength(1);
    expect(api.listCards({ open: true })).toEqual([]);
  });

  it("pings at once, naming what broke", async () => {
    const { tick, pinged } = setup();
    await tick([fail("github-token")]);
    expect(pinged).toHaveLength(1);
    expect(pinged[0].batch.headline).toBe("Arcadia: 1 setup to fix");
    expect(pinged[0].cards[0].title).toBe("GitHub sign-in has expired");
  });
});

describe("the setup checks", () => {
  const runner = (answers: Record<string, { code: number | null; output: string; stdout?: string }>): Runner => async (file, args) => answers[`${file} ${args.join(" ")}`] ?? { code: null, output: "ENOENT" };

  it("reads Claude and GitHub sign-in from their own status commands", async () => {
    expect(await checkClaude(runner({ "claude auth status": { code: 0, output: "Logged in" } }))).toEqual({ check: "claude-signin", ok: true });
    expect(await checkClaude(runner({ "claude auth status": { code: 1, output: "Not logged in" } }))).toMatchObject({ ok: false, output: "Not logged in" });
    expect(await checkClaude(runner({}))).toMatchObject({ ok: null });
    expect(await checkGitHub(runner({ "gh auth status": { code: 1, output: "Bad credentials" } }))).toMatchObject({ check: "github-token", ok: false });
    expect(await checkGitHub(runner({ "gh auth status": { code: 0, output: "" } }))).toEqual({ check: "github-token", ok: true });
  });

  it("reads ntfy from its config and the last send the push guard recorded", async () => {
    const dir = tempDir();
    const on = { push: { ...DEFAULT_PUSH_CONFIG, ntfy: { ...DEFAULT_PUSH_CONFIG.ntfy, enabled: true, topic: "arcadia-test" } } };
    expect(checkNtfy({ push: DEFAULT_PUSH_CONFIG }, dir)).toEqual({ check: "ntfy", ok: true });
    expect(checkNtfy({ push: { ...on.push, ntfy: { ...on.push.ntfy, topic: null } } }, dir)).toMatchObject({ ok: false, cause: "no-topic" });
    expect(checkNtfy(on, dir)).toMatchObject({ ok: null });

    let broken = true;
    const ntfy: PushBackend = {
      name: "ntfy",
      async send() {
        if (broken) throw new Error("ntfy answered 403");
      }
    };
    const [guarded] = guardedBackends([ntfy], dir);
    await expect(guarded.send({ message: "one", link: null, kind: "fyi" })).rejects.toThrow(/403/);
    expect(readNtfyHealth(dir)).toMatchObject({ ok: false, error: "ntfy answered 403" });
    expect(checkNtfy(on, dir)).toMatchObject({ ok: false, cause: "send-failed" });
    broken = false;
    await guarded.send({ message: "two", link: null, kind: "fyi" });
    expect(checkNtfy(on, dir)).toEqual({ check: "ntfy", ok: true });
  });

  it("checks the tailnet only when the app's address is on it, and names which way it broke", async () => {
    const url = "https://mac.tail1.ts.net:3031";
    const running = (certs: string[] | null) => ({ code: 0, output: JSON.stringify({ BackendState: "Running", Self: { DNSName: "mac.tail1.ts.net." }, CertDomains: certs }) });
    expect(await checkTailnet("http://127.0.0.1:3031", runner({}), "ts")).toBeNull();
    expect(await checkTailnet(null, runner({}), "ts")).toBeNull();
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 1, output: "Tailscale is stopped." } }), "ts")).toMatchObject({ ok: false, cause: "stopped", port: 3031 });
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 0, output: JSON.stringify({ BackendState: "NeedsLogin" }) } }), "ts")).toMatchObject({ ok: false, cause: "signed-out" });
    expect(await checkTailnet(url, runner({ "ts status --json": running(null), "ts serve status --json": { code: 0, output: "{}" } }), "ts")).toMatchObject({ ok: false, cause: "https-off" });
    expect(await checkTailnet(url, runner({ "ts status --json": running(["mac.tail1.ts.net"]), "ts serve status --json": { code: 0, output: "{}" } }), "ts")).toMatchObject({ ok: false, cause: "not-serving", bin: "ts" });
    const serving = { code: 0, output: JSON.stringify({ Web: { "mac.tail1.ts.net:3031": { Handlers: { "/": { Proxy: "http://127.0.0.1:3031" } } } } }) };
    expect(await checkTailnet(url, runner({ "ts status --json": running(["mac.tail1.ts.net"]), "ts serve status --json": serving }), "ts")).toEqual({ check: "tailnet", ok: true });
  });

  it("never calls a running, connected tailnet signed out (the operator's false card, 2026-12-15)", async () => {
    const url = "https://mac.tail1.ts.net:3031";
    const json = JSON.stringify({ BackendState: "Running", Self: { DNSName: "mac.tail1.ts.net." }, CertDomains: ["mac.tail1.ts.net"] });
    const serving = JSON.stringify({ Web: { "mac.tail1.ts.net:3031": {} } });
    // A warning on stderr beside good JSON on stdout: the old check parsed both together and failed.
    const warned = { code: 0, output: `${json}\nWarning: client version "1.78.1" != tailscaled server version "1.80.0"`, stdout: json };
    expect(await checkTailnet(url, runner({ "ts status --json": warned, "ts serve status --json": { code: 0, output: serving, stdout: serving } }), "ts")).toEqual({ check: "tailnet", ok: true });
    // A stray line before the JSON from a runner that has no stdout of its own.
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 0, output: `note: something\n${json}` }, "ts serve status --json": { code: 0, output: serving } }), "ts")).toEqual({ check: "tailnet", ok: true });
    // Timed out, or the Mac app's CLI couldn't reach Tailscale from a background job: it can't tell, so no card.
    expect(await checkTailnet(url, runner({ "ts status --json": { code: null, output: "Command failed: timed out" } }), "ts")).toMatchObject({ ok: null });
    expect(await checkTailnet(url, runner({ [`${APP} status --json`]: { code: 1, output: "failed to connect to local tailscaled; it doesn't appear to be running" } }), APP)).toMatchObject({ ok: null });
    expect(await checkTailnet(url, runner({ [`${APP} status --json`]: { code: 1, output: "The Tailscale GUI failed to start: The operation couldn’t be completed. (Tailscale.CLIError error 3.)" } }), APP)).toMatchObject({ ok: null });
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 0, output: JSON.stringify({ BackendState: "Starting" }) } }), "ts")).toMatchObject({ ok: null });
    // An unreadable serve answer can't tell either: it never claims HTTPS is off.
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 0, output: json }, "ts serve status --json": { code: 0, output: "garbled" } }), "ts")).toMatchObject({ ok: null });
    expect(await checkTailnet(url, runner({ "ts status --json": { code: 0, output: json }, "ts serve status --json": { code: 1, output: "serve: permission denied", stdout: "" } }), "ts")).toMatchObject({ ok: null });
  });

  it("makes the Mac app's binary act as the command line from a background job, which has no TERM or SHLVL", () => {
    expect(checkEnv({ PATH: "/usr/bin" })).toEqual({ PATH: "/usr/bin", TAILSCALE_BE_CLI: "1" });
  });

  it("gives Tailscale run as a background service its own steps, never \"open the app\"", async () => {
    const url = "https://mac.tail1.ts.net:3031";
    const step = async (status: { code: number; output: string }, bin: string) => {
      const result = await checkTailnet(url, runner({ [`${bin} status --json`]: status }), bin);
      if (!result || result.ok !== false) throw new Error("expected a failing check");
      const words = fixItWords(result);
      return { cause: result.cause, title: words.title, text: words.action.kind === "copy" ? words.action.text : null };
    };
    const signedOut = { code: 0, output: JSON.stringify({ BackendState: "NeedsLogin" }) };
    const off = { code: 0, output: JSON.stringify({ BackendState: "Stopped" }) };
    const down = { code: 1, output: "Failed to connect to local Tailscale daemon for /localapi/v0/status; not running? Error: dial unix /var/run/tailscaled.socket: connect: no such file or directory" };
    expect(await step(signedOut, "tailscale")).toEqual({ cause: "signed-out", title: "Tailscale is signed out on this Mac", text: "sudo tailscale up" });
    expect(await step(off, "tailscale")).toMatchObject({ cause: "stopped", text: "sudo tailscale up" });
    expect(await step(down, "tailscale")).toMatchObject({ cause: "daemon-down", title: "Tailscale isn't running on this Mac", text: expect.stringContaining("restart tailscale") });
    expect(await step(signedOut, APP)).toMatchObject({ text: "open -a Tailscale" });
    expect(await step(off, APP)).toMatchObject({ text: "open -a Tailscale" });
  });
});
