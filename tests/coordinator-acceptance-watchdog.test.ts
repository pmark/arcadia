import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CapsuleSources } from "../src/coordinator/capsule.js";
import {
  ACCEPTANCE_DEADLINE_MS,
  DIALOG_CONFIRM_MS,
  DIALOG_EXCERPT_MAX_CHARS,
  DIALOG_EXCERPT_MAX_LINES,
  acceptanceEpisodeKey,
  extractPermissionDialog,
  fileDialogSightings,
  permissionDialog,
  runAcceptanceWatch,
  type AcceptanceWatchTmux
} from "../src/coordinator/acceptanceWatchdog.js";
import {
  CLAIM_LAUNCHING_FRESH_MS,
  acceptGeneration,
  claimNextGeneration,
  failGeneration,
  listGenerations,
  newestLaunching,
  recordStandDown,
  recordVerifyPass,
  seedCustodianGeneration
} from "../src/coordinator/generations.js";
import { coordinatorPaths } from "../src/coordinator/paths.js";
import type { TmuxState } from "../src/coordinator/predecessorStop.js";
import { readFirstUserMessage, renewCoordinator, type RelayDeps } from "../src/coordinator/relay.js";
import { runProductionLivenessTimerCommand } from "../src/commands/productionMomentum.js";
import { withDatabase } from "../src/db/connection.js";
import { decideSessionStop, enforceSessionLifetime } from "../src/production/sessionLifetime.js";
import type { AgentSession } from "../src/sessions/index.js";
import { getWorkspacePaths } from "../src/workspace/paths.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

/**
 * #3237, Plan D Action `page-when-a-successor-is-unaccepted-or-waits-on-a-dialog`: the liveness timer's read-only
 * acceptance watchdog. Every tmux call is a fake; pages go to the real outbox of a temporary workspace.
 */

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const PROJECT = "arcadia";
const ROLE = "rowan";
/** Generation 2's launch time. */
const T = new Date("2026-11-29T22:00:00Z").getTime();
const G2 = "arcadia-coord-rowan-g2";
const FIXTURES = path.join(import.meta.dirname, "fixtures", "pane-transcripts");
const DIALOG = readFileSync(path.join(FIXTURES, "claude-outside-read-dialog.txt"), "utf8");
const BENIGN = "⏺ Reading the snapshot.\n\n> \n  ⏵⏵ auto mode on";
const min = (minutes: number) => T + minutes * 60_000;

/** Claude Code's Bash approval dialog for `command`, boxed as the TUI draws it. */
function bashDialog(command: string): string {
  return [
    "╭──────────────────────────────────────────────╮",
    "│ Bash command                                 │",
    `│   ${command} │`,
    "│ Do you want to proceed?                      │",
    "│ ❯ 1. Yes                                     │",
    "│   2. Yes, and don't ask again for curl commands │",
    "│   3. No, and tell Claude what to do differently (esc) │",
    "╰──────────────────────────────────────────────╯"
  ].join("\n");
}

const sources: CapsuleSources = {
  plan: () => ({ activePlan: null, currentAction: null, mainSha: "abc" }),
  production: () => ({ status: "inactive", revision: 0, epoch: 0, openEscalations: [], redAlerts: [] }),
  prs: () => [], sessions: () => [], decisions: () => ({ open: [], recentlyAnswered: [], pendingMerge: [] }),
  pings: () => ({ pending: [], recent: [] }), budget: () => null
};

function fresh(): string {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-acceptance-watchdog-"));
  roots.push(root);
  const ws = path.join(root, "workspace");
  initWorkspace(ws);
  return ws;
}

/** Generation 1 is a seeded Claude custodian (no tmux); generation 2 is relay-style launching at T in tmux G2. */
function launchingSuccessor(ws: string): void {
  withDatabase(ws, (db) => {
    seedCustodianGeneration(db, ws, { project: PROJECT, role: ROLE, provider: "claude", model: "opus", tier: "heavy", identity: "Claudia Atlas", nativeSessionId: "11111111-1111-4111-8111-111111111111", now: new Date(T - 3_600_000) });
    claimNextGeneration(db, ws, { project: PROJECT, role: ROLE, provider: "claude", model: "opus", tier: "heavy", identity: "Claudia Atlas", nativeSessionId: "22222222-2222-4222-8222-222222222222", sources, now: new Date(T) });
  });
}

/** A fake tmux server: name -> pane text (null: present but capture fails), plus names that answer unknown. */
function fakeTmux(panes: Record<string, string | null> = { [G2]: BENIGN }, unknown: string[] = []) {
  const calls: string[] = [];
  const state = { panes: { ...panes }, unknown: new Set(unknown) };
  const tmux: AcceptanceWatchTmux = {
    hasSession: (name): TmuxState => { calls.push(`hasSession ${name}`); return state.unknown.has(name) ? "unknown" : name in state.panes ? "present" : "absent"; },
    capturePane: (name) => { calls.push(`capturePane ${name}`); return state.panes[name] ?? null; }
  };
  return { tmux, calls, state };
}

