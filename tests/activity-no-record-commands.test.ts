import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProgram } from "../src/cli.js";
import { withDatabase } from "../src/db/connection.js";
import { runQaEffectivenessCommand } from "../src/commands/qa.js";
import { COMMAND_CLASSIFICATION, listActionCommands, recordsActivity } from "../src/workspace/experimentGuard.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";
import { getWorkspacePaths } from "../src/workspace/paths.js";

// Every SQLite open in this process, before the constructor runs, so a failed
// open is counted too. The CLI, the recorder and the leak check all open
// databases through better-sqlite3.
const tracking = vi.hoisted(() => ({
  opened: [] as Array<{ file: string; readonly: boolean }>,
  recorded: [] as string[]
}));

vi.mock("better-sqlite3", async (importOriginal) => {
  const actual = (await importOriginal<{ default: new (file: string, options?: { readonly?: boolean }) => object }>()).default;
  class TrackedDatabase extends actual {
    constructor(file: string, options?: { readonly?: boolean }) {
      tracking.opened.push({ file: String(file), readonly: Boolean(options?.readonly) });
      super(file, options);
    }
  }
  return { default: TrackedDatabase };
});

vi.mock("../src/activity/recorder.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/activity/recorder.js")>();
  return {
    ...actual,
    recordCliActivity: (input: Parameters<typeof actual.recordCliActivity>[0]) => {
      tracking.recorded.push(input.command);
      actual.recordCliActivity(input);
    }
  };
});

const roots: string[] = [];
let root: string;
let live: string;
let liveDatabase: string;
let repo: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "arcadia-no-record-")));
  roots.push(root);
  const home = path.join(root, "home");
  mkdirSync(home, { recursive: true });
  // A live-like workspace that the user config names as the default, and an
  // uninlined environment: no ARCADIA_WORKSPACE, no --workspace. This is
  // exactly how the Decision 0082 near-miss reached `martianrover`.
  live = path.join(root, "live");
  initWorkspace(live);
  liveDatabase = getWorkspacePaths(live).databaseFile;
  const userConfig = path.join(root, "user-config.json");
  writeFileSync(userConfig, JSON.stringify({ defaultWorkspace: live }));
  vi.stubEnv("ARCADIA_CONFIG_PATH", userConfig);
  vi.stubEnv("HOME", home);
  vi.stubEnv("ARCADIA_CLAUDE_USAGE_PATH", path.join(root, "no-claude-usage.json"));
  vi.stubEnv("ARCADIA_WORKSPACE", "");
  vi.stubEnv("CODEX_SANDBOX", "");
  repo = path.join(root, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture"], { cwd: repo });
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A structurally valid record at <root>/docs/design/<slug>/record.yaml, so the success path runs. */
function validDesignRecord(): string {
  const project = path.join(root, "design-project");
  const directory = path.join(project, "docs", "design", "demo");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(project, "PROJECT.md"), "# Demo\n");
  const record = path.join(directory, "record.yaml");
  writeFileSync(record, [
    "schema: arcadia-design-record-v1", "design: demo", "project: demo", "authors: [Claudia Atlas]",
    "frame:", "  status: proposed", "  outcome: One sentence.", "  milestone: One sentence.", "  experience_target: The moment it is judged."
  ].join("\n") + "\n");
  return record;
}

/** A minimal Project with one active Plan and one ready Action, so `start-run readiness` runs its success path. */
function readinessRepository(): string {
  const directory = path.join(root, "readiness-repo");
  mkdirSync(path.join(directory, "docs", "plans"), { recursive: true });
  writeFileSync(path.join(directory, "PROJECT.md"), [
    "---", "arcadia: v1", "type: project", "slug: arcadia", "name: Arcadia", "status: active",
    "goal: Prove readiness records no activity.", "milestone: First milestone", "active_plan: plan-a",
    "updated: 2026-11-12", "---", ""
  ].join("\n"));
  writeFileSync(path.join(directory, "docs", "plans", "plan-a.md"), [
    "---", "arcadia: v1", "type: plan", "slug: plan-a", "project: arcadia", "status: active",
    "milestone: First milestone", "token_impact: medium", "token_budget: One bounded pass.",
    "recommended_model: gpt-5.6-terra", "updated: 2026-11-12", "actions:",
    "  - id: alpha", "    title: Work alpha", "    status: open", "    responsibility: agent", "    effort: short",
    "    clarification: clarified", "    next_action: Do alpha.", "    confidence: high", "    source: conversation",
    "    acceptance_criteria:", "      - The change is covered by a test.", "    depends_on: []", "---", ""
  ].join("\n"));
  return directory;
}

