import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcadiaError } from "../src/cli/errors.js";
import {
  BROKER_LAUNCHERS,
  brokerExecutables,
  renderGoBrokerStatusSuccess,
  runGoBrokerStatusCommand,
  stageBrokerLaunchers,
  stageGoBrokerWorkerDefaults,
  stageGoBrokerSessionScripts,
  validateExistingRelease
} from "../src/commands/goBrokerInstall.js";
import {
  configureGoBrokerAgents,
  inspectGoBrokerAgentSetup,
  planWorkspaceTrust,
  removeArcadiaGoRules,
  resolveAgentSetupPaths
} from "../src/agentSetup/goBrokerAgentSetup.js";

import { requestCandidatePreservation } from "../src/sessions/preservationTransport.js";

const canonicalRoleRegistry = readFileSync(path.resolve(import.meta.dirname, "../config/defaults/agent-roles.json"), "utf8");
const roleRegistrySha256 = createHash("sha256").update(canonicalRoleRegistry).digest("hex");
const roots: string[] = [];
const template = readFileSync(path.resolve(import.meta.dirname, "../src/agentSetup/arcadia-go.SKILL.md"), "utf8");
const agentAskTemplate = readFileSync(path.resolve(import.meta.dirname, "../src/agentSetup/arcadia-agent-ask.SKILL.md"), "utf8");

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("go broker agent setup", () => {
  it("converges a mixed existing installation without disturbing unrelated configuration", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, 'model = "gpt-test"\n\n[features]\nvoice = true\n');
    write(
      path.join(paths.codexRulesDirectory, "default.rules"),
      [
        'prefix_rule(pattern=["git", "status"], decision="allow")',
        "prefix_rule(",
        '  pattern = ["arcadia", "go", "--apply", "--agent", ["codex", "claude"]],',
        '  decision = "allow",',
        ")",
        'prefix_rule(pattern=["/old/arcadia-go-broker-codex"], decision="allow")',
        ""
      ].join("\n")
    );
    write(paths.codexSkill, "operator-authored old skill\n");
    write(path.join(paths.claudeSkill, "SKILL.md"), "separate Claude skill\n");
    write(
      paths.claudeSettings,
      `${JSON.stringify({
        permissions: {
          allow: [
            "Bash(git status)",
            "Bash(arcadia go --apply --agent claude *)",
            "Bash(mise exec -- pnpm arcadia go --apply --agent claude *)"
          ],
          additionalDirectories: ["/keep/me"]
        },
        sandbox: { enabled: false },
        statusLine: { type: "command", command: "keep-this" }
      }, null, 2)}\n`
    );

    const first = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate,
      now: new Date("2026-09-06T12:34:56.000Z")
    });

    expect(first.status.ready).toBe(true);
    expect(first.backups.length).toBeGreaterThanOrEqual(4);
    const codexConfig = readFileSync(paths.codexConfig, "utf8");
    expect(codexConfig).toContain('approval_policy = "on-request"');
    expect(codexConfig).toMatch(/^default_permissions = ":workspace"$/m);
    expect(codexConfig).not.toContain('sandbox_mode = "workspace-write"');
    expect(codexConfig).toContain("[permissions.arcadia-unattended]");
    expect(codexConfig).toContain('".env" = "deny"');
    expect(codexConfig).toContain('model = "gpt-test"');
    expect(codexConfig).toContain("[features]\nvoice = true");
    const defaultRules = readFileSync(path.join(paths.codexRulesDirectory, "default.rules"), "utf8");
    expect(defaultRules).toContain('["git", "status"]');
    expect(defaultRules).not.toContain("arcadia");
    expect(readFileSync(paths.codexManagedRules, "utf8")).toContain(fixture.executables.go.codex);
    expect(readFileSync(paths.codexSkill, "utf8")).toContain(fixture.executables.go.codex);
    expect(readFileSync(paths.codexSkill, "utf8")).toContain(fixture.executables.advance.codex);
    expect(readFileSync(paths.codexSkill, "utf8")).toContain(fixture.executables.workMonitor.codex);
    expect(readFileSync(paths.codexSkill, "utf8")).toContain(fixture.executables.brief.codex);
    expect(readFileSync(paths.codexSkill, "utf8")).toContain(`readlink ${fixture.executables.go.codex}`);
    expect(readFileSync(paths.codexAgentAskSkill, "utf8")).toContain("Do not ask the operator for permission");
    expect(lstatSync(paths.claudeSkill).isSymbolicLink()).toBe(true);
    expect(path.resolve(path.dirname(paths.claudeSkill), readlinkSync(paths.claudeSkill))).toBe(paths.codexSkillDirectory);
    expect(lstatSync(paths.claudeAgentAskSkill).isSymbolicLink()).toBe(true);
    expect(path.resolve(path.dirname(paths.claudeAgentAskSkill), readlinkSync(paths.claudeAgentAskSkill))).toBe(paths.codexAgentAskSkillDirectory);
    const claude = JSON.parse(readFileSync(paths.claudeSettings, "utf8"));
    const expectedLauncherPermissions = [
      fixture.executables.go,
      fixture.executables.enroll,
      fixture.executables.advance,
      fixture.executables.preserve,
      fixture.executables.workMonitor,
      fixture.executables.brief
    ].flatMap((providers) => [
      `Bash(${providers.codex})`,
      `Bash(${providers.claude})`,
      `Bash(${providers.opencode})`
    ]);
    expect(claude.permissions.allow).toEqual(["Bash(git status)", ...expectedLauncherPermissions]);
    expect(claude.permissions.additionalDirectories).toEqual([
      "/keep/me",
      path.join(fixture.home, ".codex", "worktrees"),
      path.join(fixture.home, ".claude", "worktrees"),
      path.join(fixture.home, ".opencode", "worktrees")
    ]);
    expect(claude.permissions.disableBypassPermissionsMode).toBe("disable");
    expect(claude.sandbox).toEqual({ enabled: true, failIfUnavailable: true });
    expect(claude.statusLine.command).toBe("keep-this");

    write(
      path.join(fixture.home, ".codex", "arcadia-unattended.config.toml"),
      [
        'approval_policy = "never"',
        'sandbox_mode = "workspace-write"',
        "",
        "[sandbox_workspace_write]",
        'writable_roots = ["/keep/codex-root"]',
        "",
        "[features]",
        "multi_agent = true",
        ""
      ].join("\n")
    );

    const withProfile = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate,
      now: new Date("2026-09-06T12:36:56.000Z")
    });
    expect(withProfile.status.ready).toBe(true);
    const unattended = readFileSync(path.join(fixture.home, ".codex", "arcadia-unattended.config.toml"), "utf8");
    expect(unattended).toContain("Retired by `arcadia go-broker install`");
    expect(readFileSync(paths.codexConfig, "utf8")).toContain(`[permissions.arcadia-unattended.workspace_roots]`);

    const second = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate,
      now: new Date("2026-09-06T12:35:56.000Z")
    });
    expect(second).toMatchObject({ changed: [], backups: [], status: { ready: true } });
  });

  it("updates an earlier managed Agent Ask install to the shared-draft template through its existing paths", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    const options = { home: fixture.home, executables: fixture.executables, skillTemplate: template, now: new Date("2026-12-15T12:00:00.000Z") };
    // An install from before the shared-draft section: the same managed marker, older text.
    const earlier = agentAskTemplate.replace(/## The Project's shared draft[\s\S]*?(?=## Boundaries)/, "");
    expect(earlier).not.toContain("arcadia loop draft");
    configureGoBrokerAgents({ ...options, agentAskSkillTemplate: earlier });
    const otherSkill = path.join(fixture.home, ".claude", "skills", "someone-else", "SKILL.md");
    write(otherSkill, "an unrelated personal skill\n");
    expect(inspectGoBrokerAgentSetup({ ...options, agentAskSkillTemplate: agentAskTemplate }).checks.managedAgentAskSkill).toBe(false);

    const updated = configureGoBrokerAgents({ ...options, agentAskSkillTemplate: agentAskTemplate });
    expect(updated.status.ready).toBe(true);
    expect(updated.status.checks).toMatchObject({ managedAgentAskSkill: true, sharedClaudeAgentAskSkill: true });
    // Codex reads ~/.codex/skills; Claude Code and OpenCode read the ~/.claude/skills link to that same folder.
    expect(readFileSync(paths.codexAgentAskSkill, "utf8")).toBe(agentAskTemplate);
    expect(readFileSync(path.join(paths.claudeAgentAskSkill, "SKILL.md"), "utf8")).toBe(agentAskTemplate);
    expect(realpathSync(paths.claudeAgentAskSkill)).toBe(realpathSync(paths.codexAgentAskSkillDirectory));
    expect(readFileSync(otherSkill, "utf8")).toBe("an unrelated personal skill\n");
  });

  it("preserves exact semantic no-op config bytes across reordered tables, quotes, comments and repeated installs", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "project");
    const options = setupOptions(fixture, [repository]);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const original = readFileSync(paths.codexConfig, "utf8");
    const tables = original.split(/(?=^\[)/m);
    const rearranged = tables.reverse().map((table) => table.split("\n").map((line) =>
      line.startsWith("extends = ") ? "extends   = ':workspace' # keep this profile comment" : line
    ).join("\n")).join("\n");
    // Keep root values before any table while changing the table order and newline style.
    const root = tables.pop()!;
    const config = `${root.replace('approval_policy = "on-request"', "approval_policy = 'on-request' # keep approval comment")}\n${tables.join("\n")}\n# keep final comment\n`
      .replace('extends = ":workspace"', "extends   = ':workspace' # keep profile comment").replace("[permissions.arcadia-unattended.network]", "  [ permissions . arcadia-unattended . network ] # keep table comment").replace(/\n/g, "\r\n");
    expect(rearranged).not.toBe(original);
    write(paths.codexConfig, config);
    for (let invocation = 0; invocation < 2; invocation += 1) {
      const result = configureGoBrokerAgents(options);
      expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
      expect(result.changed).toEqual([]);
      expect(result.backups).toEqual([]);
      expect(result.status.ready).toBe(true);
    }
  });

  it.each([
    ['enabled = false', 'enabled = true'],
    ['extends = ":workspace"', 'extends = ":danger-full-access"'],
    ['".env" = "deny"', '".env" = "allow"'],
    ['".env.*" = "deny"', ''],
    ['enabled = false', 'enabled = "false"'],
    ['enabled = false', 'enabled = false\nproxy_url = "https://unexpected.invalid"'],
    ['enabled = false', 'enabled = false\nenabled = true'],
    ['enabled = false', 'enabled = false garbage'],
    ['enabled = false', 'enabled = false\n[permissions.arcadia-unattended.extra]\nallow = true']
  ])("repairs incorrect or missing managed semantics %s without losing unrelated tables and comments", (before, after) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const required = readFileSync(paths.codexConfig, "utf8");
    const unrelated = '# keep user comment\n[features]\nvoice = true # keep inline comment\n';
    write(paths.codexConfig, `${required.replace(before, after)}\n${unrelated}`);
    const result = configureGoBrokerAgents(options);
    expect(result.changed).toEqual([paths.codexConfig]);
    expect(result.backups).toHaveLength(1);
    const updated = readFileSync(paths.codexConfig, "utf8");
    expect(updated).toContain(before);
    expect(updated).toContain(unrelated);
    expect(updated).not.toContain('proxy_url = "https://unexpected.invalid"');
    expect(result.status.ready).toBe(true);
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [] });
  });

  it.each([
    '[permissions."arcadia-unattended".network]\nenabled = false',
    '[[permissions.arcadia-unattended.network]]\nenabled = false',
    '"approval_policy" = "on-request"',
    'default_permissions = false',
    'default_permissions = ":workspace"',
    'description = """bad\nvalue"""\n[permissions.arcadia-unattended.network]\nenabled = """false"""'
  ])("refuses ambiguous managed syntax without writing config or backups: %s", (ambiguous) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = `${ambiguous}\n${readFileSync(paths.codexConfig, "utf8")}`;
    write(paths.codexConfig, config);
    expect(() => configureGoBrokerAgents(options)).toThrow(/unsupported|multiline/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
  });

  it.each([false, true])("preserves unrelated multiline strings and table names on repair=%s", (repair) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const original = readFileSync(paths.codexConfig, "utf8");
    const root = 'notes = """\n[permissions.arcadia-unattended.network]\nenabled = true\napproval_policy = "never"\n"""\n';
    const unrelated = '[my."arcadia-unattended"] # keep arcadia-unattended\ntext = """user\n\n\n[permissions.arcadia-unattended]\ntext"""\n';
    const config = `${root}${repair ? original.replace('enabled = false', 'enabled = true') : original}\n${unrelated}`;
    write(paths.codexConfig, config);
    const result = configureGoBrokerAgents(options);
    const updated = readFileSync(paths.codexConfig, "utf8");
    expect(updated).toContain(root);
    expect(updated).toContain(unrelated);
    expect(result.status.ready).toBe(true);
    if (!repair) {
      expect(updated).toBe(config);
      expect(result).toMatchObject({ changed: [], backups: [] });
    }
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [] });
  });

  it.each([
    'trust_level = "trusted"\ntrust_level = "untrusted"',
    '"trust_level" = "trusted"'
  ])("refuses ambiguous trust entries without writing config: %s", (trust) => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "project");
    const options = setupOptions(fixture, [repository]);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = readFileSync(paths.codexConfig, "utf8").replace('trust_level = "trusted"', trust);
    write(paths.codexConfig, config);
    expect(() => configureGoBrokerAgents(options)).toThrow(/duplicate|unsupported/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
  });

  it("repairs missing permission tables and incorrect trust while retaining user values", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "project");
    const options = setupOptions(fixture, [repository]);
    const paths = resolveAgentSetupPaths(fixture.home);
    const unrelated = '# keep root comment\nmodel = "gpt-test"\ncount = 3\nflags = [true, false]\n';
    const userTable = '# keep user table comment\n[features]\nvoice = true # keep inline\n';
    write(paths.codexConfig, `${unrelated}\n[projects.${JSON.stringify(repository)}]\ntrust_level = "untrusted"\n\n${userTable}`);
    const result = configureGoBrokerAgents(options);
    const updated = readFileSync(paths.codexConfig, "utf8");
    expect(result.status.ready).toBe(true);
    expect(updated).toContain(unrelated);
    expect(updated).toContain(userTable);
    expect(updated).toContain('trust_level = "trusted"');
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [] });
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(updated);
  });

  it.each([
    '[[my.items]]\nname = "keep array table"\n',
    '[features."a]b"]\nvalue = "keep quoted bracket"\n',
    '[permissions.arcadia-unattended-custom]\nextends = ":read-only"\n'
  ])("R2 preserves exact config with unrelated TOML headers: %s", (unrelated) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = `${readFileSync(paths.codexConfig, "utf8")}\n${unrelated}`;
    write(paths.codexConfig, config);
    for (let invocation = 0; invocation < 2; invocation += 1) {
      expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [], status: { ready: true } });
      expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
    }
  });

  it("R2 refuses an inline managed profile before writing any configuration", () => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = '[permissions]\narcadia-unattended = { extends = ":read-only" }\n';
    write(paths.codexConfig, config);
    const claude = readFileSync(paths.claudeSettings, "utf8");
    expect(() => configureGoBrokerAgents(options)).toThrow(/unsupported/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
    expect(readFileSync(paths.claudeSettings, "utf8")).toBe(claude);
  });

  it.each(['"""trusted"""', '"""untrusted\nretained value"""'])(
    "R2 refuses multiline trust before writing any configuration: %s", (trust) => {
      const fixture = createFixture();
      const repository = createRepository(fixture.home, "project");
      const options = setupOptions(fixture, [repository]);
      configureGoBrokerAgents(options);
      const paths = resolveAgentSetupPaths(fixture.home);
      const config = readFileSync(paths.codexConfig, "utf8").replace('trust_level = "trusted"', `trust_level = ${trust}`);
      write(paths.codexConfig, config);
      const claude = readFileSync(paths.claudeSettings, "utf8");
      expect(() => configureGoBrokerAgents(options)).toThrow(/unsupported.*trust|trust.*multiline/);
      expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
      expect(readFileSync(paths.claudeSettings, "utf8")).toBe(claude);
    }
  );

  it.each([
    '"permissions" = { "arcadia-unattended" = { extends = ":read-only" } }',
    "'permissions' = { 'arcadia-unattended' = { extends = ':read-only' } }",
    '"permissions"."arcadia-unattended".extends = ":read-only"',
    "'permissions'.'arcadia-unattended'.extends = ':read-only'",
    '"per\\u006dissions" = { "arcadia-unattended" = { extends = ":read-only" } }',
    '"\\U00000070ermissions"."arcadia-unattended".extends = ":read-only"'
  ])("R3 refuses quoted managed root assignments before writes: %s", (assignment) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    // Use the real TOML escape, rather than a JavaScript-decoded equivalent.
    const config = `${assignment.replace(/\\\\/g, "\\")}\n`;
    write(paths.codexConfig, config);
    const claude = readFileSync(paths.claudeSettings, "utf8");
    expect(() => configureGoBrokerAgents(options)).toThrow(/unsupported.*root/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
    expect(readFileSync(paths.claudeSettings, "utf8")).toBe(claude);
  });

  it("R3 preserves unrelated quoted and escaped user root keys and comments", () => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const user = '"per\\u006donal" = "keep value" # keep comment\n\'permissions.notes\' = "keep literal dotted key"\n';
    const config = `${user}${readFileSync(paths.codexConfig, "utf8")}`;
    write(paths.codexConfig, config);
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [], status: { ready: true } });
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
  });

  it.each([
    "approval_policy.user = 'never'\n",
    "default_permissions.user = ':read-only'\n",
    "[approval_policy]\nuser = 'never'\n",
    "[default_permissions]\nuser = ':read-only'\n",
    "[[permissions]]\narcadia-unattended = { extends = ':read-only' }\n",
    '[["per\\u006dissions"]]\narcadia-unattended = { extends = ":read-only" }\n'
  ])("R4 refuses structurally conflicting namespaces before writes/backups: %s", (config) => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, config);
    const claude = readFileSync(paths.claudeSettings, "utf8");
    const backups = readdirSync(path.dirname(paths.codexConfig)).filter((name) => name.includes(".arcadia-backup-"));
    expect(() => configureGoBrokerAgents(options)).toThrow(/valid TOML/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
    expect(readFileSync(paths.claudeSettings, "utf8")).toBe(claude);
    expect(readdirSync(path.dirname(paths.codexConfig)).filter((name) => name.includes(".arcadia-backup-"))).toEqual(backups);
  });

  it.each([
    "trust_level.user = 'untrusted'",
    '"trust\\u005flevel" = "untrusted"',
    '"\\U00000074rust_level" = "untrusted"',
    "'trust_level'.user = 'untrusted'",
    '[projects.REPOSITORY.trust_level]\nuser = "untrusted"'
  ])("R4 refuses conflicting trust representations before writes/backups: %s", (trust) => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "project");
    const options = setupOptions(fixture, [repository]);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = readFileSync(paths.codexConfig, "utf8").replace('trust_level = "trusted"', trust.replace("REPOSITORY", JSON.stringify(repository)));
    write(paths.codexConfig, config);
    const claude = readFileSync(paths.claudeSettings, "utf8");
    const backups = readdirSync(path.dirname(paths.codexConfig)).filter((name) => name.includes(".arcadia-backup-"));
    expect(() => configureGoBrokerAgents(options)).toThrow(/valid TOML/);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
    expect(readFileSync(paths.claudeSettings, "utf8")).toBe(claude);
    expect(readdirSync(path.dirname(paths.codexConfig)).filter((name) => name.includes(".arcadia-backup-"))).toEqual(backups);
  });

  it("R4 public inspection never reports invalid TOML ready", () => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const config = `approval_policy.user = 'never'\n${readFileSync(paths.codexConfig, "utf8")}`;
    write(paths.codexConfig, config);
    expect(inspectGoBrokerAgentSetup(options).ready).toBe(false);
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
  });

  it("R4 preserves large integers, dates and literal dotted trust keys without serializing", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "project");
    const options = setupOptions(fixture, [repository]);
    configureGoBrokerAgents(options);
    const paths = resolveAgentSetupPaths(fixture.home);
    const user = "huge = 9223372036854775807 # retain integer\ncreated = 1979-05-27T07:32:00Z\n";
    const config = `${user}${readFileSync(paths.codexConfig, "utf8").replace('trust_level = "trusted"', 'trust_level = "trusted"\n\'trust_level.user\' = "unrelated"')}`;
    write(paths.codexConfig, config);
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [], status: { ready: true } });
    expect(readFileSync(paths.codexConfig, "utf8")).toBe(config);
  });

  it.each([null, ":workspace", "personal", "arcadia-unattended"])(
    "preserves the interactive default %s while installing the separate Go profile",
    (defaultProfile) => {
      const fixture = createFixture();
      const paths = resolveAgentSetupPaths(fixture.home);
      const selection = defaultProfile === null ? "" : `default_permissions = "${defaultProfile}"\n`;
      write(paths.codexConfig, `${selection}model = "gpt-test"\n`);
      const options = {
        home: fixture.home,
        executables: fixture.executables,
        skillTemplate: template,
        agentAskSkillTemplate: agentAskTemplate
      };
      expect(configureGoBrokerAgents(options).status.ready).toBe(true);
      const config = readFileSync(paths.codexConfig, "utf8");
      if (defaultProfile === null) expect(config).toMatch(/^default_permissions = ":workspace"$/m);
      else expect(config).toContain(selection.trim());
      expect(config.match(/^default_permissions\s*=/gm)).toHaveLength(1);
      expect(config).toContain("[permissions.arcadia-unattended]");
      expect(config).toContain("[permissions.arcadia-unattended.network]\nenabled = false");
      expect(inspectGoBrokerAgentSetup(options).checks.codexNativeProfile).toBe(true);
      expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [], status: { ready: true } });
    }
  );

  it("migrates the legacy unattended layer to the native Desktop permission profile", () => {
    const fixture = createFixture();
    const profile = path.join(fixture.home, ".codex", "arcadia-unattended.config.toml");
    write(profile, 'approval_policy = "never"\nsandbox_mode = "workspace-write"\n');

    const result = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(result.status.ready).toBe(true);
    const config = readFileSync(resolveAgentSetupPaths(fixture.home).codexConfig, "utf8");
    expect(config).toContain('approval_policy = "on-request"');
    expect(config).toMatch(/^default_permissions = ":workspace"$/m);
    expect(config).toContain("[permissions.arcadia-unattended]");
    expect(readFileSync(profile, "utf8")).toContain("Retired by `arcadia go-broker install`");
  });

  it("treats sandbox_mode as legacy only at the top level, never inside another table or comment (Issue #1095)", () => {
    const fixture = createFixture();
    const options = setupOptions(fixture, []);
    const paths = resolveAgentSetupPaths(fixture.home);
    const scoped = [
      "# sandbox_mode = \"workspace-write\" is retired",
      'model = "gpt-test"',
      "",
      "[profiles.review]",
      'sandbox_mode = "read-only"',
      "",
      "[profiles.build]",
      'model = "other" # sandbox_mode = "danger-full-access"',
      ""
    ].join("\n");
    write(paths.codexConfig, scoped);

    const result = configureGoBrokerAgents(options);
    expect(result.status.checks.noLegacyCodexSandbox).toBe(true);
    expect(result.status.ready).toBe(true);
    // The table-scoped value is the operator's own and is never stripped.
    expect(readFileSync(paths.codexConfig, "utf8")).toMatch(/\[profiles\.review\]\nsandbox_mode = "read-only"/);
    expect(inspectGoBrokerAgentSetup(options).checks.noLegacyCodexSandbox).toBe(true);

    // A top-level key is still legacy.
    write(paths.codexConfig, `sandbox_mode = "workspace-write"\n${scoped}`);
    expect(inspectGoBrokerAgentSetup(options).checks.noLegacyCodexSandbox).toBe(false);
  });

  it.each([
    ['sandbox_mode = "workspace-write"', ":workspace"],
    ['sandbox_mode = "read-only"', ":read-only"],
    ['sandbox_mode = "danger-full-access"', ":danger-full-access"],
    ["sandbox_mode = 'read-only'", ":read-only"],
    ['sandbox_mode = "unrecognized"', ":workspace"]
  ])("maps the removed %s to default_permissions %s so Codex still loads", (legacy, expected) => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, `model = "gpt-test"\n${legacy}\n\n[sandbox_workspace_write]\nnetwork_access = false\n`);
    const options = {
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    };

    expect(configureGoBrokerAgents(options).status.ready).toBe(true);
    const config = readFileSync(paths.codexConfig, "utf8");
    expect(config).not.toMatch(/^\s*sandbox_mode\s*=/m);
    expect(config).not.toContain("[sandbox_workspace_write]");
    expect(config).toContain(`default_permissions = "${expected}"`);
    expect(config.match(/^default_permissions\s*=/gm)).toHaveLength(1);
    expect(config.indexOf("default_permissions")).toBeLessThan(config.indexOf("["));
    expect(configureGoBrokerAgents(options)).toMatchObject({ changed: [], backups: [], status: { ready: true } });
  });

  it("never overwrites an existing default_permissions when stripping sandbox_mode", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, 'default_permissions = "personal"\nsandbox_mode = "danger-full-access"\n');

    expect(configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    }).status.ready).toBe(true);
    const config = readFileSync(paths.codexConfig, "utf8");
    expect(config).toContain('default_permissions = "personal"');
    expect(config.match(/^default_permissions\s*=/gm)).toHaveLength(1);
    expect(config).not.toMatch(/^\s*sandbox_mode\s*=/m);
  });

  it("is not ready when [permissions.*] profiles exist without a top-level default_permissions", () => {
    const fixture = createFixture();
    const options = {
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    };
    configureGoBrokerAgents(options);
    const config = resolveAgentSetupPaths(fixture.home).codexConfig;
    expect(inspectGoBrokerAgentSetup(options).checks.codexDefaultPermissions).toBe(true);
    write(config, readFileSync(config, "utf8").replace(/^default_permissions\s*=.*\n/m, ""));

    const status = inspectGoBrokerAgentSetup(options);

    expect(status.ready).toBe(false);
    expect(status.checks.codexDefaultPermissions).toBe(false);
    expect(status.issues).toContain("codexDefaultPermissions");
    expect(configureGoBrokerAgents(options).status.ready).toBe(true);
    expect(readFileSync(config, "utf8")).toMatch(/^default_permissions = ":workspace"$/m);
  });

  it("reports the named profile when its required roots are missing", () => {
    const fixture = createFixture();
    const profile = path.join(fixture.home, ".codex", "arcadia-unattended.config.toml");
    write(profile, 'approval_policy = "never"\nsandbox_mode = "workspace-write"\n');
    configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });
    const config = resolveAgentSetupPaths(fixture.home).codexConfig;
    write(config, readFileSync(config, "utf8").replace(/^.*\.codex\/worktrees.*\n/m, "").replace(/^.*\.claude\/worktrees.*\n/m, ""));

    const status = inspectGoBrokerAgentSetup({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(status.ready).toBe(false);
    expect(status.issues).toContain("codexNativeProfile");
  });

  it("does not mistake unrelated CLI profile layers for the native Desktop permission profile", () => {
    const fixture = createFixture();
    const profile = path.join(fixture.home, ".codex", "codex_build.config.toml");
    write(profile, "");

    const status = inspectGoBrokerAgentSetup({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(status.issues).not.toEqual(expect.arrayContaining(["codexProfile:codex_build.approval_policy"]));
  });

  it("creates the required native unattended profile in the shared Codex configuration", () => {
    const fixture = createFixture();

    const result = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(result.status.ready).toBe(true);
    expect(readFileSync(resolveAgentSetupPaths(fixture.home).codexConfig, "utf8")).toContain("[permissions.arcadia-unattended]");
    expect(result.changed).toContain(resolveAgentSetupPaths(fixture.home).codexConfig);
  });

  it("preserves roots from a multiline profile array while adding both required roots", () => {
    const fixture = createFixture();
    const profile = path.join(fixture.home, ".codex", "codex_build.config.toml");
    write(profile, [
      'approval_policy = "on-request"',
      'sandbox_mode = "workspace-write"',
      "",
      "[sandbox_workspace_write]",
      "writable_roots = [",
      '  "/keep/codex-root",',
      "]",
      "",
      "[features]",
      "multi_agent = true",
      ""
    ].join("\n"));

    const result = configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(result.status.ready).toBe(true);
    const configured = readFileSync(profile, "utf8");
    expect(configured).toContain('writable_roots = [');
    expect(configured).toContain("[features]\nmulti_agent = true");
    expect(readFileSync(resolveAgentSetupPaths(fixture.home).codexConfig, "utf8")).toContain(`[permissions.arcadia-unattended.workspace_roots]`);
  });

  it("accepts multiline and literal-string roots in status", () => {
    const fixture = createFixture();
    const profile = path.join(fixture.home, ".codex", "codex_build.config.toml");
    write(profile, 'approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n');
    configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });
    const paths = resolveAgentSetupPaths(fixture.home);
    const configured = readFileSync(profile, "utf8");
    write(profile, configured.replace(
      /writable_roots = \[[^\]]*\]/,
      [
        "writable_roots = [",
        "  '/keep/codex-root',",
        `  '${path.join(fixture.home, ".codex", "worktrees")}',`,
        `  '${path.join(fixture.home, ".claude", "worktrees")}'`,
        "]"
      ].join("\n")
    ));

    const status = inspectGoBrokerAgentSetup({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(status.ready).toBe(true);
    expect(status.paths.codexConfig).toBe(paths.codexConfig);
  });

  it("retires duplicate legacy sandbox tables before changing other setup", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    write(
      paths.codexConfig,
      [
        "[sandbox_workspace_write]",
        'writable_roots = ["/one"]',
        "",
        "[sandbox_workspace_write]",
        'writable_roots = ["/two"]',
        ""
      ].join("\n")
    );

    expect(() => configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    })).not.toThrow();
    expect(readFileSync(paths.codexConfig, "utf8")).not.toContain("[sandbox_workspace_write]");
  });

  it("validates every user-owned format before writing anything", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, 'model = "keep"\n');
    write(paths.claudeSettings, "{ invalid json\n");

    expect(() => configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    })).toThrow(ArcadiaError);

    expect(readFileSync(paths.codexConfig, "utf8")).toBe('model = "keep"\n');
    expect(readFileSync(paths.claudeSettings, "utf8")).toBe("{ invalid json\n");
    expect(existsSync(paths.codexManagedRules)).toBe(false);
  });

  it("removes only Arcadia go and broker prefix rules", () => {
    const input = [
      '# prefix_rule(pattern=["arcadia", "go"], decision="allow")',
      'prefix_rule(pattern=["git", "status"], decision="allow")',
      "prefix_rule(",
      '  pattern = ["mise", "exec", "--", "pnpm", "arcadia", "go", "--apply"],',
      '  decision = "allow",',
      '  justification = "parentheses (inside a string) stay balanced",',
      ")",
      ""
    ].join("\n");

    const output = removeArcadiaGoRules(input);

    expect(output).toContain('# prefix_rule(pattern=["arcadia", "go"], decision="allow")');
    expect(output).toContain('prefix_rule(pattern=["git", "status"], decision="allow")');
    expect(output).not.toContain('"mise", "exec"');
  });

  it("allows the fixed go request launcher alongside prepared-worktree brokers", () => {
    const fixture = createFixture();

    configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    const rules = readFileSync(resolveAgentSetupPaths(fixture.home).codexManagedRules, "utf8");
    const claude = JSON.parse(readFileSync(resolveAgentSetupPaths(fixture.home).claudeSettings, "utf8")) as {
      permissions: { allow: string[] };
    };
    expect(rules).toContain(fixture.executables.go.codex);
    expect(claude.permissions.allow).toContain(`Bash(${fixture.executables.go.claude})`);
    expect(rules).toContain(fixture.executables.preserve.codex);
    expect(rules).toContain(fixture.executables.advance.codex);
    expect(rules).toContain(fixture.executables.workMonitor.codex);
    expect(rules).toContain(fixture.executables.brief.codex);
    // opencode's launcher set is granted through the same rule and allowlist.
    expect(rules).toContain(fixture.executables.go.opencode);
    expect(rules).toContain(fixture.executables.workMonitor.opencode);
    expect(rules).toContain(fixture.executables.brief.opencode);
    expect(claude.permissions.allow).toContain(`Bash(${fixture.executables.go.opencode})`);
    expect(claude.permissions.allow).toContain(`Bash(${fixture.executables.brief.claude})`);
  });

  it("reports a stale broad Claude go-controller permission as unsafe", () => {
    const fixture = createFixture();
    configureGoBrokerAgents({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });
    const settingsPath = resolveAgentSetupPaths(fixture.home).claudeSettings;
    const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as { permissions: { allow: string[] } };
    settings.permissions.allow.push("Bash(arcadia go --apply --agent claude *)");
    write(settingsPath, `${JSON.stringify(settings)}\n`);

    const status = inspectGoBrokerAgentSetup({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });
    expect(status.issues).toContain("noLegacyClaudePermissions");
  });

  it("reports every missing new-device component without mutating it", () => {
    const fixture = createFixture(false);
    const status = inspectGoBrokerAgentSetup({
      home: fixture.home,
      executables: fixture.executables,
      skillTemplate: template,
      agentAskSkillTemplate: agentAskTemplate
    });

    expect(status.ready).toBe(false);
    expect(status.issues).toEqual(expect.arrayContaining([
      "brokerExecutables",
      "codexGuardrails",
      "codexRule",
      "managedSkill",
      "sharedClaudeSkill",
      "claudePermission",
      "claudeSandbox",
      "claudeBypassDisabled",
      "claudeWorktreeDirectories",
      "claudeWorkspaceTrust"
    ]));
  });

  it.each(["session-capability-probe.mjs", "record-session-exit.mjs"])(
    "refuses readiness when the installed release lacks %s", (name) => {
      const fixture = createInstalledFixture();
      const release = path.join(fixture.home, ".local/share/arcadia/test-revision");
      rmSync(path.join(release, "dist/scripts", name));
      expect(() => runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") }))
        .toThrow("Protected broker setup is not ready");
    }
  );

  it("reports worker downtime separately from a correct install and refuses actual requests", async () => {
    const fixture = createInstalledFixture();
    vi.stubEnv("ARCADIA_WORKSPACE", fixture.home);
    const result = runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") });
    expect(result.data).toMatchObject({
      ready: true,
      brokerIssues: [],
      agentSetup: { ready: true, checks: { preservationLauncher: true } },
      preservationTransport: { ready: false, detail: expect.stringContaining("start the updated host worker") },
      briefSupervisor: { ready: true }
    });
    expect(renderGoBrokerStatusSuccess(result)).toEqual(expect.arrayContaining([
      "Protected broker setup: READY",
      expect.stringContaining("Preservation transport: NOT READY"),
      expect.stringMatching(/^Brief supervisor: READY — /)
    ]));
    await expect(requestCandidatePreservation(fixture.home)).rejects.toThrow("Protected preservation request path is unavailable");
    expect(existsSync(path.join(fixture.home, ".arcadia-preserve-request"))).toBe(false);
  });

  it("reports an installed brief launcher that cannot self-spawn as NOT READY", () => {
    const fixture = createInstalledFixture("stale");
    vi.stubEnv("ARCADIA_WORKSPACE", fixture.home);
    expect(() => runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") }))
      .toThrow(expect.objectContaining({
        message: "Protected broker setup is not ready.",
        details: expect.objectContaining({
          ready: false,
          brokerIssues: expect.arrayContaining([
            "brief codex launcher failed its supervisor self-test: exit 0 without a structured receipt"
          ]),
          briefSupervisor: { ready: false, detail: expect.stringContaining("reinstall the reviewed broker") }
        })
      }));
  });

  it.each(["missing", "malformed"])("refuses READY with a %s registry even when launchers answer", (kind) => {
    const fixture = createInstalledFixture();
    vi.stubEnv("ARCADIA_WORKSPACE", fixture.home);
    const registry = path.join(fixture.home, ".local/share/arcadia/test-revision/dist/config/defaults/agent-roles.json");
    if (kind === "missing") rmSync(registry);
    else writeFileSync(registry, "{}");
    expect(() => runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") }))
      .toThrow(expect.objectContaining({
        message: "Protected broker setup is not ready.",
        details: expect.objectContaining({
          ready: false,
          brokerIssues: expect.arrayContaining(["The protected broker role registry is missing or malformed."])
        })
      }));
  });

  it("still refuses a missing preserve launcher on an otherwise correct install", () => {
    const fixture = createInstalledFixture();
    vi.stubEnv("ARCADIA_WORKSPACE", fixture.home);
    rmSync(fixture.executables.preserve.codex);
    expect(() => runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") }))
      .toThrow(expect.objectContaining({
        message: "Protected broker setup is not ready.",
        details: expect.objectContaining({ ready: false, checks: expect.objectContaining({ preservationLauncher: false }) })
      }));
  });

  it("makes an incomplete status check fail automation", () => {
    const fixture = createFixture(false);
    expect(() => runGoBrokerStatusCommand({
      home: fixture.home,
      repository: path.resolve(import.meta.dirname, "..")
    })).toThrow("Protected broker setup is not ready");
  });
});

describe("go broker release staging covers every protected launcher", () => {
  const agents = ["codex", "claude", "opencode"];

  it("stages a launcher for every BrokerExecutables operation and every agent", () => {
    const fixture = createFixture(false);
    expect(BROKER_LAUNCHERS.map(({ key }) => key).sort()).toEqual(Object.keys(fixture.executables).sort());
    expect(Object.keys(brokerExecutables(path.join(fixture.home, "bin"))).sort()).toEqual(Object.keys(fixture.executables).sort());
    const release = path.join(fixture.home, "release");
    mkdirSync(release, { recursive: true });
    const staged = stageBrokerLaunchers(release, "/release/dist/scripts/arcadia-go-broker.js");
    const expected = BROKER_LAUNCHERS.flatMap(({ launcherBase }) => agents.map((agent) => `${launcherBase}-${agent}`));
    expect(staged.map((file) => path.basename(file)).sort()).toEqual([...expected].sort());
    for (const { operation, launcherBase } of BROKER_LAUNCHERS) {
      for (const agent of agents) {
        expect(readFileSync(path.join(release, `${launcherBase}-${agent}`), "utf8")).toContain(` ${agent} ${operation} "$@"`);
      }
    }
    expect(existsSync(path.join(release, "arcadia-enroll-broker-claude"))).toBe(true);
  });

  it("is READY when every bin link resolves into a release staged by the installer's own launcher writer", () => {
    const fixture = createFixture(false);
    vi.stubEnv("ARCADIA_WORKSPACE", fixture.home);
    const release = path.join(fixture.home, ".local", "share", "arcadia", "staged-revision");
    const brokerEntrypoint = path.join(release, "dist", "scripts", "arcadia-go-broker.js");
    write(brokerEntrypoint, "// fixture runtime\n");
    write(path.join(release, "dist", "config", "defaults", "agent-roles.json"), canonicalRoleRegistry);
    write(path.join(release, "dist", "database", "schema.sql"), "-- fixture schema\n");
    write(path.join(release, "scripts", "bridge-worktree-deps.mjs"), "// fixture bridge\n");
    stageGoBrokerSessionScripts(path.resolve(import.meta.dirname, ".."), release);
    write(path.join(release, "broker-manifest.json"), JSON.stringify({ schema: "arcadia-go-broker-install-v1", roleRegistrySha256: roleRegistrySha256, revision: "staged-revision", brokerEntrypoint }));
    stageBrokerLaunchers(release, brokerEntrypoint);
    for (const agent of agents) {
      // Only the brief self-test needs a runnable entrypoint; every other staged launcher is used as written.
      const brief = path.join(release, `arcadia-brief-broker-${agent}`);
      chmodSync(brief, 0o755);
      writeFileSync(brief, briefLauncher(repositoryBrokerEntrypoint, agent));
    }
    for (const { key, launcherBase } of BROKER_LAUNCHERS) {
      for (const agent of agents) {
        const executable = fixture.executables[key][agent as "codex"];
        mkdirSync(path.dirname(executable), { recursive: true });
        symlinkSync(path.join(release, `${launcherBase}-${agent}`), executable);
      }
    }
    configureGoBrokerAgents({ ...fixture, skillTemplate: template, agentAskSkillTemplate: agentAskTemplate });
    const result = runGoBrokerStatusCommand({ home: fixture.home, repository: path.resolve(import.meta.dirname, "..") });
    expect(result.data).toMatchObject({ ready: true, brokerIssues: [] });
  });

  it("refuses to reuse an existing release that lacks only the enroll launchers", () => {
    const fixture = createFixture(false);
    const release = path.join(fixture.home, "releases", "rev-1");
    mkdirSync(path.join(release, "node_modules"), { recursive: true });
    write(path.join(release, "dist", "config", "defaults", "agent-roles.json"), canonicalRoleRegistry);
    write(path.join(release, "dist", "database", "schema.sql"), "-- schema\n");
    write(path.join(release, "scripts", "bridge-worktree-deps.mjs"), "// bridge\n");
    write(path.join(release, "broker-manifest.json"), JSON.stringify({ schema: "arcadia-go-broker-install-v1", roleRegistrySha256: roleRegistrySha256, revision: "rev-1" }));
    stageBrokerLaunchers(release, "/unused/arcadia-go-broker.js");
    // Keep this an otherwise-complete release; the negative case removes only enroll launchers.
    stageGoBrokerWorkerDefaults(path.resolve(import.meta.dirname, ".."), release);
    stageGoBrokerSessionScripts(path.resolve(import.meta.dirname, ".."), release);
    for (const entry of ["cli.js", "commands/worker.js", "production/workerClaudeUsageDiagnostic.js",
      "codingAgents/providerUsage.js", "codingAgents/availability.js", "commands/workerHeartbeatBeacon.js",
      "sessions/preservationRequestWorker.js", "sessions/preservationRequestPayload.js", "sessions/preservationValidationClient.js"]) {
      write(path.join(release, "dist/src", entry), "// fixed compiled fixture entry\n");
    }
    expect(() => validateExistingRelease(release, "rev-1")).not.toThrow();
    for (const agent of agents) rmSync(path.join(release, `arcadia-enroll-broker-${agent}`), { force: true });
    expect(() => validateExistingRelease(release, "rev-1")).toThrow("existing protected broker release is incomplete");
  });
});

describe("go broker workspace trust", () => {
  it("trusts each configured Project repository at its root", () => {
    const fixture = createFixture();
    const alpha = createRepository(fixture.home, "Dev/alpha");
    const beta = createRepository(fixture.home, "Dev/beta");
    const paths = resolveAgentSetupPaths(fixture.home);

    const result = configureGoBrokerAgents(setupOptions(fixture, [alpha, beta]));

    const config = readFileSync(paths.codexConfig, "utf8");
    for (const repository of [alpha, beta]) {
      expect(config).toContain(`[projects.${JSON.stringify(repository)}]\ntrust_level = "trusted"\n`);
    }
    expect(result.status.checks.codexWorkspaceTrust).toBe(true);
    expect(result.status.workspaceTrust).toEqual({ required: [alpha, beta].sort(), missing: [], refused: [] });
  });

  it("trusts Claude Code's shared global worktree root and preserves the rest of its state", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    const root = path.join(path.resolve(fixture.home), ".claude", "worktrees");
    write(paths.claudeState, `${JSON.stringify({
      userID: "keep-me",
      projects: { "/other/project": { hasTrustDialogAccepted: false, allowedTools: ["keep"] } }
    }, null, 2)}\n`);

    expect(inspectGoBrokerAgentSetup(setupOptions(fixture, [])).issues).toContain("claudeWorkspaceTrust");
    const result = configureGoBrokerAgents(setupOptions(fixture, []));

    const state = JSON.parse(readFileSync(paths.claudeState, "utf8"));
    expect(state.projects[root]).toEqual({ hasTrustDialogAccepted: true });
    expect(state.projects["/other/project"]).toEqual({ hasTrustDialogAccepted: false, allowedTools: ["keep"] });
    expect(state.userID).toBe("keep-me");
    expect(result.backups.some((backup) => backup.startsWith(`${paths.claudeState}.arcadia-backup-`))).toBe(true);
    expect(result.status.checks.claudeWorkspaceTrust).toBe(true);

    const again = configureGoBrokerAgents(setupOptions(fixture, []));
    expect(again.changed).not.toContain(paths.claudeState);
  });

  it("creates Claude Code's state file when it does not exist and refuses to overwrite an unparsable one", () => {
    const fixture = createFixture();
    const paths = resolveAgentSetupPaths(fixture.home);
    configureGoBrokerAgents(setupOptions(fixture, []));
    const root = path.join(path.resolve(fixture.home), ".claude", "worktrees");
    expect(JSON.parse(readFileSync(paths.claudeState, "utf8")).projects[root].hasTrustDialogAccepted).toBe(true);

    const broken = createFixture();
    const brokenPaths = resolveAgentSetupPaths(broken.home);
    write(brokenPaths.claudeState, "{not json");
    expect(() => configureGoBrokerAgents(setupOptions(broken, []))).toThrow("Claude Code state is not valid JSON");
    expect(readFileSync(brokenPaths.claudeState, "utf8")).toBe("{not json");
  });

  it("refuses the home directory, a shared worktree root, and a parent directory", () => {
    const fixture = createFixture();
    const project = createRepository(fixture.home, "Dev/MR/project");
    const parent = path.dirname(project);
    const sharedRoot = path.join(realHome(fixture), ".codex", "worktrees");
    mkdirSync(path.join(sharedRoot, ".git"), { recursive: true });
    mkdirSync(path.join(realHome(fixture), ".git"), { recursive: true });
    mkdirSync(path.join(parent, ".git"), { recursive: true });

    const plan = planWorkspaceTrust([realHome(fixture), sharedRoot, parent, project], fixture.home);

    expect(plan.trusted).toEqual([project]);
    expect(plan.refused).toEqual(expect.arrayContaining([
      { repository: realHome(fixture), reason: expect.stringContaining("home directory") },
      { repository: sharedRoot, reason: expect.stringContaining("shared agent worktree root") },
      { repository: parent, reason: expect.stringContaining("parent directory") }
    ]));

    configureGoBrokerAgents(setupOptions(fixture, [realHome(fixture), sharedRoot, parent, project]));
    const config = readFileSync(resolveAgentSetupPaths(fixture.home).codexConfig, "utf8");
    expect(config).toContain(`[projects.${JSON.stringify(project)}]`);
    for (const refused of [realHome(fixture), sharedRoot, parent]) {
      expect(config).not.toContain(`[projects.${JSON.stringify(refused)}]`);
    }
  });

  it("refuses a shared-root child named like a traversal and a path Git does not own", () => {
    const fixture = createFixture();
    const dotted = path.join(realHome(fixture), ".codex", "worktrees", "..session");
    mkdirSync(dotted, { recursive: true });
    execFileSync("git", ["init", "-q", dotted]);
    const fakeRepository = path.join(realHome(fixture), "Dev", "fake");
    mkdirSync(path.join(fakeRepository, ".git"), { recursive: true });

    const plan = planWorkspaceTrust([dotted, fakeRepository], fixture.home);

    expect(plan.trusted).toEqual([]);
    expect(plan.refused).toEqual(expect.arrayContaining([
      { repository: dotted, reason: expect.stringContaining("shared agent worktree root") },
      { repository: fakeRepository, reason: "is not a Git repository root" }
    ]));
  });

  it("recognizes an existing table written with spaced TOML key syntax", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "Dev/spaced");
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, `[ projects . ${JSON.stringify(repository)} ]\ntrust_level = "trusted"\n`);

    configureGoBrokerAgents(setupOptions(fixture, [repository]));

    const config = readFileSync(paths.codexConfig, "utf8");
    expect(config).not.toContain(`[projects.${JSON.stringify(repository)}]`);
    expect(config).toContain(`[ projects . ${JSON.stringify(repository)} ]\ntrust_level = "trusted"`);
  });

  it("reports the exact missing repository and makes status not ready", () => {
    const fixture = createFixture();
    const trusted = createRepository(fixture.home, "Dev/trusted");
    const untrusted = createRepository(fixture.home, "Dev/untrusted");
    configureGoBrokerAgents(setupOptions(fixture, [trusted]));

    const status = inspectGoBrokerAgentSetup(setupOptions(fixture, [trusted, untrusted]));

    expect(status.ready).toBe(false);
    expect(status.checks.codexWorkspaceTrust).toBe(false);
    expect(status.workspaceTrust.missing).toEqual([untrusted]);
    expect(status.issues).toContain(`codexWorkspaceTrust missing: ${untrusted}`);
  });

  it("is idempotent and preserves unrelated entries byte-for-byte", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "Dev/project");
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, [
      'model = "gpt-test"',
      "",
      "[features]",
      "voice = true",
      "",
      "[projects.\"/somewhere/else\"]",
      'trust_level = "untrusted"',
      "",
      "[mcp_servers.example]",
      'command = "example"   # keep this comment',
      ""
    ].join("\n"));

    configureGoBrokerAgents(setupOptions(fixture, [repository]));
    const first = readFileSync(paths.codexConfig, "utf8");
    const second = configureGoBrokerAgents(setupOptions(fixture, [repository]));

    expect(readFileSync(paths.codexConfig, "utf8")).toBe(first);
    expect(second.changed).not.toContain(paths.codexConfig);
    expect(first.split(`[projects.${JSON.stringify(repository)}]`)).toHaveLength(2);
    expect(first).toContain('[projects."/somewhere/else"]\ntrust_level = "untrusted"\n');
    expect(first).toContain('command = "example"   # keep this comment');
  });

  it("neither duplicates nor downgrades an existing trusted entry", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "Dev/project");
    const paths = resolveAgentSetupPaths(fixture.home);
    write(paths.codexConfig, `[projects.${JSON.stringify(repository)}]\ntrust_level = "trusted"\n`);

    configureGoBrokerAgents(setupOptions(fixture, [repository]));
    configureGoBrokerAgents(setupOptions(fixture, [repository]));

    const config = readFileSync(paths.codexConfig, "utf8");
    expect(config.split(`[projects.${JSON.stringify(repository)}]`)).toHaveLength(2);
    expect(config).toContain(`[projects.${JSON.stringify(repository)}]\ntrust_level = "trusted"`);
  });

  it("trusts a repository it has never seen so its prepared worktree resolves to a trusted root", () => {
    const fixture = createFixture();
    const repository = createRepository(fixture.home, "Dev/never-seen");
    execFileSync("git", ["-C", repository, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "init"]);
    const worktree = path.join(realHome(fixture), ".codex", "worktrees", "never-seen-1", "never-seen");
    execFileSync("git", ["-C", repository, "worktree", "add", "-q", "-b", "codex/never-seen-1", worktree]);
    const paths = resolveAgentSetupPaths(fixture.home);
    expect(existsSync(paths.codexConfig)).toBe(false);

    configureGoBrokerAgents(setupOptions(fixture, [repository]));

    // Codex resolves a linked worktree to its main checkout before looking up trust.
    const commonDir = execFileSync("git", ["-C", worktree, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8"
    }).trim();
    const trustRoot = path.dirname(commonDir);
    const config = readFileSync(paths.codexConfig, "utf8");
    expect(trustRoot).toBe(repository);
    expect(config).toContain(`[projects.${JSON.stringify(trustRoot)}]\ntrust_level = "trusted"`);
    expect(config).not.toContain(`[projects.${JSON.stringify(worktree)}]`);
    expect(config).toMatch(/^approval_policy = "on-request"$/m);
    expect(inspectGoBrokerAgentSetup(setupOptions(fixture, [repository])).ready).toBe(true);
  });
});