function watch(ws: string, at: number, tmux: AcceptanceWatchTmux) {
  return runAcceptanceWatch(ws, { tmux, now: () => at });
}

function pages(ws: string): string[] {
  return withDatabase(ws, (db) => (db.prepare("SELECT message FROM operator_pings WHERE agent = 'coordinator-relay' ORDER BY created_at, rowid").all() as Array<{ message: string }>).map((row) => row.message));
}

describe("#3237: a launched generation not accepted by the deadline pages once", () => {
  it("the deadline is one named constant of 10 minutes, tested at both boundaries, and pages exactly once", () => {
    expect(ACCEPTANCE_DEADLINE_MS).toBe(10 * 60 * 1000);
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux();
    expect(watch(ws, T + ACCEPTANCE_DEADLINE_MS - 1000, fake.tmux).pages).toEqual([]);
    expect(pages(ws)).toEqual([]);
    const due = watch(ws, T + ACCEPTANCE_DEADLINE_MS, fake.tmux);
    expect(due.pages).toHaveLength(1);
    expect(due.pages[0]).toMatchObject({ cause: "unaccepted", queued: true, generation: 2 });
    const [message] = pages(ws);
    expect(message).toContain(acceptanceEpisodeKey("unaccepted", PROJECT, ROLE, 2));
    for (const fragment of ["rowan generation 2 (arcadia)", `tmux ${G2}`, "10 min after its launch", "verify not run"]) expect(message).toContain(fragment);
    // Later runs in the same generation: the outbox holds the episode, so nothing new is queued.
    for (const at of [min(11), min(12), min(14)]) expect(watch(ws, at, fake.tmux).pages.every((entry) => !entry.queued)).toBe(true);
    expect(pages(ws)).toHaveLength(1);
  });

  it("names accept refused while the predecessor has not stood down, and accept not run once it has", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    withDatabase(ws, (db) => { const g2 = newestLaunching(db, PROJECT, ROLE)!; recordVerifyPass(db, PROJECT, ROLE, 2, g2.snapshotSha!, new Date(min(3))); });
    watch(ws, min(10), fakeTmux().tmux);
    expect(pages(ws)[0]).toContain("accept refused because the predecessor (generation 1) has not recorded its stand-down for generation 2");

    const other = fresh();
    launchingSuccessor(other);
    withDatabase(other, (db) => {
      const g2 = newestLaunching(db, PROJECT, ROLE)!;
      recordVerifyPass(db, PROJECT, ROLE, 2, g2.snapshotSha!, new Date(min(3)));
      recordStandDown(db, other, { project: PROJECT, role: ROLE, successor: 2, now: new Date(min(4)) });
    });
    watch(other, min(10), fakeTmux().tmux);
    expect(pages(other)[0]).toContain("verify passed but accept not run");
  });

  it("an accepted generation never pages for acceptance; a failed or superseded launch pages nothing", () => {
    const accepted = fresh();
    launchingSuccessor(accepted);
    withDatabase(accepted, (db) => {
      recordStandDown(db, accepted, { project: PROJECT, role: ROLE, successor: 2, now: new Date(min(4)) });
      acceptGeneration(db, coordinatorPaths(accepted, PROJECT, ROLE), newestLaunching(db, PROJECT, ROLE)!, new Date(min(5)));
    });
    for (const at of [min(10), min(30), min(600)]) watch(accepted, at, fakeTmux().tmux);
    expect(pages(accepted)).toEqual([]);

    const failed = fresh();
    launchingSuccessor(failed);
    withDatabase(failed, (db) => failGeneration(db, failed, { project: PROJECT, role: ROLE, generation: 2, reason: "no_acceptance", now: new Date(min(5)) }));
    // Even a dialog or an unreadable pane on a failed generation's leftover tmux pages nothing.
    watch(failed, min(11), fakeTmux({ [G2]: DIALOG }).tmux);
    watch(failed, min(13), fakeTmux({ [G2]: DIALOG }).tmux);
    watch(failed, min(14), fakeTmux({ [G2]: null }).tmux);
    expect(pages(failed)).toEqual([]);

    const superseded = fresh();
    launchingSuccessor(superseded);
    withDatabase(superseded, (db) => db.prepare(`INSERT INTO coordinator_generations (project, role, generation, status, provider, model, tier, identity, created_at, updated_at)
      VALUES (?, ?, 3, 'failed', 'claude', 'opus', 'heavy', 'Claudia Atlas', ?, ?)`).run(PROJECT, ROLE, new Date(min(1)).toISOString(), new Date(min(1)).toISOString()));
    const data = watch(superseded, min(20), fakeTmux({ [G2]: null }).tmux);
    expect(data.pages).toEqual([]);
    expect(pages(superseded)).toEqual([]);
  });

  it("a different cause in the same generation pages once more, at most three pages per generation", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux();
    watch(ws, min(10), fake.tmux);
    fake.state.panes[G2] = DIALOG;
    watch(ws, min(11), fake.tmux);
    watch(ws, min(12), fake.tmux);
    fake.state.panes[G2] = null;
    watch(ws, min(13), fake.tmux);
    fake.state.panes[G2] = DIALOG;
    for (const at of [min(13.5), min(14), min(14.5)]) watch(ws, at, fake.tmux);
    fake.state.unknown.add(G2);
    watch(ws, min(14.9), fake.tmux);
    const all = pages(ws);
    expect(all).toHaveLength(3);
    expect(all[0]).toContain(acceptanceEpisodeKey("unaccepted", PROJECT, ROLE, 2));
    expect(all[1]).toContain(acceptanceEpisodeKey("dialog", PROJECT, ROLE, 2));
    expect(all[2]).toContain(acceptanceEpisodeKey("pane_unreadable", PROJECT, ROLE, 2));
  });
});