/**
 * One or more invocations of every command the CLI records no activity for.
 * A command that becomes exempt fails "covers every no-record command" until
 * it is listed here, and then has to prove it opens nothing.
 */
function invocations(): Record<string, string[][]> {
  return {
    "spend check": [["spend", "check", "--provider", "opencode", "--model", "opencode-go/fixture", "--json"]],
    "ask show": [["ask", "show", "missing-receipt"], ["ask", "show", "missing-receipt", "--workspace", path.join(root, "missing-workspace")]],
    "ask-trail": [["ask-trail", "missing-receipt"]],
    "provider-usage": [["provider-usage", "--json"], ["provider-usage", "--claude-source", "invalid", "--json"], ["provider-usage", "--opencode-session", "ses_explicit", "--opencode-export", "unused.json", "--json"]],
    "audit host-preview": [["audit", "host-preview", "--root", path.join(root, "missing-site"), "--seconds", "1"]],
    "start-run readiness": [["start-run", "readiness", "--project", "arcadia", "--repository", readinessRepository(), "--json"]],
    "production liveness-check": [["production", "liveness-check"]],
    "production idle-front": [["production", "idle-front"]],
    "production overnight-report": [["production", "overnight-report"], ["production", "overnight-report", "--night", "2026-11-24"]],
    "coordinator budget": [["coordinator", "budget"], ["coordinator", "budget", "--session", "not a session id"]],
    init: [
      ["init", path.join(root, "fresh")],
      ["init", path.join(root, "workspaces", "exp-test-20261005"), "--profile", "experiment"],
      ["init", path.join(root, "bad-profile"), "--profile", "no-such-profile"]
    ],
    // The valid record is the success path: it must pass without opening or writing a database.
    "design check": [
      ["design", "check", path.join(root, "missing-record.yaml")],
      ["design", "check", path.join(root, "missing-record.yaml"), "--workspace", path.join(root, "missing-workspace")],
      ["design", "check", validDesignRecord()],
      ["design", "check", validDesignRecord(), "--matrix", "--workspace", live],
      ["design", "check", validDesignRecord(), "--ready"]
    ],
    "way lookup": [
      ["way", "lookup", "How do I stop everything immediately?"],
      ["way", "find", "merge without me", "--budget", "200", "--limit", "1"],
      ["way", "consult", "xylophone repair schedule"],
      ["way", "lookup", "   "],
      ["way", "lookup", "merge", "--budget", "-5"]
    ],
    "config get defaultWorkspace": [["config", "get", "defaultWorkspace"]],
    "workspace resolve": [["workspace", "resolve"]],
    "workspace leak-check": [["workspace", "leak-check", "--live-repo", repo]],
    "workspace guard": [["workspace", "guard", "services.restart"], ["workspace", "guard", "no.such-operation"]],
    "host-yield status": [["host-yield", "status"]],
    "host-yield pause": [["host-yield", "pause"], ["host-yield", "pause", "--reason", "r", "--ttl", "9h"]],
    "host-yield renew": [["host-yield", "renew"]],
    "host-yield resume": [["host-yield", "resume"]],
    "identity resolve": [["identity", "resolve", "--agent", "claude", "--tier", "heavy"], ["identity", "resolve", "--agent", "nobody"]],
    roles: [["roles"], ["roles", "--workspace", path.join(root, "missing-config")]],
    "roles show": [["roles", "show", "researcher"], ["roles", "show", "nobody"]],
    "role brief": [["role", "brief", "--role", "researcher", "--agent", "codex", "--tier", "light"], ["role", "brief", "--role", "researcher", "--agent", "codex", "--tier", "light", "--action", "missing#missing", "--repo", repo]],
    "identity roster": [["identity", "roster"]],
    "session title": [["session", "title", "--relation", "helper", "--kind", "build", "--state", "working", "--workstream", "Production", "--detail", "implementer"], ["session", "title", "--kind", "nope"]],
    "agent-ask contract": [["agent-ask", "contract"]],
    "agent-ask vision": [["agent-ask", "vision"], ["agent-ask", "vision", "--workspace", path.join(root, "missing-workspace")]],
    "loop week-of-use": [["loop", "week-of-use", "--state", path.join(live, "loop"), "--proof-passed", "2020-01-01T00:00:00Z"]],
    "production runtime-check": [["production", "runtime-check", "--repository", repo]],
    "pr code-review": [["pr", "code-review", "0", "--repo", repo]],
    "tidy list": [["tidy", "--repo", repo, "list"]],
    "tidy undo": [["tidy", "--repo", repo, "undo", "no-such-run"]],
    "tidy purge": [["tidy", "--repo", repo, "purge"]],
    triggers: [["triggers", "--repo", repo]],
    docket: [["docket", "--repo", repo]],
    plans: [["plans", "--repo", repo]],
    "plan close-out": [["plan", "close-out", "no-such-plan", "--repo", repo], ["plan", "close-out", "../x", "--repo", repo]],
    "operator-task list": [["operator-task", "list", "--repo", repo]],
    "operator-task show": [["operator-task", "show", "no-such-task", "--repo", repo]],
    "operator-task raise": [["operator-task", "raise", "Approve the fixture", "--because", "Only the operator can", "--repo", repo]],
    "operator-task evidence": [["operator-task", "evidence", "no-such-task", "--note", "looks done", "--repo", repo]],
    "operator-task close": [["operator-task", "close", "no-such-task", "--operator", "--repo", repo]],
    "operator-task decline": [["operator-task", "decline", "no-such-task", "--because", "not needed", "--operator", "--repo", repo]],
    "ask report": [["ask", "report"], ["ask", "report", "--since", "1h"], ["ask", "report", "--since", "not-a-time"]],
    "work reservations": [["work", "reservations"], ["work", "reservations", "--workspace", live]],
    "work merge-check": [["work", "merge-check"], ["work", "merge-check", "--workspace", live]],
    todo: [["todo"], ["todo", "--stale"], ["todo", "--all", "--project", "no-such-project"]],
    journey: [["journey", "demo/some-action"], ["journey", "demo/some-action", "--json"], ["journey", "demo/current"], ["journey", "demo/plan:current"]],
    "go-context": [["go-context"], ["go-context", "--project", "no-such-project"], ["go-context", "--workspace", path.join(root, "missing-workspace")]],
    timeline: [["timeline"], ["timeline", "--since", "1h", "--ndjson"], ["timeline", "--as-of", "1h"], ["timeline", "--tool", "nobody"]]
  };
}

