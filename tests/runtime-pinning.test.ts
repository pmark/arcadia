import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildWorkerPlist } from "../src/commands/worker.js";
import { buildIngressServicePlist } from "../src/commands/ingressService.js";
import { runIngressRecoverCommand } from "../src/commands/ingress.js";
import {
  auditArcadiaLaunchAgents,
  canonicalWorkspaceIdentity,
  duplicateWorkerWarning,
  evaluateLaunchAgent,
  flagDuplicateWorkspaces,
  launchAgentOwner,
  launchAgentRemedy
} from "../src/runtime/launchAgents.js";
import { miseLeadingPath, miseNodeArgv } from "../src/runtime/mise.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const temporaries: string[] = [];

afterEach(() => {
  for (const directory of temporaries.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function temporary(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  temporaries.push(directory);
  return directory;
}

describe("generated launch agents run under the pinned runtime", () => {
  // Both of these shipped a plist that ran a bare node/tsx path. The ingress
  // agent then died on every run for weeks with a better-sqlite3 ABI mismatch,
  // silently, because nothing rechecks a plist once it is written.
  it("routes the worker agent through mise rather than the installing shell's Node", () => {
    const plist = buildWorkerPlist({
      workspacePath: "/tmp/ws",
      repositoryRoot: "/repo",
      miseBin: "/opt/homebrew/bin/mise",
      logPath: "/tmp/ws/worker.log",
      home: "/Users/example"
    });

    const argv = miseNodeArgv("/opt/homebrew/bin/mise", "/repo");
    for (const argument of argv) {
      expect(plist).toContain(`<string>${argument}</string>`);
    }
    expect(plist).toContain(miseLeadingPath("/opt/homebrew/bin/mise", "/Users/example"));
    expect(plist).not.toContain("node_modules/.bin/tsx");
    expect(plist).not.toContain(process.execPath);
  });

  it("restarts the worker only on a crash, so a benign already-running exit does not loop", () => {
    // A bare `KeepAlive` <true/> restarts the job on a clean exit too. The
    // benign "a worker already holds this workspace" path then respawns forever
    // and writes each refusal into the project's own worker.log (issue #303).
    const plist = buildWorkerPlist({
      workspacePath: "/tmp/ws",
      repositoryRoot: "/repo",
      miseBin: "/opt/homebrew/bin/mise",
      logPath: "/tmp/ws/worker.log",
      home: "/Users/example"
    });

    // Assert the whole element, not just that the two tokens appear somewhere:
    // a plist with `SuccessfulExit` misfiled under another key, or with a bare
    // <true/> before it, must not pass while claiming crash-only restart.
    const keepAlive = plist.match(/<key>KeepAlive<\/key>\s*(<dict>[\s\S]*?<\/dict>|<true\/>|<false\/>)/);
    expect(keepAlive?.[1]?.replace(/\s+/g, " ").trim()).toBe(
      "<dict> <key>SuccessfulExit</key> <false/> </dict>"
    );
  });

  it("gives the worker agent ProcessType Interactive exactly once so launchd does not throttle it (#3274)", () => {
    const plist = buildWorkerPlist({
      workspacePath: "/tmp/ws",
      repositoryRoot: "/repo",
      miseBin: "/opt/homebrew/bin/mise",
      logPath: "/tmp/ws/worker.log",
      home: "/Users/example"
    });

    expect(plist.match(/<key>ProcessType<\/key>/g)).toHaveLength(1);
    expect(plist).toMatch(/<key>ProcessType<\/key>\s*<string>Interactive<\/string>/);
    // Neighbouring keys stay as they were.
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key>\s*<false\/>\s*<\/dict>\s*<key>ProcessType<\/key>\s*<string>Interactive<\/string>\s*<key>StandardOutPath<\/key>/);
    expect(plist).toContain("<key>EnvironmentVariables</key>");
    for (const key of ["Nice", "LowPriorityIO"]) expect(plist).not.toContain(`<key>${key}</key>`);
  });

  it("still generates a well-formed property list for the worker agent", () => {
    const plist = buildWorkerPlist({
      workspacePath: "/tmp/ws",
      repositoryRoot: "/repo",
      miseBin: "/opt/homebrew/bin/mise",
      logPath: "/tmp/ws/worker.log",
      home: "/Users/example"
    });
    expect(plist.startsWith("<?xml")).toBe(true);
    expect(plist.trimEnd().endsWith("</plist>")).toBe(true);
    if (process.platform !== "darwin") return;
    const directory = temporary("arcadia-worker-plist-lint-");
    const file = path.join(directory, "worker.plist");
    writeFileSync(file, plist);
    expect(execFileSync("plutil", ["-lint", file], { encoding: "utf8" })).toContain("OK");
  });

  it("routes the ingress agent through mise", () => {
    const plist = buildIngressServicePlist({
      label: "com.arcadia.ingress.Test",
      plistPath: "/tmp/a.plist",
      logPath: "/tmp/a.log",
      errorLogPath: "/tmp/a.err.log",
      healthStatePath: "/tmp/a.json",
      workspacePath: "/tmp/ws",
      ingressRoot: "/tmp/root",
      source: "Test",
      intervalSeconds: 60,
      stableSeconds: 30,
      runSafe: false,
      cliPath: "/repo/src/cli.ts",
      tsxBin: "/repo/node_modules/tsx/dist/cli.mjs",
      miseBin: "/opt/homebrew/bin/mise",
      repositoryRoot: "/repo"
    });

    expect(plist).toContain("<string>/opt/homebrew/bin/mise</string>");
    expect(plist).toContain("<string>exec</string>");
  });

  // These exercise the rules directly rather than through the filesystem.
  // Reading a plist needs `plutil`, which exists only on macOS -- and CI runs on
  // Linux, so routing every case through a real file would leave the rules
  // untested on every run that actually gates merges.
  const verdictOf = (argv: string[], pathValue: string | null) =>
    evaluateLaunchAgent("com.arcadia.example", "/tmp/example.plist", { argv, pathValue });

  it("accepts an agent whose argv[0] is mise", () => {
    const audit = verdictOf(["/opt/homebrew/bin/mise", "-C", "/repo", "exec", "--", "node"], "/opt/homebrew/bin:/usr/bin");
    expect(audit.verdict).toBe("pinned");
  });

  it("rejects an agent that runs a Node path directly", () => {
    const audit = verdictOf(["/Users/x/.nvm/versions/node/v22.23.1/bin/node", "/repo/src/cli.ts"], "/Users/x/.nvm/versions/node/v22.23.1/bin");
    expect(audit.verdict).toBe("unpinned");
    expect(audit.detail).toContain("instead of through mise");
  });

  it("rejects the tsx bin shim, which re-execs whatever node its shebang finds", () => {
    const audit = verdictOf(["/repo/node_modules/.bin/tsx", "/repo/src/cli.ts"], "/opt/homebrew/Cellar/node/25.6.1/bin");
    expect(audit.verdict).toBe("unpinned");
  });

  it("flags an agent that calls mise but leads PATH with another runtime", () => {
    // mise exec -- node still resolves `node` through PATH.
    const audit = verdictOf(["/opt/homebrew/bin/mise", "exec", "--", "node"], "/opt/homebrew/Cellar/node/25.6.1/bin:/opt/homebrew/bin");
    expect(audit.verdict).toBe("unpinned");
    expect(audit.detail).toContain("shadows the runtime mise would select");
  });

  it("treats an unparseable or empty plist as unreadable rather than pinned", () => {
    expect(evaluateLaunchAgent("com.arcadia.x", "/tmp/x.plist", null).verdict).toBe("unreadable");
    expect(verdictOf([], "/usr/bin").verdict).toBe("unreadable");
  });

  it.runIf(process.platform === "darwin")("audits real plists on disk, and ignores non-Arcadia agents", () => {
    const home = temporary("arcadia-agents-");
    const agents = path.join(home, "Library", "LaunchAgents");
    mkdirSync(agents, { recursive: true });

    const plist = (label: string, program: string, pathValue: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${program}</string><string>/repo/src/cli.ts</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${pathValue}</string></dict>
</dict>
</plist>`;

    writeFileSync(path.join(agents, "com.arcadia.good.plist"),
      plist("com.arcadia.good", "/opt/homebrew/bin/mise", "/opt/homebrew/bin:/usr/bin"), "utf8");
    writeFileSync(path.join(agents, "com.arcadia.bad.plist"),
      plist("com.arcadia.bad", "/Users/x/.nvm/versions/node/v22.23.1/bin/node", "/Users/x/.nvm/versions/node/v22.23.1/bin"), "utf8");
    writeFileSync(path.join(agents, "com.example.other.plist"),
      plist("com.example.other", "/usr/bin/true", "/usr/bin"), "utf8");

    const result = auditArcadiaLaunchAgents(home);

    expect(result.agents.map((agent) => agent.label)).toEqual(["com.arcadia.bad", "com.arcadia.good"]);
    expect(result.counts).toMatchObject({ pinned: 1, unpinned: 1 });
  });

  it("names a remedy that actually replaces the agent, not one that duplicates it", () => {
    // launchd keys on label. Telling the operator to run `arcadia worker
    // install` against com.arcadia.local.<uid>.worker would leave two workers
    // running, so an agent no installer owns must not be given that advice.
    expect(launchAgentOwner("com.arcadia.ingress.iCloudIdeas")).toBe("ingress-service");
    expect(launchAgentRemedy("com.arcadia.ingress.iCloudIdeas")).toBe("arcadia ingress service install");

    expect(launchAgentOwner("com.arcadia.worker")).toBe("worker");
    expect(launchAgentRemedy("com.arcadia.worker")).toBe("arcadia worker install");

    expect(launchAgentOwner("com.arcadia.local.742852621.worker")).toBe("unmanaged");
    expect(launchAgentRemedy("com.arcadia.local.742852621.worker")).not.toContain("arcadia worker install");
    expect(launchAgentRemedy("com.arcadia.local.742852621.worker")).toContain("second agent");
  });

  // Issue #303: two agents targeting one workspace is what made the crash loop
  // possible, and nothing detected it before starting.
  const workerInvocation = (workspace: string) => ({
    argv: ["/opt/homebrew/bin/mise", "-C", "/repo", "exec", "--", "node", "tsx", "cli", "worker", "start", "--workspace", workspace],
    pathValue: "/opt/homebrew/bin:/usr/bin"
  });
  const ingressInvocation = (workspace: string) => ({
    argv: ["/opt/homebrew/bin/mise", "-C", "/repo", "exec", "--", "node", "tsx", "cli", "ingress", "service", "run", "--workspace", workspace],
    pathValue: "/opt/homebrew/bin:/usr/bin"
  });

  it("flags two installed worker agents that resolve to the same workspace", () => {
    const canonical = evaluateLaunchAgent(
      "com.arcadia.worker", "/agents/com.arcadia.worker.plist", workerInvocation("/ws/martianrover")
    );
    const local = evaluateLaunchAgent(
      "com.arcadia.local.742852621.worker", "/agents/com.arcadia.local.742852621.worker.plist", workerInvocation("/ws/martianrover")
    );

    const flagged = flagDuplicateWorkspaces([canonical, local]);
    const byLabel = Object.fromEntries(flagged.map((agent) => [agent.label, agent]));

    expect(byLabel["com.arcadia.worker"]?.duplicateLabels).toEqual(["com.arcadia.local.742852621.worker"]);
    expect(byLabel["com.arcadia.local.742852621.worker"]?.duplicateLabels).toEqual(["com.arcadia.worker"]);
    for (const agent of flagged) {
      // The remedy must remove an agent by label; a reinstall cannot replace a
      // differently-labelled agent and would leave a third one running.
      expect(agent.remedy).toContain("launchctl bootout");
      expect(agent.remedy).not.toContain("arcadia worker install");
      // A cleanly-exited duplicate is not failover, and the remedy says how to
      // bring it back deliberately once the surviving worker is gone.
      expect(agent.remedy).toContain("launchctl kickstart");
      expect(agent.remedy).toContain("not failover");
    }
  });

  it("does not flag a worker and an ingress service that share a workspace", () => {
    const agents = [
      evaluateLaunchAgent("com.arcadia.worker", "/agents/com.arcadia.worker.plist", workerInvocation("/ws/martianrover")),
      evaluateLaunchAgent("com.arcadia.ingress.iCloudIdeas", "/agents/com.arcadia.ingress.iCloudIdeas.plist", ingressInvocation("/ws/martianrover"))
    ];

    expect(flagDuplicateWorkspaces(agents).every((agent) => agent.duplicateLabels.length === 0)).toBe(true);
  });

  it("leaves a lone worker, and a worker on a different workspace, unflagged", () => {
    const agents = [
      evaluateLaunchAgent("com.arcadia.worker", "/agents/com.arcadia.worker.plist", workerInvocation("/ws/one")),
      evaluateLaunchAgent("com.arcadia.local.9.worker", "/agents/com.arcadia.local.9.worker.plist", workerInvocation("/ws/two"))
    ];

    expect(flagDuplicateWorkspaces(agents).every((agent) => agent.duplicateLabels.length === 0)).toBe(true);
  });

  it("warns install when another worker agent already serves the workspace", () => {
    const agents = flagDuplicateWorkspaces([
      evaluateLaunchAgent("com.arcadia.worker", "/agents/com.arcadia.worker.plist", workerInvocation("/ws/martianrover")),
      evaluateLaunchAgent("com.arcadia.local.742852621.worker", "/agents/com.arcadia.local.742852621.worker.plist", workerInvocation("/ws/martianrover"))
    ]);

    const warning = duplicateWorkerWarning(agents, "/ws/martianrover");
    expect(warning).toContain("com.arcadia.worker");
    expect(warning).toContain("com.arcadia.local.742852621.worker");
    expect(warning).toContain("launchctl bootout");
    expect(warning).toContain("launchctl kickstart");
    expect(duplicateWorkerWarning(agents, "/ws/somewhere-else")).toBeNull();
  });

  // The workspace's pidfile lives at its real path, and workspace resolution
  // only calls path.resolve, which preserves symlink aliases. Two agents
  // installed through different aliases of one workspace still fight over one
  // pidfile, so raw-string grouping would miss exactly the duplicate that matters.
  it("collapses symlink aliases of one workspace before deciding a duplicate", () => {
    const root = temporary("arcadia-ws-alias-");
    const real = path.join(root, "real-workspace");
    const alias = path.join(root, "alias-workspace");
    mkdirSync(real, { recursive: true });
    symlinkSync(real, alias);

    const agents = flagDuplicateWorkspaces([
      evaluateLaunchAgent("com.arcadia.worker", "/agents/a.plist", workerInvocation(real)),
      evaluateLaunchAgent("com.arcadia.local.9.worker", "/agents/b.plist", workerInvocation(alias))
    ]);

    expect(agents.every((agent) => agent.duplicateLabels.length === 1)).toBe(true);
    // The install warning is asked about whichever alias the installer used.
    expect(duplicateWorkerWarning(agents, real)).not.toBeNull();
    expect(duplicateWorkerWarning(agents, alias)).not.toBeNull();
  });

  it("falls back to a resolved path when the workspace does not exist, without throwing", () => {
    expect(canonicalWorkspaceIdentity("/no/such/workspace/")).toBe(path.resolve("/no/such/workspace/"));
  });

  it.runIf(process.platform === "darwin")("reports duplicate workspaces through the on-disk audit", () => {
    const home = temporary("arcadia-agents-dup-");
    const agents = path.join(home, "Library", "LaunchAgents");
    mkdirSync(agents, { recursive: true });

    const workerPlist = (label: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>/opt/homebrew/bin/mise</string><string>-C</string><string>/repo</string><string>exec</string><string>--</string><string>node</string><string>/repo/src/cli.ts</string><string>worker</string><string>start</string><string>--workspace</string><string>/ws/martianrover</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string></dict>
</dict>
</plist>`;

    writeFileSync(path.join(agents, "com.arcadia.worker.plist"), workerPlist("com.arcadia.worker"), "utf8");
    writeFileSync(path.join(agents, "com.arcadia.local.742852621.worker.plist"),
      workerPlist("com.arcadia.local.742852621.worker"), "utf8");

    const result = auditArcadiaLaunchAgents(home);

    expect(result.counts.duplicate).toBe(2);
    expect(result.agents.every((agent) => agent.duplicateLabels.length === 1)).toBe(true);
  });
});

describe("ingress recover", () => {
  function stagedWorkspace(): { workspace: string; root: string; processing: string; inbox: string } {
    const workspace = temporary("arcadia-recover-ws-");
    initWorkspace(workspace);
    const root = temporary("arcadia-recover-root-");
    const processing = path.join(root, "iCloudIdeas", "Processing");
    const inbox = path.join(root, "iCloudIdeas", "In");
    mkdirSync(processing, { recursive: true });
    mkdirSync(inbox, { recursive: true });
    return { workspace, root, processing, inbox };
  }

  it("previews without moving anything, then requeues on --apply", () => {
    const { workspace, root, processing, inbox } = stagedWorkspace();
    writeFileSync(path.join(processing, "stranded.txt"), "a note", "utf8");

    const preview = runIngressRecoverCommand({ workspace, ingressRoot: root });
    expect(preview.data.files[0]).toMatchObject({ name: "stranded.txt", action: "would_requeue" });
    expect(readdirSync(inbox)).toEqual([]);

    const applied = runIngressRecoverCommand({ workspace, ingressRoot: root, apply: true });
    expect(applied.data.files[0]).toMatchObject({ name: "stranded.txt", action: "requeued" });
    expect(readdirSync(inbox)).toEqual(["stranded.txt"]);
    expect(readdirSync(processing)).toEqual([]);
  });

  it("leaves workflow output directories alone", () => {
    const { workspace, root, processing } = stagedWorkspace();
    mkdirSync(path.join(processing, "rehearsal-out"), { recursive: true });

    const result = runIngressRecoverCommand({ workspace, ingressRoot: root, apply: true });
    expect(result.data.files[0]).toMatchObject({ name: "rehearsal-out", action: "skipped" });
    expect(readdirSync(processing)).toEqual(["rehearsal-out"]);
  });

  it("refuses a file a live pass still holds, and clears a dead holder's claim", () => {
    const { workspace, root, processing, inbox } = stagedWorkspace();
    writeFileSync(path.join(processing, "live.txt"), "held", "utf8");
    writeFileSync(path.join(processing, "dead.txt"), "abandoned", "utf8");
    writeFileSync(path.join(inbox, ".processing-live.txt.lock"), JSON.stringify({ pid: process.pid }), "utf8");
    // PID 1 exists but is not ours; use an unallocated high PID for the dead case.
    writeFileSync(path.join(inbox, ".processing-dead.txt.lock"), JSON.stringify({ pid: 2 ** 22 }), "utf8");

    const result = runIngressRecoverCommand({ workspace, ingressRoot: root, apply: true });
    const byName = Object.fromEntries(result.data.files.map((file) => [file.name, file]));

    expect(byName["live.txt"]).toMatchObject({ action: "skipped" });
    expect(byName["live.txt"]?.reason).toContain(String(process.pid));
    expect(byName["dead.txt"]).toMatchObject({ action: "requeued" });
    expect(readdirSync(inbox).sort()).toEqual([".processing-live.txt.lock", "dead.txt"]);
  });
});