describe("#3237: a permission dialog seen on two timer runs at least 60 s apart pages once", () => {
  it("pages once, naming the tmux session, role, generation, title, path and option lines, within the limits", () => {
    expect(DIALOG_CONFIRM_MS).toBe(60_000);
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux({ [G2]: DIALOG });
    expect(watch(ws, min(1), fake.tmux).pages).toEqual([]);
    expect(watch(ws, min(1) + DIALOG_CONFIRM_MS - 1000, fake.tmux).pages).toEqual([]);
    const data = watch(ws, min(2), fake.tmux);
    expect(data.pages).toMatchObject([{ cause: "dialog", queued: true }]);
    const [message] = pages(ws);
    expect(message.length).toBeLessThanOrEqual(500);
    for (const fragment of [`tmux ${G2}`, "rowan generation 2 (arcadia)", "Allow this read outside the working directories?",
      "Read(/Users/pmark/Library/", "/668384f1/ledger.md)", "1. Yes, and keep allowing any reads outside the working directories",
      "2. No, and block reads outside the working directories from now on", "3. No, and ask again next time", "4. Yes, but ask again next time"]) {
      expect(message).toContain(fragment);
    }
    const marker = "nothing answers it: ";
    const excerpt = message.slice(message.indexOf(marker) + marker.length);
    expect(excerpt.length).toBeLessThanOrEqual(DIALOG_EXCERPT_MAX_CHARS);
    expect(excerpt.split(" | ").length).toBeLessThanOrEqual(DIALOG_EXCERPT_MAX_LINES);
    // The same dialog on the next runs does not page again.
    for (const at of [min(3), min(4), min(9)]) watch(ws, at, fake.tmux);
    expect(pages(ws)).toHaveLength(1);
  });

  it("a dialog seen on one run only, or answered before the next run, pages nothing", () => {
    const once = fresh();
    launchingSuccessor(once);
    const fake = fakeTmux({ [G2]: DIALOG });
    watch(once, min(1), fake.tmux);
    fake.state.panes[G2] = BENIGN;
    for (const at of [min(2), min(3), min(4)]) watch(once, at, fake.tmux);
    expect(pages(once)).toEqual([]);
    // It comes back: the earlier sighting was cleared, so the clock restarts from this run.
    fake.state.panes[G2] = DIALOG;
    watch(once, min(5), fake.tmux);
    expect(pages(once)).toEqual([]);
    watch(once, min(6), fake.tmux);
    expect(pages(once)).toHaveLength(1);
  });

  it("watches a relay-launched custodian's pane too, and never a seeded custodian without tmux", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    withDatabase(ws, (db) => {
      recordStandDown(db, ws, { project: PROJECT, role: ROLE, successor: 2, now: new Date(min(4)) });
      acceptGeneration(db, coordinatorPaths(ws, PROJECT, ROLE), newestLaunching(db, PROJECT, ROLE)!, new Date(min(5)));
    });
    const fake = fakeTmux({ [G2]: DIALOG });
    watch(ws, min(60), fake.tmux);
    watch(ws, min(61), fake.tmux);
    const all = pages(ws);
    expect(all).toHaveLength(1);
    expect(all[0]).toContain(acceptanceEpisodeKey("dialog", PROJECT, ROLE, 2));
    expect(fake.calls.every((call) => call.endsWith(G2))).toBe(true);
  });

  it("redacts secrets on the dialog's command line before the page reaches the outbox, within the same bounds", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const token = `ghp_${"A1b2C3d4E5".repeat(3)}`;
    const bearer = "abcdefghijklmnopqrstuvwxyz0123456789";
    const pane = bashDialog(`GITHUB_TOKEN=${token} curl -H "Authorization: Bearer ${bearer}" https://api.github.com`);
    const fake = fakeTmux({ [G2]: pane });
    watch(ws, min(1), fake.tmux);
    watch(ws, min(2), fake.tmux);
    const [message] = pages(ws);
    expect(message).toContain("Do you want to proceed?");
    expect(message).toContain("[redacted");
    expect(message).not.toContain(token);
    expect(message).not.toContain(bearer);
    expect(message.length).toBeLessThanOrEqual(500);
    const marker = "nothing answers it: ";
    const excerpt = message.slice(message.indexOf(marker) + marker.length);
    expect(excerpt.length).toBeLessThanOrEqual(DIALOG_EXCERPT_MAX_CHARS);
    expect(excerpt.split(" | ").length).toBeLessThanOrEqual(DIALOG_EXCERPT_MAX_LINES);
    // The sighting stores only a fingerprint, never the pane text.
    const sighting = readFileSync(path.join(coordinatorPaths(ws, PROJECT, ROLE).root, "dialog-sighting-g2.json"), "utf8");
    expect(sighting).not.toContain(token);
  });

  it("still finds and pages a dialog below a header-only private-key line, and its excerpt carries no secret", () => {
    const bearer = "abcdefghijklmnopqrstuvwxyz0123456789";
    const above = (at: number) => Array.from({ length: 30 }, (_, i) => (i === at
      ? `tests/validation-evidence.test.ts:274:    "-----BEGIN RSA PRIVATE KEY-----",`
      : `tests/validation-evidence.test.ts:${200 + i}:    expect(redactSecrets(text)).toBe(expected);`));
    for (const at of [2, 27]) {
      const ws = fresh();
      launchingSuccessor(ws);
      const pane = [...above(at), "", bashDialog(`curl -H "Authorization: Bearer ${bearer}" https://api.github.com`)].join("\n");
      expect(extractPermissionDialog(pane)).not.toBeNull();
      const fake = fakeTmux({ [G2]: pane });
      watch(ws, min(1), fake.tmux);
      watch(ws, min(2), fake.tmux);
      watch(ws, min(3), fake.tmux);
      const all = pages(ws);
      expect(all).toHaveLength(1);
      expect(all[0]).toContain("Do you want to proceed?");
      expect(all[0]).toContain("Bearer [redacted]");
      expect(all[0]).not.toContain(bearer);
    }
  });

  it("gives two different commands under the same dialog title different identities", () => {
    const one = permissionDialog(bashDialog("git push -u origin main"))!;
    const two = permissionDialog(bashDialog("rm -rf build"))!;
    expect(one.identity).not.toEqual(two.identity);
    expect(one.identity[0]).toBe("Bash command");
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux({ [G2]: bashDialog("git push -u origin main") });
    watch(ws, min(1), fake.tmux);
    // A different command a minute later is a new dialog: its 60 s starts again.
    fake.state.panes[G2] = bashDialog("rm -rf build");
    watch(ws, min(2), fake.tmux);
    expect(pages(ws)).toEqual([]);
    watch(ws, min(3), fake.tmux);
    expect(pages(ws)).toHaveLength(1);
    expect(pages(ws)[0]).toContain("rm -rf build");
  });

  it("fingerprints only the dialog itself, so a status line that changes below it still pages once", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux({ [G2]: `${DIALOG}  ⏵⏵ auto mode on · 22:01:07\n` });
    watch(ws, min(1), fake.tmux);
    fake.state.panes[G2] = `${DIALOG}  ⏵⏵ auto mode on · 22:02:31\n`;
    watch(ws, min(2.5), fake.tmux);
    const all = pages(ws);
    expect(all).toHaveLength(1);
    expect(all[0]).toContain(acceptanceEpisodeKey("dialog", PROJECT, ROLE, 2));
    fake.state.panes[G2] = `${DIALOG}  ⏵⏵ auto mode on · 22:03:40\n`;
    watch(ws, min(3.5), fake.tmux);
    expect(pages(ws)).toHaveLength(1);
  });

  it("removes a leftover sighting when its generation ends as failed or superseded while a dialog showed", () => {
    const sightingOf = (ws: string) => path.join(coordinatorPaths(ws, PROJECT, ROLE).root, "dialog-sighting-g2.json");
    const failed = fresh();
    launchingSuccessor(failed);
    const fake = fakeTmux({ [G2]: DIALOG });
    watch(failed, min(1), fake.tmux);
    expect(() => statSync(sightingOf(failed))).not.toThrow();
    withDatabase(failed, (db) => failGeneration(db, failed, { project: PROJECT, role: ROLE, generation: 2, reason: "no_acceptance", now: new Date(min(1.5)) }));
    watch(failed, min(2), fake.tmux);
    expect(() => statSync(sightingOf(failed))).toThrow();
    expect(pages(failed)).toEqual([]);

    const superseded = fresh();
    launchingSuccessor(superseded);
    watch(superseded, min(1), fake.tmux);
    withDatabase(superseded, (db) => db.prepare(`INSERT INTO coordinator_generations (project, role, generation, status, provider, model, tier, identity, created_at, updated_at)
      VALUES (?, ?, 3, 'failed', 'claude', 'opus', 'heavy', 'Claudia Atlas', ?, ?)`).run(PROJECT, ROLE, new Date(min(1.5)).toISOString(), new Date(min(1.5)).toISOString()));
    watch(superseded, min(2), fake.tmux);
    expect(() => statSync(sightingOf(superseded))).toThrow();
    expect(pages(superseded)).toEqual([]);
  });

  it("removes a handed-off generation's leftover sighting, and a corrupt leftover sighting too", () => {
    const sightingOf = (ws: string) => path.join(coordinatorPaths(ws, PROJECT, ROLE).root, "dialog-sighting-g2.json");
    const ws = fresh();
    launchingSuccessor(ws);
    withDatabase(ws, (db) => {
      recordStandDown(db, ws, { project: PROJECT, role: ROLE, successor: 2, now: new Date(min(4)) });
      acceptGeneration(db, coordinatorPaths(ws, PROJECT, ROLE), newestLaunching(db, PROJECT, ROLE)!, new Date(min(5)));
    });
    const fake = fakeTmux({ [G2]: DIALOG });
    watch(ws, min(20), fake.tmux);
    expect(() => statSync(sightingOf(ws))).not.toThrow();
    // Generation 3 is launched and accepted, so generation 2 is handed off while its dialog still shows.
    withDatabase(ws, (db) => {
      claimNextGeneration(db, ws, { project: PROJECT, role: ROLE, provider: "claude", model: "opus", tier: "heavy", identity: "Claudia Atlas", nativeSessionId: "33333333-3333-4333-8333-333333333333", sources, now: new Date(min(20.5)) });
      recordStandDown(db, ws, { project: PROJECT, role: ROLE, successor: 3, now: new Date(min(20.6)) });
      acceptGeneration(db, coordinatorPaths(ws, PROJECT, ROLE), newestLaunching(db, PROJECT, ROLE)!, new Date(min(20.7)));
    });
    expect(withDatabase(ws, (db) => listGenerations(db, PROJECT, ROLE).find((row) => row.generation === 2)!.status)).toBe("handed_off");
    watch(ws, min(21), fake.tmux);
    expect(() => statSync(sightingOf(ws))).toThrow();
    expect(pages(ws)).toEqual([]);

    const corrupt = fresh();
    launchingSuccessor(corrupt);
    withDatabase(corrupt, (db) => failGeneration(db, corrupt, { project: PROJECT, role: ROLE, generation: 2, reason: "no_acceptance", now: new Date(min(1)) }));
    mkdirSync(path.dirname(sightingOf(corrupt)), { recursive: true });
    writeFileSync(sightingOf(corrupt), "{not json");
    watch(corrupt, min(2), fakeTmux({}).tmux);
    expect(() => statSync(sightingOf(corrupt))).toThrow();
  });

  it("extracts the dialog block from the pane's bottom, and finds none in ordinary output", () => {
    const block = extractPermissionDialog(DIALOG)!;
    expect(block[0]).toBe("Read file");
    expect(block).toContain("Allow this read outside the working directories?");
    expect(block.at(-1)).toBe("4. Yes, but ask again next time");
    expect(extractPermissionDialog(BENIGN)).toBeNull();
    // Prose far above the bottom of the pane is not a waiting dialog.
    expect(extractPermissionDialog(`Do you want to proceed?\n${Array.from({ length: 20 }, (_, i) => `⏺ Read(f${i}.ts)`).join("\n")}`)).toBeNull();
  });
});

