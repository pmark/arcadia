import { readFileSync, writeFileSync } from "node:fs";

// The receipt call itself never executes. Only later calls reach the ordinary guard.
export function handoffGate(receipt, input, now = Date.now()) {
  if (!receipt) return null;
  const name = input?.tool_name;
  const command = input?.tool_input?.command ?? input?.tool_input?.cmd;
  const acknowledgement = ["Bash", "shell_command", "exec_command"].includes(name) && command === receipt.command;
  const deny = (permissionDecisionReason) => ({ hookSpecificOutput: {
    hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason
  } });
  try {
    const record = readFileSync(receipt.file, "utf8");
    const confirmed = Number(record);
    if (record.endsWith("\n") && confirmed > 0 && confirmed <= receipt.by) {
      return acknowledgement ? deny("Arcadia already saved your receipt.") : null;
    }
  } catch {
    // No recorded receipt yet.
  }
  if (now > receipt.by) return deny("The handoff receipt expired. Arcadia will stop this session.");
  if (!acknowledgement) {
    return deny(`Read the saved handoff in your brief, then confirm it with exactly this shell command: ${receipt.command}`);
  }
  try {
    writeFileSync(receipt.file, `${now}\n`, { flag: "wx", mode: 0o600 });
  } catch {
    return deny("The receipt could not be saved. Wait for Arcadia to recover the handoff.");
  }
  return deny("Arcadia saved your receipt. You can now reconcile the saved work and carry on under the original permissions.");
}
