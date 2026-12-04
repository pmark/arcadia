/**
 * The practice run's driver. `run.ts` starts it with the source checkout as the working directory, a scrubbed
 * environment (disposable HOME and TMPDIR, the fake tmux and claude first on PATH) and PRACTICE_* variables. It imports
 * the SOURCE checkout's own relay code (never this repository's), drives the relay's real tmux adapter against the fake
 * tmux, and prints one JSON receipt on its last stdout line. It has no bare imports, so it resolves nothing but node
 * built-ins itself; the source's modules resolve their own dependencies from the source's node_modules.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

type Status = "pass" | "fail" | "skip";
interface Step { id: string; status: Status; detail: string }

const source = process.env.PRACTICE_SOURCE!;
const root = process.env.PRACTICE_ROOT!;
const home = process.env.HOME!;
const expected = new Set((process.env.PRACTICE_EXPECT ?? "").split(",").map((entry) => entry.trim()).filter(Boolean));
const tmuxState = process.env.FAKE_TMUX_STATE!;
const tripwireLog = process.env.FAKE_TRIPWIRE_LOG!;
const capturePath = process.env.FAKE_CLAUDE_CAPTURE!;
const projectsDirectory = process.env.FAKE_CLAUDE_PROJECTS!;

const steps: Step[] = [];
const observed: Record<string, unknown> = {};
function record(id: string, ok: boolean, detail: string): void { steps.push({ id, status: ok ? "pass" : "fail", detail }); }
function skip(id: string, detail: string): void { steps.push({ id, status: "skip", detail }); }
function check(id: string, conditions: Array<[string, boolean]>): void {
  const failed = conditions.filter(([, ok]) => !ok).map(([label]) => label);
  record(id, failed.length === 0, failed.length === 0 ? conditions.map(([label]) => label).join("; ") : `failed: ${failed.join("; ")}`);
}
const load = async <T = any>(relative: string): Promise<T> => import(pathToFileURL(path.join(source, relative)).href) as Promise<T>;
const lines = (file: string): any[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const tmuxCalls = (): string[][] => lines(path.join(tmuxState, "calls.jsonl")).map((entry) => entry.args as string[]);
const minutes = (count: number) => count * 60_000;

const DIALOG = [
  "⏺ I'll read the handoff ledger first.", "",
  "╭──────────────────────────────────────────────────────────╮",
  "│ Read file                                                │",
  "│   Read(/Users/someone/Library/ledger.md)                 │",
  "│ Allow this read outside the working directories?         │",
  "│ ❯ 1. Yes, and keep allowing any reads outside the working directories │",
  "│   2. No, and block reads outside the working directories from now on │",
  "│   3. No, and ask again next time                         │",
  "│   4. Yes, but ask again next time                        │",
  "╰──────────────────────────────────────────────────────────╯", ""
].join("\n");

async function main(): Promise<void> {
  const relay = await load("src/coordinator/relay.ts");
  const generations = await load("src/coordinator/generations.ts");
  const paths = await load("src/coordinator/paths.ts");
  const { withDatabase } = await load("src/db/connection.ts");
  const { initWorkspace } = await load("src/workspace/initWorkspace.ts");
  const { systemTmux } = await load("src/sessions/index.ts");
  const watchdogFile = path.join(source, "src/coordinator/acceptanceWatchdog.ts");
  const watchdog = existsSync(watchdogFile) ? await load("src/coordinator/acceptanceWatchdog.ts") : null;

  // Preflight: the commands the source's adapter will run are the fakes, and HOME is the disposable one.
  const resolvedTmux = execFileSync("sh", ["-c", "command -v tmux"], { encoding: "utf8" }).trim();
  const fakeTmux = path.join(root, "bin", "tmux");
  check("preflight", [
    [`tmux on PATH is the fake (${resolvedTmux})`, resolvedTmux === fakeTmux],
    ["HOME is inside the disposable root", home.startsWith(root + path.sep)],
    ["the source's tmux adapter reports available through the fake", systemTmux.available() === true]
  ]);

  const sources = {
    plan: () => ({ activePlan: null, currentAction: null, mainSha: "abc" }),
    production: () => ({ status: "inactive", revision: 0, epoch: 0, openEscalations: [], redAlerts: [] }),
    prs: () => [], sessions: () => [], decisions: () => ({ open: [], recentlyAnswered: [], pendingMerge: [] }),
    pings: () => ({ pending: [], recent: [] }), budget: () => null
  };
  const T0 = new Date("2026-11-30T12:00:00Z").getTime();
  let scenario = 0;
  function scenarioWorld() {
    scenario += 1;
    // Each scenario is a fresh fake tmux server: session names repeat (arcadia-coord-rowan-g2) across scenarios.
    rmSync(path.join(tmuxState, "sessions"), { recursive: true, force: true });
    mkdirSync(path.join(tmuxState, "sessions"), { recursive: true });
    const ws = path.join(root, "workspace", `scenario-${scenario}`);
    initWorkspace(ws);
    const repo = path.join(root, "repo");
    mkdirSync(repo, { recursive: true });
    let clock = T0;
    let ids = 0;
    const pings: string[] = [];
    withDatabase(ws, (db: any) => generations.seedCustodianGeneration(db, ws, {
      project: "arcadia", role: "rowan", provider: "claude", model: "opus", tier: "heavy", identity: "Claudia Atlas",
      nativeSessionId: "11111111-1111-4111-8111-111111111111", now: new Date(T0 - 3_600_000)
    }));
    const deps = {
      tmux: systemTmux,
      decision: () => ({ inForce: true, reason: "practice run: the Decision gate is not under test" }),
      signIn: () => ({ signedIn: true, remedy: "" }),
      capacity: () => ({ admitted: true, reason: "ok" }),
      startPressInProgress: () => ({ inProgress: false, detail: "none" }),
      folderTrust: () => ({ trusted: true, trustedFolder: "/trusted", detail: "practice run" }),
      createWorktree: (_repo: string, directory: string) => { mkdirSync(directory, { recursive: true }); },
      firstUserMessage: relay.readFirstUserMessage,
      claudeProjectsDirectory: projectsDirectory,
      sleep: (ms: number) => { clock += ms; },
      now: () => new Date(clock),
      newSessionId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
      ping: (message: string) => { pings.push(message); },
      sources: () => sources
    };
    const renew = () => withDatabase(ws, (db: any) => relay.renewCoordinator(db, ws, { project: "arcadia", role: "rowan", repoRoot: repo, effort: "e3_deep" }, deps));
    const rows = () => withDatabase(ws, (db: any) => generations.listGenerations(db, "arcadia", "rowan")) as any[];
    return { ws, renew, rows, pings, at: (ms: number) => T0 + ms, setClock: (value: number) => { clock = value; } };
  }
  const launchOutcome = (mode: "run" | "hold") => { process.env.FAKE_TMUX_LAUNCH = mode; };

  // 1. Launch: `coordinator renew`'s own function, through the source's real tmux adapter and the fake tmux/claude.
  launchOutcome("run");
  const launch = scenarioWorld();
  const callsBefore = tmuxCalls().length;
  const captured = lines(capturePath).length;
  const result = launch.renew();
  const newCalls = tmuxCalls().slice(callsBefore);
  const call = lines(capturePath).slice(captured)[0];
  const row2 = launch.rows().find((row) => row.generation === 2);
  const handoffsDirectory = path.join(paths.coordinatorPaths(launch.ws, "arcadia", "rowan").root, "handoffs");
  // A head that names the handoffs directory (#3239) takes it as `handoffsPath`; an older head ignores the extra field,
  // so the rebuilt prompt is the relay's exact prompt for either.
  const prompt = row2 ? relay.renderResumePrompt({ project: "arcadia", role: "rowan", generation: 2, snapshotSha: row2.snapshotSha, snapshotPath: row2.snapshotPath, handoffsPath: handoffsDirectory }) : "";
  check("launch", [
    ["renew launched generation 2 on the first attempt", result.outcome === "launched" && result.generation === 2 && result.attempts === 1],
    ["the source's adapter called has-session, then new-session -s arcadia-coord-rowan-g2", newCalls.some((args) => args[0] === "has-session") && newCalls.some((args) => args[0] === "new-session" && args[args.indexOf("-s") + 1] === "arcadia-coord-rowan-g2")],
    ["the fake claude received the relay's exact prompt as its last argument", call?.args?.at(-1) === prompt && prompt.length > 0],
    ["custody variables set (role rowan, generation 2, token present)", call?.role === "rowan" && call?.generation === "2" && call?.tokenSet === true],
    ["permission mode auto and no bypass flag", call?.args?.includes("--permission-mode") && call.args[call.args.indexOf("--permission-mode") + 1] === "auto" && !call.args.some((arg: string) => /dangerously|bypass/i.test(arg))],
    ["the delivery proof read the prompt back from the transcript", result.outcome === "launched" && result.proof.delivered === true],
    ["no ping", launch.pings.length === 0]
  ]);
  observed.promptNamesHandoffsDir = prompt.includes(handoffsDirectory);
  observed.handoffsDirectoryCreated = existsSync(handoffsDirectory);
  observed.promptMentionsHandoffs = /handoffs/.test(prompt);
  observed.relayExpiryDays = relay.RELAY_LIMITS.expiryDays;

  // 2. Timeline: verify recorded, predecessor stands down, accept; the successor becomes the custodian.
  withDatabase(launch.ws, (db: any) => {
    generations.recordVerifyPass(db, "arcadia", "rowan", 2, row2.snapshotSha, new Date(launch.at(minutes(3))));
    generations.recordStandDown(db, launch.ws, { project: "arcadia", role: "rowan", successor: 2, now: new Date(launch.at(minutes(4))) });
    generations.acceptGeneration(db, paths.coordinatorPaths(launch.ws, "arcadia", "rowan"), generations.newestLaunching(db, "arcadia", "rowan"), new Date(launch.at(minutes(5))));
  });
  check("accept-timeline", [
    ["after verify, stand-down and accept, generation 2 is the custodian", launch.rows().find((row) => row.generation === 2)?.status === "custodian"],
    ["generation 1 is handed off", launch.rows().find((row) => row.generation === 1)?.status === "handed_off"]
  ]);

  // 3. Stalled launch: tmux starts the session but the claude never starts. Delivery fails twice; custody stays.
  launchOutcome("hold");
  const stalled = scenarioWorld();
  const stalledBefore = tmuxCalls().length;
  const stalledResult = stalled.renew();
  const stalledCalls = tmuxCalls().slice(stalledBefore);
  const killed = stalledCalls.filter((args) => args[0] === "kill-session").map((args) => args[args.indexOf("-t") + 1]);
  check("stalled-launch", [
    ["renew failed after both attempts and paged once", stalledResult.outcome === "failed" && stalledResult.attempts === 2 && stalledResult.pinged === true && stalled.pings.length === 1],
    ["the predecessor keeps custody; generations 2 and 3 failed", JSON.stringify(stalled.rows().map((row) => [row.generation, row.status])) === JSON.stringify([[1, "custodian"], [2, "failed"], [3, "failed"]])],
    ["each stalled session was killed by name, exact-match", killed.length === 2 && killed.every((name) => /^=arcadia-coord-rowan-g[23]$/.test(name))],
    ["no stalled session is left in the fake tmux", !existsSync(path.join(tmuxState, "sessions", "arcadia-coord-rowan-g2.json")) && !existsSync(path.join(tmuxState, "sessions", "arcadia-coord-rowan-g3.json"))]
  ]);

  // 4. Watchdog: an unaccepted launch, then an unanswered permission dialog, through the source's real tmux reads.
  if (watchdog === null) {
    const detail = "this source has no src/coordinator/acceptanceWatchdog.ts (the watchdog, #3240, is not in it)";
    if (expected.has("watchdog")) { record("watchdog-unaccepted", false, `${detail}; --expect watchdog needs it`); record("watchdog-dialog", false, detail); } else { skip("watchdog-unaccepted", detail); skip("watchdog-dialog", detail); }
  } else {
    launchOutcome("run");
    const real = watchdog.systemAcceptanceWatchTmux();
    const unaccepted = scenarioWorld();
    unaccepted.renew();
    const early = watchdog.runAcceptanceWatch(unaccepted.ws, { tmux: real, now: () => unaccepted.at(watchdog.ACCEPTANCE_DEADLINE_MS - 1000) });
    const due = watchdog.runAcceptanceWatch(unaccepted.ws, { tmux: real, now: () => unaccepted.at(watchdog.ACCEPTANCE_DEADLINE_MS) });
    const later = watchdog.runAcceptanceWatch(unaccepted.ws, { tmux: real, now: () => unaccepted.at(watchdog.ACCEPTANCE_DEADLINE_MS + minutes(2)) });
    check("watchdog-unaccepted", [
      ["no page one second before the deadline", early.pages.length === 0],
      ["one page at the deadline, cause unaccepted, generation 2", due.pages.length === 1 && due.pages[0].cause === "unaccepted" && due.pages[0].generation === 2 && due.pages[0].queued === true],
      ["a later run queues nothing new", later.pages.every((page: any) => page.queued === false)]
    ]);

    const dialog = scenarioWorld();
    dialog.renew();
    writeFileSync(path.join(tmuxState, "panes", "arcadia-coord-rowan-g2.txt"), DIALOG);
    const watchBefore = tmuxCalls().length;
    const first = watchdog.runAcceptanceWatch(dialog.ws, { tmux: real, now: () => dialog.at(minutes(5)) });
    const tooSoon = watchdog.runAcceptanceWatch(dialog.ws, { tmux: real, now: () => dialog.at(minutes(5) + 30_000) });
    const confirmed = watchdog.runAcceptanceWatch(dialog.ws, { tmux: real, now: () => dialog.at(minutes(5) + watchdog.DIALOG_CONFIRM_MS + 1000) });
    const repeat = watchdog.runAcceptanceWatch(dialog.ws, { tmux: real, now: () => dialog.at(minutes(7)) });
    const watchCalls = tmuxCalls().slice(watchBefore).map((args) => args[0]);
    check("watchdog-dialog", [
      ["the first sighting and a repeat under 60 s page nothing", first.pages.length === 0 && tooSoon.pages.length === 0],
      ["a sighting 60 s or more after the first pages once, cause dialog", confirmed.pages.length === 1 && confirmed.pages[0].cause === "dialog" && confirmed.pages[0].queued === true],
      ["the page names the exact prompt", /Allow this read outside the working directories/.test(confirmed.pages[0]?.message ?? "")],
      ["a later run queues nothing new", repeat.pages.every((page: any) => page.queued === false)],
      ["the watch only read: tmux saw has-session and capture-pane, never send-keys, kill-session or new-session", watchCalls.length > 0 && watchCalls.every((name) => name === "has-session" || name === "capture-pane")],
      ["the dialog pane is unchanged (nothing was typed into it)", readFileSync(path.join(tmuxState, "panes", "arcadia-coord-rowan-g2.txt"), "utf8") === DIALOG]
    ]);
    observed.watchdogPresent = true;
  }

  // 5. Relay expiry window, through the source's own readRelayDecision with an injected Decision file.
  const decisionText = ["---", 'id: "0191"', "slug: practice-relay", "status: approved", 'answer: "A"', "decided: 2026-11-07", "---", ""].join("\n");
  const decided = Date.parse("2026-11-07");
  const day = 86_400_000;
  const gate = (offset: number) => relay.readRelayDecision("/unused", new Date(decided + offset), "0191-practice-relay", () => decisionText);
  observed.expiry = { expiryDays: relay.RELAY_LIMITS.expiryDays, inForceAtDay60: gate(60 * day).inForce, inForceAtDay90: gate(90 * day).inForce, inForceAtDay90Plus1ms: gate(90 * day + 1).inForce };
  const days90 = relay.RELAY_LIMITS.expiryDays === 90 && gate(60 * day).inForce && gate(90 * day).inForce && !gate(90 * day + 1).inForce;
  if (expected.has("expiry90")) record("expiry-90-days", days90, days90 ? "in force at day 60 and day 90, expired 1 ms later" : `expiryDays is ${relay.RELAY_LIMITS.expiryDays}; day 60 ${gate(60 * day).inForce ? "in force" : "expired"}`);
  else skip("expiry-90-days", `not expected (observed expiryDays ${relay.RELAY_LIMITS.expiryDays}); pass --expect expiry90 to require it`);

  // 6. Resume prompt names the handoffs directory (#3239).
  const handoffsOk = observed.promptNamesHandoffsDir === true && observed.handoffsDirectoryCreated === true;
  if (expected.has("handoffs")) record("handoffs-path", handoffsOk, handoffsOk ? "the prompt names the handoffs directory and launch created it" : `prompt names it: ${String(observed.promptNamesHandoffsDir)}; directory created: ${String(observed.handoffsDirectoryCreated)}`);
  else skip("handoffs-path", `not expected (prompt names it: ${String(observed.promptNamesHandoffsDir)}); pass --expect handoffs to require it`);

  // 7. Containment: nothing network-capable ran, and the fake tmux refused nothing.
  const blocked = lines(tripwireLog);
  const refused = tmuxCalls().filter((args) => !["-V", "has-session", "new-session", "kill-session", "capture-pane", "list-panes"].includes(args[0]));
  check("containment", [
    [`no gh, curl, wget or ssh call (${blocked.length})`, blocked.length === 0],
    [`no tmux command outside the launch and read set (${refused.length})`, refused.length === 0]
  ]);
}

main().then(() => finish(), (error) => { record("driver", false, error instanceof Error ? (error.stack ?? error.message).split("\n").slice(0, 6).join(" | ") : String(error)); finish(); });

function finish(): void {
  const failed = steps.filter((step) => step.status === "fail").length;
  process.stdout.write(`\n${JSON.stringify({ ok: failed === 0, steps, observed })}\n`);
  process.exit(failed === 0 ? 0 : 1);
}