describe("#3237: an unreadable pane past the deadline pages once, never silently", () => {
  it("pages when the session exists but capture fails, and when tmux answers unknown", () => {
    const capture = fresh();
    launchingSuccessor(capture);
    const present = fakeTmux({ [G2]: null });
    expect(watch(capture, min(9), present.tmux).pages).toEqual([]);
    watch(capture, min(10), present.tmux);
    watch(capture, min(11), present.tmux);
    const captured = pages(capture).filter((message) => message.includes(acceptanceEpisodeKey("pane_unreadable", PROJECT, ROLE, 2)));
    expect(captured).toHaveLength(1);
    expect(captured[0]).toContain("could not be read (the session exists but its pane capture failed)");

    const unknown = fresh();
    launchingSuccessor(unknown);
    const fake = fakeTmux({}, [G2]);
    expect(watch(unknown, min(5), fake.tmux).pages).toEqual([]);
    watch(unknown, min(10), fake.tmux);
    watch(unknown, min(12), fake.tmux);
    const unreadable = pages(unknown).filter((message) => message.includes(acceptanceEpisodeKey("pane_unreadable", PROJECT, ROLE, 2)));
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0]).toContain("tmux could not say whether the session exists");
  });

  it("a missing tmux session for a generation still within its deadline pages nothing", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux({});
    for (const at of [min(1), min(5), min(9)]) expect(watch(ws, at, fake.tmux).pages).toEqual([]);
    expect(pages(ws)).toEqual([]);
  });
});