async function runCli(args: string[]): Promise<void> {
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    await buildProgram().parseAsync(["node", "arcadia", ...args, "--json"]);
  } catch {
    // Refusals and usage errors are part of the coverage: a failed command
    // used to record its error into the default workspace.
  } finally {
    out.mockRestore();
    err.mockRestore();
    process.exitCode = undefined;
  }
}

function liveActivityRows(): number {
  return withDatabase(live, (db) => (db.prepare("SELECT COUNT(*) AS count FROM activity_events").get() as { count: number }).count);
}

/** Runs one invocation and returns what it opened of the live database and what it recorded. */
async function observe(args: string[]): Promise<{ liveOpens: Array<{ readonly: boolean }>; recorded: string[] }> {
  tracking.opened.length = 0;
  tracking.recorded.length = 0;
  await runCli(args);
  const liveOpens = tracking.opened.filter((open) => path.resolve(open.file) === liveDatabase);
  return { liveOpens, recorded: [...tracking.recorded] };
}

describe("commands that read no workspace state record no activity", () => {
  it("opens qa effectiveness through the read-only database path", () => {
    tracking.opened.length = 0;
    const result = runQaEffectivenessCommand({ workspace: live });
    const liveOpens = tracking.opened.filter((open) => path.resolve(open.file) === liveDatabase);
    expect(result.data.report.groups).toEqual([]);
    expect(liveOpens.length).toBeGreaterThan(0);
    expect(liveOpens.every((open) => open.readonly)).toBe(true);
  });

  it("draws the no-record set from the classification table the CLI uses, and covers every no-record command", () => {
    const commands = listActionCommands(buildProgram());
    const noRecord = commands.filter((key) => !recordsActivity(key)).sort();
    expect(noRecord).toEqual(commands.filter((key) => COMMAND_CLASSIFICATION[key]?.kind === "exempt").sort());
    expect(noRecord).toEqual(expect.arrayContaining([
      "init", "config get defaultWorkspace", "identity resolve", "identity roster",
      "workspace resolve", "workspace guard", "workspace leak-check", "audit host-preview", "timeline"
    ]));
    expect(Object.keys(invocations()).sort(), "Add an invocation to this test for each newly exempt command").toEqual(noRecord);
    for (const key of commands.filter((command) => COMMAND_CLASSIFICATION[command]?.kind !== "exempt")) {
      expect(recordsActivity(key), key).toBe(true);
    }
  });

  it("records an ordinary command into the default workspace, so the harness can see a leak", async () => {
    const { recorded } = await observe(["status"]);
    expect(recorded).toEqual(["status"]);
    expect(liveActivityRows()).toBe(1);
  });

  it("renders roles show JSON even when the parent command consumes the flag", async () => {
    tracking.opened.length = 0; tracking.recorded.length = 0;
    let output = "";
    const out = vi.spyOn(process.stdout, "write").mockImplementation((value) => { output += String(value); return true; });
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await buildProgram().parseAsync(["node", "arcadia", "roles", "show", "researcher", "--json"]);
      expect(JSON.parse(output)).toMatchObject({ ok: true, data: { roles: [{ id: "researcher", may_delegate: false }] } });
      expect(tracking.opened).toEqual([]); expect(tracking.recorded).toEqual([]);
    } finally { out.mockRestore(); err.mockRestore(); }
  });

  it("validates native role requester/depth through CLI without workspace writes", async () => {
    const base = ["role", "brief", "--role", "researcher", "--agent", "codex", "--tier", "light", "--json"];
    async function invoke(flags: string[]) {
      tracking.opened.length = 0; tracking.recorded.length = 0;
      const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      process.exitCode = undefined;
      try {
        await buildProgram().parseAsync(["node", "arcadia", ...base, ...flags]);
        return process.exitCode;
      } finally {
        out.mockRestore(); err.mockRestore(); process.exitCode = undefined;
      }
    }
    expect(await invoke(["--requested-by", "lead", "--depth", "0"])).toBeUndefined();
    for (const flags of [["--requested-by", "lead"], ["--depth", "0"], ...["", " ", "oops", "0.5", "1", "-1"].map((depth) => ["--requested-by", "lead", "--depth", depth])]) {
      expect(await invoke(flags), JSON.stringify(flags)).toBe(2);
      expect(tracking.opened).toEqual([]);
      expect(tracking.recorded).toEqual([]);
    }
    expect(liveActivityRows()).toBe(0);
  });

  it("runs each no-record command uninlined without recording, or opening the default workspace's database", async () => {
    for (const [key, runs] of Object.entries(invocations())) {
      for (const args of runs) {
        const { liveOpens, recorded } = await observe(args);
        expect(recorded, args.join(" ")).toEqual([]);
        if ((["ask show", "ask-trail", "agent-ask vision"].includes(key) && !args.includes("--workspace")) || key === "workspace leak-check" || (key === "timeline" && !args.includes("nobody")) || key === "todo" || key === "journey" || (key === "go-context" && !args.includes("--workspace")) || key === "work reservations" || key === "work merge-check" || (key === "ask report" && !args.includes("not-a-time")) || key === "production liveness-check" || key === "production idle-front" || key === "production overnight-report") {
          // The leak check's, the timeline's, the journey's, the Ask report's and the to-do view's purpose is to
          // observe the live database, which they do only read-only; none opens
          // it to record itself.
          expect(liveOpens.length, args.join(" ")).toBeGreaterThan(0);
          expect(liveOpens.every((open) => open.readonly), args.join(" ")).toBe(true);
        } else {
          expect(liveOpens, args.join(" ")).toEqual([]);
        }
      }
    }
    expect(liveActivityRows()).toBe(0);
  });
});