function setupOptions(fixture: { home: string; executables: ReturnType<typeof createFixture>["executables"] }, projectRepositories: string[]) {
  return {
    home: fixture.home,
    executables: fixture.executables,
    skillTemplate: template,
    agentAskSkillTemplate: agentAskTemplate,
    projectRepositories
  };
}

function realHome(fixture: { home: string }): string {
  return realpathSync(fixture.home);
}

function createRepository(home: string, relative: string): string {
  const repository = path.join(realpathSync(home), relative);
  mkdirSync(repository, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  return repository;
}

function createFixture(withExecutables = true) {
  const home = mkdtempSync(path.join(tmpdir(), "arcadia-agent-setup-"));
  roots.push(home);
  const mockAgentExecutables = (launcherBase: string) => ({
    codex: path.join(home, ".local", "bin", `${launcherBase}-codex`),
    claude: path.join(home, ".local", "bin", `${launcherBase}-claude`),
    opencode: path.join(home, ".local", "bin", `${launcherBase}-opencode`)
  });
  const executables = {
    preserve: mockAgentExecutables("arcadia-preserve-broker"),
    go: mockAgentExecutables("arcadia-go-broker"),
    enroll: mockAgentExecutables("arcadia-enroll-broker"),
    advance: mockAgentExecutables("arcadia-advance-broker"),
    workMonitor: mockAgentExecutables("arcadia-work-monitor-broker"),
    brief: mockAgentExecutables("arcadia-brief-broker")
  };
  if (withExecutables) {
    for (const providers of Object.values(executables)) {
      for (const executable of Object.values(providers)) write(executable, "broker\n");
    }
  }
  return { home, executables };
}

function write(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * An installed release whose brief launchers run a real entrypoint, so status's
 * self-test executes them: the repository's own broker (`working`), or the
 * fixture's placeholder file a stale release would still carry (`stale`).
 */
function createInstalledFixture(brief: "working" | "stale" = "working") {
  const fixture = createFixture(false);
  const release = path.join(fixture.home, ".local", "share", "arcadia", "test-revision");
  const brokerEntrypoint = path.join(release, "dist", "scripts", "arcadia-go-broker.js");
  write(brokerEntrypoint, "// fixture runtime\n");
  write(path.join(release, "dist", "config", "defaults", "agent-roles.json"), canonicalRoleRegistry);
  write(path.join(release, "dist", "database", "schema.sql"), "-- fixture schema\n");
  write(path.join(release, "scripts", "bridge-worktree-deps.mjs"), "// fixture bridge\n");
  stageGoBrokerSessionScripts(path.resolve(import.meta.dirname, ".."), release);
  write(path.join(release, "broker-manifest.json"), JSON.stringify({
    schema: "arcadia-go-broker-install-v1", roleRegistrySha256: roleRegistrySha256, revision: "test-revision", brokerEntrypoint
  }));
  for (const providers of Object.values(fixture.executables)) {
    for (const [agent, executable] of Object.entries(providers)) {
      const target = path.join(release, path.basename(executable));
      write(target, path.basename(executable).startsWith("arcadia-brief-broker-")
        ? briefLauncher(brief === "working" ? repositoryBrokerEntrypoint : brokerEntrypoint, agent)
        : "#!/bin/sh\n");
      chmodSync(target, 0o755);
      mkdirSync(path.dirname(executable), { recursive: true });
      symlinkSync(target, executable);
    }
  }
  configureGoBrokerAgents({
    ...fixture, skillTemplate: template, agentAskSkillTemplate: agentAskTemplate
  });
  return fixture;
}

const repositoryBrokerEntrypoint = path.resolve(import.meta.dirname, "../scripts/arcadia-go-broker.ts");
const tsxLoader = pathToFileURL(path.resolve(import.meta.dirname, "../node_modules/tsx/dist/loader.mjs")).href;

/** The installed launcher's shape; TypeScript sources need the tsx loader. */
function briefLauncher(entrypoint: string, agent: string): string {
  const loader = entrypoint.endsWith(".ts") ? ` --import '${tsxLoader}'` : "";
  return `#!/bin/sh\nexec '${process.execPath}'${loader} '${entrypoint}' ${agent} brief "$@"\n`;
}