/** Every file under `root` with its size and mtime, to show which files a run wrote. */
function snapshotFiles(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else { const stat = statSync(full); files.set(full, `${stat.size}:${stat.mtimeMs}`); }
    }
  };
  walk(root);
  return files;
}

describe("#3237: the step is read-only plus a page", () => {
  it("calls only hasSession and capturePane on tmux, and writes nothing but the outbox and its dialog sighting", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const touched: string[] = [];
    const fake = fakeTmux({ [G2]: DIALOG });
    // Any other member (send-keys, kill, launch, renew, ...) throws if the step so much as looks it up.
    const spy = new Proxy(fake.tmux, {
      get(target, property) {
        touched.push(String(property));
        if (property !== "hasSession" && property !== "capturePane") throw new Error(`the watchdog reached tmux.${String(property)}`);
        return Reflect.get(target, property);
      }
    });
    const before = snapshotFiles(ws);
    watch(ws, min(10), spy);
    watch(ws, min(11), spy);
    const after = snapshotFiles(ws);
    expect(new Set(touched)).toEqual(new Set(["hasSession", "capturePane"]));
    expect(pages(ws)).toHaveLength(2);
    const database = getWorkspacePaths(ws).databaseFile;
    const sighting = path.join(coordinatorPaths(ws, PROJECT, ROLE).root, "dialog-sighting-g2.json");
    const changed = [...after.keys()].filter((file) => before.get(file) !== after.get(file));
    expect(changed.filter((file) => !file.startsWith(database))).toEqual([sighting]);
    expect([...before.keys()].filter((file) => !after.has(file))).toEqual([]);
    // Nothing about the generation changed: still launching, unverified, the same row.
    expect(withDatabase(ws, (db) => listGenerations(db, PROJECT, ROLE).map((row) => [row.generation, row.status, row.verifiedAt]))).toEqual([[1, "custodian", null], [2, "launching", null]]);
  });

  it("imports no launch, renew, usage, sign-in or credential path and names no tmux write command", () => {
    const text = readFileSync(path.join(import.meta.dirname, "..", "src", "coordinator", "acceptanceWatchdog.ts"), "utf8");
    // Code only: the doc comments say what the step never does.
    const source = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
    expect(imports.filter((from) => /relay|spend|signIn|sign-in|capacity|usage|credential|telemetry|claudeCodeToken/i.test(from))).toEqual([]);
    expect(source).not.toMatch(/send-keys|kill-session|new-session|killSession|renewCoordinator\(|launch\(/);
  });

  it("a thrown error is recorded for that generation, and in the timer it joins the failures list without stopping later steps", async () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const broken: AcceptanceWatchTmux = { hasSession: () => { throw new Error("tmux exploded"); }, capturePane: () => null };
    const data = watch(ws, min(10), broken);
    expect(data.errors).toEqual(["rowan generation 2 (arcadia): tmux exploded"]);
    // The unaccepted page is queued before the pane is read, so a pane failure never hides it.
    expect(pages(ws)).toHaveLength(1);

    const readSilenceFacts = vi.fn(() => ({ active: false, activeSince: null, lastMergeAt: null, lastParkAt: null }));
    const response = await runProductionLivenessTimerCommand(
      { workspace: ws },
      {
        liveness: { readProductionActive: () => false, now: () => min(12) },
        momentum: { readRow: async () => { throw new Error("not under test"); } },
        budget: { sources: { claudeProjectsDir: null, codexHome: null, claudeStatusLinePath: null } },
        acceptanceWatch: { tmux: broken },
        overnight: { readSilenceFacts, buildReport: async () => { throw new Error("no report under test"); }, queuePing: () => ({ id: "ping-test" }) }
      }
    ).catch((error: Error) => error);
    expect(response).toBeInstanceOf(Error);
    expect((response as Error).message).toContain("Acceptance watchdog: rowan generation 2 (arcadia): tmux exploded");
    expect((response as Error).message).toContain("Momentum alarm:");
    // The overnight step runs after the watchdog on the same timer run.
    expect(readSilenceFacts).toHaveBeenCalled();
  });
});

