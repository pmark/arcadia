import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCodingAgentCommand,
  codingAgentExecutionError,
  finalMessageFromExecution,
  isUninvokedFinalMessage,
  packetBoundConfigurationArgs
} from "../src/codingAgents/adapters.js";
import type { ProviderAdapterRegistry } from "../src/codingAgents/providerAdapters.js";
import type { CodingAgentProfile } from "../src/intent/registries.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("coding-agent CLI adapters", () => {
  it("adds Codex-specific workspace and final-message arguments only for Codex", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final.md");
    const codex = buildCodingAgentCommand(profile({ provider: "codex-cli", command: "codex" }), root, finalPath);
    const claude = buildCodingAgentCommand(profile({ provider: "claude-code-cli", command: "claude" }), root, finalPath);

    expect(codex.args).toEqual(expect.arrayContaining(["--cd", root, "--output-last-message", finalPath, "-"]));
    expect(claude.args).toEqual(["--print", "--output-format", "json"]);
    expect(claude.displayCommand).toBe("claude --print --output-format json");
  });

  it("re-derives packet-bound model and effort arguments and verifies them against the prepared command (Issue #1909)", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final with space.md");
    const adapters = {
      version: 1,
      mappingId: "map",
      providers: [],
      bindings: [{
        id: "codex-terra",
        modelArgs: ["--model", "gpt-5.6-terra"],
        effortArgs: { e2_standard: ["--config", "model_reasoning_effort=\"medium\""] }
      }]
    } as unknown as ProviderAdapterRegistry;
    const bound = ["--model", "gpt-5.6-terra", "--config", "model_reasoning_effort=\"medium\""];
    const selection = { bindingId: "codex-terra", effort: "e2_standard" };
    const codexProfile = profile({ provider: "codex-cli", command: "codex", args: ["exec", "--json"] });
    const prepared = buildCodingAgentCommand(codexProfile, root, finalPath, bound).displayCommand;

    expect(packetBoundConfigurationArgs({ selection, adapters, preparedCommand: prepared })).toEqual(bound);
    // The profile may drift after preparation; the bound arguments are still found.
    expect(packetBoundConfigurationArgs({ selection, adapters, preparedCommand: `other-binary ${bound.map((arg) => JSON.stringify(arg)).join(" ")}` })).toEqual(bound);
    // No recorded binding binds nothing.
    expect(packetBoundConfigurationArgs({ selection: null, adapters, preparedCommand: "codex exec" })).toEqual([]);
  });

  it("refuses a packet binding that is missing from the registry or absent from the prepared command (Issue #1909)", () => {
    const adapters = {
      version: 1,
      mappingId: "map",
      providers: [],
      bindings: [{ id: "claude-sonnet", modelArgs: ["--model", "sonnet"], effortArgs: { e2_standard: ["--effort", "medium"] } }]
    } as unknown as ProviderAdapterRegistry;
    const selection = { bindingId: "claude-sonnet", effort: "e2_standard" };
    expect(packetBoundConfigurationArgs({ selection, adapters, preparedCommand: "claude --print --model sonnet --effort medium" })).toEqual(["--model", "sonnet", "--effort", "medium"]);
    expect(packetBoundConfigurationArgs({ selection, adapters, preparedCommand: "claude --print --model opus --effort medium" })).toBeNull();
    expect(packetBoundConfigurationArgs({ selection, adapters, preparedCommand: "claude --print" })).toBeNull();
    // A recorded effort the registry no longer maps must not silently run on the model alone.
    expect(packetBoundConfigurationArgs({ selection: { bindingId: "claude-sonnet", effort: "e4_rigorous" }, adapters, preparedCommand: "claude --print --model sonnet" })).toBeNull();
    expect(packetBoundConfigurationArgs({ selection: { bindingId: "gone", effort: "e2_standard" }, adapters, preparedCommand: "claude --print" })).toBeNull();
    expect(packetBoundConfigurationArgs({ selection, adapters: null, preparedCommand: "claude --print" })).toBeNull();
  });

  it("applies provider-adapter model and effort arguments to the exact invocation", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final.md");
    const command = buildCodingAgentCommand(
      profile({ provider: "codex-cli", command: "codex" }),
      root,
      finalPath,
      ["--model", "configured-model", "--config", "model_reasoning_effort=\"high\""]
    );

    expect(command.args).toEqual(expect.arrayContaining([
      "--model",
      "configured-model",
      "--config",
      "model_reasoning_effort=\"high\""
    ]));
  });

  it("recognizes only explicit Claude result errors, not prose refusals", () => {
    const claude = profile({ provider: "claude-code-cli", command: "claude" });
    expect(codingAgentExecutionError(claude, JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Permission denied" }))).toContain("Permission denied");
    expect(codingAgentExecutionError(claude, JSON.stringify({ type: "result", subtype: "error_max_turns", errors: ["Turn limit reached"] }))).toContain("Turn limit reached");
    expect(codingAgentExecutionError(claude, JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "I will not start creating files." }))).toBeNull();
    expect(codingAgentExecutionError(claude, "ordinary output")).toBeNull();
    expect(codingAgentExecutionError(claude, "null")).toBeNull();
    expect(codingAgentExecutionError(profile({ provider: "codex-cli", command: "codex" }), JSON.stringify({ type: "result", is_error: true }))).toBeNull();
  });

  it("extracts Claude's final result while retaining raw JSON for the execution log", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final.md");
    writeFileSync(finalPath, "Claude Code has not been invoked yet.\n", "utf8");

    expect(isUninvokedFinalMessage(finalPath)).toBe(true);
    expect(finalMessageFromExecution({
      profile: profile({ provider: "claude-code-cli", command: "claude" }),
      finalMessagePath: finalPath,
      stdout: JSON.stringify({ type: "result", subtype: "success", result: "Finished the bounded plan." }),
      stderr: ""
    })).toBe("Finished the bounded plan.\n");
  });

  it("uses OpenCode's text parts as the final message, not its raw event stream", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final.md");
    writeFileSync(finalPath, "OpenCode has not been invoked yet.\n", "utf8");
    const events = [
      { type: "step_start", part: { type: "step-start" } },
      { type: "tool_use", part: { type: "tool", tool: "bash", state: { output: "ls output" } } },
      { type: "text", part: { type: "text", text: "## Ordered Phases\n1. Do it." } },
      { type: "step_finish", part: { type: "step-finish" } }
    ].map((event) => JSON.stringify(event)).join("\n");

    const message = finalMessageFromExecution({
      profile: profile({ provider: "opencode-cli", command: "opencode" }),
      finalMessagePath: finalPath,
      stdout: events,
      stderr: ""
    });

    expect(message).toBe("## Ordered Phases\n1. Do it.\n");
    expect(message).not.toContain("tool_use");
  });

  it("falls back to OpenCode's raw output when it produced no text part", () => {
    const root = createRoot();
    const finalPath = path.join(root, "final.md");
    writeFileSync(finalPath, "OpenCode has not been invoked yet.\n", "utf8");
    const stdout = JSON.stringify({ type: "step_start", part: {} });
    expect(finalMessageFromExecution({
      profile: profile({ provider: "opencode-cli", command: "opencode" }),
      finalMessagePath: finalPath,
      stdout,
      stderr: ""
    })).toBe(`${stdout}\n`);
  });

  describe("Claude plan-mode plan files", () => {
    function claudeResult(root: string, plansDir: string, result: string): string {
      const finalPath = path.join(root, "final.md");
      writeFileSync(finalPath, "Claude Code has not been invoked yet.\n", "utf8");
      return finalMessageFromExecution({
        profile: profile({ provider: "claude-code-cli", command: "claude" }),
        finalMessagePath: finalPath,
        stdout: JSON.stringify({ type: "result", subtype: "success", result }),
        stderr: "",
        claudePlansDir: plansDir
      });
    }

    it("appends the plan file the summary names so validation sees the real plan", () => {
      const root = createRoot();
      const plans = path.join(root, "plans");
      mkdirSync(plans);
      const planFile = path.join(plans, "quiet-otter.md");
      writeFileSync(planFile, "## Ordered Phases\n1. Do it.\n", "utf8");

      const message = claudeResult(root, plans, `The plan is written to \`${planFile}\`. Summary: fix it.`);

      expect(message).toContain("Summary: fix it.");
      expect(message).toContain("## Ordered Phases");
    });

    it("accepts a plan filename containing spaces when quoted in backticks", () => {
      const root = createRoot();
      const plans = path.join(root, "plans");
      mkdirSync(plans);
      const planFile = path.join(plans, "release plan.md");
      writeFileSync(planFile, "## Ordered Phases\n1. Ship.\n", "utf8");

      expect(claudeResult(root, plans, `Plan saved to \`${planFile}\`.`)).toContain("## Ordered Phases");
    });

    it("leaves the message alone when no plan file is named", () => {
      const root = createRoot();
      const plans = path.join(root, "plans");
      mkdirSync(plans);

      expect(claudeResult(root, plans, "Just a summary.")).toBe("Just a summary.\n");
    });

    it("never reads a file outside the plans directory, even via a symlink", () => {
      const root = createRoot();
      const plans = path.join(root, "plans");
      mkdirSync(plans);
      const secret = path.join(root, "secret.md");
      writeFileSync(secret, "TOP SECRET", "utf8");
      const link = path.join(plans, "link.md");
      symlinkSync(secret, link);

      expect(claudeResult(root, plans, `See ${secret} and ${link}`)).not.toContain("TOP SECRET");
    });
  });
});

function createRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-coding-agent-test-"));
  roots.push(root);
  mkdirSync(root, { recursive: true });
  return root;
}

function profile(overrides: Pick<CodingAgentProfile, "provider" | "command">): CodingAgentProfile {
  return {
    name: `${overrides.provider}_planning`,
    provider: overrides.provider,
    package: "test",
    command: overrides.command,
    purpose: "planning",
    sandbox: "read-only",
    args: ["--print", "--output-format", "json"]
  };
}