describe("#3237 amended criterion 6: the one sighting file", () => {
  const sightingOf = (ws: string) => path.join(coordinatorPaths(ws, PROJECT, ROLE).root, "dialog-sighting-g2.json");
  const exists = (file: string) => { try { statSync(file); return true; } catch { return false; } };
  const dialogPages = (ws: string) => pages(ws).filter((message) => message.includes(acceptanceEpisodeKey("dialog", PROJECT, ROLE, 2)));

  it("removes the file when the dialog is gone or the session is absent, a valid one and a corrupt one alike", () => {
    // Valid file, session absent (no test covered this before).
    const absent = fresh();
    launchingSuccessor(absent);
    const fake = fakeTmux({ [G2]: DIALOG });
    watch(absent, min(1), fake.tmux);
    expect(exists(sightingOf(absent))).toBe(true);
    delete fake.state.panes[G2];
    watch(absent, min(2), fake.tmux);
    expect(exists(sightingOf(absent))).toBe(false);

    // Corrupt file, dialog gone; corrupt file, session absent.
    for (const panes of [{ [G2]: BENIGN }, {}] as Array<Record<string, string>>) {
      const ws = fresh();
      launchingSuccessor(ws);
      mkdirSync(path.dirname(sightingOf(ws)), { recursive: true });
      writeFileSync(sightingOf(ws), "{not json");
      watch(ws, min(1), fakeTmux(panes).tmux);
      expect(exists(sightingOf(ws))).toBe(false);
      expect(pages(ws)).toEqual([]);
    }
  });

  it("treats a corrupt file, or a first-seen time in the future, as a first sighting: no page on that run, a page only after 60 s of the same dialog", () => {
    const corruptions: Array<[string, (valid: { fingerprint: string; firstSeenAt: string }) => string]> = [
      ["not JSON", () => "{not json"],
      ["a first-seen time that is not a date", (valid) => JSON.stringify({ fingerprint: valid.fingerprint, firstSeenAt: "garbage" })],
      // Parseable but later than the run's now (hand-edited, or the clock stepped back): without the guard the page never comes.
      ["a first-seen time in the future", (valid) => JSON.stringify({ fingerprint: valid.fingerprint, firstSeenAt: new Date(min(30)).toISOString() })]
    ];
    for (const [, corrupt] of corruptions) {
      const ws = fresh();
      launchingSuccessor(ws);
      const fake = fakeTmux({ [G2]: DIALOG });
      watch(ws, min(1), fake.tmux);
      const valid = JSON.parse(readFileSync(sightingOf(ws), "utf8")) as { fingerprint: string; firstSeenAt: string };
      // The matching fingerprint survives in the bad-date case, so only the date can stop it counting as old.
      writeFileSync(sightingOf(ws), corrupt(valid));
      watch(ws, min(5), fake.tmux);
      expect(dialogPages(ws)).toEqual([]);
      expect(JSON.parse(readFileSync(sightingOf(ws), "utf8"))).toEqual({ fingerprint: valid.fingerprint, firstSeenAt: new Date(min(5)).toISOString() });
      watch(ws, min(5.5), fake.tmux);
      expect(dialogPages(ws)).toEqual([]);
      watch(ws, min(6), fake.tmux);
      expect(dialogPages(ws)).toHaveLength(1);
    }
  });

  it("writes exactly a fingerprint and a first-seen time, never pane text, as a 0600 file, in a 0700 directory when it creates one", () => {
    const ws = fresh();
    launchingSuccessor(ws);
    watch(ws, min(1), fakeTmux({ [G2]: DIALOG }).tmux);
    const text = readFileSync(sightingOf(ws), "utf8");
    const written = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(written).sort()).toEqual(["fingerprint", "firstSeenAt"]);
    expect(written.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    for (const fragment of ["Allow this read", "Read(", "side-session-notes", "keep allowing"]) expect(text).not.toContain(fragment);
    expect(statSync(sightingOf(ws)).mode & 0o777).toBe(0o600);

    // A coordinator directory that does not exist yet is created 0700 by the store.
    const store = fileDialogSightings(ws);
    const created = coordinatorPaths(ws, "otherproject", "signal").root;
    expect(exists(created)).toBe(false);
    store.write("otherproject", "signal", 4, { fingerprint: "0123456789abcdef", firstSeenAt: new Date(T).toISOString() });
    expect(statSync(created).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(created, "dialog-sighting-g4.json")).mode & 0o777).toBe(0o600);
  });

  it("a sighting write that throws goes to the timer's failures list, and the not-accepted page is still queued", async () => {
    const ws = fresh();
    launchingSuccessor(ws);
    const failing = { read: () => null, write: () => { throw new Error("disk full"); } };
    const response = await runProductionLivenessTimerCommand(
      { workspace: ws },
      {
        liveness: { readProductionActive: () => false, now: () => min(10) },
        momentum: { readRow: async () => { throw new Error("not under test"); } },
        budget: { sources: { claudeProjectsDir: null, codexHome: null, claudeStatusLinePath: null } },
        acceptanceWatch: { tmux: fakeTmux({ [G2]: DIALOG }).tmux, sightings: failing },
        overnight: { readSilenceFacts: () => ({ active: false, activeSince: null, lastMergeAt: null, lastParkAt: null }), buildReport: async () => { throw new Error("no report under test"); }, queuePing: () => ({ id: "ping-test" }) }
      }
    ).catch((error: Error) => error);
    expect(response).toBeInstanceOf(Error);
    expect((response as Error).message).toContain("Acceptance watchdog: rowan generation 2 (arcadia): disk full");
    const all = pages(ws);
    expect(all).toHaveLength(1);
    expect(all[0]).toContain(acceptanceEpisodeKey("unaccepted", PROJECT, ROLE, 2));
  });
});

describe("#3237: the 10-minute page fires before the relay's 15-minute failure of a never-accepted launch", () => {
  function relayDeps(killed: string[], at: () => number): RelayDeps {
    return {
      tmux: { hasSession: () => false, launch: () => { throw new Error("no launch under test"); }, killSession: (name) => { killed.push(name); } },
      decision: () => ({ inForce: true, reason: "test decision" }),
      signIn: () => ({ signedIn: true, remedy: "sign in" }),
      // Capacity refuses, so the renew stops after its stale-launch failure: nothing new is launched.
      capacity: () => ({ admitted: false, reason: "capacity refused under test" }),
      createWorktree: () => { throw new Error("no worktree under test"); },
      firstUserMessage: readFirstUserMessage,
      claudeProjectsDirectory: path.join(tmpdir(), "arcadia-acceptance-watchdog-no-projects"),
      sleep: () => undefined,
      now: () => new Date(at()),
      newSessionId: () => "33333333-3333-4333-8333-333333333333",
      ping: () => undefined,
      sources: () => sources,
      startPressInProgress: () => ({ inProgress: false, detail: "none" }),
      folderTrust: () => ({ trusted: true, trustedFolder: "/trusted", detail: "test trust" })
    };
  }

  it("pages at 10 min while still launching, then the relay fails it at 15 min unchanged, and the page is never repeated", () => {
    expect(CLAIM_LAUNCHING_FRESH_MS).toBe(15 * 60 * 1000);
    expect(ACCEPTANCE_DEADLINE_MS).toBeLessThan(CLAIM_LAUNCHING_FRESH_MS);
    const ws = fresh();
    launchingSuccessor(ws);
    const fake = fakeTmux();
    watch(ws, min(10), fake.tmux);
    expect(pages(ws)).toHaveLength(1);
    const status = () => withDatabase(ws, (db) => listGenerations(db, PROJECT, ROLE).find((row) => row.generation === 2)!);
    expect(status().status).toBe("launching");

    const killed: string[] = [];
    let clock = min(15) - 1000;
    const renew = () => withDatabase(ws, (db) => renewCoordinator(db, ws, { project: PROJECT, role: ROLE, repoRoot: "/repo", effort: "e3_deep" }, relayDeps(killed, () => clock)));
    expect(renew()).toMatchObject({ outcome: "refused", reason: "launch_in_progress" });
    expect(status().status).toBe("launching");
    clock = min(15);
    expect(renew()).toMatchObject({ outcome: "refused", reason: "capacity" });
    expect(status()).toMatchObject({ status: "failed", failureReason: "no_acceptance" });
    expect(killed).toEqual([G2]);

    for (const at of [min(16), min(30)]) watch(ws, at, fake.tmux);
    expect(pages(ws)).toHaveLength(1);
  });
});

describe("#3237: the catalog is shared with the production session lifetime", () => {
  const prepared = new Date("2026-11-29T20:00:00Z");
  const now = new Date(prepared.getTime() + 45 * 60_000);
  const session = { id: "session-watchdog-test", tmux_session_name: "arcadia-session-x", prepared_at: prepared.toISOString(), time_limit_ms: 6 * 3_600_000 } as unknown as AgentSession;

  function enforce(ws: string, paneText: string, headless: boolean) {
    const killed: string[] = [];
    const tmux = { hasSession: () => false, capturePane: () => paneText, killSession: (name: string) => { killed.push(name); } };
    const result = withDatabase(ws, (db) => enforceSessionLifetime(db, { session, tmux, now, stalled: true, headless }));
    return { ...result, killed };
  }

  it("an interactive Session stalled at the outside-read dialog stops as a permission prompt, exactly as the existing prompt does", () => {
    const ws = fresh();
    const proceed = readFileSync(path.join(FIXTURES, "claude-permission-prompt.txt"), "utf8");
    const outside = enforce(ws, DIALOG, false);
    const existing = enforce(ws, proceed, false);
    expect(outside.stopped?.kind).toBe("blocking_signal");
    expect(outside.stopped?.reason).toMatch(/^Pane showed a permission prompt \(claude-outside-read-prompt\)/);
    expect(existing.stopped?.kind).toBe("blocking_signal");
    expect(existing.stopped?.reason).toMatch(/^Pane showed a permission prompt \(/);
    expect(outside.killed).toEqual(["arcadia-session-x"]);
    // A footer below the options pushes the title out of the lifetime's 6-line tail; the option lines still classify it.
    const footer = `${DIALOG}   Esc to cancel\n  ⏵⏵ auto mode on\n`;
    expect(decideSessionStop({ session, now, limitMs: 6 * 3_600_000, stalled: true, paneText: footer })?.reason).toMatch(/permission prompt \(claude-outside-read-prompt\)/);
  });

  it("a headless Session showing the same text is not stopped for it", () => {
    const ws = fresh();
    const headless = enforce(ws, DIALOG, true);
    expect(headless).toMatchObject({ stopped: null, failed: null, killed: [] });
  });
});
